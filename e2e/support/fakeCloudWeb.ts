import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { request as httpRequest, type IncomingMessage, type ServerResponse } from 'node:http'
import { createServer, type Server } from 'node:https'
import type { AddressInfo } from 'node:net'
import os from 'node:os'
import path from 'node:path'
import type { ElectronApplication } from 'playwright'
import { getShellOpenExternalCalls } from './devHooks'
import { claimsOf, FakeCloud, reply } from './fakeCloud'

export const CLOUD_HOST = 'cloud.comfy.org'
export const CLOUD_ORIGIN = `https://${CLOUD_HOST}`
export const DESKTOP_USER = 'fb-desktop-user'
export const MINTS_PER_HOUR = 10
export const SESSION_CREATIONS_PER_HOUR = 30
export const LIVE_SESSIONS_MAX = 20

const IDENTITY_HOST = 'identitytoolkit.googleapis.com'
const SECURE_TOKEN_HOST = 'securetoken.googleapis.com'
const SESSION_COOKIE = '__Host-comfy_session'
const WEB_SESSION_SCOPE = 'comfy-cloud:web-session:mint'
const CUSTOM_TOKEN_PREFIX = 'custom:'
const HOUR_MS = 3_600_000
const PAGE =
  '<!doctype html><html><head><title>Fake Cloud</title></head><body>Fake Cloud</body></html>'

interface WebSession {
  uid: string
  live: boolean
}

function jwt(claims: Record<string, unknown>): string {
  const b64 = (value: unknown): string => Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${b64({ alg: 'none' })}.${b64(claims)}.fake-signature`
}

function uidOfIdToken(idToken: string | undefined): string | null {
  const segment = idToken?.split('.')[1]
  if (!segment) return null
  try {
    const claims = JSON.parse(Buffer.from(segment, 'base64url').toString('utf-8')) as {
      user_id?: unknown
    }
    return typeof claims.user_id === 'string' ? claims.user_id : null
  } catch {
    return null
  }
}

async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks).toString('utf-8')
}

function cookieOf(req: IncomingMessage, name: string): string | null {
  for (const part of (req.headers.cookie ?? '').split(';')) {
    const [key, ...rest] = part.trim().split('=')
    if (key === name) return rest.join('=')
  }
  return null
}

function withinLastHour(times: number[]): number {
  const since = Date.now() - HOUR_MS
  return times.filter((at) => at > since).length
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export class FakeCloudWeb {
  readonly api = new FakeCloud()
  readonly mints: number[] = []
  readonly sessionCreations: number[] = []
  readonly refreshes: number[] = []
  readonly refusals: string[] = []
  mintDelayMs = 0
  signInPageDelayMs = 0
  port = 0
  private readonly sessions = new Map<string, WebSession>()
  private readonly refreshTokens = new Map<string, string>()
  private server: Server | null = null
  private certDir = ''
  private nextId = 0

  async start(): Promise<void> {
    await this.api.start()
    this.certDir = mkdtempSync(path.join(os.tmpdir(), 'fake-cloud-web-'))
    const keyPath = path.join(this.certDir, 'key.pem')
    const certPath = path.join(this.certDir, 'cert.pem')
    execFileSync(
      'openssl',
      [
        'req',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        keyPath,
        '-out',
        certPath,
        '-days',
        '2',
        '-subj',
        `/CN=${CLOUD_HOST}`
      ],
      { stdio: 'ignore' }
    )
    const server = createServer(
      { key: readFileSync(keyPath), cert: readFileSync(certPath) },
      (req, res) => {
        void this.route(req, res).catch(() => {
          if (!res.headersSent) reply(res, 500, { code: 'FAKE_ERROR' })
        })
      }
    )
    this.server = server
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    this.port = (server.address() as AddressInfo).port
  }

  async stop(): Promise<void> {
    const server = this.server
    this.server = null
    if (server) {
      server.closeAllConnections()
      await new Promise((resolve) => server.close(resolve))
    }
    await this.api.stop()
    if (this.certDir) rmSync(this.certDir, { recursive: true, force: true })
  }

  electronArgs(): string[] {
    const rules = [CLOUD_HOST, IDENTITY_HOST, SECURE_TOKEN_HOST]
      .map((host) => `MAP ${host} 127.0.0.1:${this.port}`)
      .join(',')
    return [`--host-resolver-rules=${rules}`, '--ignore-certificate-errors', '--no-proxy-server']
  }

  electronRequires(): string[] {
    return [path.resolve('e2e/support/fakeCloudShim.cjs')]
  }

  electronEnv(): Record<string, string> {
    return {
      ...this.api.electronEnv(),
      COMFY_CLOUD_ISSUER: CLOUD_ORIGIN,
      E2E_FAKE_CLOUD_PORT: String(this.port),
      E2E_FAKE_CLOUD_HOSTS: [CLOUD_HOST, IDENTITY_HOST, SECURE_TOKEN_HOST].join(',')
    }
  }

  liveSessions(uid?: string): number {
    return [...this.sessions.values()].filter(
      (session) => session.live && (uid === undefined || session.uid === uid)
    ).length
  }

  endAllSessions(): void {
    for (const session of this.sessions.values()) session.live = false
  }

  signInFor(uid: string): { idToken: string; refreshToken: string } {
    return this.issue(uid)
  }

  completeDesktopSignIns(app: ElectronApplication): () => Promise<void> {
    let followed = 0
    let stopped = false
    const authorizeUrl = `${CLOUD_ORIGIN}/oauth/authorize`
    const loop = (async () => {
      while (!stopped) {
        const opened = await getShellOpenExternalCalls(app).catch(() => [] as string[])
        for (const url of opened.slice(followed)) {
          followed += 1
          if (!url.startsWith(authorizeUrl)) continue
          const local = new URL(url)
          const consent = await fetch(`${this.api.url}${local.pathname}${local.search}`, {
            redirect: 'manual'
          }).catch(() => null)
          const callback = consent?.headers.get('location')
          if (callback) await fetch(callback).catch(() => {})
        }
        await pause(100)
      }
    })()
    return async () => {
      stopped = true
      await loop
    }
  }

  private issue(uid: string): { idToken: string; refreshToken: string } {
    const iat = Math.floor(Date.now() / 1000)
    const refreshToken = `firebase-refresh-${++this.nextId}`
    this.refreshTokens.set(refreshToken, uid)
    return {
      idToken: jwt({ sub: uid, user_id: uid, iat, exp: iat + 3600 }),
      refreshToken
    }
  }

  private async route(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const forwardedHost = req.headers['x-fake-cloud-host']
    const host =
      typeof forwardedHost === 'string' ? forwardedHost : (req.headers.host ?? '').split(':')[0]
    const url = new URL(req.url ?? '/', `https://${host}`)
    if (host === IDENTITY_HOST) return this.identityToolkit(req, res, url)
    if (host === SECURE_TOKEN_HOST) return this.secureToken(req, res)
    if (host !== CLOUD_HOST) return reply(res, 404, { code: 'NOT_FOUND' })
    if (url.pathname === '/api/auth/desktop-web-session') return this.mintWebSession(req, res)
    if (url.pathname === '/api/auth/session') return this.webSession(req, res)
    if (req.method === 'GET' && req.headers['sec-fetch-dest'] === 'document') {
      res.writeHead(200, { 'content-type': 'text/html' })
      res.end(PAGE)
      return
    }
    return this.forward(req, res)
  }

  private forward(req: IncomingMessage, res: ServerResponse): void {
    const upstream = httpRequest(
      `${this.api.url}${req.url ?? '/'}`,
      { method: req.method, headers: { ...req.headers, host: `127.0.0.1:${this.api.port}` } },
      (answer) => {
        res.writeHead(answer.statusCode ?? 502, answer.headers)
        answer.pipe(res)
      }
    )
    upstream.on('error', () => reply(res, 502, { code: 'FAKE_UPSTREAM' }))
    req.pipe(upstream)
  }

  private refuse(res: ServerResponse, what: string): void {
    this.refusals.push(what)
    reply(res, 429, { code: 'RATE_LIMITED' })
  }

  private async mintWebSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method !== 'POST') return reply(res, 405, { code: 'METHOD_NOT_ALLOWED' })
    const scope = claimsOf(req).scope ?? ''
    if (!scope.split(' ').includes(WEB_SESSION_SCOPE)) {
      return reply(res, 403, { code: 'INSUFFICIENT_SCOPE' })
    }
    if (withinLastHour(this.mints) >= MINTS_PER_HOUR) return this.refuse(res, 'mint')
    this.mints.push(Date.now())
    if (this.mintDelayMs > 0) await pause(this.mintDelayMs)
    reply(res, 200, { custom_token: `${CUSTOM_TOKEN_PREFIX}${DESKTOP_USER}` })
  }

  private async identityToolkit(
    req: IncomingMessage,
    res: ServerResponse,
    url: URL
  ): Promise<void> {
    const body = JSON.parse((await bodyOf(req)) || '{}') as { token?: string; idToken?: string }
    if (url.pathname === '/v1/accounts:signInWithCustomToken') {
      const token = body.token ?? ''
      if (!token.startsWith(CUSTOM_TOKEN_PREFIX)) {
        return reply(res, 400, { error: { message: 'INVALID_CUSTOM_TOKEN' } })
      }
      const { idToken, refreshToken } = this.issue(token.slice(CUSTOM_TOKEN_PREFIX.length))
      return reply(res, 200, { idToken, refreshToken, expiresIn: '3600' })
    }
    if (url.pathname === '/v1/accounts:lookup') {
      const uid = uidOfIdToken(body.idToken)
      if (!uid) return reply(res, 400, { error: { message: 'INVALID_ID_TOKEN' } })
      return reply(res, 200, {
        users: [{ localId: uid, email: `${uid}@example.com`, emailVerified: true }]
      })
    }
    reply(res, 404, { error: { message: 'NOT_FOUND' } })
  }

  private async secureToken(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const form = new URLSearchParams(await bodyOf(req))
    const presented = form.get('refresh_token') ?? ''
    const uid = this.refreshTokens.get(presented)
    if (form.get('grant_type') !== 'refresh_token' || !uid) {
      return reply(res, 400, { error: { message: 'INVALID_REFRESH_TOKEN' } })
    }
    this.refreshTokens.delete(presented)
    this.refreshes.push(Date.now())
    const { idToken, refreshToken } = this.issue(uid)
    reply(res, 200, {
      id_token: idToken,
      refresh_token: refreshToken,
      expires_in: '3600',
      user_id: uid
    })
  }

  private presentedSession(req: IncomingMessage): { id: string; session: WebSession } | null {
    const id = cookieOf(req, SESSION_COOKIE)
    const session = id ? this.sessions.get(id) : undefined
    return id && session?.live ? { id, session } : null
  }

  private async webSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    if (req.method === 'GET') {
      if (req.headers['sec-fetch-mode'] === 'navigate') {
        if (this.signInPageDelayMs > 0) await pause(this.signInPageDelayMs)
        return reply(res, 403, { code: 'FORBIDDEN' })
      }
      const presented = this.presentedSession(req)
      if (!presented) return reply(res, 401, { code: 'UNAUTHORIZED' })
      return reply(res, 200, { user: { id: presented.session.uid } })
    }
    if (req.method === 'DELETE') {
      const presented = this.presentedSession(req)
      if (presented) presented.session.live = false
      res.setHeader('set-cookie', `${SESSION_COOKIE}=; Path=/; Secure; HttpOnly; Max-Age=0`)
      return reply(res, 200, {})
    }
    if (req.method !== 'POST') return reply(res, 405, { code: 'METHOD_NOT_ALLOWED' })
    const uid = uidOfIdToken(req.headers.authorization?.replace('Bearer ', ''))
    if (!uid) return reply(res, 401, { code: 'UNAUTHORIZED' })
    if (withinLastHour(this.sessionCreations) >= SESSION_CREATIONS_PER_HOUR) {
      return this.refuse(res, 'session_creation')
    }
    const presented = this.presentedSession(req)
    if (presented) presented.session.live = false
    if (this.liveSessions() >= LIVE_SESSIONS_MAX) return this.refuse(res, 'live_sessions')
    this.sessionCreations.push(Date.now())
    const id = `web-session-${++this.nextId}`
    this.sessions.set(id, { uid, live: true })
    res.setHeader(
      'set-cookie',
      `${SESSION_COOKIE}=${id}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=2592000`
    )
    reply(res, 200, { user: { id: uid } })
  }
}
