import type { BrowserWindow, WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as ClientModule from './client'
import type { CreateDesktopLoginCodeRequest } from './client'
import type * as OrchestratorModule from './index'
import { codeChallengeS256 } from './pkce'
import type * as FlowSharedModule from '../firebaseBridge/flowShared'

const h = vi.hoisted(() => ({
  appIsPackaged: false,
  openExternal: vi.fn((_url: string) => Promise.resolve()),
  capture: vi.fn(),
  emit: vi.fn(),
  bucketError: vi.fn(() => 'bucketed'),
  bindSignedInUser: vi.fn(),
  showCopyLinkBanner: vi.fn(),
  runBannerCleanup: vi.fn(),
  closeActiveBridge: vi.fn(),
  telemetryConsent: vi.fn(),
  getDeviceId: vi.fn(() => 'machine-hash-1234'),
  createDesktopLoginCode: vi.fn(),
  exchangeDesktopLoginCode: vi.fn(),
  signInWithCustomToken: vi.fn(),
  lookupAccount: vi.fn(),
  buildPersistedUserFromCustomToken: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getVersion: () => '1.2.3',
    get isPackaged() {
      return h.appIsPackaged
    }
  },
  net: { fetch: (...args: Parameters<typeof fetch>) => globalThis.fetch(...args) },
  shell: { openExternal: h.openExternal }
}))

vi.mock('../../lib/telemetry', () => ({
  capture: h.capture,
  emit: h.emit,
  bucketError: h.bucketError
}))

vi.mock('../../lib/deviceId', () => ({ getDeviceId: h.getDeviceId }))

vi.mock('../../settings', () => ({ telemetryConsent: h.telemetryConsent }))

vi.mock('../firebaseBridge/flowState', () => ({
  showCopyLinkBanner: h.showCopyLinkBanner,
  runBannerCleanup: h.runBannerCleanup,
  closeActiveBridge: h.closeActiveBridge
}))

vi.mock('../firebaseBridge/flowShared', async (importOriginal) => ({
  ...(await importOriginal<typeof FlowSharedModule>()),
  bindSignedInUser: h.bindSignedInUser,
  POST_SIGNIN_HOLD_MS: 3000
}))

vi.mock('./client', async (importOriginal) => ({
  ...(await importOriginal<typeof ClientModule>()),
  createDesktopLoginCode: h.createDesktopLoginCode,
  exchangeDesktopLoginCode: h.exchangeDesktopLoginCode
}))

vi.mock('./customTokenSignIn', () => ({
  signInWithCustomToken: h.signInWithCustomToken,
  lookupAccount: h.lookupAccount,
  buildPersistedUserFromCustomToken: h.buildPersistedUserFromCustomToken
}))

const AUTH_URL = 'https://dreamboothy.firebaseapp.com/__/auth/handler?providerId=google.com'

const GRANT = {
  code: 'dlc_test-code',
  expires_in: 300,
  poll_interval: 3
}

function fakeContents(url = 'https://cloud.comfy.org/'): WebContents & {
  executeJavaScript: ReturnType<typeof vi.fn>
  getURL: ReturnType<typeof vi.fn>
  mainFrame: {
    executeJavaScript: ReturnType<typeof vi.fn>
    isDestroyed: ReturnType<typeof vi.fn>
  }
} {
  const mainFrame = {
    executeJavaScript: vi.fn((script: string) =>
      Promise.resolve(script.includes('firebaseLocalStorageDb') ? true : undefined)
    ),
    isDestroyed: vi.fn(() => false)
  }
  return {
    isDestroyed: vi.fn(() => false),
    getURL: vi.fn(() => url),
    executeJavaScript: vi.fn(() => Promise.resolve()),
    session: {},
    mainFrame
  } as unknown as WebContents & {
    executeJavaScript: ReturnType<typeof vi.fn>
    getURL: ReturnType<typeof vi.fn>
    mainFrame: typeof mainFrame
  }
}

function injectedSessionScript(contents: ReturnType<typeof fakeContents>): string {
  const script = contents.mainFrame.executeJavaScript.mock.calls
    .map(([source]) => source as string)
    .find((source) => source.includes('firebaseLocalStorageDb'))
  expect(script, 'the session must be written to the page').toBeDefined()
  return script!
}

async function loadOrchestrator(): Promise<typeof OrchestratorModule> {
  vi.resetModules()
  return await import('./index')
}

function mockSignInChain(persistedUser: Record<string, unknown>): void {
  h.signInWithCustomToken.mockResolvedValue({
    idToken: 'id-token',
    refreshToken: 'refresh-token',
    expiresIn: '3600'
  })
  h.lookupAccount.mockResolvedValue({ localId: 'uid-1' })
  h.buildPersistedUserFromCustomToken.mockReturnValue(persistedUser)
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.resetAllMocks()
  h.appIsPackaged = false
  h.openExternal.mockResolvedValue(undefined)
  vi.spyOn(Math, 'random').mockReturnValue(0)
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('signInViaDesktopLoginCode', () => {
  it('falls back to the legacy bridge when code creation fails, without opening the browser', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockRejectedValue(new Error('create failed'))
    const mod = await loadOrchestrator()

    const outcome = await mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})

    expect(outcome).toBe('fallback')
    expect(h.openExternal).not.toHaveBeenCalled()
    expect(h.showCopyLinkBanner).not.toHaveBeenCalled()
    expect(h.capture).not.toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('does not fall back when the view is destroyed before code creation fails', async () => {
    h.telemetryConsent.mockReturnValue(true)
    let destroyed = false
    h.createDesktopLoginCode.mockImplementation(async () => {
      destroyed = true
      throw new Error('create failed')
    })
    const contents = fakeContents()
    contents.isDestroyed = vi.fn(() => destroyed)
    const mod = await loadOrchestrator()

    const outcome = await mod.signInViaDesktopLoginCode(AUTH_URL, contents, {})

    expect(outcome).toBe('handled')
    expect(h.openExternal).not.toHaveBeenCalled()
    expect(h.showCopyLinkBanner).not.toHaveBeenCalled()
    expect(h.capture).not.toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('completes the happy path: opens the browser, polls pending→complete, injects the user', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'complete', custom_token: 'custom-token-value' })
    const persistedUser = { uid: 'uid-1' }
    mockSignInChain(persistedUser)
    const mod = await loadOrchestrator()
    const contents = fakeContents()
    const parentWindow = {
      isDestroyed: vi.fn(() => false),
      isMinimized: vi.fn(() => true),
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn()
    }

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {
      parentWindow: parentWindow as unknown as BrowserWindow
    })
    await vi.runAllTimersAsync()
    const outcome = await promise

    expect(outcome).toBe('handled')
    expect(h.capture).toHaveBeenCalledWith('comfy.platform.auth.sign_in_started', {
      provider: 'google.com',
      flow: 'desktop_login_code'
    })

    expect(h.openExternal).toHaveBeenCalledTimes(1)
    const openedUrl = h.openExternal.mock.calls[0]![0]
    expect(openedUrl.startsWith('https://cloud.comfy.org/cloud/login')).toBe(true)
    expect(openedUrl).toContain('desktop_login_code=dlc_test-code')
    expect(openedUrl).not.toContain('installation_id')
    expect(openedUrl).not.toContain('machine-hash-1234')
    expect(h.showCopyLinkBanner).toHaveBeenCalledWith(contents, openedUrl)

    expect(h.createDesktopLoginCode).toHaveBeenCalledWith(
      'https://cloud.comfy.org',
      expect.objectContaining({
        installation_id: 'machine-hash-1234',
        platform: process.platform,
        app_version: '1.2.3'
      }),
      expect.anything()
    )

    const createReq = h.createDesktopLoginCode.mock.calls[0]![1] as CreateDesktopLoginCodeRequest
    const exchangeReq = h.exchangeDesktopLoginCode.mock.calls[0]![1] as {
      code: string
      code_verifier: string
    }
    expect(exchangeReq.code).toBe(GRANT.code)
    expect(codeChallengeS256(exchangeReq.code_verifier)).toBe(createReq.code_challenge)
    expect(exchangeReq.code_verifier).not.toBe(createReq.code_challenge)

    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(2)
    expect(h.signInWithCustomToken).toHaveBeenCalledWith(expect.any(String), 'custom-token-value', {
      signal: expect.any(AbortSignal)
    })
    expect(h.bindSignedInUser).toHaveBeenCalledWith(persistedUser, contents, {
      via: 'desktop_login_code'
    })
    expect(h.bindSignedInUser.mock.invocationCallOrder[0]).toBeGreaterThan(
      contents.mainFrame.executeJavaScript.mock.invocationCallOrder[1]!
    )
    expect(injectedSessionScript(contents)).toContain('location.reload()')
    expect(parentWindow.restore).toHaveBeenCalled()
    expect(parentWindow.show).toHaveBeenCalled()
    expect(parentWindow.focus).toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()
    expect(h.runBannerCleanup).toHaveBeenCalled()
    expect(h.closeActiveBridge).toHaveBeenCalledTimes(1)
  })

  it('returns focus after the brief login-code hold instead of the legacy countdown', async () => {
    h.createDesktopLoginCode.mockResolvedValue({
      ...GRANT,
      poll_interval: 1
    })
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()
    const parentWindow = {
      isDestroyed: vi.fn(() => false),
      isMinimized: vi.fn(() => false),
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn()
    }

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {
      parentWindow: parentWindow as unknown as BrowserWindow
    })

    await vi.advanceTimersByTimeAsync(1000)
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(1)
    expect(parentWindow.focus).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(499)
    expect(parentWindow.focus).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(await promise).toBe('handled')
    expect(parentWindow.show).toHaveBeenCalledTimes(1)
    expect(parentWindow.focus).toHaveBeenCalledTimes(1)
  })

  it('continues through the banner when the initial browser open rejects', async () => {
    h.openExternal.mockRejectedValueOnce(new Error('no default browser'))
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.showCopyLinkBanner).toHaveBeenCalledOnce()
    expect(h.emit).not.toHaveBeenCalled()
  })

  it.each([
    'https://dreamboothy.firebaseapp.com/__/auth/handler',
    'https://dreamboothy.firebaseapp.com/__/auth/handler?providerId=microsoft.com'
  ])('deliberately routes %s through the provider-neutral Cloud login page', async (authUrl) => {
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(authUrl, fakeContents(), {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.capture).toHaveBeenCalledWith('comfy.platform.auth.sign_in_started', {
      provider: 'cloud',
      flow: 'desktop_login_code'
    })
  })

  it('signs a local ComfyUI view in without reloading it, so node previews stay', async () => {
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()
    const contents = fakeContents('http://127.0.0.1:8188/')

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.createDesktopLoginCode).toHaveBeenCalledWith(
      'https://cloud.comfy.org',
      expect.anything(),
      expect.anything()
    )
    expect(h.openExternal.mock.calls[0]![0]).toMatch(/^https:\/\/cloud\.comfy\.org\/cloud\/login/)
    const injectScript = injectedSessionScript(contents)
    expect(injectScript).not.toContain('location.reload()')
    expect(injectScript).toContain("new StorageEvent('storage'")
    expect(h.bindSignedInUser).toHaveBeenCalled()
  })

  it('reports a failed sign-in when the local page could not save the session', async () => {
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()
    const contents = fakeContents('http://127.0.0.1:8188/')
    contents.mainFrame.executeJavaScript.mockImplementation((script: string) =>
      Promise.resolve(script.includes('firebaseLocalStorageDb') ? 'session_unsaved' : undefined)
    )
    const onError = vi.fn()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, contents, { onError })
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(h.emit).toHaveBeenCalledWith(
      'comfy.platform.auth.sign_in_failed',
      expect.objectContaining({ flow: 'desktop_login_code' })
    )
    expect(onError).toHaveBeenCalledOnce()
  })

  it('omits installation_id when telemetry consent is off or undecided', async () => {
    for (const consent of [false, undefined]) {
      h.telemetryConsent.mockReturnValue(consent)
      h.createDesktopLoginCode.mockResolvedValue(GRANT)
      h.exchangeDesktopLoginCode.mockResolvedValue({
        status: 'complete',
        custom_token: 'custom-token-value'
      })
      mockSignInChain({ uid: 'uid-1' })
      const mod = await loadOrchestrator()

      const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
      await vi.runAllTimersAsync()
      await promise

      const request = h.createDesktopLoginCode.mock.lastCall![1] as Record<string, unknown>
      expect(request).not.toHaveProperty('installation_id')
      expect(h.getDeviceId).not.toHaveBeenCalled()
    }
  })

  it('stops waiting quietly after browser cancellation and accepts an immediate retry', async () => {
    h.createDesktopLoginCode
      .mockResolvedValueOnce(GRANT)
      .mockResolvedValueOnce({ ...GRANT, code: 'dlc_retry' })
    h.exchangeDesktopLoginCode
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'cancelled' })
      .mockResolvedValueOnce({ status: 'complete', custom_token: 'retry-token' })
    const mod = await loadOrchestrator()
    const contents = fakeContents()
    const onError = vi.fn()

    const first = mod.signInViaDesktopLoginCode(AUTH_URL, contents, { onError })
    await vi.runAllTimersAsync()

    expect(await first).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(2)
    expect(h.runBannerCleanup).toHaveBeenCalledTimes(2)
    expect(h.signInWithCustomToken).not.toHaveBeenCalled()
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()

    mockSignInChain({ uid: 'user-1' })
    const retry = mod.signInViaDesktopLoginCode(AUTH_URL, contents, { onError })
    await vi.runAllTimersAsync()

    expect(await retry).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenLastCalledWith(
      'https://cloud.comfy.org',
      expect.objectContaining({ code: 'dlc_retry' }),
      expect.anything()
    )
    expect(h.bindSignedInUser).toHaveBeenCalledOnce()
    expect(onError).not.toHaveBeenCalled()
  })

  it('keeps polling through retryable exchange errors', async () => {
    const { DesktopLoginCodeError } = await import('./client')
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode
      .mockRejectedValueOnce(new DesktopLoginCodeError('server hiccup', { retryable: true }))
      .mockResolvedValueOnce({ status: 'complete', custom_token: 'custom-token-value' })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(2)
    expect(h.bindSignedInUser).toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('does not inject the session if the view navigated off the Cloud origin', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()
    const contents = fakeContents()
    contents.getURL
      .mockReturnValueOnce('https://cloud.comfy.org/')
      .mockReturnValueOnce('https://cloud.comfy.org/')
      .mockReturnValue('https://evil.example.com/pwned')

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.buildPersistedUserFromCustomToken).toHaveBeenCalled()
    expect(contents.mainFrame.executeJavaScript).not.toHaveBeenCalledWith(
      expect.stringContaining('firebaseLocalStorageDb'),
      true
    )
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(h.emit).toHaveBeenCalledWith(
      'comfy.platform.auth.sign_in_failed',
      expect.objectContaining({ flow: 'desktop_login_code' })
    )
  })

  it('does not bind or attribute success when session injection fails', async () => {
    h.createDesktopLoginCode.mockResolvedValue({ ...GRANT, expires_in: 3 })
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const contents = fakeContents()
    contents.mainFrame.executeJavaScript
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('frame destroyed'))
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(h.emit).toHaveBeenCalledWith(
      'comfy.platform.auth.sign_in_failed',
      expect.objectContaining({ flow: 'desktop_login_code', outcome: 'error', elapsed_ms: 3500 })
    )
  })

  it('fails in place on a terminal exchange error — no legacy restart after the browser opened', async () => {
    const { DesktopLoginCodeError } = await import('./client')
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockRejectedValue(
      new DesktopLoginCodeError('desktop login code exchange failed: 403', { status: 403 })
    )
    const onError = vi.fn()
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), { onError })
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    const failure = {
      provider: 'google.com',
      error_class: 'DesktopLoginCodeError',
      error_bucket: 'bucketed',
      flow: 'desktop_login_code',
      error_status: 403,
      outcome: 'error',
      elapsed_ms: 3000,
      retried_poll_errors: 0
    }
    expect(h.emit).toHaveBeenCalledWith('comfy.platform.auth.sign_in_failed', failure)
    expect(onError).toHaveBeenCalledWith(failure)
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
  })

  it('reports a timeout when the final exchange is still pending at expiry', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue({
      code: 'dlc_x',
      expires_in: 7,
      poll_interval: 3
    })
    h.exchangeDesktopLoginCode.mockResolvedValue({ status: 'pending' })
    const onError = vi.fn()
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), { onError })
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(3)
    expect(h.emit).toHaveBeenCalledWith(
      'comfy.platform.auth.sign_in_failed',
      expect.objectContaining({
        flow: 'desktop_login_code',
        outcome: 'timed_out',
        elapsed_ms: 9000
      })
    )
    expect(onError).toHaveBeenCalledWith(
      expect.objectContaining({
        provider: 'google.com',
        error_class: 'unknown',
        flow: 'desktop_login_code'
      })
    )
  })

  it.each([
    { expiresIn: 6, outcome: 'timed_out' },
    { expiresIn: 7, outcome: 'error' }
  ])(
    'reports a 404 at 6s after a pending poll as $outcome for a $expiresIn second grant',
    async ({ expiresIn, outcome }) => {
      const { DesktopLoginCodeError } = await import('./client')
      h.createDesktopLoginCode.mockResolvedValue({ ...GRANT, expires_in: expiresIn })
      h.exchangeDesktopLoginCode
        .mockResolvedValueOnce({ status: 'pending' })
        .mockRejectedValueOnce(new DesktopLoginCodeError('not found', { status: 404 }))
      const mod = await loadOrchestrator()

      const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents())
      await vi.runAllTimersAsync()

      expect(await promise).toBe('handled')
      expect(h.emit).toHaveBeenCalledWith(
        'comfy.platform.auth.sign_in_failed',
        expect.objectContaining({ outcome, error_status: 404, elapsed_ms: 6000 })
      )
    }
  )

  it('keeps a 404 at expiry after an interrupted exchange classified as an error', async () => {
    const { DesktopLoginCodeError } = await import('./client')
    h.createDesktopLoginCode.mockResolvedValue({ ...GRANT, expires_in: 9 })
    h.exchangeDesktopLoginCode
      .mockResolvedValueOnce({ status: 'pending' })
      .mockRejectedValueOnce(new DesktopLoginCodeError('network failure', { retryable: true }))
      .mockRejectedValueOnce(new DesktopLoginCodeError('not found', { status: 404 }))
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents())
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.emit).toHaveBeenCalledWith(
      'comfy.platform.auth.sign_in_failed',
      expect.objectContaining({
        outcome: 'error',
        error_status: 404,
        retried_poll_errors: 1,
        elapsed_ms: 9000
      })
    )
  })

  it('honors a redeem that landed in the last poll interval via a final exchange at the deadline', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue({
      code: 'dlc_x',
      expires_in: 7,
      poll_interval: 3
    })
    h.exchangeDesktopLoginCode
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'complete', custom_token: 'late-token' })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(3)
    expect(h.signInWithCustomToken).toHaveBeenCalledWith(expect.any(String), 'late-token', {
      signal: expect.any(AbortSignal)
    })
    expect(h.bindSignedInUser).toHaveBeenCalled()
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('retries a transient mint failure after redemption at the original deadline', async () => {
    const { DesktopLoginCodeError } = await import('./client')
    h.createDesktopLoginCode.mockResolvedValue({
      code: 'dlc_x',
      expires_in: 7,
      poll_interval: 3
    })
    h.exchangeDesktopLoginCode
      .mockResolvedValueOnce({ status: 'pending' })
      .mockResolvedValueOnce({ status: 'pending' })
      .mockRejectedValueOnce(new DesktopLoginCodeError('mint unavailable', { retryable: true }))
      .mockResolvedValueOnce({ status: 'complete', custom_token: 'late-token' })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(4)
    expect(h.signInWithCustomToken).toHaveBeenCalledWith(expect.any(String), 'late-token', {
      signal: expect.any(AbortSignal)
    })
  })

  it('aborts the prior poll loop on re-entry without reporting a failure', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({ status: 'pending' })
    const mod = await loadOrchestrator()

    const first = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.advanceTimersByTimeAsync(3500)
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(1)

    h.createDesktopLoginCode.mockRejectedValueOnce(new Error('create failed'))
    const second = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})

    expect(await first).toBe('handled')
    expect(await second).toBe('fallback')
    expect(h.emit).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(1)
  })

  it('cancels a prior code flow before falling back to the legacy bridge', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({ status: 'pending' })
    const mod = await loadOrchestrator()

    const first = mod.signInViaDesktopLoginCode(AUTH_URL, fakeContents(), {})
    await vi.advanceTimersByTimeAsync(3500)
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(1)

    const fallback = await mod.signInViaDesktopLoginCode(
      'https://dreamboothy-dev.firebaseapp.com/__/auth/handler?providerId=google.com',
      fakeContents('https://cloud.comfy.org/'),
      {}
    )

    expect(fallback).toBe('fallback')
    expect(await first).toBe('handled')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(h.exchangeDesktopLoginCode).toHaveBeenCalledTimes(1)
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('performs no tail side-effects when superseded after the exchange completed', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'token-a'
    })
    let resolveSignIn!: (value: unknown) => void
    h.signInWithCustomToken.mockImplementation(
      () => new Promise((resolve) => (resolveSignIn = resolve))
    )
    const mod = await loadOrchestrator()
    const contents = fakeContents()
    const parentWindow = {
      isDestroyed: vi.fn(() => false),
      isMinimized: vi.fn(() => false),
      restore: vi.fn(),
      show: vi.fn(),
      focus: vi.fn()
    }

    const first = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {
      parentWindow: parentWindow as unknown as BrowserWindow
    })
    await vi.advanceTimersByTimeAsync(3000)
    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1)

    h.createDesktopLoginCode.mockRejectedValueOnce(new Error('create failed'))
    const second = mod.signInViaDesktopLoginCode(AUTH_URL, contents, {})
    const bannerCleanupsAfterSecondStart = h.runBannerCleanup.mock.calls.length

    resolveSignIn({ idToken: 'id-token', refreshToken: 'refresh-token', expiresIn: '3600' })
    expect(await first).toBe('handled')
    expect(await second).toBe('fallback')

    expect(h.lookupAccount).not.toHaveBeenCalled()
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(contents.mainFrame.executeJavaScript).not.toHaveBeenCalled()
    expect(parentWindow.focus).not.toHaveBeenCalled()
    expect(h.runBannerCleanup).toHaveBeenCalledTimes(bannerCleanupsAfterSecondStart)
    expect(h.emit).not.toHaveBeenCalled()
  })

  it('falls back immediately for a dev-project auth URL on the production Cloud origin', async () => {
    const mod = await loadOrchestrator()

    const outcome = await mod.signInViaDesktopLoginCode(
      'https://dreamboothy-dev.firebaseapp.com/__/auth/handler?providerId=google.com',
      fakeContents('https://cloud.comfy.org/'),
      {}
    )

    expect(outcome).toBe('fallback')
    expect(h.createDesktopLoginCode).not.toHaveBeenCalled()
    expect(h.openExternal).not.toHaveBeenCalled()
    expect(h.capture).not.toHaveBeenCalled()
  })

  it('runs the code flow for a dev-project auth URL when the view is on a loopback dev origin', async () => {
    h.telemetryConsent.mockReturnValue(true)
    h.createDesktopLoginCode.mockResolvedValue(GRANT)
    h.exchangeDesktopLoginCode.mockResolvedValue({
      status: 'complete',
      custom_token: 'custom-token-value'
    })
    mockSignInChain({ uid: 'uid-1' })
    const mod = await loadOrchestrator()

    const promise = mod.signInViaDesktopLoginCode(
      'https://dreamboothy-dev.firebaseapp.com/__/auth/handler?providerId=google.com',
      fakeContents('http://localhost:5173/'),
      {}
    )
    await vi.runAllTimersAsync()

    expect(await promise).toBe('handled')
    expect(h.createDesktopLoginCode).toHaveBeenCalledWith(
      'http://localhost:5173',
      expect.anything(),
      expect.anything()
    )
  })

  it('does not trust a loopback dev origin in a packaged build', async () => {
    h.appIsPackaged = true
    const mod = await loadOrchestrator()

    const outcome = await mod.signInViaDesktopLoginCode(
      'https://dreamboothy-dev.firebaseapp.com/__/auth/handler?providerId=google.com',
      fakeContents('http://localhost:5173/'),
      {}
    )

    expect(outcome).toBe('fallback')
    expect(h.createDesktopLoginCode).not.toHaveBeenCalled()
  })
})
