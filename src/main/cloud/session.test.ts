import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import * as storeFs from 'fs'
import type * as FsModule from 'fs'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'

import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const electronState = vi.hoisted(() => ({ userData: '' }))

vi.mock('fs', async (importOriginal) => {
  const actual = await importOriginal<typeof FsModule>()
  const spied = { ...actual, rmSync: vi.fn(actual.rmSync), renameSync: vi.fn(actual.renameSync) }
  return { ...spied, default: spied }
})
vi.mock('electron', () => ({
  app: { getPath: vi.fn(() => electronState.userData), getVersion: () => '1.3.7' },
  safeStorage: {
    isEncryptionAvailable: vi.fn(() => true),
    encryptString: vi.fn((value: string) =>
      Buffer.from(`enc:${Buffer.from(value, 'utf-8').toString('base64')}`, 'utf-8')
    ),
    decryptString: vi.fn((value: Buffer) => {
      const text = value.toString('utf-8')
      if (!text.startsWith('enc:')) throw new Error('not encrypted')
      return Buffer.from(text.slice(4), 'base64').toString('utf-8')
    })
  },
  shell: { openExternal: vi.fn(() => Promise.resolve()) }
}))
vi.mock('./oauth', async (importOriginal) => {
  const actual = await importOriginal<typeof OAuthModule>()
  return {
    revoke: actual.revoke,
    TOKEN_REQUEST_TIMEOUT_MS: actual.TOKEN_REQUEST_TIMEOUT_MS,
    signIn: vi.fn(),
    refresh: vi.fn()
  }
})
vi.mock('./workspaces', () => ({
  listWorkspaces: vi.fn(async () => [{ id: 'w-1', name: 'One', type: 'team', role: 'member' }]),
  listWorkspaceMembers: vi.fn(async () => [{ id: 'user-1', name: 'One' }])
}))
vi.mock('../lib/telemetry', () => ({ emit: vi.fn() }))
vi.mock('../lib/workspaceMintSwitchFlag', () => ({
  isWorkspaceMintSwitchEnabled: vi.fn(async () => true)
}))

import { safeStorage } from 'electron'

import * as mainTelemetry from '../lib/telemetry'
import { isWorkspaceMintSwitchEnabled } from '../lib/workspaceMintSwitchFlag'
import { statusFromAccessToken } from './claims'
import { CLOUD_CONFIG } from './config'
import { TOKEN_REQUEST_TIMEOUT_MS, refresh, signIn } from './oauth'
import type * as OAuthModule from './oauth'
import {
  _resetForTest as resetSessionForTest,
  CloudSession,
  EXPIRED_GRANT_REJECTED_EVENT,
  GRANT_REFRESH_FAILED_EVENT,
  GRANT_REFRESH_RECOVERED_EVENT,
  MINT_SCOPE_NOT_GRANTED_EVENT,
  REFRESH_RETRY_DELAYS_MS,
  SESSION_SIGN_IN_EVENT,
  SIGNED_OUT_EVENT,
  WORKSPACE_RETURNED_TO_ANCHOR_EVENT,
  WORKSPACE_SWITCH_BROWSER_EVENT,
  WORKSPACE_SWITCH_EVENT,
  WORKSPACE_TOKEN_MINT_FAILED_EVENT
} from './session'
import { SignInFailure } from './signInFailure'
import {
  _resetForTest,
  activateWorkspace,
  clearTokens,
  flushVault,
  loadPendingRevocations,
  loadWorkspaceToken,
  saveGrant,
  saveWorkspaceToken
} from './tokenStore'
import type { AuthStatus, AuthTokens } from './types'
import { listWorkspaceMembers, listWorkspaces } from './workspaces'

const mocked = vi.mocked
const FUTURE = Date.now() + 3_600_000
const PAST = Date.now() - 1_000
const READ_ONLY_SCOPE = 'comfy-cloud:user:read'

function jwt(claims: Record<string, unknown>): string {
  const b64 = (value: unknown): string =>
    Buffer.from(JSON.stringify(value), 'utf-8').toString('base64url')
  return `${b64({ alg: 'RS256' })}.${b64(claims)}.sig`
}

interface GrantOptions {
  expiresAt?: number
  scope?: string
  revision?: string
  subject?: string
  name?: string
  email?: string
}

function grantOn(workspaceId: string, options: GrantOptions = {}): AuthTokens {
  const {
    expiresAt = FUTURE,
    scope = CLOUD_CONFIG.scope,
    revision = '',
    subject = 'user-1'
  } = options
  return {
    accessToken: jwt({
      sub: subject,
      email: options.email ?? `${subject}@example.com`,
      name: options.name,
      workspace_id: workspaceId,
      workspace_type: 'team',
      role: 'owner',
      scope,
      revision
    }),
    refreshToken: `refresh-${workspaceId}${revision}`,
    expiresAt
  }
}

function mintedJwt(workspaceId: string, subject = 'user-1'): string {
  return jwt({
    sub: subject,
    email: `${subject}@example.com`,
    workspace_id: workspaceId,
    workspace_type: 'team',
    role: 'member'
  })
}

function json(status: number, body: unknown, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers })
}

function minted(workspaceId: string, expiresAt = FUTURE): Response {
  return json(200, {
    token: mintedJwt(workspaceId),
    expires_at: new Date(expiresAt).toISOString()
  })
}

interface MintRequest {
  workspaceId: string
  bearer: string
}

type MintReply = (request: MintRequest) => Response | Promise<Response>

let mintReply: MintReply
let mintRequests: MintRequest[]
let revokeReply: () => Response | Promise<Response>
let revokedTokens: (string | null)[]
let revokeUrls: string[]

function signedInResult(tokens: AuthTokens): Awaited<ReturnType<typeof signIn>> {
  return { tokens, status: statusFromAccessToken(tokens.accessToken) }
}

function browserSignInReturns(result: Awaited<ReturnType<typeof signIn>>): void {
  mocked(signIn).mockImplementation(async (options) => {
    options?.onAuthorizeUrl?.('https://cloud.test/authorize')
    return result
  })
}

function browserSignInReturnsOnce(result: Awaited<ReturnType<typeof signIn>>): void {
  mocked(signIn).mockImplementationOnce(async (options) => {
    options?.onAuthorizeUrl?.('https://cloud.test/authorize')
    return result
  })
}

function deferred<T>() {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((r) => {
    resolve = r
  })
  return { promise, resolve }
}

function eventsNamed(name: string): unknown[] {
  return mocked(mainTelemetry.emit)
    .mock.calls.filter(([event]) => event === name)
    .map(([, context]) => context)
}

function switchEvents(): unknown[] {
  return mocked(mainTelemetry.emit)
    .mock.calls.filter(([event]) => event === WORKSPACE_SWITCH_EVENT)
    .map(([, context]) => context)
}

function mintScopeNotGrantedEvents(): unknown[] {
  return mocked(mainTelemetry.emit).mock.calls.filter(
    ([event]) => event === MINT_SCOPE_NOT_GRANTED_EVENT
  )
}

function browserEvents(): unknown[] {
  return mocked(mainTelemetry.emit)
    .mock.calls.filter(([event]) => event === WORKSPACE_SWITCH_BROWSER_EVENT)
    .map(([, context]) => context)
}

function mintDisabled(): Response {
  return json(503, { code: 'oauth_workspace_mint_disabled' })
}

function killMintSwitch(): void {
  mocked(isWorkspaceMintSwitchEnabled).mockResolvedValue(false)
}

function refreshRefused(oauthError = 'invalid_grant', httpStatus = 400): SignInFailure {
  return new SignInFailure('refresh refused', 'server_error', { httpStatus, oauthError })
}

function refreshFailure(kind: 'network' | 'timeout' | 'http', httpStatus?: number): SignInFailure {
  if (kind === 'http') {
    return new SignInFailure('refresh failed', 'server_error', { httpStatus })
  }
  return new SignInFailure('refresh failed', kind)
}

function vaultOnDisk(): Record<string, unknown> {
  return JSON.parse(
    safeStorage.decryptString(
      fs.readFileSync(path.join(electronState.userData, 'comfy-cloud-auth.bin'))
    )
  ) as Record<string, unknown>
}

beforeEach(() => {
  electronState.userData = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-cloud-session-'))
  _resetForTest()
  mintRequests = []
  mintReply = ({ workspaceId }) => minted(workspaceId)
  revokedTokens = []
  revokeUrls = []
  revokeReply = () => new Response(null, { status: 200 })
  mocked(isWorkspaceMintSwitchEnabled).mockResolvedValue(true)
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      if (url.endsWith('/oauth/revoke')) {
        revokeUrls.push(url)
        revokedTokens.push(new URLSearchParams(String(init.body)).get('token'))
        return revokeReply()
      }
      const request = {
        workspaceId: (JSON.parse(String(init.body)) as { workspace_id: string }).workspace_id,
        bearer: new Headers(init.headers).get('Authorization')?.replace('Bearer ', '') ?? ''
      }
      mintRequests.push(request)
      return mintReply(request)
    })
  )
})

afterEach(() => {
  resetSessionForTest()
  vi.useRealTimers()
  clearTokens()
  _resetForTest()
  fs.rmSync(electronState.userData, { recursive: true, force: true })
  vi.unstubAllGlobals()
  vi.clearAllMocks()
  mocked(signIn).mockReset()
  mocked(refresh).mockReset()
})

describe('CloudSession access tokens', () => {
  it('returns null when signed out and the grant token while active on the anchor', async () => {
    const session = new CloudSession()
    await expect(session.getAccessToken()).resolves.toBeNull()

    const grant = grantOn('w1')
    saveGrant(grant)

    await expect(session.getAccessToken()).resolves.toBe(grant.accessToken)
    expect(refresh).not.toHaveBeenCalled()
    expect(mintRequests).toEqual([])
  })

  it('single-flights and persists a grant refresh rotation', async () => {
    const stale = grantOn('w1', { expiresAt: PAST })
    const fresh = grantOn('w1', { revision: '-fresh' })
    saveGrant(stale)
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()

    const calls = [
      session.getAccessToken(),
      session.getAccessToken(),
      session.getGrantAccessToken()
    ]
    rotation.resolve(fresh)

    await expect(Promise.all(calls)).resolves.toEqual([
      fresh.accessToken,
      fresh.accessToken,
      fresh.accessToken
    ])
    expect(refresh).toHaveBeenCalledExactlyOnceWith(stale.refreshToken)
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it.each([
    ['adds a name', {}, { name: 'Ada' }, 1],
    ['changes a name', { name: 'Ada' }, { name: 'Grace' }, 1],
    ['removes a name', { name: 'Ada' }, {}, 1],
    ['changes an email', {}, { email: 'new@example.com' }, 1],
    ['keeps the same display name', { name: 'Ada' }, { name: ' Ada ' }, 0],
    ['only rotates tokens', {}, {}, 0],
    ['belongs to a different account', {}, { subject: 'user-2', name: 'Grace' }, 0]
  ] as const)(
    'checks for a profile change when a refresh %s',
    async (_case, before, after, count) => {
      saveGrant(grantOn('w1', { ...before, expiresAt: PAST }))
      mocked(refresh).mockResolvedValue(grantOn('w1', { ...after, revision: '-fresh' }))
      const changed = vi.fn()
      cloudAuthEvents.on('profile-changed', changed)
      onTestFinished(() => {
        cloudAuthEvents.off('profile-changed', changed)
      })

      await new CloudSession().getAccessToken()

      expect(changed).toHaveBeenCalledTimes(count)
    }
  )

  it('does not let a refresh completion restore credentials after logout', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()

    const request = session.getAccessToken()
    session.logout()
    rotation.resolve(grantOn('w1', { revision: '-fresh' }))

    await expect(request).resolves.toBeNull()
    expect(session.isSignedIn()).toBe(false)
  })

  it('keeps a grant rotation that lands after a switch but activates nothing', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()

    const oldRequest = session.getAccessToken()
    const switching = session.switchWorkspace('w2')
    rotation.resolve(fresh)

    await expect(switching).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(oldRequest).resolves.toBeNull()
    expect(session.currentWorkspaceId()).toBe('w2')
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('returns no token for API calls while a refresh fails for a transient reason', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshFailure('network'))

    await expect(new CloudSession().getAccessToken()).resolves.toBeNull()
  })

  it('returns no token for API calls once Cloud refuses the refresh', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshRefused())

    await expect(new CloudSession().getAccessToken()).resolves.toBeNull()
  })

  it('re-mints a minted token near expiry once for concurrent callers, with no browser', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) => minted(workspaceId, Date.now() + 30_000)
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    mintRequests = []
    mintReply = ({ workspaceId }) => minted(workspaceId)

    const tokens = await Promise.all([session.getAccessToken(), session.getAccessToken()])

    expect(tokens).toEqual([mintedJwt('w2'), mintedJwt('w2')])
    expect(mintRequests).toHaveLength(1)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('keeps a still valid minted token when its re-mint fails', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) => minted(workspaceId, Date.now() + 30_000)
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    mintReply = () => json(500, {})

    await expect(session.getAccessToken()).resolves.toBe(mintedJwt('w2'))
    expect(signIn).not.toHaveBeenCalled()
  })
})

describe('CloudSession background token reads never open the browser', () => {
  async function activeOnMintedToken(expiresAt = PAST): Promise<CloudSession> {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt })
    mintRequests = []
    return session
  }

  function returnedToAnchorEvents(): unknown[] {
    return mocked(mainTelemetry.emit)
      .mock.calls.filter(([event]) => event === WORKSPACE_RETURNED_TO_ANCHOR_EVENT)
      .map(([, context]) => context)
  }

  it.each<[string, () => void, string]>([
    ['the server kill switch', () => (mintReply = mintDisabled), 'mint_disabled'],
    ['the Desktop ops flag', killMintSwitch, 'mint_disabled'],
    ['a lost membership', () => (mintReply = () => json(404, {})), 'unavailable'],
    [
      'a refused mint',
      () => (mintReply = () => json(403, { code: 'workspace_access_denied' })),
      'refused'
    ],
    ['an SSO policy', () => (mintReply = () => json(403, { code: 'sso_required' })), 'sso_required']
  ])('%s returns active B to the anchor and announces it, once', async (_name, arrange, reason) => {
    const session = await activeOnMintedToken()
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    arrange()
    const grant = grantOn('w1')

    await expect(
      Promise.all([session.getAccessToken(), session.getAccessToken()])
    ).resolves.toEqual([null, null])

    expect(signIn).not.toHaveBeenCalled()
    expect(onReturned).toHaveBeenCalledOnce()
    expect(session.currentWorkspaceId()).toBe('w1')
    expect(session.status()).toMatchObject({ workspaceId: 'w1' })
    expect(returnedToAnchorEvents()).toEqual([{ reason }])
    await expect(session.getAccessToken()).resolves.toBe(grant.accessToken)
  })

  it('an ended grant returns to the anchor, whose 401 then ends the session as today', async () => {
    const session = await activeOnMintedToken()
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    mintReply = () => json(401, { code: 'oauth_grant_ended' })
    mocked(refresh).mockRejectedValue(refreshRefused())

    await expect(session.getAccessToken()).resolves.toBeNull()

    expect(refresh).not.toHaveBeenCalled()
    expect(signIn).not.toHaveBeenCalled()
    expect(onReturned).toHaveBeenCalledOnce()
    expect(session.currentWorkspaceId()).toBe('w1')
    const onSignedOut = vi.fn()
    session.asTokenProvider(onSignedOut).onUnauthorized?.(grantOn('w1').accessToken)
    expect(onSignedOut).toHaveBeenCalledOnce()
  })

  it('a plain second 401 on a token read stays on B', async () => {
    const session = await activeOnMintedToken()
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    mintReply = () => json(401, {})
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))

    await expect(session.getAccessToken()).resolves.toBeNull()

    expect(onReturned).not.toHaveBeenCalled()
    expect(session.currentWorkspaceId()).toBe('w2')
  })

  it.each<[string, () => Response]>([
    ['a rate limit', () => json(429, {})],
    ['an outage', () => json(500, {})],
    ['a 503 of another kind', () => json(503, { code: 'maintenance' })]
  ])('%s stays on B with no token, no browser and no announcement', async (_name, reply) => {
    const session = await activeOnMintedToken()
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    mintReply = reply

    await expect(session.getAccessToken()).resolves.toBeNull()

    expect(signIn).not.toHaveBeenCalled()
    expect(onReturned).not.toHaveBeenCalled()
    expect(session.currentWorkspaceId()).toBe('w2')
  })

  it('keeps using a still valid token through a kill, then returns once it expires', async () => {
    const session = await activeOnMintedToken(Date.now() + 30_000)
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    killMintSwitch()

    await expect(session.getAccessToken()).resolves.toBe(mintedJwt('w2'))

    expect(onReturned).not.toHaveBeenCalled()
    expect(session.currentWorkspaceId()).toBe('w2')
    expect(signIn).not.toHaveBeenCalled()
  })

  it('a re-mint that lands after a newer switch does not move the active workspace', async () => {
    const session = await activeOnMintedToken()
    const onReturned = vi.fn()
    session.setReturnedToAnchorHandler(onReturned)
    const slow = deferred<Response>()
    mintReply = () => slow.promise

    const request = session.getAccessToken()
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    mintReply = ({ workspaceId }) => minted(workspaceId)
    await session.switchWorkspace('w3')
    slow.resolve(mintDisabled())

    await expect(request).resolves.toBeNull()
    expect(onReturned).not.toHaveBeenCalled()
    expect(session.currentWorkspaceId()).toBe('w3')
  })
})

describe('CloudSession browser sign-in', () => {
  it('single-flights repeated login requests', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const first = session.login()
    const second = session.login()
    pending.resolve(signedInResult(grantOn('w1')))

    await expect(Promise.all([first, second])).resolves.toHaveLength(2)
    expect(signIn).toHaveBeenCalledOnce()
    expect(session.currentWorkspaceId()).toBe('w1')
  })

  it('moves to the consented workspace on a fresh login', async () => {
    saveGrant(grantOn('w1'))
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()
    await session.switchWorkspace('w2')

    await session.login()

    expect(session.currentWorkspaceId()).toBe('w3')
  })

  it('does not reopen a sign-in page after logout', async () => {
    mocked(signIn).mockImplementation(async (options) => {
      options?.onAuthorizeUrl?.('https://cloud.test/authorize?state=s1')
      return new Promise(() => {})
    })
    const session = new CloudSession()

    void session.login()
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    session.logout()
    void session.login()

    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('restarts the browser sign-in on request and answers every caller with the new one', async () => {
    let attempt = 0
    mocked(signIn).mockImplementation((options) => {
      attempt += 1
      if (attempt === 2) return Promise.resolve(signedInResult(grantOn('w1')))
      options?.onAuthorizeUrl?.('https://cloud.test/authorize?state=s1')
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason))
      })
    })
    const session = new CloudSession()

    const first = session.login()
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    const second = session.login()

    await expect(first).resolves.toMatchObject({ signedIn: true, workspaceId: 'w1' })
    await expect(second).resolves.toMatchObject({ signedIn: true, workspaceId: 'w1' })
    expect(signIn).toHaveBeenCalledTimes(2)
    expect(session.isSignedIn()).toBe(true)
  })

  it('reports a restarted browser wait as restarted, not as failed', async () => {
    let attempt = 0
    mocked(signIn).mockImplementation((options) => {
      attempt += 1
      if (attempt === 2) return Promise.resolve(signedInResult(grantOn('w1')))
      return new Promise((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason))
      })
    })
    const session = new CloudSession()

    const first = session.login()
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    void session.login()
    await first

    expect(mainTelemetry.emit).toHaveBeenCalledWith(SESSION_SIGN_IN_EVENT, {
      purpose: 'sign_in',
      outcome: 'restarted'
    })
    expect(mainTelemetry.emit).not.toHaveBeenCalledWith(
      SESSION_SIGN_IN_EVENT,
      expect.objectContaining({ outcome: 'failed' })
    )
  })

  it('drops the browser wait on logout and tags it as superseded', async () => {
    mocked(signIn).mockImplementation(
      (options) =>
        new Promise((_resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason))
        })
    )
    const session = new CloudSession()

    const login = session.login()
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    session.logout()

    await expect(login).rejects.toMatchObject({ reason: 'superseded' })
    expect(signIn).toHaveBeenCalledOnce()
    expect(mainTelemetry.emit).toHaveBeenCalledWith(SESSION_SIGN_IN_EVENT, {
      purpose: 'sign_in',
      outcome: 'superseded'
    })
  })

  it('does not persist browser auth that finishes after logout', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const login = session.login()
    session.logout()
    pending.resolve(signedInResult(grantOn('w1')))

    await expect(login).resolves.toEqual({ signedIn: false })
    expect(session.isSignedIn()).toBe(false)
  })
})

describe('CloudSession.switchWorkspace with no browser', () => {
  it('T-V1: A to B to C to A signs in once and each new workspace is one mint', async () => {
    browserSignInReturns(signedInResult(grantOn('wA')))
    const session = new CloudSession()
    await session.login()
    const grantGeneration = session.currentGrantGeneration()

    await expect(session.switchWorkspace('wB')).resolves.toMatchObject({ workspaceId: 'wB' })
    await expect(session.switchWorkspace('wC')).resolves.toMatchObject({ workspaceId: 'wC' })
    await expect(session.switchWorkspace('wA')).resolves.toMatchObject({ workspaceId: 'wA' })
    await expect(session.switchWorkspace('wB')).resolves.toMatchObject({ workspaceId: 'wB' })

    expect(session.currentGrantGeneration()).toBe(grantGeneration)
    expect(signIn).toHaveBeenCalledOnce()
    expect(mintRequests.map(({ workspaceId }) => workspaceId)).toEqual(['wB', 'wC'])
    expect(switchEvents()).toEqual([
      { outcome: 'minted' },
      { outcome: 'minted' },
      { outcome: 'anchor' },
      { outcome: 'cached' }
    ])
    expect(browserEvents()).toEqual([])
  })

  it('stores minted tokens without a refresh token and API calls use them', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const session = new CloudSession()

    await session.switchWorkspace('w2')

    expect(mintRequests).toEqual([{ workspaceId: 'w2', bearer: grant.accessToken }])
    await expect(session.getAccessToken()).resolves.toBe(mintedJwt('w2'))
    await expect(session.getGrantAccessToken()).resolves.toBe(grant.accessToken)
    expect(session.currentSubject()).toBe('user-1')
    expect(vaultOnDisk()).toMatchObject({
      version: 2,
      activeWorkspaceId: 'w2',
      grant,
      workspaceTokens: { w2: { accessToken: mintedJwt('w2') } }
    })
    expect((vaultOnDisk().workspaceTokens as Record<string, AuthTokens>).w2).not.toHaveProperty(
      'refreshToken'
    )
  })

  it('refuses a mint reply that is already expired: nothing is stored or activated', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) => minted(workspaceId, PAST)
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(session.currentWorkspaceId()).toBe('w1')
    expect(vaultOnDisk().workspaceTokens).toEqual({})
    expect(signIn).not.toHaveBeenCalled()
  })

  it('a clock an hour ahead of the server still switches and keeps the token, with one mint', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const serverNow = Date.now()
    vi.setSystemTime(serverNow + 3_600_000)
    saveGrant(grantOn('w1', { expiresAt: Date.now() + 3_600_000 }))
    const token = jwt({
      sub: 'user-1',
      workspace_id: 'w2',
      iat: Math.floor(serverNow / 1000),
      exp: Math.floor(serverNow / 1000) + 900
    })
    mintReply = () => json(200, { token, expires_at: new Date(serverNow + 900_000).toISOString() })
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(session.getAccessToken()).resolves.toBe(token)

    expect(mintRequests).toHaveLength(1)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('refuses a real JWT whose deadline passed in transit: nothing is stored or activated', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    saveGrant(grantOn('w1', { expiresAt: Date.now() + 3_600_000 }))
    mintReply = ({ workspaceId }) => {
      const now = Math.floor(Date.now() / 1000)
      const reply = json(200, {
        token: jwt({ sub: 'user-1', workspace_id: workspaceId, iat: now, exp: now + 30 }),
        expires_at: new Date(Date.now() + 30_000).toISOString()
      })
      vi.setSystemTime(Date.now() + 60_000)
      return reply
    }
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(session.currentWorkspaceId()).toBe('w1')
    expect(vaultOnDisk().workspaceTokens).toEqual({})
    expect(signIn).not.toHaveBeenCalled()
  })

  it('re-mints an expired minted token on the next switch, with no browser', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    await session.switchWorkspace('w1')
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: PAST })

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(mintRequests).toHaveLength(2)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('refreshes an expired grant before minting', async () => {
    const stale = grantOn('w1', { expiresAt: PAST })
    const fresh = grantOn('w1', { revision: '-fresh' })
    saveGrant(stale)
    mocked(refresh).mockResolvedValue(fresh)

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(mintRequests).toEqual([{ workspaceId: 'w2', bearer: fresh.accessToken }])
    expect(signIn).not.toHaveBeenCalled()
  })

  it('shares one flight between concurrent switches to the same workspace', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(signedInResult(grantOn('w2')))
    const session = new CloudSession()

    await Promise.all([session.switchWorkspace('w2'), session.switchWorkspace('w2')])

    expect(signIn).toHaveBeenCalledOnce()
  })

  it.each<[string, () => Response, string, string]>([
    ['T-V2: non-member 404', () => json(404, { code: 'NOT_FOUND' }), 'unavailable', 'unavailable'],
    [
      'account_outside_organization',
      () => json(403, { code: 'account_outside_organization' }),
      'refused',
      'unavailable'
    ],
    [
      'personal_workspace_disabled',
      () => json(403, { code: 'personal_workspace_disabled' }),
      'refused',
      'unavailable'
    ],
    [
      'insufficient_scope',
      () => json(403, { code: 'insufficient_scope' }),
      'refused',
      'unavailable'
    ],
    ['a rate limit', () => json(429, {}, { 'Retry-After': '60' }), 'retryable', 'retryable'],
    ['a server error', () => json(500, {}), 'retryable', 'retryable'],
    ['a malformed 200', () => json(200, { token: '' }), 'retryable', 'retryable']
  ])(
    '%s stays on the current workspace with no browser',
    async (_name, reply, outcome, failure) => {
      saveGrant(grantOn('w1'))
      mintReply = reply
      const session = new CloudSession()

      await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
        workspaceId: 'w1',
        workspaceSwitchFailure: failure
      })

      expect(signIn).not.toHaveBeenCalled()
      expect(session.currentWorkspaceId()).toBe('w1')
      expect(switchEvents()).toEqual([{ outcome }])
      expect(browserEvents()).toEqual([])
    }
  )

  it('a network failure stays on the current workspace with no browser', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => {
      throw new TypeError('offline')
    }

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).not.toHaveBeenCalled()
  })

  it('respects Retry-After instead of asking Cloud again', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(429, {}, { 'Retry-After': '60' })
    const session = new CloudSession()

    await session.switchWorkspace('w2')
    await expect(session.switchWorkspace('w3')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })

    expect(mintRequests).toHaveLength(1)
  })

  it('caps a huge Retry-After at five minutes', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(429, {}, { 'Retry-After': '1000000000' })
    const session = new CloudSession()
    const start = Date.now()
    const now = vi.spyOn(Date, 'now').mockReturnValue(start)
    onTestFinished(() => now.mockRestore())

    await session.switchWorkspace('w2')
    now.mockReturnValue(start + 5 * 60_000 - 1)
    await session.switchWorkspace('w3')
    expect(mintRequests).toHaveLength(1)

    now.mockReturnValue(start + 5 * 60_000)
    mintReply = ({ workspaceId }) => minted(workspaceId, start + 60 * 60_000)
    await expect(session.switchWorkspace('w4')).resolves.toMatchObject({ workspaceId: 'w4' })
    expect(mintRequests).toHaveLength(2)
  })

  it('a late 429 from before logout does not throttle the next account', async () => {
    saveGrant(grantOn('w1'))
    const late = deferred<Response>()
    mintReply = () => late.promise
    const session = new CloudSession()
    const stale = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))

    session.logout()
    saveGrant(grantOn('w5', { subject: 'user-2' }))
    late.resolve(json(429, {}, { 'Retry-After': '3600' }))
    await stale
    mintReply = () => json(404, {})
    await session.switchWorkspace('w6')

    expect(mintRequests).toHaveLength(2)
  })

  it('a late 429 from before logout does not throttle the same account signing back in', async () => {
    saveGrant(grantOn('w1'))
    const late = deferred<Response>()
    mintReply = () => late.promise
    const session = new CloudSession()
    const stale = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))

    session.logout()
    saveGrant(grantOn('w1'))
    late.resolve(json(429, {}, { 'Retry-After': '3600' }))
    await stale
    mintReply = ({ workspaceId }) => minted(workspaceId)

    await expect(session.switchWorkspace('w3')).resolves.toMatchObject({ workspaceId: 'w3' })
    expect(mintRequests).toHaveLength(2)
  })

  it('a late 429 from a previous account in the same generation does not throttle the new one', async () => {
    saveGrant(grantOn('w1'))
    const held = new CloudSession()
    await held.switchWorkspace('w2')
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: PAST })
    const late = deferred<Response>()
    const pendingSignIn = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pendingSignIn.promise)
    mintRequests = []
    mintReply = ({ workspaceId }) =>
      workspaceId === 'w3' ? json(403, { code: 'sso_required' }) : late.promise

    const switching = held.switchWorkspace('w3')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    const read = held.getAccessToken()
    await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
    pendingSignIn.resolve(signedInResult(grantOn('w3', { subject: 'user-2' })))
    await switching
    late.resolve(json(429, {}, { 'Retry-After': '3600' }))
    await read
    mintRequests = []
    mintReply = () => json(404, {})

    await held.switchWorkspace('w6')

    expect(mintRequests).toHaveLength(1)
  })

  describe('a token read pending while a consent changes the account in the same generation', () => {
    async function readPendingWhileAccountChanges(lateReply: () => Response | Promise<Response>) {
      saveGrant(grantOn('w1'))
      const session = new CloudSession()
      await session.switchWorkspace('w2')
      saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: Date.now() + 30_000 })
      const late = deferred<void>()
      const pendingSignIn = deferred<Awaited<ReturnType<typeof signIn>>>()
      mocked(signIn).mockReturnValue(pendingSignIn.promise)
      mintRequests = []
      mintReply = async ({ workspaceId }) => {
        if (workspaceId === 'w3') return json(403, { code: 'sso_required' })
        await late.promise
        return lateReply()
      }

      const switching = session.switchWorkspace('w3')
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
      const read = session.getAccessToken()
      await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
      pendingSignIn.resolve(signedInResult(grantOn('w3', { subject: 'user-2' })))
      await switching
      late.resolve()
      return { session, read }
    }

    it.each<[string, () => Response]>([
      ['a 429', () => json(429, {})],
      ['a 500', () => json(500, {})],
      [
        'a network failure',
        () => {
          throw new TypeError('offline')
        }
      ],
      ['a refusal', () => json(404, {})],
      ['a mint for the old account', () => minted('w2')]
    ])('%s does not hand back the old account token', async (_name, reply) => {
      const { session, read } = await readPendingWhileAccountChanges(reply)

      await expect(read).resolves.toBeNull()

      expect(session.currentSubject()).toBe('user-2')
      expect(session.currentWorkspaceId()).toBe('w3')
    })

    it('the new account landing on the same workspace id does not get the old account token', async () => {
      saveGrant(grantOn('w1'))
      const session = new CloudSession()
      await session.switchWorkspace('w2')
      saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: Date.now() + 30_000 })
      const late = deferred<void>()
      const pendingSignIn = deferred<Awaited<ReturnType<typeof signIn>>>()
      mocked(signIn).mockReturnValue(pendingSignIn.promise)
      let w3Replies = 0
      mintRequests = []
      mintReply = async ({ workspaceId }) => {
        if (workspaceId === 'w3') {
          return w3Replies++ === 0 ? json(403, { code: 'sso_required' }) : json(404, {})
        }
        await late.promise
        return json(429, {})
      }

      const switching = session.switchWorkspace('w3')
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
      const read = session.getAccessToken()
      await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
      pendingSignIn.resolve(signedInResult(grantOn('w2', { subject: 'user-2' })))
      await switching
      late.resolve()

      await expect(read).resolves.toBeNull()
      expect(session.currentSubject()).toBe('user-2')
      expect(session.currentWorkspaceId()).toBe('w2')
    })

    it('a refresh landing after the account changed returns null from both token reads', async () => {
      saveGrant(grantOn('w1', { expiresAt: Date.now() + 30_000 }))
      const session = new CloudSession()
      const rotation = deferred<AuthTokens>()
      mocked(refresh).mockReturnValue(rotation.promise)

      const anchorRead = session.getAccessToken()
      const grantRead = session.getGrantAccessToken()
      saveGrant(grantOn('w3', { subject: 'user-2' }))
      rotation.resolve(grantOn('w1', { revision: '-fresh' }))

      await expect(anchorRead).resolves.toBeNull()
      await expect(grantRead).resolves.toBeNull()
    })

    it('a mint flight waiting on the policy never posts with the new account grant', async () => {
      saveGrant(grantOn('w1'))
      const session = new CloudSession()
      await session.switchWorkspace('w2')
      saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: PAST })
      const pendingSignIn = deferred<Awaited<ReturnType<typeof signIn>>>()
      mocked(signIn).mockReturnValue(pendingSignIn.promise)
      mintRequests = []
      mintReply = ({ workspaceId }) =>
        workspaceId === 'w3' ? json(403, { code: 'sso_required' }) : minted(workspaceId)
      const switching = session.switchWorkspace('w3')
      await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
      const policy = deferred<boolean>()
      mocked(isWorkspaceMintSwitchEnabled).mockReturnValueOnce(policy.promise)

      const read = session.getAccessToken()
      const newAccount = grantOn('w3', { subject: 'user-2' })
      pendingSignIn.resolve(signedInResult(newAccount))
      await switching
      policy.resolve(true)

      await expect(read).resolves.toBeNull()
      expect(mintRequests).not.toContainEqual({
        workspaceId: 'w2',
        bearer: newAccount.accessToken
      })
    })
  })

  it('a token read does not return the old workspace token after the same account moved on', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: Date.now() + 30_000 })
    const slowB = deferred<Response>()
    const slowC = deferred<Response>()
    mintRequests = []
    mintReply = ({ workspaceId }) => (workspaceId === 'w2' ? slowB.promise : slowC.promise)

    const switching = session.switchWorkspace('w3')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    const read = session.getAccessToken()
    await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
    slowC.resolve(minted('w3'))
    await switching
    slowB.resolve(json(429, {}))

    await expect(read).resolves.toBeNull()
    expect(session.currentWorkspaceId()).toBe('w3')
  })

  it('rejects a minted token for another workspace or account', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () =>
      json(200, { token: mintedJwt('w9'), expires_at: new Date(FUTURE).toISOString() })
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    mintReply = () =>
      json(200, { token: mintedJwt('w2', 'user-2'), expires_at: new Date(FUTURE).toISOString() })
    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })
  })

  it('does not attach a failure to a successful switch', async () => {
    saveGrant(grantOn('w1'))

    const reply = await new CloudSession().switchWorkspace('w2')

    expect(reply).not.toHaveProperty('workspaceSwitchFailure')
  })
})

describe('CloudSession.switchWorkspace reached', () => {
  it('reports a switch that minted, reused or returned to the anchor as reached', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2',
      reached: true
    })
    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({
      workspaceId: 'w1',
      reached: true
    })
    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2',
      reached: true
    })
  })

  it('reports a switch that stayed on the current workspace as unreached', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(500, {})

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable',
      reached: false
    })
  })

  it('reports a switch superseded during its mint as unreached', async () => {
    saveGrant(grantOn('w1'))
    const pendingMint = deferred<Response>()
    mintReply = () => pendingMint.promise
    const session = new CloudSession()

    const superseded = session.switchWorkspace('w2')
    const newer = session.switchWorkspace('w1')
    pendingMint.resolve(minted('w2'))

    await expect(superseded).resolves.toMatchObject({ reached: false })
    await expect(newer).resolves.toMatchObject({ workspaceId: 'w1', reached: true })
  })

  it('reports an unreached switch when browser auth for the expired anchor picks another workspace', async () => {
    saveGrant(grantOn('w1', { expiresAt: Date.now() - 1_000 }))
    mocked(refresh).mockRejectedValue(refreshRefused())
    browserSignInReturns(signedInResult(grantOn('w2', { scope: READ_ONLY_SCOPE })))

    await expect(new CloudSession().switchWorkspace('w1')).resolves.toMatchObject({
      workspaceId: 'w2',
      reached: false
    })
  })
})

describe('CloudSession.switchWorkspace reauthorize', () => {
  it.each<[string, () => void, string]>([
    ['the server kill switch', () => (mintReply = mintDisabled), 'mint_disabled'],
    ['the Desktop ops flag', killMintSwitch, 'mint_disabled'],
    [
      'an SSO policy',
      () => (mintReply = () => json(403, { code: 'sso_required' })),
      'sso_required'
    ],
    [
      'an ended grant',
      () => {
        mintReply = () => json(401, { code: 'oauth_grant_ended' })
        mocked(refresh).mockRejectedValue(refreshRefused())
      },
      'grant_ended'
    ]
  ])('a restored switch stays put for %s and opens no browser', async (_name, arrange, reason) => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    arrange()

    const reply = await session.switchWorkspace('w2', 'restored')

    expect(signIn).not.toHaveBeenCalled()
    expect(reply).toMatchObject({ workspaceId: 'w1', workspaceSwitchFailure: 'retryable' })
    expect(switchEvents()).toEqual([{ outcome: 'retryable', reauthorize_reason: reason }])
    expect(browserEvents()).toEqual([])
  })

  it('a person joining a restored switch still gets the browser the switch needs', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    const late = deferred<Response>()
    mintReply = () => late.promise
    mocked(signIn).mockResolvedValue({
      tokens: grantOn('w2'),
      status: { signedIn: true, workspaceId: 'w2' }
    })

    const restoring = session.switchWorkspace('w2', 'restored')
    const joining = session.switchWorkspace('w2', 'chosen')
    late.resolve(json(403, { code: 'sso_required' }))
    await Promise.all([restoring, joining])

    expect(signIn).toHaveBeenCalledOnce()
  })

  it('a person retrying after a restored switch reaches sign-in for a grant with no mint scope', async () => {
    saveGrant(grantOn('w1', { scope: 'comfy-cloud:user:read' }))
    const session = new CloudSession()
    mocked(signIn).mockResolvedValue({
      tokens: grantOn('w2'),
      status: { signedIn: true, workspaceId: 'w2' }
    })

    await expect(session.switchWorkspace('w2', 'restored')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })
    expect(signIn).not.toHaveBeenCalled()

    await session.switchWorkspace('w2', 'chosen')

    expect(signIn).toHaveBeenCalledOnce()
  })

  it('T-V4: sso_required opens one browser carrying B and then succeeds', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    const sso = grantOn('w2', { revision: '-sso' })
    browserSignInReturns(signedInResult(sso))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(vaultOnDisk().grant).toEqual(sso)
    expect(switchEvents()).toEqual([{ outcome: 'browser', reauthorize_reason: 'sso_required' }])
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'sso_required' }])
  })

  it('consent picking another workspace still ends on B with one mint', async () => {
    saveGrant(grantOn('w1'))
    let replies = 0
    mintReply = ({ workspaceId }) =>
      replies++ === 0 ? json(403, { code: 'sso_required' }) : minted(workspaceId)
    const consented = grantOn('w3')
    browserSignInReturns(signedInResult(consented))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledOnce()
    expect(mintRequests).toHaveLength(2)
    expect(mintRequests[1]).toEqual({ workspaceId: 'w2', bearer: consented.accessToken })
    expect(vaultOnDisk().grant).toEqual(consented)
  })

  it('T-V9: 401 with refresh refused runs one reauthorize, then switching works', async () => {
    saveGrant(grantOn('w1'))
    const grantChanged = vi.fn()
    cloudAuthEvents.on('grant-changed', grantChanged)
    onTestFinished(() => {
      cloudAuthEvents.off('grant-changed', grantChanged)
    })
    const notificationsAtMint: number[] = []
    mintReply = ({ workspaceId }) => {
      notificationsAtMint.push(grantChanged.mock.calls.length)
      return notificationsAtMint.length === 1
        ? json(401, { message: 'workspace membership not found' })
        : minted(workspaceId)
    }
    mocked(refresh).mockRejectedValue(refreshRefused('invalid_client'))
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(session.switchWorkspace('w4')).resolves.toMatchObject({ workspaceId: 'w4' })

    expect(notificationsAtMint).toEqual([0, 1, 1])
    expect(grantChanged).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledOnce()
    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'grant_ended' }])
  })

  it('401 with a good refresh retries the mint once with no browser', async () => {
    const fresh = grantOn('w1', { revision: '-fresh' })
    saveGrant(grantOn('w1'))
    let replies = 0
    mintReply = ({ workspaceId }) => (replies++ === 0 ? json(401, {}) : minted(workspaceId))
    mocked(refresh).mockResolvedValue(fresh)

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(mintRequests[1]).toMatchObject({ bearer: fresh.accessToken })
    expect(signIn).not.toHaveBeenCalled()
  })

  it('a second oauth_grant_ended 401 after a good refresh is reauthorize', async () => {
    saveGrant(grantOn('w1'))
    let replies = 0
    mintReply = () => (replies++ === 0 ? json(401, {}) : json(401, { code: 'oauth_grant_ended' }))
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))
    browserSignInReturns(signedInResult(grantOn('w2')))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(mintRequests).toHaveLength(2)
    expect(signIn).toHaveBeenCalledOnce()
  })

  it.each<[string, SignInFailure]>([
    ['network', refreshFailure('network')],
    ['timeout', refreshFailure('timeout')],
    ['HTTP 500', refreshFailure('http', 500)],
    ['HTTP 503', refreshFailure('http', 503)],
    ['HTTP 429', refreshFailure('http', 429)],
    ['plain HTTP 400', refreshFailure('http', 400)],
    ['plain HTTP 401', refreshFailure('http', 401)],
    ['HTTP 400 with another OAuth error', refreshRefused('invalid_request')],
    ['HTTP 500 carrying invalid_grant', refreshRefused('invalid_grant', 500)]
  ])('a %s refresh failure after a 401 reports retryable with no browser', async (_name, error) => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(401, {})
    mocked(refresh).mockRejectedValue(error)

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).not.toHaveBeenCalled()
    expect(switchEvents()).toEqual([{ outcome: 'retryable' }])
  })

  it.each<[string, SignInFailure]>([
    ['network', refreshFailure('network')],
    ['HTTP 500', refreshFailure('http', 500)]
  ])(
    'a %s refresh failure on an expired grant never mints or opens the browser',
    async (_name, error) => {
      saveGrant(grantOn('w1', { expiresAt: PAST }))
      mocked(refresh).mockRejectedValue(error)

      await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
        workspaceSwitchFailure: 'retryable'
      })

      expect(mintRequests).toEqual([])
      expect(signIn).not.toHaveBeenCalled()
    }
  )

  it.each<[string]>([['invalid_grant'], ['invalid_client']])(
    'a %s refresh refusal on an expired grant opens one browser',
    async (oauthError) => {
      saveGrant(grantOn('w1', { expiresAt: PAST }))
      mocked(refresh).mockRejectedValue(refreshRefused(oauthError))
      browserSignInReturns(signedInResult(grantOn('w2')))

      await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
        workspaceId: 'w2'
      })

      expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    }
  )

  it('a plain second 401 after a good refresh reports retryable with no browser', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(401, { message: 'workspace membership not found' })
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(mintRequests).toHaveLength(2)
    expect(refresh).toHaveBeenCalledOnce()
    expect(signIn).not.toHaveBeenCalled()
  })

  it('an oauth_grant_ended 401 asks for one sign-in without refreshing the ended grant', async () => {
    const ended = grantOn('w1')
    saveGrant(ended)
    mintReply = ({ workspaceId, bearer }) =>
      bearer === ended.accessToken ? json(401, { code: 'oauth_grant_ended' }) : minted(workspaceId)
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(session.switchWorkspace('w4')).resolves.toMatchObject({ workspaceId: 'w4' })

    expect(refresh).not.toHaveBeenCalled()
    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'grant_ended' }])
  })

  it('an oauth_grant_ended 401 also ends a rotation of the grant stored while the mint was out', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const ended = grantOn('w1')
    const rotated = grantOn('w1', { revision: '-fresh', expiresAt: ended.expiresAt + 3_600_000 })
    saveGrant(ended)
    const late = deferred<Response>()
    mintReply = () => late.promise
    mocked(refresh).mockResolvedValue(rotated)
    const session = new CloudSession()

    const switching = session.switchWorkspace('w2', 'restored')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    vi.setSystemTime(ended.expiresAt + 1)
    await expect(session.getAccessToken()).resolves.toBe(rotated.accessToken)
    late.resolve(json(401, { code: 'oauth_grant_ended' }))
    await switching
    vi.setSystemTime(rotated.expiresAt + 1)

    await expect(session.getAccessToken()).resolves.toBe(rotated.accessToken)
    expect(refresh).toHaveBeenCalledExactlyOnceWith(ended.refreshToken)
    expect(vaultOnDisk().grant).not.toHaveProperty('refreshToken')
  })

  it('an oauth_grant_ended 401 leaves no refresh token, so the ended grant is never refreshed', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const ended = grantOn('w1')
    saveGrant(ended)
    mintReply = () => json(401, { code: 'oauth_grant_ended' })
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2', 'restored')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })
    vi.setSystemTime(ended.expiresAt + 1)

    await expect(session.getAccessToken()).resolves.toBe(ended.accessToken)
    await expect(session.switchWorkspace('w1', 'restored')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })
    expect(refresh).not.toHaveBeenCalled()
    expect(vaultOnDisk().grant).not.toHaveProperty('refreshToken')
    expect(signIn).not.toHaveBeenCalled()
  })

  it('switching to the anchor with a refused refresh opens one browser', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshRefused())
    browserSignInReturns(signedInResult(grantOn('w1', { revision: '-new' })))

    await expect(new CloudSession().switchWorkspace('w1')).resolves.toMatchObject({
      workspaceId: 'w1'
    })

    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w1' }))
  })

  it('switching to an expired anchor during a refresh outage stays put and reports retryable', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockResolvedValueOnce(grantOn('w1', { expiresAt: PAST, revision: '-2' }))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    mocked(refresh).mockRejectedValue(refreshFailure('network'))

    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({
      workspaceId: 'w2',
      workspaceSwitchFailure: 'retryable'
    })

    expect(session.currentWorkspaceId()).toBe('w2')
    expect(signIn).not.toHaveBeenCalled()
    expect(switchEvents().at(-1)).toEqual({ outcome: 'retryable' })
  })

  it('switching to a still valid anchor during a refresh outage works and its token is usable', async () => {
    const grant = grantOn('w1', { expiresAt: Date.now() + 30_000 })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshFailure('network'))
    const session = new CloudSession()

    const reply = await session.switchWorkspace('w1')

    expect(reply).toMatchObject({ workspaceId: 'w1' })
    expect(reply).not.toHaveProperty('workspaceSwitchFailure')
    await expect(session.getAccessToken()).resolves.toBe(grant.accessToken)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('a still valid grant keeps minting during a refresh outage', async () => {
    const grant = grantOn('w1', { expiresAt: Date.now() + 30_000 })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshFailure('network'))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(mintRequests).toEqual([{ workspaceId: 'w2', bearer: grant.accessToken }])
    expect(signIn).not.toHaveBeenCalled()
  })

  it('a second refusal after the browser trip does not open another', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    browserSignInReturns(signedInResult(grantOn('w3')))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledOnce()
  })

  it('a workspace refused after the browser trip reports unavailable', async () => {
    saveGrant(grantOn('w1'))
    let replies = 0
    mintReply = () => (replies++ === 0 ? json(403, { code: 'sso_required' }) : json(404, {}))
    browserSignInReturns(signedInResult(grantOn('w3')))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceSwitchFailure: 'unavailable'
    })
  })

  it('a sign-in that fails before the browser opens reports no browser trip', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    mocked(signIn).mockRejectedValue(new SignInFailure('address in use', 'network'))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(browserEvents()).toEqual([])
    expect(switchEvents()).toEqual([{ outcome: 'retryable', reauthorize_reason: 'sso_required' }])
  })

  it('a sign-in cancelled after the browser opened counts as one browser trip', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    mocked(signIn).mockImplementation(async (options) => {
      options?.onAuthorizeUrl?.('https://cloud.test/authorize')
      throw new SignInFailure('access_denied', 'cancelled')
    })

    await new CloudSession().switchWorkspace('w2')

    expect(browserEvents()).toEqual([{ reauthorize_reason: 'sso_required' }])
    expect(switchEvents()).toEqual([{ outcome: 'browser', reauthorize_reason: 'sso_required' }])
  })

  it('a cancelled browser trip stays put and reports retryable', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    mocked(signIn).mockRejectedValue(new SignInFailure('access_denied', 'cancelled'))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })
  })

  it('reports a pending transition until the destination workspace is active', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    const pending = deferred<Response>()
    mintReply = () => pending.promise
    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    expect(session.currentWorkspaceId()).toBe('w1')
    expect(session.isAuthTransitionPending()).toBe(true)
    pending.resolve(minted('w2'))
    await expect(switching).resolves.toMatchObject({ workspaceId: 'w2', reached: true })
    expect(session.isAuthTransitionPending()).toBe(false)
  })

  it('a different account in the browser replaces the vault', async () => {
    saveGrant(grantOn('w1'))
    const held = new CloudSession()
    await held.switchWorkspace('w2')
    mintRequests = []
    mintReply = () => json(403, { code: 'sso_required' })
    browserSignInReturns(signedInResult(grantOn('w9', { subject: 'user-2' })))

    await held.switchWorkspace('w3')

    expect(held.currentSubject()).toBe('user-2')
    expect(held.currentWorkspaceId()).toBe('w9')
    expect(vaultOnDisk().workspaceTokens).toEqual({})
  })
})

describe('CloudSession mint kill switches', () => {
  it('a server 503 disabled opens one browser carrying B, which activates with no further mint', async () => {
    saveGrant(grantOn('w1'))
    mintReply = mintDisabled
    const consented = grantOn('w2')
    browserSignInReturns(signedInResult(consented))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(mintRequests).toHaveLength(1)
    expect(vaultOnDisk().grant).toEqual(consented)
    expect(switchEvents()).toEqual([{ outcome: 'browser', reauthorize_reason: 'mint_disabled' }])
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_disabled' }])
  })

  it('a 503 of any other kind stays retryable with no browser', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(503, { code: 'maintenance' })

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).not.toHaveBeenCalled()
  })

  it('no loop: consent on another workspace and a second 503 stays on the current one', async () => {
    const original = grantOn('w1')
    saveGrant(original)
    mintReply = mintDisabled
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledOnce()
    expect(mintRequests).toHaveLength(2)
    await expect(session.getAccessToken()).resolves.toBe(original.accessToken)
  })

  it('the ops flag off skips the mint and opens one browser carrying B', async () => {
    saveGrant(grantOn('w1'))
    killMintSwitch()
    browserSignInReturns(signedInResult(grantOn('w2')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(mintRequests).toEqual([])
    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_disabled' }])
  })

  it('no loop: the ops flag off and consent on another workspace opens no second browser', async () => {
    saveGrant(grantOn('w1'))
    killMintSwitch()
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(mintRequests).toEqual([])
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('the ops flag off still activates a valid minted token and the anchor with no browser', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    await session.switchWorkspace('w1')
    mintRequests = []
    killMintSwitch()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({ workspaceId: 'w1' })

    expect(mintRequests).toEqual([])
    expect(signIn).not.toHaveBeenCalled()
  })

  it('degraded mode: each workspace is one browser, and the previous anchor stays reachable', async () => {
    saveGrant(grantOn('w1'))
    killMintSwitch()
    mocked(signIn).mockImplementation(async (options) =>
      signedInResult(grantOn(options?.workspaceId ?? 'w1'))
    )
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({ workspaceId: 'w1' })

    expect(signIn).toHaveBeenCalledOnce()
    expect(mintRequests).toEqual([])
  })
})

describe('CloudSession regressions', () => {
  it('a version 1 vault on first launch is a scopeless grant: one browser, then it mints', async () => {
    const legacy = grantOn('w1', { scope: READ_ONLY_SCOPE })
    fs.writeFileSync(
      path.join(electronState.userData, 'comfy-cloud-auth.bin'),
      safeStorage.encryptString(
        JSON.stringify({
          version: 1,
          activeKey: 'workspace:w1',
          subject: 'user-1',
          bundles: {
            'workspace:w1': legacy,
            'workspace:w2': grantOn('w2', { scope: READ_ONLY_SCOPE })
          }
        })
      )
    )
    _resetForTest()
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    expect(session.status()).toMatchObject({ signedIn: true, workspaceId: 'w1' })
    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledOnce()
    expect(vaultOnDisk().version).toBe(2)
  })

  it('sign-out during a mint leaves nothing behind and opens no browser', async () => {
    saveGrant(grantOn('w1'))
    const reply = deferred<Response>()
    mintReply = () => reply.promise
    const session = new CloudSession()

    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    session.logout()
    reply.resolve(mintDisabled())

    await expect(switching).resolves.toEqual({ signedIn: false, reached: false })
    expect(signIn).not.toHaveBeenCalled()
  })

  it('sign-out then a new switch does not join the signed-out flight', async () => {
    saveGrant(grantOn('w1'))
    const reply = deferred<Response>()
    mintReply = () => reply.promise
    const session = new CloudSession()

    const stale = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    session.logout()
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) => minted(workspaceId)

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })
    reply.resolve(minted('w2'))
    await stale

    expect(mintRequests).toHaveLength(2)
  })
})

describe('CloudSession switches a local ComfyUI view requests', () => {
  const member = (id: string) => ({ id, name: id, type: 'team', role: 'member' })

  it('asks the browser for a new workspace instead of minting silently', async () => {
    saveGrant(grantOn('w1'))
    mocked(listWorkspaces).mockResolvedValueOnce([member('w1'), member('w2')])
    browserSignInReturns(signedInResult(grantOn('w2')))

    await expect(new CloudSession().switchWorkspace('w2', 'requested')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(mintRequests).toEqual([])
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'view_requested' }])
  })

  it('opens no browser for a workspace the user does not belong to', async () => {
    saveGrant(grantOn('w1'))
    mocked(listWorkspaces).mockResolvedValueOnce([member('w1'), member('w2')])

    await expect(new CloudSession().switchWorkspace('w9', 'requested')).resolves.toMatchObject({
      workspaceSwitchFailure: 'unavailable',
      reached: false
    })

    expect(signIn).not.toHaveBeenCalled()
    expect(mintRequests).toEqual([])
  })

  it('opens one browser at a time for view requests and leaves it pending', async () => {
    saveGrant(grantOn('w1'))
    mocked(listWorkspaces).mockResolvedValueOnce([member('w1'), member('w2'), member('w3')])
    const consent = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(consent.promise)
    const session = new CloudSession()

    const first = session.switchWorkspace('w2', 'requested')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await expect(session.switchWorkspace('w3', 'requested')).resolves.toMatchObject({
      reached: false
    })
    consent.resolve(signedInResult(grantOn('w2')))

    await expect(first).resolves.toMatchObject({ workspaceId: 'w2', reached: true })
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('checks membership for an id that names an object property', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    mocked(listWorkspaces).mockResolvedValueOnce([member('w1'), member('w2')])
    await session.listWorkspaces()

    await expect(session.switchWorkspace('toString', 'requested')).resolves.toMatchObject({
      workspaceSwitchFailure: 'unavailable'
    })
    expect(signIn).not.toHaveBeenCalled()
  })

  it('keeps one view consent open even after Desktop moves meanwhile', async () => {
    saveGrant(grantOn('w1'))
    mocked(listWorkspaces).mockResolvedValueOnce([member('w1'), member('w2'), member('w3')])
    const consent = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(consent.promise)
    const session = new CloudSession()

    void session.switchWorkspace('w2', 'requested')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({ reached: true })
    await expect(session.switchWorkspace('w3', 'requested')).resolves.toMatchObject({
      reached: false
    })

    expect(signIn).toHaveBeenCalledOnce()
    consent.resolve(signedInResult(grantOn('w2')))
  })

  it('keeps one view consent open when a view joined a restored switch', async () => {
    saveGrant(grantOn('w1'))
    const listed = mocked(listWorkspaces).getMockImplementation()
    mocked(listWorkspaces).mockResolvedValue([member('w1'), member('w2'), member('w3')])
    onTestFinished(() => void mocked(listWorkspaces).mockImplementation(listed!))
    const slow = deferred<Response>()
    mintReply = () => slow.promise
    const consent = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(consent.promise)
    const session = new CloudSession()

    void session.switchWorkspace('w2', 'restored')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    void session.switchWorkspace('w2', 'requested')
    slow.resolve(json(403, { code: 'sso_required' }))
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await expect(session.switchWorkspace('w1')).resolves.toMatchObject({ reached: true })
    await expect(session.switchWorkspace('w3', 'requested')).resolves.toMatchObject({
      reached: false
    })

    expect(signIn).toHaveBeenCalledOnce()
    consent.resolve(signedInResult(grantOn('w2')))
  })

  it('does not cancel a sign-in Desktop has in flight', async () => {
    saveGrant(grantOn('w1'))
    const signingIn = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(signingIn.promise)
    const session = new CloudSession()

    const login = session.login()
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await expect(session.switchWorkspace('w2', 'requested')).resolves.toMatchObject({
      reached: false
    })
    signingIn.resolve(signedInResult(grantOn('w1', { revision: '-fresh' })))

    await login
    expect(vaultOnDisk().grant).toEqual(grantOn('w1', { revision: '-fresh' }))
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('opens no browser when the membership check returns after sign-out', async () => {
    saveGrant(grantOn('w1'))
    const list = deferred<Awaited<ReturnType<typeof listWorkspaces>>>()
    mocked(listWorkspaces).mockReturnValueOnce(list.promise)
    const session = new CloudSession()

    const requested = session.switchWorkspace('w2', 'requested')
    await vi.waitFor(() => expect(listWorkspaces).toHaveBeenCalledOnce())
    session.logout()
    list.resolve([member('w1'), member('w2')])

    await expect(requested).resolves.toMatchObject({ reached: false })
    expect(signIn).not.toHaveBeenCalled()
  })

  it('does not cancel a switch Desktop has in flight', async () => {
    saveGrant(grantOn('w1'))
    const slow = deferred<Response>()
    mintReply = () => slow.promise
    const session = new CloudSession()

    const chosen = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    await expect(session.switchWorkspace('w3', 'requested')).resolves.toMatchObject({
      reached: false
    })
    slow.resolve(minted('w2'))

    await expect(chosen).resolves.toMatchObject({ workspaceId: 'w2', reached: true })
    expect(signIn).not.toHaveBeenCalled()
  })

  it('lets a view request joining a restored switch still ask the browser', async () => {
    saveGrant(grantOn('w1'))
    const slow = deferred<Response>()
    mintReply = () => slow.promise
    browserSignInReturns(signedInResult(grantOn('w2')))
    const session = new CloudSession()

    const restored = session.switchWorkspace('w2', 'restored')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    const requested = session.switchWorkspace('w2', 'requested')
    slow.resolve(json(403, { code: 'sso_required' }))

    await expect(requested).resolves.toMatchObject({ workspaceId: 'w2' })
    await restored
    expect(signIn).toHaveBeenCalledOnce()
  })

  it('moves without a browser to the anchor or a workspace Desktop already holds', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')

    await expect(session.switchWorkspace('w1', 'requested')).resolves.toMatchObject({
      workspaceId: 'w1'
    })
    await expect(session.switchWorkspace('w2', 'requested')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(signIn).not.toHaveBeenCalled()
    expect(mintRequests).toHaveLength(1)
  })
})

describe('CloudSession when Cloud refuses this client a mint', () => {
  it('falls back to browser consent, as with the kill switch', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'oauth_token_mint_refused' })
    browserSignInReturns(signedInResult(grantOn('w2')))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_refused' }])
  })
})

describe('CloudSession grants without the mint scope (T-V29)', () => {
  it('opens exactly one browser, asks Cloud nothing first, and then mints', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(signedInResult(grantOn('w3')))
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ workspaceId: 'w2' }))
    expect(mintRequests).toHaveLength(1)
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_scope_missing' }])
  })

  it('needs no browser to reach its own anchor', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))

    await expect(new CloudSession().switchWorkspace('w1')).resolves.toMatchObject({
      workspaceId: 'w1'
    })

    expect(signIn).not.toHaveBeenCalled()
  })

  it('cannot loop: a sign-in that returns no scope stays put, reports retryable and is telemetered', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()

    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledOnce()
    expect(mintRequests).toEqual([])
    expect(switchEvents()).toEqual([
      { outcome: 'browser', reauthorize_reason: 'mint_scope_missing' },
      { outcome: 'retryable', reauthorize_reason: 'scope_not_granted' }
    ])
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_scope_missing' }])
  })

  it('keeps asking the browser on each chosen switch while Cloud withholds the scope', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()

    for (const workspaceId of ['w2', 'w2', 'w3']) {
      await expect(session.switchWorkspace(workspaceId)).resolves.toMatchObject({
        workspaceId: 'w1',
        workspaceSwitchFailure: 'retryable'
      })
    }

    expect(signIn).toHaveBeenCalledTimes(3)
    expect(mintRequests).toEqual([])
  })

  it('never opens a browser for a restored switch while Cloud withholds the scope', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))

    await expect(new CloudSession().switchWorkspace('w2', 'restored')).resolves.toMatchObject({
      workspaceId: 'w1',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).not.toHaveBeenCalled()
  })

  it('a scopeless grant on B reaches its anchor and asks the browser for the next workspace', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(signedInResult(grantOn('w2', { scope: READ_ONLY_SCOPE })))
    const session = new CloudSession()
    await session.switchWorkspace('w2')

    await expect(session.switchWorkspace('w3')).resolves.toMatchObject({
      workspaceId: 'w2',
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('an explicit sign-in with the scope lets switching mint again', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturnsOnce(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    browserSignInReturnsOnce(signedInResult(grantOn('w1', { revision: '-scoped' })))

    await session.login()
    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({ workspaceId: 'w2' })

    expect(signIn).toHaveBeenCalledTimes(2)
    expect(mintRequests).toHaveLength(1)
  })

  it('a grant that later narrows asks the browser again', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturnsOnce(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    browserSignInReturnsOnce(
      signedInResult(grantOn('w1', { expiresAt: PAST, revision: '-scoped' }))
    )
    await session.login()
    mocked(refresh).mockResolvedValue(
      grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-narrow' })
    )
    mintReply = () => json(403, { code: 'insufficient_scope' })
    await session.switchWorkspace('w2')
    browserSignInReturnsOnce(signedInResult(grantOn('w3')))

    await expect(session.switchWorkspace('w3')).resolves.toMatchObject({ workspaceId: 'w3' })

    expect(signIn).toHaveBeenCalledTimes(3)
  })

  it('a switch after an explicit sign-in that returned no scope asks the browser again', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()

    await session.login()
    await expect(session.switchWorkspace('w2')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('a restart after a scoped sign-in mints', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturnsOnce(
      signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-again' }))
    )
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    browserSignInReturnsOnce(signedInResult(grantOn('w1', { revision: '-scoped' })))
    await session.login()
    _resetForTest()

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(signIn).toHaveBeenCalledTimes(2)
  })

  it('emits mint_scope_not_granted for each switch sign-in that returns no scope', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE, revision: '-b' })))
    const session = new CloudSession()

    await session.switchWorkspace('w2')
    await session.switchWorkspace('w3')

    expect(mintScopeNotGrantedEvents()).toHaveLength(2)
  })

  it('emits one mint_scope_not_granted for an explicit sign-in with no scope', async () => {
    browserSignInReturns(signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE })))

    await new CloudSession().login()

    expect(mintScopeNotGrantedEvents()).toHaveLength(1)
  })

  it('emits no mint_scope_not_granted when a sign-in returns the scope', async () => {
    browserSignInReturns(signedInResult(grantOn('w1')))
    const session = new CloudSession()

    await session.login()

    expect(mintScopeNotGrantedEvents()).toEqual([])
  })

  it('emits none for a scopeless sign-in dropped after logout', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const login = session.login()
    session.logout()
    pending.resolve(signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE })))
    await login

    expect(mintScopeNotGrantedEvents()).toEqual([])
  })

  it('reports scope_not_granted when an sso sign-in narrows a grant that could mint', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    browserSignInReturns(signedInResult(grantOn('w1', { scope: READ_ONLY_SCOPE })))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceSwitchFailure: 'retryable'
    })

    expect(signIn).toHaveBeenCalledOnce()
    expect(switchEvents()).toContainEqual({
      outcome: 'retryable',
      reauthorize_reason: 'scope_not_granted'
    })
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'sso_required' }])
  })

  it('a scopeless grant consented on B activates B, since an anchor needs no mint', async () => {
    saveGrant(grantOn('w1', { scope: READ_ONLY_SCOPE }))
    browserSignInReturns(signedInResult(grantOn('w2', { scope: READ_ONLY_SCOPE })))

    const reply = await new CloudSession().switchWorkspace('w2')

    expect(reply).toMatchObject({ workspaceId: 'w2' })
    expect(reply).not.toHaveProperty('workspaceSwitchFailure')
    expect(signIn).toHaveBeenCalledOnce()
    expect(switchEvents()).toContainEqual({
      outcome: 'anchor',
      reauthorize_reason: 'scope_not_granted'
    })
    expect(browserEvents()).toEqual([{ reauthorize_reason: 'mint_scope_missing' }])
  })
})

describe('CloudSession fencing (T-V27)', () => {
  it('drops a mint reply that lands after logout', async () => {
    saveGrant(grantOn('w1'))
    const reply = deferred<Response>()
    mintReply = () => reply.promise
    const session = new CloudSession()

    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    session.logout()
    reply.resolve(minted('w2'))

    await expect(switching).resolves.toEqual({ signedIn: false, reached: false })
    expect(session.isSignedIn()).toBe(false)
    expect(fs.existsSync(path.join(electronState.userData, 'comfy-cloud-auth.bin'))).toBe(false)
  })

  it('drops a mint reply that lands after a newer switch, activating and storing nothing', async () => {
    saveGrant(grantOn('w1'))
    const slow = deferred<Response>()
    mintReply = ({ workspaceId }) => (workspaceId === 'w2' ? slow.promise : minted(workspaceId))
    const session = new CloudSession()

    const older = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    await session.switchWorkspace('w3')
    slow.resolve(minted('w2'))
    await older

    expect(session.currentWorkspaceId()).toBe('w3')
    expect(Object.keys(vaultOnDisk().workspaceTokens as object)).toEqual(['w3'])
    expect(switchEvents()).toEqual([{ outcome: 'minted' }])
  })

  it('a mint from before A to B to A does not satisfy the later switch to the same workspace', async () => {
    saveGrant(grantOn('w1'))
    const slow = deferred<Response>()
    const replies = [slow.promise]
    mintReply = ({ workspaceId }) => replies.shift() ?? minted(workspaceId)
    const session = new CloudSession()

    const first = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(1))
    await session.switchWorkspace('w1')
    const second = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
    await second
    slow.resolve(json(500, {}))
    await first

    expect(session.currentWorkspaceId()).toBe('w2')
  })

  it('drops a sign-in that finishes after a newer switch', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) =>
      workspaceId === 'w2' ? json(403, { code: 'sso_required' }) : minted(workspaceId)
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const original = grantOn('w1')
    const session = new CloudSession()

    const older = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    await session.switchWorkspace('w3')
    pending.resolve(signedInResult(grantOn('w2', { revision: '-late' })))
    await older

    expect(session.currentWorkspaceId()).toBe('w3')
    expect(vaultOnDisk().grant).toEqual(original)
  })

  it('drops a sign-in that finishes after logout', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    session.logout()
    pending.resolve(signedInResult(grantOn('w2')))

    await expect(switching).resolves.toEqual({ signedIn: false, reached: false })
    expect(session.isSignedIn()).toBe(false)
  })

  it('does not let a re-mint from before logout reach the next account', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) => minted(workspaceId, Date.now() + 30_000)
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    const slow = deferred<Response>()
    mintReply = () => slow.promise

    const request = session.getAccessToken()
    await vi.waitFor(() => expect(mintRequests).toHaveLength(2))
    session.logout()
    saveGrant(grantOn('w1', { subject: 'user-2' }))
    slow.resolve(minted('w2'))

    await expect(request).resolves.toBeNull()
    expect(vaultOnDisk().workspaceTokens).toEqual({})
  })
})

describe('CloudSession status and catalog', () => {
  it('reports the active workspace from the minted token, stale claims included', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()

    await session.switchWorkspace('w2')
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: PAST })

    expect(session.status()).toMatchObject({
      signedIn: true,
      workspaceId: 'w2',
      workspaceType: 'team',
      role: 'member',
      email: 'user-1@example.com'
    })
    expect(session.currentWorkspaceId()).toBe('w2')
  })

  it('lists workspaces with the grant and members with the active token', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const session = new CloudSession()
    await session.switchWorkspace('w2')

    await session.listWorkspaces()
    await session.listWorkspaceMembers()

    expect(listWorkspaces).toHaveBeenCalledExactlyOnceWith(grant.accessToken)
    expect(listWorkspaceMembers).toHaveBeenCalledExactlyOnceWith(mintedJwt('w2'))
  })
})

describe('CloudSession sign-out telemetry', () => {
  it('reports a sign-out the person asked for', () => {
    saveGrant(grantOn('w1'))

    new CloudSession().logout()

    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'user', stored_session_removed: true }
    ])
  })

  it('says so when a sign-out could not remove the stored session', () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    mocked(storeFs.rmSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('locked'), { code: 'EPERM' })
    })

    session.logout()

    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'user', stored_session_removed: false }
    ])
  })

  it('says so when secure storage is unavailable and the stored session could not be removed', () => {
    mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false)
    onTestFinished(() => {
      mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true)
    })
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    mocked(storeFs.rmSync).mockImplementationOnce(() => {
      throw Object.assign(new Error('locked'), { code: 'EPERM' })
    })

    session.logout()

    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'user', stored_session_removed: false }
    ])
  })

  it('reports nothing when nobody is signed in', () => {
    new CloudSession().logout()

    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })
})

describe('CloudSession sign-in telemetry', () => {
  const SIGNED_IN = {
    purpose: 'sign_in',
    outcome: 'completed',
    mint_scope: true,
    partner_node_scope: true,
    session_saved: true
  }

  it('reports a completed sign-in once, however many callers asked for it', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const logins = [session.login(), session.login()]
    pending.resolve(signedInResult(grantOn('w1')))
    await Promise.all(logins)

    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([SIGNED_IN])
  })

  it.each<[string, string, boolean, boolean]>([
    ['only the read scope', READ_ONLY_SCOPE, false, false],
    ['no partner-node scope', `${READ_ONLY_SCOPE} comfy-cloud:workspace-token:mint`, true, false],
    ['no mint scope', `${READ_ONLY_SCOPE} comfy-cloud:jobs:write`, false, true]
  ])('reports the scopes of a grant with %s', async (_name, scope, mintScope, partnerNodeScope) => {
    mocked(signIn).mockResolvedValue(signedInResult(grantOn('w1', { scope })))

    await new CloudSession().login()

    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { ...SIGNED_IN, mint_scope: mintScope, partner_node_scope: partnerNodeScope }
    ])
  })

  it('says so when the signed-in session is kept in memory only', async () => {
    mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false)
    onTestFinished(() => {
      mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true)
    })
    mocked(signIn).mockResolvedValue(signedInResult(grantOn('w1')))
    const session = new CloudSession()

    await session.login()

    expect(session.isSignedIn()).toBe(true)
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([{ ...SIGNED_IN, session_saved: false }])
  })

  it('reports whether the sign-in itself was written, whatever a later write does', async () => {
    mocked(safeStorage.encryptString).mockImplementationOnce(() => {
      throw new Error('keychain locked')
    })
    onTestFinished(() => {
      mocked(safeStorage.encryptString).mockReset()
    })
    mocked(signIn).mockResolvedValue(signedInResult(grantOn('w1')))

    await new CloudSession().login()

    expect(vaultOnDisk()).toMatchObject({ activeWorkspaceId: 'w1' })
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([{ ...SIGNED_IN, session_saved: false }])
  })

  it('reports the sign-in as saved when only the grant it replaced could not be queued', async () => {
    saveGrant(grantOn('w1'))
    mocked(signIn).mockResolvedValue(signedInResult(grantOn('w1', { revision: 'b' })))
    mocked(safeStorage.isEncryptionAvailable).mockReturnValueOnce(true).mockReturnValue(false)
    onTestFinished(() => {
      mocked(safeStorage.isEncryptionAvailable).mockReset()
    })

    await new CloudSession().login()

    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([SIGNED_IN])
  })

  it.each<[string, () => unknown, Record<string, unknown>]>([
    [
      'the person declined',
      () => new SignInFailure('access_denied', 'cancelled', { oauthError: 'access_denied' }),
      { reason: 'cancelled', oauth_error: 'access_denied' }
    ],
    [
      'Cloud rejected the request',
      () => new SignInFailure('invalid_scope', 'idp_error', { oauthError: 'invalid_scope' }),
      { reason: 'idp_error', oauth_error: 'invalid_scope' }
    ],
    [
      'nobody answered in time',
      () => new SignInFailure('timed out', 'timeout'),
      { reason: 'timeout' }
    ],
    [
      'Cloud refused the code',
      () => refreshRefused('invalid_grant', 400),
      { reason: 'server_error', http_status: 400, oauth_error: 'invalid_grant' }
    ],
    [
      'Cloud answered with an error this build does not know',
      () => refreshRefused('account ws_3f9c2a71 is locked', 400),
      { reason: 'server_error', http_status: 400, oauth_error: 'other' }
    ],
    ['the listener could not start', () => new Error('EADDRINUSE'), { reason: 'unknown' }]
  ])('reports a sign-in that failed because %s', async (_name, failure, reported) => {
    const error = failure()
    mocked(signIn).mockRejectedValue(error)
    const session = new CloudSession()

    await expect(session.login()).rejects.toBe(error)

    expect(session.isSignedIn()).toBe(false)
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { purpose: 'sign_in', outcome: 'failed', ...reported }
    ])
  })

  it('reports a sign-in that finished after a sign-out as superseded', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const login = session.login()
    session.logout()
    pending.resolve(signedInResult(grantOn('w1')))
    await login

    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { purpose: 'sign_in', outcome: 'superseded' }
    ])
  })

  it('reports the sign-in a workspace switch needed', async () => {
    saveGrant(grantOn('w1'))
    mintReply = ({ workspaceId }) =>
      mintRequests.length === 1 ? json(403, { code: 'sso_required' }) : minted(workspaceId)
    browserSignInReturns(signedInResult(grantOn('w2')))

    const reply = await new CloudSession().switchWorkspace('w2')

    expect(reply).toMatchObject({ workspaceId: 'w2', reached: true })
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { ...SIGNED_IN, purpose: 'workspace_switch' }
    ])
  })

  it('reports a workspace switch whose sign-in the person abandoned', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    mocked(signIn).mockImplementation(async (options) => {
      options?.onAuthorizeUrl?.('https://cloud.test/authorize')
      throw new SignInFailure('timed out', 'timeout')
    })

    const reply = await new CloudSession().switchWorkspace('w2')

    expect(reply).toMatchObject({ workspaceId: 'w1', workspaceSwitchFailure: 'retryable' })
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { purpose: 'workspace_switch', outcome: 'failed', reason: 'timeout' }
    ])
  })

  it('reports a workspace switch sign-in that finished after a sign-out as superseded', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(403, { code: 'sso_required' })
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    session.logout()
    pending.resolve(signedInResult(grantOn('w2')))
    await switching

    expect(session.isSignedIn()).toBe(false)
    expect(eventsNamed(SESSION_SIGN_IN_EVENT)).toEqual([
      { purpose: 'workspace_switch', outcome: 'superseded' }
    ])
  })
})

describe('CloudSession refresh telemetry', () => {
  const NEARLY_EXPIRED = Date.now() + 30_000

  it.each<[string, () => SignInFailure, Record<string, unknown>]>([
    [
      'Cloud is unreachable',
      () => refreshFailure('network'),
      { outcome: 'unavailable', reason: 'network' }
    ],
    [
      'Cloud is slow',
      () => refreshFailure('timeout'),
      { outcome: 'unavailable', reason: 'timeout' }
    ],
    [
      'Cloud answers 503',
      () => refreshFailure('http', 503),
      { outcome: 'unavailable', reason: 'server_error', http_status: 503 }
    ],
    [
      'Cloud ended the grant',
      () => refreshRefused(),
      { outcome: 'ended', reason: 'server_error', http_status: 400, oauth_error: 'invalid_grant' }
    ]
  ])('reports a refresh that failed because %s', async (_name, failure, reported) => {
    saveGrant(grantOn('w1', { expiresAt: NEARLY_EXPIRED }))
    mocked(refresh).mockRejectedValue(failure())

    await new CloudSession().getGrantAccessToken()

    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([{ ...reported, failure_count: 1 }])
  })

  it('reports a refresh that keeps failing the same way at counts 1, 2, 4…, and afresh after one works', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    saveGrant(grantOn('w1', { expiresAt: NEARLY_EXPIRED }))
    const session = new CloudSession()
    mocked(refresh).mockRejectedValue(refreshFailure('network'))

    await session.getGrantAccessToken()
    await vi.advanceTimersByTimeAsync(2_000)
    await vi.advanceTimersByTimeAsync(10_000)

    expect(refresh).toHaveBeenCalledTimes(3)
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'unavailable', reason: 'network', failure_count: 1 },
      { outcome: 'unavailable', reason: 'network', failure_count: 2 }
    ])

    mocked(refresh).mockResolvedValueOnce(
      grantOn('w1', { expiresAt: NEARLY_EXPIRED, revision: 'b' })
    )
    await vi.advanceTimersByTimeAsync(60_000)
    await session.getGrantAccessToken()

    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'unavailable', reason: 'network', failure_count: 1 },
      { outcome: 'unavailable', reason: 'network', failure_count: 2 },
      { outcome: 'unavailable', reason: 'network', failure_count: 1 }
    ])
  })

  it('counts each way a refresh fails separately while none works, even when they alternate', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    saveGrant(grantOn('w1', { expiresAt: NEARLY_EXPIRED }))
    const session = new CloudSession()
    mocked(refresh)
      .mockRejectedValueOnce(refreshFailure('network'))
      .mockRejectedValueOnce(refreshFailure('http', 503))
      .mockRejectedValueOnce(refreshFailure('network'))
      .mockRejectedValueOnce(refreshFailure('http', 503))

    await session.getGrantAccessToken()
    await vi.advanceTimersByTimeAsync(5 * 60_000)

    expect(refresh).toHaveBeenCalledTimes(4)
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'unavailable', reason: 'network', failure_count: 1 },
      { outcome: 'unavailable', reason: 'server_error', http_status: 503, failure_count: 1 },
      { outcome: 'unavailable', reason: 'network', failure_count: 2 },
      { outcome: 'unavailable', reason: 'server_error', http_status: 503, failure_count: 2 }
    ])
  })

  it('reports the same failure again for the grant of a new sign-in', async () => {
    saveGrant(grantOn('w1', { expiresAt: NEARLY_EXPIRED }))
    const session = new CloudSession()
    mocked(refresh).mockRejectedValue(refreshFailure('network'))
    await session.getGrantAccessToken()
    mocked(signIn).mockResolvedValue(
      signedInResult(grantOn('w1', { expiresAt: NEARLY_EXPIRED, revision: 'b' }))
    )

    await session.login()
    await session.getGrantAccessToken()

    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toHaveLength(2)
  })

  it('reports nothing for a refresh that works', async () => {
    saveGrant(grantOn('w1', { expiresAt: NEARLY_EXPIRED }))
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: 'b' }))

    await new CloudSession().getGrantAccessToken()

    expect(refresh).toHaveBeenCalledOnce()
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([])
  })
})

describe('CloudSession at quit and after resume', () => {
  const QUIT_WAIT_MS = 8_000

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  it('waits at quit for a refresh in flight and keeps its rotation', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()
    void session.getAccessToken()
    expect(session.hasRefreshInFlight()).toBe(true)

    let settled = false
    const quitting = session.settleInFlight(QUIT_WAIT_MS).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(1_000)
    expect(settled).toBe(false)
    rotation.resolve(fresh)
    await quitting

    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(session.hasRefreshInFlight()).toBe(false)
  })

  it('stops waiting at quit once the bound passes', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockReturnValue(new Promise<AuthTokens>(() => {}))
    const session = new CloudSession()
    void session.getAccessToken()

    let settled = false
    const quitting = session.settleInFlight(QUIT_WAIT_MS).then(() => {
      settled = true
    })
    await vi.advanceTimersByTimeAsync(QUIT_WAIT_MS - 1)
    expect(settled).toBe(false)
    await vi.advanceTimersByTimeAsync(1)
    await quitting

    expect(settled).toBe(true)
  })

  it('sends a waiting retry at once at quit instead of losing it', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockRejectedValueOnce(refreshFailure('timeout')).mockResolvedValueOnce(fresh)
    const session = new CloudSession()
    await session.getAccessToken()

    await session.settleInFlight(QUIT_WAIT_MS)

    expect(refresh).toHaveBeenCalledTimes(2)
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('writes a rotation the vault could not save once the refresh settles at quit', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValue(fresh)
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
    const session = new CloudSession()
    const request = session.getAccessToken()

    await session.settleInFlight(QUIT_WAIT_MS)
    await request

    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('refreshes a stale grant exactly once after resume', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValue(fresh)
    const session = new CloudSession()

    session.refreshAfterResume()
    session.refreshAfterResume()
    await vi.advanceTimersByTimeAsync(0)

    expect(refresh).toHaveBeenCalledOnce()
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('sends nothing after resume while the grant is fresh or signed out', async () => {
    const session = new CloudSession()
    session.refreshAfterResume()
    saveGrant(grantOn('w1'))
    session.refreshAfterResume()
    await vi.advanceTimersByTimeAsync(0)

    expect(refresh).not.toHaveBeenCalled()
  })

  it('sends a retry that was waiting before sleep at once after resume', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockRejectedValueOnce(refreshFailure('network')).mockResolvedValueOnce(fresh)
    const session = new CloudSession()
    await session.getAccessToken()

    session.refreshAfterResume()
    await vi.advanceTimersByTimeAsync(0)

    expect(refresh).toHaveBeenCalledTimes(2)
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('refreshes the grant a sign-in stored during sleep, not the one whose retry was waiting', async () => {
    const replaced = grantOn('w1', { expiresAt: PAST })
    saveGrant(replaced)
    mocked(refresh).mockRejectedValueOnce(refreshFailure('network'))
    const session = new CloudSession()
    await session.getAccessToken()
    const signedIn = grantOn('w1', { revision: '-new', expiresAt: FUTURE })
    mocked(signIn).mockResolvedValue(signedInResult(signedIn))
    await session.login()
    const stale = { ...signedIn, expiresAt: PAST }
    saveGrant(stale)
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValueOnce(fresh)

    session.refreshAfterResume()
    await vi.advanceTimersByTimeAsync(0)

    expect(mocked(refresh).mock.calls.map(([token]) => token)).toEqual([
      replaced.refreshToken,
      stale.refreshToken
    ])
    expect(vaultOnDisk().grant).toEqual(fresh)
  })
})

describe('CloudSession keeps a rotation it could not write to disk', () => {
  it('serves the rotated token and reports refreshed_unpersisted', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValue(fresh)
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
    const session = new CloudSession()

    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)

    expect(vaultOnDisk().grant).not.toEqual(fresh)
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 }
    ])
    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)
    expect(refresh).toHaveBeenCalledOnce()
  })

  async function unpersistedRotation(): Promise<{ session: CloudSession; fresh: AuthTokens }> {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValue(fresh)
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
    const session = new CloudSession()
    await session.getAccessToken()
    expect(vaultOnDisk().grant).not.toEqual(fresh)
    return { session, fresh }
  }

  it('keeps a rotation in memory while secure storage is unavailable and writes it once it is back', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockResolvedValue(fresh)
    mocked(safeStorage.isEncryptionAvailable).mockReturnValue(false)
    onTestFinished(() => {
      mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true)
    })
    const session = new CloudSession()

    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)

    expect(fs.existsSync(path.join(electronState.userData, 'comfy-cloud-auth.bin'))).toBe(false)
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'refreshed_unpersisted', reason: 'secure_storage_unavailable', failure_count: 1 }
    ])
    mocked(safeStorage.isEncryptionAvailable).mockReturnValue(true)
    expect(flushVault()).toBe(true)
    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('writes the rotation with the next ordinary vault write', async () => {
    const { fresh } = await unpersistedRotation()

    activateWorkspace('w1')

    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('writes the rotation when the vault is flushed at quit with no refresh in flight', async () => {
    const { session, fresh } = await unpersistedRotation()
    expect(session.hasRefreshInFlight()).toBe(false)

    expect(flushVault()).toBe(true)

    expect(vaultOnDisk().grant).toEqual(fresh)
  })

  it('writes a rotation that lands during the quit wait but could not be written', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    const session = new CloudSession()
    void session.getAccessToken()

    const quitting = session.settleInFlight(8_000)
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
    rotation.resolve(fresh)
    await quitting

    expect(vaultOnDisk().grant).toEqual(fresh)
  })
})

describe('CloudSession retries a lost refresh inside the grace window', () => {
  const GRACE_WINDOW_MS = 5 * 60_000

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })

  it('resends the same refresh token at 2 s, 10 s and 60 s after a timeout, then stops', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshFailure('timeout'))
    const session = new CloudSession()

    await expect(session.getAccessToken()).resolves.toBeNull()
    expect(refresh).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1_999)
    expect(refresh).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(refresh).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(10_000)
    expect(refresh).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(refresh).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)

    expect(refresh).toHaveBeenCalledTimes(4)
    expect(mocked(refresh).mock.calls.every(([token]) => token === grant.refreshToken)).toBe(true)
    expect(vaultOnDisk().grant).toEqual(grant)
    expect(session.isSignedIn()).toBe(true)
  })

  it('finishes every retry well inside the grace window even when each attempt times out', () => {
    const attempts = REFRESH_RETRY_DELAYS_MS.length + 1
    const worstCase =
      REFRESH_RETRY_DELAYS_MS.reduce((sum, delay) => sum + delay, 0) +
      attempts * TOKEN_REQUEST_TIMEOUT_MS

    expect(worstCase).toBeLessThan(4 * 60_000)
  })

  it.each<[string, () => SignInFailure]>([
    ['a timeout', () => refreshFailure('timeout')],
    ['a network error', () => refreshFailure('network')],
    ['a 500', () => refreshFailure('http', 500)],
    ['a 502', () => refreshFailure('http', 502)],
    [
      'a 2xx whose body could not be read',
      () => new SignInFailure('OAuth token response was not valid JSON', 'server_error')
    ],
    [
      'a 2xx without an access token',
      () => new SignInFailure('OAuth token response missing access_token', 'server_error')
    ]
  ])('stores the rotation a retry gets after %s', async (_name, failure) => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockRejectedValueOnce(failure()).mockResolvedValueOnce(fresh)
    const session = new CloudSession()

    await expect(session.getAccessToken()).resolves.toBeNull()
    await vi.advanceTimersByTimeAsync(2_000)

    expect(refresh).toHaveBeenCalledTimes(2)
    expect(vaultOnDisk().grant).toEqual(fresh)
    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)
    expect(eventsNamed(GRANT_REFRESH_RECOVERED_EVENT)).toEqual([{ retries: 1 }])
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it.each<[string, () => SignInFailure]>([
    ['a plain 400', () => refreshFailure('http', 400)],
    ['a plain 401', () => refreshFailure('http', 401)],
    ['a 400 with another OAuth error', () => refreshRefused('invalid_request')],
    ['a 429', () => refreshFailure('http', 429)],
    ['invalid_grant', () => refreshRefused('invalid_grant')]
  ])('never retries after %s', async (_name, failure) => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(failure())
    const session = new CloudSession()

    await session.getAccessToken()
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('stops retrying when a later retry gets a 400', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh)
      .mockRejectedValueOnce(refreshFailure('timeout'))
      .mockRejectedValueOnce(refreshFailure('http', 400))
    const session = new CloudSession()

    await session.getAccessToken()
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)

    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('shares one request among concurrent callers and sends none while a retry waits', async () => {
    const stale = grantOn('w1', { expiresAt: PAST })
    saveGrant(stale)
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockRejectedValueOnce(refreshFailure('timeout')).mockResolvedValueOnce(fresh)
    const session = new CloudSession()

    await expect(
      Promise.all([session.getAccessToken(), session.getGrantAccessToken()])
    ).resolves.toEqual([null, stale.accessToken])
    await expect(session.getAccessToken()).resolves.toBeNull()
    expect(refresh).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(2_000)

    expect(refresh).toHaveBeenCalledTimes(2)
    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)
  })

  it('lets a caller during a retry request wait for that request', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    const rotation = deferred<AuthTokens>()
    mocked(refresh)
      .mockRejectedValueOnce(refreshFailure('timeout'))
      .mockReturnValueOnce(rotation.promise)
    const session = new CloudSession()

    await session.getAccessToken()
    await vi.advanceTimersByTimeAsync(2_000)
    const waiting = session.getAccessToken()
    rotation.resolve(fresh)

    await expect(waiting).resolves.toBe(fresh.accessToken)
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it('stops retrying once the user signs out', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshFailure('network'))
    const session = new CloudSession()

    await session.getAccessToken()
    session.logout()
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('stops retrying once a new sign-in replaces the grant', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshFailure('network'))
    mocked(signIn).mockResolvedValue(signedInResult(grantOn('w1', { revision: '-new' })))
    const session = new CloudSession()

    await session.getAccessToken()
    await session.login()
    await vi.advanceTimersByTimeAsync(GRACE_WINDOW_MS)

    expect(refresh).toHaveBeenCalledOnce()
  })

  it('reports no recovery when a sign-in replaced the grant while the retry was out', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const rotation = deferred<AuthTokens>()
    mocked(refresh)
      .mockRejectedValueOnce(refreshFailure('timeout'))
      .mockReturnValueOnce(rotation.promise)
    const signedIn = grantOn('w1', { revision: '-new' })
    mocked(signIn).mockResolvedValue(signedInResult(signedIn))
    const session = new CloudSession()

    await session.getAccessToken()
    await vi.advanceTimersByTimeAsync(2_000)
    expect(refresh).toHaveBeenCalledTimes(2)
    await session.login()
    rotation.resolve(grantOn('w1', { revision: '-late' }))
    await vi.advanceTimersByTimeAsync(0)

    expect(vaultOnDisk().grant).toEqual(signedIn)
    expect(eventsNamed(GRANT_REFRESH_RECOVERED_EVENT)).toEqual([])
  })

  it('reports a recovery whose rotation is kept in memory when the vault cannot be written', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(refresh).mockRejectedValueOnce(refreshFailure('timeout')).mockResolvedValueOnce(fresh)
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    const session = new CloudSession()

    await session.getAccessToken()
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
    await vi.advanceTimersByTimeAsync(2_000)

    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)
    expect(vaultOnDisk().grant).not.toEqual(fresh)
    expect(eventsNamed(GRANT_REFRESH_RECOVERED_EVENT)).toEqual([{ retries: 1 }])
  })

  it('sends one request and schedules no retry when the refresh works', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockResolvedValue(grantOn('w1', { revision: '-fresh' }))
    const session = new CloudSession()

    await session.getAccessToken()

    expect(refresh).toHaveBeenCalledOnce()
    expect(vi.getTimerCount()).toBe(0)
  })
})

describe('CloudSession refresh failure volume', () => {
  it('counts rotations it could not write in a row and starts again after one is written', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    const session = new CloudSession()
    const rotate = async (revision: string, written: boolean): Promise<void> => {
      mocked(refresh).mockResolvedValueOnce(grantOn('w1', { revision, expiresAt: PAST }))
      if (!written) {
        mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
      }
      await session.getAccessToken()
    }

    await rotate('-a', false)
    await rotate('-b', false)
    await rotate('-c', false)
    await rotate('-d', true)
    await rotate('-e', false)

    expect(refresh).toHaveBeenCalledTimes(5)
    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 2 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 }
    ])
  })

  it('starts the unwritten rotation count again once an ordinary write saves the rotation', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    const session = new CloudSession()
    const rotateUnwritten = async (revision: string): Promise<void> => {
      mocked(refresh).mockResolvedValueOnce(grantOn('w1', { revision, expiresAt: PAST }))
      mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
      await session.getAccessToken()
    }

    await rotateUnwritten('-a')
    await rotateUnwritten('-b')
    activateWorkspace('w1')
    expect((vaultOnDisk().grant as AuthTokens).refreshToken).toBe('refresh-w1-b')
    await rotateUnwritten('-c')

    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 2 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 }
    ])
  })

  it('keeps the unwritten rotation count when an ordinary write also fails', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const diskFull = (): never => {
      throw Object.assign(new Error('disk full'), { code: 'ENOSPC' })
    }
    const session = new CloudSession()
    const rotateUnwritten = async (revision: string): Promise<void> => {
      mocked(refresh).mockResolvedValueOnce(grantOn('w1', { revision, expiresAt: PAST }))
      mocked(storeFs.renameSync).mockImplementationOnce(diskFull).mockImplementationOnce(diskFull)
      await session.getAccessToken()
    }

    await rotateUnwritten('-a')
    await rotateUnwritten('-b')
    mocked(storeFs.renameSync).mockImplementationOnce(diskFull)
    activateWorkspace('w1')
    await rotateUnwritten('-c')
    await rotateUnwritten('-d')

    expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toEqual([
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 1 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 2 },
      { outcome: 'refreshed_unpersisted', reason: 'write_failed', failure_count: 4 }
    ])
  })

  it('reports a long run of the same failure at counts 1, 2, 4, 8 and 16', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshFailure('http', 400))
    const session = new CloudSession()

    for (let call = 0; call < 20; call += 1) await session.getAccessToken()

    expect(refresh).toHaveBeenCalledTimes(20)
    expect(
      eventsNamed(GRANT_REFRESH_FAILED_EVENT).map(
        (context) => (context as { failure_count: number }).failure_count
      )
    ).toEqual([1, 2, 4, 8, 16])
  })
})

describe('CloudSession workspace mint telemetry', () => {
  it.each<[string, MintReply, Record<string, unknown>]>([
    [
      'a refusal Cloud names',
      () => json(403, { code: 'insufficient_scope' }),
      { reason: 'http', http_status: 403, error_code: 'insufficient_scope' }
    ],
    [
      'a refusal this build does not know',
      () => json(403, { code: 'ws_3f9c2a71' }),
      { reason: 'http', http_status: 403, error_code: 'other' }
    ],
    ['an error with no code', () => json(500, {}), { reason: 'http', http_status: 500 }],
    [
      'no answer',
      () => {
        throw new TypeError('fetch failed')
      },
      { reason: 'network' }
    ]
  ])(
    'reports a switch that Desktop could not mint for after %s',
    async (_name, reply, reported) => {
      saveGrant(grantOn('w1'))
      mintReply = reply

      const switched = await new CloudSession().switchWorkspace('w2')

      expect(switched).toMatchObject({ workspaceId: 'w1', reached: false })
      expect(eventsNamed(WORKSPACE_TOKEN_MINT_FAILED_EVENT)).toEqual([reported])
    }
  )

  it.each<[string, () => string, string]>([
    ['another workspace', () => mintedJwt('w3'), 'workspace_mismatch'],
    ['another account', () => mintedJwt('w2', 'user-2'), 'subject_mismatch']
  ])(
    'reports a token Cloud minted for %s as a failed mint, once for the switches sharing it',
    async (_name, token, problem) => {
      saveGrant(grantOn('w1'))
      mintReply = () => json(200, { token: token(), expires_at: new Date(FUTURE).toISOString() })
      const session = new CloudSession()

      const switches = await Promise.all([
        session.switchWorkspace('w2'),
        session.switchWorkspace('w2')
      ])

      expect(switches[0]).toMatchObject({ workspaceId: 'w1', workspaceSwitchFailure: 'retryable' })
      expect(loadWorkspaceToken('w2')).toBeNull()
      expect(eventsNamed(WORKSPACE_TOKEN_MINT_FAILED_EVENT)).toEqual([
        { reason: 'unusable_token', problem }
      ])
    }
  )

  it('reports nothing for a switch Desktop minted for', async () => {
    saveGrant(grantOn('w1'))

    await new CloudSession().switchWorkspace('w2')

    expect(mintRequests).toHaveLength(1)
    expect(eventsNamed(WORKSPACE_TOKEN_MINT_FAILED_EVENT)).toEqual([])
  })
})

describe('CloudSession ends a grant Cloud refuses to refresh', () => {
  const NEARLY_EXPIRED = Date.now() + 30_000

  function signedOutSession(): { session: CloudSession; signedOut: ReturnType<typeof vi.fn> } {
    const session = new CloudSession()
    const signedOut = vi.fn()
    session.setSignedOutHandler(signedOut)
    return { session, signedOut }
  }

  it.each<[string, () => SignInFailure]>([
    ['invalid_grant', () => refreshRefused('invalid_grant')],
    ['invalid_client', () => refreshRefused('invalid_client')],
    ['invalid_grant with 401', () => refreshRefused('invalid_grant', 401)]
  ])(
    'a %s refusal clears the vault, signs out once and never resends the token',
    async (_name, failure) => {
      const grant = grantOn('w1', { expiresAt: NEARLY_EXPIRED })
      saveGrant(grant)
      mocked(refresh).mockRejectedValue(failure())
      const { session, signedOut } = signedOutSession()

      await expect(session.getGrantAccessToken()).resolves.toBeNull()
      await expect(session.getAccessToken()).resolves.toBeNull()
      await expect(session.getGrantAccessToken()).resolves.toBeNull()

      expect(refresh).toHaveBeenCalledExactlyOnceWith(grant.refreshToken)
      expect(session.isSignedIn()).toBe(false)
      expect(fs.existsSync(path.join(electronState.userData, 'comfy-cloud-auth.bin'))).toBe(false)
      expect(signedOut).toHaveBeenCalledOnce()
      expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
        { reason: 'refresh_refused', stored_session_removed: true }
      ])
      expect(eventsNamed(GRANT_REFRESH_FAILED_EVENT)).toHaveLength(1)
    }
  )

  it('never resends a refused refresh token when the vault file cannot be deleted, even after a restart', async () => {
    const vaultFile = path.join(electronState.userData, 'comfy-cloud-auth.bin')
    const realRmSync = mocked(storeFs.rmSync).getMockImplementation()!
    mocked(storeFs.rmSync).mockImplementation((target, options) => {
      if (target === vaultFile) throw Object.assign(new Error('locked'), { code: 'EBUSY' })
      realRmSync(target, options)
    })
    onTestFinished(() => {
      mocked(storeFs.rmSync).mockImplementation(realRmSync)
    })
    const grant = grantOn('w1', { expiresAt: NEARLY_EXPIRED })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshRefused())
    const { session } = signedOutSession()

    await expect(session.getGrantAccessToken()).resolves.toBeNull()
    await expect(session.getAccessToken()).resolves.toBeNull()

    expect(fs.existsSync(vaultFile)).toBe(true)
    expect(session.isSignedIn()).toBe(false)
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: false }
    ])

    resetSessionForTest()
    _resetForTest()
    const restarted = new CloudSession()

    expect(restarted.isSignedIn()).toBe(false)
    await expect(restarted.getGrantAccessToken()).resolves.toBeNull()
    await expect(restarted.getAccessToken()).resolves.toBeNull()
    expect(refresh).toHaveBeenCalledExactlyOnceWith(grant.refreshToken)
  })

  it('signs out once when concurrent callers share one refused refresh', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshRefused())
    const { session, signedOut } = signedOutSession()

    await expect(
      Promise.all([session.getAccessToken(), session.getGrantAccessToken()])
    ).resolves.toEqual([null, null])

    expect(refresh).toHaveBeenCalledOnce()
    expect(signedOut).toHaveBeenCalledOnce()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toHaveLength(1)
  })

  it.each<[string, () => SignInFailure]>([
    ['a timeout', () => refreshFailure('timeout')],
    ['a network error', () => refreshFailure('network')],
    ['a 500', () => refreshFailure('http', 500)],
    ['a 503', () => refreshFailure('http', 503)]
  ])('keeps the grant after %s', async (_name, failure) => {
    const grant = grantOn('w1', { expiresAt: NEARLY_EXPIRED })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(failure())
    const { session, signedOut } = signedOutSession()

    await expect(session.getGrantAccessToken()).resolves.toBe(grant.accessToken)

    expect(session.isSignedIn()).toBe(true)
    expect(vaultOnDisk().grant).toEqual(grant)
    expect(signedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('keeps a sign-in that completes while the refused refresh is out', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    let refuse: (reason: unknown) => void = () => {}
    mocked(refresh).mockReturnValue(
      new Promise<AuthTokens>((_resolve, reject) => {
        refuse = reject
      })
    )
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(signIn).mockResolvedValue(signedInResult(fresh))
    const { session, signedOut } = signedOutSession()

    const request = session.getAccessToken()
    await session.login()
    refuse(refreshRefused())

    await expect(request).resolves.toBeNull()
    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(session.isSignedIn()).toBe(true)
    expect(signedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('stops resending the refused token but keeps a sign-in that is still open', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    const refusal = deferred<void>()
    mocked(refresh).mockImplementation(async () => {
      await refusal.promise
      throw refreshRefused()
    })
    const signingIn = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(signingIn.promise)
    const fresh = grantOn('w1', { revision: '-fresh' })
    const { session, signedOut } = signedOutSession()

    const login = session.login()
    const request = session.getAccessToken()
    refusal.resolve()

    await expect(request).resolves.toBeNull()
    expect(vaultOnDisk().grant).toEqual({ accessToken: grant.accessToken, expiresAt: PAST })
    expect(session.isCurrentGrant(grant.accessToken)).toBe(false)
    await expect(session.getAccessToken()).resolves.toBe(grant.accessToken)
    expect(refresh).toHaveBeenCalledOnce()

    signingIn.resolve(signedInResult(fresh))
    await login

    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(session.isCurrentGrant(fresh.accessToken)).toBe(true)
    expect(signedOut).not.toHaveBeenCalled()
  })

  function pendingSignIn(): {
    resolve: (tokens: AuthTokens) => void
    reject: (error: unknown) => void
  } {
    const result: {
      resolve: (tokens: AuthTokens) => void
      reject: (error: unknown) => void
    } = { resolve: () => {}, reject: () => {} }
    mocked(signIn).mockImplementation(
      (options) =>
        new Promise((resolve, reject) => {
          options?.signal?.addEventListener('abort', () => reject(options.signal?.reason))
          result.resolve = (tokens) => resolve(signedInResult(tokens))
          result.reject = reject
        })
    )
    return result
  }

  async function refusedWhileSigningIn(): Promise<{
    session: CloudSession
    signedOut: ReturnType<typeof vi.fn>
    grant: AuthTokens
    login: Promise<AuthStatus>
    signingIn: ReturnType<typeof pendingSignIn>
  }> {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshRefused())
    const signingIn = pendingSignIn()
    const { session, signedOut } = signedOutSession()
    const login = session.login()
    await expect(session.getAccessToken()).resolves.toBeNull()
    return { session, signedOut, grant, login, signingIn }
  }

  it('keeps an open sign-in when a request with the dead token gets a 401', async () => {
    const { session, signedOut, grant, login, signingIn } = await refusedWhileSigningIn()
    const onSignedOut = vi.fn()
    let loginSettled = false
    void login.then(
      () => (loginSettled = true),
      () => (loginSettled = true)
    )

    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)
    await new Promise<void>((resolve) => setImmediate(resolve))

    expect(loginSettled).toBe(false)
    expect(session.isSignedIn()).toBe(true)
    expect(onSignedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])

    const fresh = grantOn('w1', { revision: '-fresh' })
    signingIn.resolve(fresh)
    await login

    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(session.isSignedIn()).toBe(true)
    expect(onSignedOut).not.toHaveBeenCalled()
    expect(signedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('withholds the dead token after its 401 while the sign-in is open, then serves the new grant', async () => {
    const { session, grant, login, signingIn } = await refusedWhileSigningIn()

    session.asTokenProvider(vi.fn()).onUnauthorized?.(grant.accessToken)

    await expect(session.getAccessToken()).resolves.toBeNull()
    await expect(session.getGrantAccessToken()).resolves.toBeNull()
    const fresh = grantOn('w1', { revision: '-fresh' })
    signingIn.resolve(fresh)
    await login
    await expect(session.getAccessToken()).resolves.toBe(fresh.accessToken)
    await expect(session.getGrantAccessToken()).resolves.toBe(fresh.accessToken)
  })

  it('withholds a fresh grant token that got a 401 while a sign-in is open', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const signingIn = pendingSignIn()
    const { session } = signedOutSession()
    const onSignedOut = vi.fn()
    const login = session.login()

    expect(session.isCurrentGrant(grant.accessToken)).toBe(true)
    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)
    expect(session.isCurrentGrant(grant.accessToken)).toBe(false)

    expect(session.isSignedIn()).toBe(true)
    await expect(session.getAccessToken()).resolves.toBeNull()
    await expect(session.getGrantAccessToken()).resolves.toBeNull()
    expect(refresh).not.toHaveBeenCalled()
    signingIn.reject(new SignInFailure('cancelled', 'cancelled'))
    await expect(login).rejects.toThrow('cancelled')
    expect(session.isSignedIn()).toBe(false)
    expect(onSignedOut).toHaveBeenCalledOnce()
  })

  it('signs out once an open sign-in fails after the dead token got a 401', async () => {
    const { session, signedOut, grant, login, signingIn } = await refusedWhileSigningIn()
    const onSignedOut = vi.fn()
    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)

    signingIn.reject(new SignInFailure('cancelled', 'cancelled'))
    await expect(login).rejects.toThrow('cancelled')

    expect(session.isSignedIn()).toBe(false)
    expect(onSignedOut).toHaveBeenCalledOnce()
    expect(signedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'grant_rejected', stored_session_removed: true }
    ])
  })

  it('signs out once an open sign-in fails after its refresh was refused', async () => {
    const { session, signedOut, login, signingIn } = await refusedWhileSigningIn()

    signingIn.reject(new SignInFailure('cancelled', 'cancelled'))
    await expect(login).rejects.toThrow('cancelled')

    expect(session.isSignedIn()).toBe(false)
    expect(signedOut).toHaveBeenCalledOnce()
    expect(refresh).toHaveBeenCalledOnce()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: true }
    ])
  })

  it('drops the refused token at once when a sign-in starts while the refresh is out', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    const refusal = deferred<void>()
    mocked(refresh).mockImplementation(async () => {
      await refusal.promise
      throw refreshRefused()
    })
    pendingSignIn()
    const { session, signedOut } = signedOutSession()

    const request = session.getAccessToken()
    void session.login().catch(() => {})
    refusal.resolve()
    await expect(request).resolves.toBeNull()

    expect(vaultOnDisk().grant).toEqual({ accessToken: grant.accessToken, expiresAt: PAST })
    await session.getAccessToken()
    await session.getGrantAccessToken()
    expect(refresh).toHaveBeenCalledOnce()
    expect(signedOut).not.toHaveBeenCalled()
  })

  it('serves a grant that a sign-in stored while the refused refresh was out', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    const refusal = deferred<void>()
    mocked(refresh).mockImplementation(async () => {
      await refusal.promise
      throw refreshRefused()
    })
    const fresh = grantOn('w1', { revision: '-fresh' })
    mocked(signIn).mockResolvedValue(signedInResult(fresh))
    const { session } = signedOutSession()

    const request = session.getGrantAccessToken()
    await session.login()
    refusal.resolve()

    await expect(request).resolves.toBe(fresh.accessToken)
  })

  it('keeps a chosen workspace switch open when its refresh is refused, then keeps its new grant', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshRefused())
    const signingIn = pendingSignIn()
    const { session, signedOut } = signedOutSession()

    const switched = session.switchWorkspace('w1', 'chosen')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())

    expect(session.isSignedIn()).toBe(true)
    expect(vaultOnDisk().grant).toEqual({ accessToken: grant.accessToken, expiresAt: PAST })
    const fresh = grantOn('w1', { revision: '-fresh' })
    signingIn.resolve(fresh)

    await expect(switched).resolves.toMatchObject({ reached: true })
    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(refresh).toHaveBeenCalledOnce()
    expect(signedOut).not.toHaveBeenCalled()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('signs out once a chosen workspace switch ends without a new grant after its refresh is refused', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshRefused())
    const signingIn = pendingSignIn()
    const { session, signedOut } = signedOutSession()

    const switched = session.switchWorkspace('w1', 'chosen')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    expect(signedOut).not.toHaveBeenCalled()
    signingIn.reject(new SignInFailure('cancelled', 'cancelled'))

    await expect(switched).resolves.toMatchObject({ signedIn: false, reached: false })
    expect(session.isSignedIn()).toBe(false)
    expect(signedOut).toHaveBeenCalledOnce()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: true }
    ])
  })

  it('signs out once a restored workspace switch ends after its refresh is refused', async () => {
    saveGrant(grantOn('w1', { expiresAt: PAST }))
    mocked(refresh).mockRejectedValue(refreshRefused())
    const { session, signedOut } = signedOutSession()

    await expect(session.switchWorkspace('w1', 'restored')).resolves.toMatchObject({
      signedIn: false,
      reached: false
    })

    expect(signIn).not.toHaveBeenCalled()
    expect(refresh).toHaveBeenCalledOnce()
    expect(session.isSignedIn()).toBe(false)
    expect(signedOut).toHaveBeenCalledOnce()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: true }
    ])
  })
})

describe('CloudSession token provider', () => {
  it('logs out when the grant token is rejected', () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const session = new CloudSession()
    const onSignedOut = vi.fn()

    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)

    expect(session.isSignedIn()).toBe(false)
    expect(onSignedOut).toHaveBeenCalledOnce()
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'grant_rejected', stored_session_removed: true }
    ])
    expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([])
  })

  it.each([
    ['a network error', () => refreshFailure('network')],
    ['a 503', () => refreshFailure('http', 503)]
  ])(
    'stays signed in when a rejected grant token had expired and the refresh fails with %s',
    async (_name, failure) => {
      const grant = grantOn('w1', { expiresAt: PAST })
      saveGrant(grant)
      mocked(refresh).mockRejectedValue(failure())
      const session = new CloudSession()
      const onSignedOut = vi.fn()

      session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)
      await vi.waitFor(() => expect(refresh).toHaveBeenCalledOnce())
      await new Promise<void>((resolve) => setImmediate(resolve))

      expect(session.isSignedIn()).toBe(true)
      expect(onSignedOut).not.toHaveBeenCalled()
      expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([{ refresh: 'unavailable' }])
      expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
    }
  )

  it('signs out once Cloud refuses to refresh a rejected grant token that had expired', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshRefused())
    const session = new CloudSession()
    const onSignedOut = vi.fn()
    session.setSignedOutHandler(onSignedOut)

    session.asTokenProvider(vi.fn()).onUnauthorized?.(grant.accessToken)

    await vi.waitFor(() => expect(onSignedOut).toHaveBeenCalledOnce())
    expect(refresh).toHaveBeenCalledOnce()
    expect(session.isSignedIn()).toBe(false)
    expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([{ refresh: 'ended' }])
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: true }
    ])
  })

  it('reports each rejected request and signs out once when two share one refused refresh', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    mocked(refresh).mockRejectedValue(refreshRefused())
    const session = new CloudSession()
    const onSignedOut = vi.fn()
    session.setSignedOutHandler(onSignedOut)
    const provider = session.asTokenProvider(vi.fn())

    provider.onUnauthorized?.(grant.accessToken)
    provider.onUnauthorized?.(grant.accessToken)

    await vi.waitFor(() => expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toHaveLength(2))
    expect(refresh).toHaveBeenCalledOnce()
    expect(onSignedOut).toHaveBeenCalledOnce()
    expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([
      { refresh: 'ended' },
      { refresh: 'ended' }
    ])
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([
      { reason: 'refresh_refused', stored_session_removed: true }
    ])
  })

  it('leaves a newer sign-in alone when the refusal for a rejected expired grant lands late', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    saveGrant(grant)
    let refuse: (reason: unknown) => void = () => {}
    mocked(refresh).mockReturnValue(
      new Promise<AuthTokens>((_resolve, reject) => {
        refuse = reject
      })
    )
    const signingIn = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(signingIn.promise)
    const fresh = grantOn('w1', { revision: '-fresh' })
    const session = new CloudSession()
    const onSignedOut = vi.fn()
    session.setSignedOutHandler(onSignedOut)

    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)
    const login = session.login()
    refuse(refreshRefused())
    await new Promise<void>((resolve) => setImmediate(resolve))
    signingIn.resolve(signedInResult(fresh))
    await login

    expect(onSignedOut).not.toHaveBeenCalled()
    expect(vaultOnDisk().grant).toEqual(fresh)
    expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([{ refresh: 'ended' }])
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('keeps the refreshed grant when a rejected grant token had only expired', async () => {
    const grant = grantOn('w1', { expiresAt: PAST })
    const rotated = grantOn('w1', { revision: 'rotated' })
    saveGrant(grant)
    mocked(refresh).mockResolvedValue(rotated)
    const session = new CloudSession()
    const onSignedOut = vi.fn()

    session.asTokenProvider(onSignedOut).onUnauthorized?.(grant.accessToken)

    await vi.waitFor(() => expect(vaultOnDisk().grant).toEqual(rotated))
    expect(session.isSignedIn()).toBe(true)
    expect(onSignedOut).not.toHaveBeenCalled()
    await vi.waitFor(() =>
      expect(eventsNamed(EXPIRED_GRANT_REJECTED_EVENT)).toEqual([{ refresh: 'refreshed' }])
    )
    expect(eventsNamed(SIGNED_OUT_EVENT)).toEqual([])
  })

  it('drops only a rejected minted token, stays signed in, and re-mints with no browser', async () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    await session.switchWorkspace('w2')
    const onSignedOut = vi.fn()
    const provider = session.asTokenProvider(onSignedOut)

    provider.onUnauthorized?.(mintedJwt('w2'))

    expect(onSignedOut).not.toHaveBeenCalled()
    expect(session.status()).toMatchObject({ signedIn: true, workspaceId: 'w2' })
    await expect(provider.getAccessToken()).resolves.toBe(mintedJwt('w2'))
    expect(mintRequests).toHaveLength(2)
    expect(signIn).not.toHaveBeenCalled()
  })

  it('ignores a rejected token it no longer holds', () => {
    saveGrant(grantOn('w1'))
    const session = new CloudSession()
    const onSignedOut = vi.fn()

    session.asTokenProvider(onSignedOut).onUnauthorized?.('older-token')

    expect(session.isSignedIn()).toBe(true)
    expect(onSignedOut).not.toHaveBeenCalled()
  })
})

describe('CloudSession logout revokes this device on Cloud (T-V8, T-V18)', () => {
  function pendingRevocations(): string[] {
    _resetForTest()
    return loadPendingRevocations()
      .pending.map((entry) => entry.refreshToken)
      .sort()
  }

  it('signs out at once and queues the grant before Cloud answers', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const answer = deferred<Response>()
    revokeReply = () => answer.promise
    const session = new CloudSession()

    session.logout()

    expect(session.isSignedIn()).toBe(false)
    expect(revokedTokens).toEqual([grant.refreshToken])
    expect(pendingRevocations()).toEqual([grant.refreshToken])
    answer.resolve(new Response(null, { status: 200 }))
    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
  })

  it('forgets the queued grant once Cloud confirms', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const session = new CloudSession()

    session.logout()

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect(revokedTokens).toEqual([grant.refreshToken])
  })

  it('revokes the grant after the app comes back online', async () => {
    vi.useFakeTimers()
    const grant = grantOn('w1')
    saveGrant(grant)
    revokeReply = () => Promise.reject(new TypeError('fetch failed'))
    const session = new CloudSession()

    session.logout()
    await vi.advanceTimersByTimeAsync(0)
    expect(pendingRevocations()).toEqual([grant.refreshToken])

    revokeReply = () => new Response(null, { status: 200 })
    await vi.advanceTimersByTimeAsync(5_000)

    expect(revokedTokens).toEqual([grant.refreshToken, grant.refreshToken])
    expect(pendingRevocations()).toEqual([])
  })

  it('revokes, after a relaunch, a grant whose sign-out never reached Cloud', async () => {
    vi.useFakeTimers()
    const grant = grantOn('w1')
    saveGrant(grant)
    revokeReply = () => Promise.reject(new TypeError('fetch failed'))
    new CloudSession().logout()
    await vi.waitFor(() => expect(revokedTokens).toHaveLength(1))

    _resetForTest()
    revokeReply = () => new Response(null, { status: 200 })
    new CloudSession().resumeRevocations()

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect(revokedTokens).toEqual([grant.refreshToken, grant.refreshToken])
  })

  it('revokes only the signed-out grant, never minted tokens or a later grant', async () => {
    const first = grantOn('w1')
    saveGrant(first)
    saveWorkspaceToken('w2', { accessToken: mintedJwt('w2'), expiresAt: FUTURE })
    const answer = deferred<Response>()
    revokeReply = () => answer.promise
    const session = new CloudSession()

    session.logout()
    saveGrant(grantOn('w1', { revision: '-next' }))
    session.resumeRevocations()
    await session.switchWorkspace('w2')
    answer.resolve(new Response(null, { status: 200 }))
    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    session.resumeRevocations()

    expect(revokedTokens).toEqual([first.refreshToken])
    expect(session.isSignedIn()).toBe(true)
  })

  it('also revokes a rotation that lands after logout', async () => {
    const stale = grantOn('w1', { expiresAt: PAST })
    const rotated = grantOn('w1', { revision: '-fresh' })
    saveGrant(stale)
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()

    const request = session.getAccessToken()
    session.logout()
    rotation.resolve(rotated)
    await request

    await vi.waitFor(() =>
      expect(revokedTokens).toEqual([stale.refreshToken, rotated.refreshToken])
    )
    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
  })

  it('sends the grant only to the Cloud that issued it', async () => {
    saveGrant(grantOn('w1'))
    const vaultPath = path.join(electronState.userData, 'comfy-cloud-auth.bin')
    fs.writeFileSync(
      vaultPath,
      safeStorage.encryptString(JSON.stringify({ ...vaultOnDisk(), issuer: 'https://other.test' }))
    )
    _resetForTest()

    new CloudSession().logout()

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect(revokeUrls).toEqual(['https://other.test/oauth/revoke'])
    expect(revokedTokens).toEqual(['refresh-w1'])
  })

  it('revokes a grant another account replaced, its late rotation, and the signed-out grant', async () => {
    const first = grantOn('w1', { expiresAt: PAST })
    saveGrant(first)
    const rotation = deferred<AuthTokens>()
    mocked(refresh).mockReturnValue(rotation.promise)
    const session = new CloudSession()
    const request = session.getAccessToken()

    const second = grantOn('w2', { subject: 'user-2' })
    browserSignInReturnsOnce(signedInResult(second))
    await session.login()
    session.logout()
    const rotated = grantOn('w1', { revision: '-fresh' })
    rotation.resolve(rotated)
    await request

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect([...revokedTokens].sort()).toEqual(
      [first.refreshToken, rotated.refreshToken, second.refreshToken].sort()
    )
  })

  it.each<[string, AuthTokens]>([
    ['the same account', grantOn('w1', { revision: '-again' })],
    ['another account', grantOn('w2', { subject: 'user-2' })]
  ])('revokes the grant a new sign-in as %s replaces', async (_name, next) => {
    const replaced = grantOn('w1')
    saveGrant(replaced)
    browserSignInReturns(signedInResult(next))

    await new CloudSession().login()

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect(revokedTokens).toEqual([replaced.refreshToken])
  })

  it.each<[string, () => void]>([
    ['the server kill switch', () => (mintReply = mintDisabled)],
    ['the Desktop ops flag', killMintSwitch],
    ['an SSO policy', () => (mintReply = () => json(403, { code: 'sso_required' }))]
  ])('revokes the grant a switch replaces with a sign-in for %s', async (_name, arrange) => {
    const replaced = grantOn('w1')
    saveGrant(replaced)
    arrange()
    browserSignInReturns(signedInResult(grantOn('w2', { revision: '-consented' })))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    await vi.waitFor(() => expect(pendingRevocations()).toEqual([]))
    expect(revokedTokens).toEqual([replaced.refreshToken])
  })

  it('keeps the replaced grant when the new one could not be saved, since a relaunch reads it back', async () => {
    const replaced = grantOn('w1')
    saveGrant(replaced)
    const replacement = grantOn('w1', { revision: '-again' })
    browserSignInReturns(signedInResult(replacement))
    const encrypt = mocked(safeStorage.encryptString).getMockImplementation()
    onTestFinished(() => {
      mocked(safeStorage.encryptString).mockImplementation(encrypt!)
    })
    mocked(safeStorage.encryptString).mockImplementation(() => {
      throw new Error('disk full')
    })

    const session = new CloudSession()
    const generation = session.currentGrantGeneration()
    await session.login()

    expect(await session.getGrantAccessToken()).toBe(replacement.accessToken)
    expect(session.currentGrantGeneration()).toBeGreaterThan(generation)

    expect(pendingRevocations()).toEqual([])
    expect(revokedTokens).toEqual([])
    expect(vaultOnDisk().grant).toEqual(replaced)
  })

  it('revokes the grant a new sign-in replaces even when a stale refusal could not be lifted', async () => {
    const vaultFile = path.join(electronState.userData, 'comfy-cloud-auth.bin')
    const refusalFile = path.join(electronState.userData, 'comfy-cloud-auth.refused')
    const realRmSync = mocked(storeFs.rmSync).getMockImplementation()!
    const realRenameSync = mocked(storeFs.renameSync).getMockImplementation()!
    onTestFinished(() => {
      mocked(storeFs.rmSync).mockImplementation(realRmSync)
      mocked(storeFs.renameSync).mockImplementation(realRenameSync)
    })
    saveGrant(grantOn('w1'))
    mocked(storeFs.rmSync).mockImplementation((target, options) => {
      if (target === vaultFile || target === refusalFile) {
        throw Object.assign(new Error('locked'), { code: 'EBUSY' })
      }
      realRmSync(target, options)
    })
    expect(clearTokens()).toBe(false)
    mocked(storeFs.renameSync).mockImplementation((from, to) => {
      if (to === refusalFile) throw Object.assign(new Error('denied'), { code: 'EACCES' })
      realRenameSync(from, to)
    })

    const first = grantOn('w1', { revision: '-first' })
    browserSignInReturns(signedInResult(first))
    const session = new CloudSession()
    await session.login()
    const second = grantOn('w1', { revision: '-second' })
    browserSignInReturns(signedInResult(second))
    await session.login()

    expect(vaultOnDisk().grant).toEqual(second)
    await vi.waitFor(() => expect(revokedTokens).toEqual([first.refreshToken]))
  })

  it('revokes nothing for a grant Cloud reported ended when a sign-in replaces it', async () => {
    saveGrant(grantOn('w1'))
    mintReply = () => json(401, { code: 'oauth_grant_ended' })
    browserSignInReturns(signedInResult(grantOn('w2', { revision: '-consented' })))

    await expect(new CloudSession().switchWorkspace('w2')).resolves.toMatchObject({
      workspaceId: 'w2'
    })

    expect(pendingRevocations()).toEqual([])
    expect(revokedTokens).toEqual([])
  })

  it('revokes a grant from an older build at the configured Cloud', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const vaultPath = path.join(electronState.userData, 'comfy-cloud-auth.bin')
    const { issuer: _issuer, clientId: _clientId, ...older } = vaultOnDisk()
    fs.writeFileSync(vaultPath, safeStorage.encryptString(JSON.stringify(older)))
    _resetForTest()

    new CloudSession().logout()

    await vi.waitFor(() => expect(revokedTokens).toEqual([grant.refreshToken]))
  })

  it('revokes a sign-in that finishes after logout', async () => {
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()
    const late = grantOn('w1', { revision: '-late' })

    const login = session.login()
    session.logout()
    pending.resolve(signedInResult(late))
    await login

    await vi.waitFor(() => expect(revokedTokens).toEqual([late.refreshToken]))
    expect(session.isSignedIn()).toBe(false)
  })

  it('never revokes the stored grant when a superseded sign-in returns it', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()

    const login = session.login()
    await session.switchWorkspace('w1')
    pending.resolve(signedInResult(grant))
    await login
    session.resumeRevocations()

    expect(revokedTokens).toEqual([])
    expect(vaultOnDisk().grant).toEqual(grant)
  })

  it('revokes a switch consent that finishes after logout', async () => {
    const grant = grantOn('w1')
    saveGrant(grant)
    mintReply = () => json(403, { code: 'sso_required' })
    const pending = deferred<Awaited<ReturnType<typeof signIn>>>()
    mocked(signIn).mockReturnValue(pending.promise)
    const session = new CloudSession()
    const late = grantOn('w2', { revision: '-late' })

    const switching = session.switchWorkspace('w2')
    await vi.waitFor(() => expect(signIn).toHaveBeenCalledOnce())
    session.logout()
    pending.resolve(signedInResult(late))
    await switching

    await vi.waitFor(() => expect(revokedTokens).toEqual([grant.refreshToken, late.refreshToken]))
  })

  it('revokes nothing when no one is signed in', () => {
    new CloudSession().logout()

    expect(revokedTokens).toEqual([])
    expect(pendingRevocations()).toEqual([])
  })
})
