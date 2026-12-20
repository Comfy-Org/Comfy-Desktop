import { afterEach, describe, expect, it, vi } from 'vitest'

const PREVIEW = 'https://fe-pr-25330.testenvs.comfy.org'
const openExternalUrl = vi.hoisted(() => vi.fn().mockResolvedValue(undefined))
const startLoopbackListener = vi.hoisted(() =>
  vi.fn().mockResolvedValue({
    redirectUri: 'http://127.0.0.1:1234/callback',
    waitForCode: async () => ({ code: 'test-code' }),
    close: () => {}
  })
)
vi.mock('electron', () => ({ app: { getVersion: () => '1.3.7' } }))
vi.mock('../lib/openExternal', () => ({ openExternalUrl }))
vi.mock('./loopback', () => ({ startLoopbackListener }))

afterEach(() => {
  vi.restoreAllMocks()
  vi.clearAllMocks()
  vi.unstubAllGlobals()
  vi.resetModules()
})

describe('staging preview OAuth', () => {
  const metadata = {
    issuer: PREVIEW,
    authorization_endpoint: `${PREVIEW}/oauth/authorize`,
    token_endpoint: `${PREVIEW}/oauth/token`
  }

  it('verifies discovery before opening the configured preview authorization page', async () => {
    vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', PREVIEW)
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(Response.json(metadata))
      .mockResolvedValueOnce(Response.json({ access_token: 'test-token', expires_in: 3600 }))
    vi.stubGlobal('fetch', fetchMock)
    const { signIn } = await import('./oauth')

    await expect(signIn()).resolves.toMatchObject({ tokens: { accessToken: 'test-token' } })
    expect(fetchMock).toHaveBeenNthCalledWith(
      1,
      `${PREVIEW}/.well-known/oauth-authorization-server`,
      expect.objectContaining({ redirect: 'error' })
    )
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      metadata.token_endpoint,
      expect.objectContaining({ redirect: 'error' })
    )
    expect(openExternalUrl.mock.invocationCallOrder[0] ?? -1).toBeGreaterThan(
      fetchMock.mock.invocationCallOrder[0] ?? Infinity
    )
    expect(openExternalUrl).toHaveBeenCalledExactlyOnceWith(
      expect.stringMatching(/^https:\/\/fe-pr-25330\.testenvs\.comfy\.org\/oauth\/authorize\?/)
    )
  })

  it.each(['request', 'body'] as const)(
    'preserves the caller cancellation during the discovery %s',
    async (phase) => {
      vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', PREVIEW)
      const { signIn } = await import('./oauth')
      const { SignInFailure } = await import('./signInFailure')
      const controller = new AbortController()
      const reason = new SignInFailure('Sign-in restarted', 'restarted')
      const cancel = async () => {
        controller.abort(reason)
        throw new DOMException('Aborted', 'AbortError')
      }
      const fetchDiscovery = vi.fn(async () => {
        if (phase === 'request') return await cancel()
        return { ok: true, json: cancel }
      })
      vi.stubGlobal('fetch', fetchDiscovery)

      await expect(signIn({ signal: controller.signal })).rejects.toBe(reason)
      expect(startLoopbackListener).not.toHaveBeenCalled()
    }
  )

  it.each(['timeout', 'network'] as const)(
    'reports %s when the discovery body cannot be read',
    async (reason) => {
      vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', PREVIEW)
      const timeout = new AbortController()
      vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeout.signal)
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue({
          ok: true,
          json: async () => {
            if (reason === 'timeout') timeout.abort()
            throw new TypeError('Discovery response was interrupted')
          }
        })
      )
      const { signIn } = await import('./oauth')

      await expect(signIn()).rejects.toMatchObject({ reason })
      expect(startLoopbackListener).not.toHaveBeenCalled()
    }
  )

  it.each(['issuer', 'authorization_endpoint', 'token_endpoint'] as const)(
    'rejects a mismatched %s before initiating sign-in',
    async (field) => {
      vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', PREVIEW)
      vi.stubGlobal(
        'fetch',
        vi.fn().mockResolvedValue(
          Response.json({
            ...metadata,
            [field]: 'https://pr-42.testenvs.comfy.org'
          })
        )
      )
      const { signIn } = await import('./oauth')

      await expect(signIn()).rejects.toThrow('does not match the configured issuer')
      expect(startLoopbackListener).not.toHaveBeenCalled()
      expect(openExternalUrl).not.toHaveBeenCalled()
    }
  )
})
