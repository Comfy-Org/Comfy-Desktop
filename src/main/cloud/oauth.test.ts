import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: { isPackaged: false, getVersion: () => '1.3.7-rc.2' },
  shell: { openExternal: vi.fn(async () => {}) }
}))
vi.mock('./loopback', async (importOriginal) => {
  const actual = await importOriginal<typeof LoopbackModule>()
  return { ...actual, startLoopbackListener: vi.fn(actual.startLoopbackListener) }
})

import { get } from 'node:http'
import { app, shell } from 'electron'
import { startLoopbackListener } from './loopback'
import { SignInFailure } from './signInFailure'
import type * as LoopbackModule from './loopback'
import { getShellOpenExternalCalls, resetShellOpenExternalCalls } from '../lib/e2eOverrides'
import { openAuthorizePage, refresh, revoke, signIn } from './oauth'

function sentUserAgents(): Array<string | undefined> {
  const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>
  return fetchMock.mock.calls.map(
    ([, init]) => ((init as RequestInit).headers as Record<string, string>)['User-Agent']
  )
}

function stub(status: number, body: unknown): void {
  vi.stubGlobal(
    'fetch',
    vi.fn(
      async () =>
        new Response(JSON.stringify(body), {
          status,
          headers: { 'content-type': 'application/json' }
        })
    )
  )
}

describe('oauth.refresh', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('sends a form-encoded refresh_token grant with client_id and resource', async () => {
    stub(200, { access_token: 'a2', expires_in: 3600 })
    await refresh('the-refresh', {
      tokenUrl: 'https://c/oauth/token',
      clientId: 'cid',
      resource: 'https://c/api'
    })

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>
    expect(fetchMock).toHaveBeenCalledTimes(1)
    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe('https://c/oauth/token')
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>)['Content-Type']).toBe(
      'application/x-www-form-urlencoded'
    )
    const body = new URLSearchParams(init.body as string)
    expect(body.get('grant_type')).toBe('refresh_token')
    expect(body.get('refresh_token')).toBe('the-refresh')
    expect(body.get('client_id')).toBe('cid')
    expect(body.get('resource')).toBe('https://c/api')
  })

  it('names Desktop and its version in the User-Agent of the refresh request', async () => {
    stub(200, { access_token: 'a2', expires_in: 3600 })
    await refresh('the-refresh', { tokenUrl: 'https://c/oauth/token' })

    expect(sentUserAgents()).toEqual(['ComfyUI-Desktop/1.3.7-rc.2'])
  })

  it('keeps the prior refresh token when the server omits one', async () => {
    stub(200, { access_token: 'a2', expires_in: 3600 })
    const t = await refresh('old-refresh', { tokenUrl: 'https://c/oauth/token' })
    expect(t.accessToken).toBe('a2')
    expect(t.refreshToken).toBe('old-refresh')
    expect(t.expiresAt).toBeGreaterThan(Date.now())
  })

  it('adopts a rotated refresh token when the server returns one', async () => {
    stub(200, { access_token: 'a2', refresh_token: 'new', expires_in: 3600 })
    expect((await refresh('old', { tokenUrl: 'https://c/oauth/token' })).refreshToken).toBe('new')
  })

  it.each<[string, number, unknown, string | undefined]>([
    ['invalid_grant', 400, { error: 'invalid_grant', error_description: 'x' }, 'invalid_grant'],
    ['invalid_client', 400, { error: 'invalid_client' }, 'invalid_client'],
    ['a body with no error', 400, { message: 'nope' }, undefined],
    ['a non-string error', 400, { error: 7 }, undefined],
    ['a non-object body', 401, 'nope', undefined]
  ])('keeps the OAuth error code from %s', async (_name, status, body, oauthError) => {
    stub(status, body)

    await expect(refresh('r', { tokenUrl: 'https://c/oauth/token' })).rejects.toMatchObject({
      name: 'SignInFailure',
      httpStatus: status,
      oauthError
    })
  })

  it('rejects a response missing access_token', async () => {
    stub(200, { expires_in: 3600 })
    await expect(refresh('r', { tokenUrl: 'https://c/oauth/token' })).rejects.toThrow(
      /access_token/
    )
  })

  it('reports a 200 whose body drops mid-read as a network failure', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        const body = new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new TextEncoder().encode('{"access_token":'))
            controller.error(new TypeError('terminated'))
          }
        })
        return new Response(body, { status: 200 })
      })
    )

    await expect(refresh('r', { tokenUrl: 'https://c/oauth/token' })).rejects.toMatchObject({
      name: 'SignInFailure',
      reason: 'network',
      httpStatus: undefined
    })
  })

  it('reports a 200 whose body is not JSON as a server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('<html>', { status: 200 }))
    )

    await expect(refresh('r', { tokenUrl: 'https://c/oauth/token' })).rejects.toMatchObject({
      name: 'SignInFailure',
      reason: 'server_error',
      httpStatus: undefined
    })
  })

  it('reports a token request that outlives its timeout as a timeout', async () => {
    vi.useFakeTimers()
    try {
      vi.stubGlobal(
        'fetch',
        vi.fn(
          (_url: string, init: RequestInit) =>
            new Promise<Response>((_resolve, reject) => {
              init.signal?.addEventListener('abort', () =>
                reject(new DOMException('aborted', 'AbortError'))
              )
            })
        )
      )
      const refreshed = refresh('r', { tokenUrl: 'https://c/oauth/token' })
      const settled = expect(refreshed).rejects.toMatchObject({
        name: 'SignInFailure',
        reason: 'timeout'
      })

      await vi.advanceTimersByTimeAsync(15_000)

      await settled
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects a response with a non-numeric expires_in', async () => {
    stub(200, { access_token: 'a', expires_in: 'soon' })
    await expect(refresh('r', { tokenUrl: 'https://c/oauth/token' })).rejects.toThrow(/expires_in/)
  })
})

describe('oauth.signIn', () => {
  afterEach(() => vi.unstubAllGlobals())

  const opts = {
    authorizeUrl: 'https://c/oauth/authorize',
    tokenUrl: 'https://c/oauth/token',
    clientId: 'cid',
    scope: 'openid',
    resource: 'https://c/api'
  }

  it('records the authorize page instead of opening a browser in an E2E run', async () => {
    vi.stubEnv('E2E', '1')
    resetShellOpenExternalCalls()
    vi.mocked(shell.openExternal).mockClear()

    await openAuthorizePage('https://cloud.test/authorize')

    expect(getShellOpenExternalCalls()).toEqual(['https://cloud.test/authorize'])
    expect(shell.openExternal).not.toHaveBeenCalled()
    vi.unstubAllEnvs()
  })

  it('opens the system browser in a packaged app even with E2E set', async () => {
    vi.stubEnv('E2E', '1')
    resetShellOpenExternalCalls()
    vi.mocked(shell.openExternal).mockClear()
    Object.defineProperty(app, 'isPackaged', { value: true, configurable: true })

    await openAuthorizePage('https://cloud.test/authorize')

    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://cloud.test/authorize')
    expect(getShellOpenExternalCalls()).toEqual([])
    Object.defineProperty(app, 'isPackaged', { value: false, configurable: true })
    vi.unstubAllEnvs()
  })

  it('opens the system browser outside an E2E run', async () => {
    vi.stubEnv('E2E', '')
    vi.mocked(shell.openExternal).mockClear()

    await openAuthorizePage('https://cloud.test/authorize')

    expect(shell.openExternal).toHaveBeenCalledExactlyOnceWith('https://cloud.test/authorize')
    vi.unstubAllEnvs()
  })

  it('announces no authorize URL and opens no browser when the listener cannot start', async () => {
    vi.mocked(startLoopbackListener).mockRejectedValueOnce(new Error('address in use'))
    vi.mocked(shell.openExternal).mockClear()
    const onAuthorizeUrl = vi.fn()

    await expect(signIn({ onAuthorizeUrl })).rejects.toThrow('address in use')

    expect(onAuthorizeUrl).not.toHaveBeenCalled()
    expect(shell.openExternal).not.toHaveBeenCalled()
  })

  it('completes the flow when the browser opens and calls back', async () => {
    stub(200, { access_token: 'tok', refresh_token: 'r1', expires_in: 3600 })
    vi.mocked(shell.openExternal).mockImplementation(async (authorizeUrl: string) => {
      const u = new URL(authorizeUrl)
      const redirect = u.searchParams.get('redirect_uri')
      const state = u.searchParams.get('state')
      get(`${redirect}?code=abc&state=${state}`, (res) => res.resume())
    })
    const { tokens, status } = await signIn({ ...opts, timeoutMs: 5000 })
    expect(tokens.accessToken).toBe('tok')
    expect(tokens.refreshToken).toBe('r1')
    expect(status.signedIn).toBe(true)
  })

  it('names Desktop and its version in the User-Agent of the code exchange', async () => {
    stub(200, { access_token: 'tok', refresh_token: 'r1', expires_in: 3600 })
    vi.mocked(shell.openExternal).mockImplementation(async (authorizeUrl: string) => {
      const u = new URL(authorizeUrl)
      get(
        `${u.searchParams.get('redirect_uri')}?code=abc&state=${u.searchParams.get('state')}`,
        (res) => res.resume()
      )
    })

    await signIn({ ...opts, timeoutMs: 5000 })

    const fetchMock = globalThis.fetch as ReturnType<typeof vi.fn>
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(new URLSearchParams(init.body as string).get('grant_type')).toBe('authorization_code')
    expect(sentUserAgents()).toEqual(['ComfyUI-Desktop/1.3.7-rc.2'])
  })

  it('ends the browser wait with the reason the app gave when it restarts the sign-in', async () => {
    const abort = new AbortController()
    vi.mocked(shell.openExternal).mockImplementation(async () =>
      abort.abort(new SignInFailure('Sign-in restarted from Comfy Desktop', 'restarted'))
    )

    await expect(signIn({ ...opts, timeoutMs: 5000, signal: abort.signal })).rejects.toMatchObject({
      name: 'SignInFailure',
      reason: 'restarted'
    })
  })

  it('asks for the partner-node, workspace mint and billing write scopes by default', async () => {
    stub(200, { access_token: 'tok', refresh_token: 'r1', expires_in: 3600 })
    let requested: string[] = []
    vi.mocked(shell.openExternal).mockImplementation(async (authorizeUrl: string) => {
      const u = new URL(authorizeUrl)
      requested = (u.searchParams.get('scope') ?? '').split(' ')
      get(
        `${u.searchParams.get('redirect_uri')}?code=abc&state=${u.searchParams.get('state')}`,
        (res) => res.resume()
      )
    })
    const { scope: _scope, ...defaults } = opts

    await signIn({ ...defaults, timeoutMs: 5000 })

    expect(requested).toEqual(
      expect.arrayContaining([
        'comfy-cloud:user:read',
        'comfy-cloud:jobs:write',
        'comfy-cloud:workspace-token:mint',
        'comfy-cloud:billing:write'
      ])
    )
  })

  it('rejects on the callback timeout even when openExternal never settles', async () => {
    stub(200, {})
    vi.mocked(shell.openExternal).mockImplementation(() => new Promise<void>(() => {}))
    await expect(signIn({ ...opts, timeoutMs: 250 })).rejects.toThrow(/timed out/)
  })

  it('waits for the browser sign-in as long as the OAuth request lives', async () => {
    stub(200, {})
    vi.mocked(shell.openExternal).mockImplementation(() => new Promise<void>(() => {}))
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      let settled = false
      const signingIn = signIn(opts).finally(() => {
        settled = true
      })
      signingIn.catch(() => {})
      for (let i = 0; i < 50 && vi.getTimerCount() === 0; i++) {
        await new Promise((resolve) => setImmediate(resolve))
      }

      await vi.advanceTimersByTimeAsync(9 * 60_000)
      expect(settled).toBe(false)

      await vi.advanceTimersByTimeAsync(60_000)
      await expect(signingIn).rejects.toThrow(/timed out/)
    } finally {
      vi.useRealTimers()
    }
  })

  it('fails fast when the browser cannot be opened, without waiting for the timeout', async () => {
    stub(200, {})
    vi.mocked(shell.openExternal).mockRejectedValue(new Error('no browser handler'))
    await expect(signIn({ ...opts, timeoutMs: 600_000 })).rejects.toMatchObject({
      message: 'no browser handler',
      reason: 'browser_unavailable'
    })
  })

  it.for<{ name: string; respond: () => Promise<Response>; failure: Record<string, unknown> }>([
    {
      name: 'a refused token exchange',
      respond: async () => new Response('down', { status: 503 }),
      failure: { reason: 'server_error', httpStatus: 503 }
    },
    {
      name: 'a token response without an access token',
      respond: async () => Response.json({ expires_in: 3600 }),
      failure: { reason: 'server_error', httpStatus: undefined }
    },
    {
      name: 'a token response that is not JSON',
      respond: async () => new Response('<html>', { status: 200 }),
      failure: { reason: 'server_error', httpStatus: undefined }
    },
    {
      name: 'a null token response',
      respond: async () => Response.json(null),
      failure: { reason: 'server_error', httpStatus: undefined }
    },
    {
      name: 'an unreachable token endpoint',
      respond: async () => {
        throw new TypeError('fetch failed')
      },
      failure: { reason: 'network', httpStatus: undefined }
    }
  ])('reports $name with a reason code', async ({ respond, failure }) => {
    vi.stubGlobal('fetch', vi.fn(respond))
    vi.mocked(shell.openExternal).mockImplementation(async (authorizeUrl: string) => {
      const u = new URL(authorizeUrl)
      get(
        `${u.searchParams.get('redirect_uri')}?code=abc&state=${u.searchParams.get('state')}`,
        (res) => res.resume()
      )
    })
    await expect(signIn({ ...opts, timeoutMs: 5000 })).rejects.toMatchObject({
      name: 'SignInFailure',
      ...failure
    })
  })
})

describe('oauth.revoke', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('names Desktop and its version in the User-Agent of the revoke request', async () => {
    stub(200, {})

    await expect(revoke('r', 'cid', 'https://c/oauth/revoke')).resolves.toBe('revoked')

    expect(sentUserAgents()).toEqual(['ComfyUI-Desktop/1.3.7-rc.2'])
  })
})
