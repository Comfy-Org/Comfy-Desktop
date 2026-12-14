import { Buffer } from 'node:buffer'
import type { WebContents } from 'electron'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as InjectModule from '../firebaseBridge/inject'
import type { DesktopIdentity } from './index'
import type { CloudViewAuthState, DesktopSessionMarker } from './pageState'
import { DESKTOP_SESSION_MARKER_KEY, serializeMarker } from './pageState'

const h = vi.hoisted(() => ({
  session: {
    signedIn: true,
    sub: 'desktop-sub' as string | null,
    fam: 'fam-1' as string | null,
    generation: 1,
    accessToken: '' as string | null
  },
  emit: vi.fn(),
  requestWebSessionToken: vi.fn(),
  signInWithCustomToken: vi.fn(),
  refreshFirebaseIdToken: vi.fn(),
  lookupAccount: vi.fn(),
  buildPersistedUserFromCustomToken: vi.fn(),
  beginFirebaseSessionInjection: vi.fn(() => ({ token: 'injection' })),
  injectFirebaseSession: vi.fn(),
  releaseFirebaseSessionInjection: vi.fn(),
  hasActiveFirebaseSessionInjection: vi.fn(() => false),
  whenNoFirebaseSessionInjection: vi.fn(() => Promise.resolve()),
  bindSignedInUser: vi.fn(),
  keepsTokensInOsKeychain: vi.fn(() => true)
}))

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

vi.mock('../../devplatform/session', () => ({
  getCloudSession: () => ({
    isSignedIn: () => h.session.signedIn,
    currentSubject: () => (h.session.signedIn ? h.session.sub : null),
    currentGrantFamily: () => (h.session.signedIn ? h.session.fam : null),
    currentAuthGeneration: () => h.session.generation,
    getGrantAccessToken: () => Promise.resolve(h.session.accessToken)
  })
}))

vi.mock('../../lib/telemetry', () => ({
  emit: h.emit,
  bucketError: () => 'bucketed'
}))

vi.mock('./client', () => ({ requestWebSessionToken: h.requestWebSessionToken }))

vi.mock('./storageStrength', () => ({ keepsTokensInOsKeychain: h.keepsTokensInOsKeychain }))

vi.mock('../desktopLoginCode/customTokenSignIn', () => ({
  signInWithCustomToken: h.signInWithCustomToken,
  refreshFirebaseIdToken: h.refreshFirebaseIdToken,
  lookupAccount: h.lookupAccount,
  buildPersistedUserFromCustomToken: h.buildPersistedUserFromCustomToken
}))

vi.mock('../firebaseBridge/inject', () => ({
  beginFirebaseSessionInjection: h.beginFirebaseSessionInjection,
  injectFirebaseSession: h.injectFirebaseSession,
  releaseFirebaseSessionInjection: h.releaseFirebaseSessionInjection,
  hasActiveFirebaseSessionInjection: h.hasActiveFirebaseSessionInjection,
  whenNoFirebaseSessionInjection: h.whenNoFirebaseSessionInjection
}))

vi.mock('../firebaseBridge/flowShared', () => ({ bindSignedInUser: h.bindSignedInUser }))

const {
  _resetForTest,
  CLOUD_VIEW_SESSION_EVENT,
  decideCloudViewSession,
  forgetHeldSignInNotForDesktopUser,
  reconcileCloudViewSession,
  restoreDesktopSignInWithSession
} = await import('./index')
const { PARTITION_LOCK_TIMEOUT_MS, preemptPartitionCleanup } =
  await import('../firebaseBridge/partitionCoordinator')

const CLOUD_URL = 'https://cloud.comfy.org/cloud'

function jwt(claims: Record<string, unknown>): string {
  const encode = (value: unknown): string =>
    Buffer.from(JSON.stringify(value)).toString('base64url')
  return `${encode({ alg: 'none' })}.${encode(claims)}.sig`
}

const WEB_SESSION_TOKEN = jwt({
  sub: 'desktop-sub',
  scope: 'comfy-cloud:user:read comfy-cloud:web-session:mint'
})
const READ_ONLY_TOKEN = jwt({ sub: 'desktop-sub', scope: 'comfy-cloud:user:read' })

function marker(overrides: Partial<DesktopSessionMarker> = {}): DesktopSessionMarker {
  return {
    v: 1,
    uid: 'desktop-uid',
    sub: 'desktop-sub',
    fam: 'fam-1',
    state: 'active',
    ...overrides
  }
}

interface FakeView {
  contents: WebContents
  executeJavaScript: ReturnType<typeof vi.fn>
  scripts: () => string[]
  markers: () => (string | null)[]
}

interface PageState {
  uid: string | null
  marker: string | null
  tokenFam?: string | null
}

function runMarkerWrite(script: string, state: PageState, url: string): unknown {
  const localStorage = {
    getItem: (key: string) => (key === DESKTOP_SESSION_MARKER_KEY ? state.marker : null),
    setItem: (key: string, value: string) => {
      if (key === DESKTOP_SESSION_MARKER_KEY) state.marker = value
    },
    removeItem: (key: string) => {
      if (key === DESKTOP_SESSION_MARKER_KEY) state.marker = null
    }
  }
  const page = new Function('location', 'localStorage', `return ${script}`) as (
    location: { origin: string },
    storage: typeof localStorage
  ) => unknown
  return page({ origin: new URL(url).origin }, localStorage)
}

interface FakeViewOptions {
  url?: string
  partition?: object
  remove?: (script: string) => Promise<unknown>
  read?: () => Promise<unknown>
}

function fakeView(state: PageState, options: FakeViewOptions | string = {}): FakeView {
  const {
    url = CLOUD_URL,
    partition = {},
    remove,
    read
  } = typeof options === 'string' ? { url: options } : options
  const markers: (string | null)[] = []
  const executeJavaScript = vi.fn((script: string) => {
    if (script.includes('held.controller.abort')) return Promise.resolve(true)
    if (script.includes('expectedUid'))
      return remove ? remove(script) : Promise.resolve('signed_out')
    if (script.includes('indexedDB.databases')) {
      const snapshot = { ...state }
      return read ? read().then(() => snapshot) : Promise.resolve(snapshot)
    }
    const written = runMarkerWrite(script, state, url)
    markers.push(state.marker)
    return Promise.resolve(written)
  })
  const contents = {
    isDestroyed: () => false,
    getURL: () => url,
    session: partition,
    executeJavaScript
  } as unknown as WebContents
  return {
    contents,
    executeJavaScript,
    scripts: () => executeJavaScript.mock.calls.map(([script]) => script as string),
    markers: () => [...markers]
  }
}

function deferred<T = unknown>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve: (value: T) => void = () => {}
  const promise = new Promise<T>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

function reads(view: FakeView): string[] {
  return view
    .scripts()
    .filter((script) => script.includes('indexedDB.databases') && !script.includes('expectedUid'))
}

function removals(view: FakeView): string[] {
  return view.scripts().filter((script) => script.includes('expectedUid'))
}

function outcomes(): unknown[] {
  return h.emit.mock.calls
    .filter(([event]) => event === CLOUD_VIEW_SESSION_EVENT)
    .map(([, context]) => context)
}

beforeEach(() => {
  vi.clearAllMocks()
  _resetForTest()
  h.session.signedIn = true
  h.session.sub = 'desktop-sub'
  h.session.fam = 'fam-1'
  h.session.generation = 1
  h.session.accessToken = WEB_SESSION_TOKEN
  h.requestWebSessionToken.mockResolvedValue({ kind: 'minted', customToken: 'custom-token' })
  h.signInWithCustomToken.mockResolvedValue({
    idToken: 'id',
    refreshToken: 'rt',
    expiresIn: '3600'
  })
  h.refreshFirebaseIdToken.mockResolvedValue({
    idToken: 'refreshed-id',
    refreshToken: 'rt',
    expiresIn: '3600'
  })
  h.lookupAccount.mockResolvedValue({ localId: 'desktop-uid' })
  h.buildPersistedUserFromCustomToken.mockReturnValue({ uid: 'desktop-uid' })
  h.injectFirebaseSession.mockResolvedValue('injected')
  h.hasActiveFirebaseSessionInjection.mockReturnValue(false)
  h.keepsTokensInOsKeychain.mockReturnValue(true)
})

afterEach(() => {
  vi.useRealTimers()
})

function neverSettles(): Promise<never> {
  return new Promise(() => {})
}

async function waitOutPageScript(run: Promise<void>): Promise<void> {
  await vi.advanceTimersByTimeAsync(PARTITION_LOCK_TIMEOUT_MS)
  await run
}

describe('decideCloudViewSession', () => {
  const signedIn: DesktopIdentity = { signedIn: true, sub: 'desktop-sub', fam: 'fam-1' }
  const signedOut: DesktopIdentity = { signedIn: false }
  const cases: [string, CloudViewAuthState, DesktopIdentity, unknown][] = [
    ['signs an empty view in', { uid: null, marker: null }, signedIn, { kind: 'sign_in' }],
    [
      'leaves an empty view alone when Desktop is signed out',
      { uid: null, marker: null },
      signedOut,
      { kind: 'none' }
    ],
    [
      "remembers that the view holds the person's own account",
      { uid: 'person', marker: null },
      signedIn,
      { kind: 'write_marker', marker: marker({ uid: 'person', state: 'declined' }) }
    ],
    [
      "leaves the person's own account alone once that is remembered",
      { uid: 'person', marker: marker({ uid: 'person', state: 'declined' }) },
      signedIn,
      { kind: 'none' }
    ],
    [
      "keeps the person's own session after Desktop signs out",
      { uid: 'person', marker: null },
      signedOut,
      { kind: 'none' }
    ],
    [
      'keeps the session Desktop added while Desktop stays signed in',
      { uid: 'desktop-uid', marker: marker() },
      signedIn,
      { kind: 'none' }
    ],
    [
      'removes the session Desktop added once Desktop signs out',
      { uid: 'desktop-uid', marker: marker() },
      signedOut,
      { kind: 'sign_out', uid: 'desktop-uid' }
    ],
    [
      'removes the session Desktop added once Desktop is another user',
      { uid: 'desktop-uid', marker: marker() },
      { signedIn: true, sub: 'other-sub', fam: 'fam-2' },
      { kind: 'sign_out', uid: 'desktop-uid' }
    ],
    [
      'removes the session it added under an earlier Desktop sign-in to the same account',
      { uid: 'desktop-uid', marker: marker() },
      { signedIn: true, sub: 'desktop-sub', fam: 'fam-2' },
      { kind: 'sign_out', uid: 'desktop-uid' }
    ],
    [
      'removes the session whose stored token belongs to an earlier Desktop sign-in, even when the marker names the current one',
      { uid: 'desktop-uid', marker: marker(), tokenFam: 'fam-0' },
      signedIn,
      { kind: 'sign_out', uid: 'desktop-uid' }
    ],
    [
      "keeps the session whose stored token is on Desktop's current sign-in",
      { uid: 'desktop-uid', marker: marker(), tokenFam: 'fam-1' },
      signedIn,
      { kind: 'none' }
    ],
    [
      "remembers that the person swapped Desktop's account for their own",
      { uid: 'person', marker: marker() },
      signedIn,
      { kind: 'write_marker', marker: marker({ state: 'declined' }) }
    ],
    [
      "remembers the person's own account under a new Desktop sign-in too",
      { uid: 'person', marker: marker({ state: 'declined' }) },
      { signedIn: true, sub: 'desktop-sub', fam: 'fam-2' },
      { kind: 'write_marker', marker: marker({ uid: 'person', fam: 'fam-2', state: 'declined' }) }
    ],
    [
      'remembers that the person signed out of the view',
      { uid: null, marker: marker() },
      signedIn,
      { kind: 'write_marker', marker: marker({ state: 'declined' }) }
    ],
    [
      'stays out after the person signed out of the view',
      { uid: null, marker: marker({ state: 'declined' }) },
      signedIn,
      { kind: 'none' }
    ],
    [
      'signs in again after a new Desktop sign-in',
      { uid: null, marker: marker({ state: 'declined' }) },
      { signedIn: true, sub: 'desktop-sub', fam: 'fam-2' },
      { kind: 'sign_in' }
    ],
    [
      'clears the marker once Desktop signs out',
      { uid: null, marker: marker({ state: 'declined' }) },
      signedOut,
      { kind: 'write_marker', marker: null }
    ]
  ]

  it.each(cases)('%s', (_name, state, desktop, expected) => {
    expect(decideCloudViewSession(state, desktop)).toEqual(expected)
  })
})

describe('reconcileCloudViewSession', () => {
  it('signs a signed-out Cloud view in without replacing anything', async () => {
    const view = fakeView({ uid: null, marker: null })

    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledWith(WEB_SESSION_TOKEN)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(1)
    const [, origin, user, , options] = h.injectFirebaseSession.mock.calls[0] as unknown[]
    expect(origin).toBe('https://cloud.comfy.org')
    expect(user).toEqual({ uid: 'desktop-uid' })
    expect(options).toEqual({
      onlyIfSignedOut: true,
      marker: { key: '__comfyDesktopCloudViewSession', value: serializeMarker(marker()) }
    })
    expect(h.releaseFirebaseSessionInjection).toHaveBeenCalledTimes(1)
    expect(h.bindSignedInUser).toHaveBeenCalledWith({ uid: 'desktop-uid' }, view.contents, {
      via: 'desktop_web_session'
    })
    expect(outcomes()).toEqual([{ outcome: 'signed_in' }])
  })

  it('reports a view that gained its own session in the meantime', async () => {
    h.injectFirebaseSession.mockResolvedValue('kept')

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(outcomes()).toEqual([{ outcome: 'kept_existing' }])
  })

  it('reports a sign-in it abandoned because the marker could not be saved', async () => {
    h.injectFirebaseSession.mockResolvedValue('marker_unsaved')

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    expect(outcomes()).toEqual([{ outcome: 'marker_unsaved' }])
  })

  it('does not ask Cloud when the Desktop grant lacks the web-session scope', async () => {
    h.session.accessToken = READ_ONLY_TOKEN

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(outcomes()).toEqual([{ outcome: 'scope_missing' }])
  })

  it('reports a grant without the web-session scope once, not on every page load', async () => {
    h.session.accessToken = READ_ONLY_TOKEN
    h.session.fam = 'fam-reported-once'

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    expect(outcomes()).toEqual([{ outcome: 'scope_missing' }])

    h.session.fam = 'fam-after-sign-in'
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    expect(outcomes()).toEqual([{ outcome: 'scope_missing' }, { outcome: 'scope_missing' }])
  })

  it('does not ask Cloud when Desktop cannot keep its tokens in an OS keychain', async () => {
    h.keepsTokensInOsKeychain.mockReturnValue(false)

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(outcomes()).toEqual([{ outcome: 'weak_storage' }])
  })

  it('leaves the view signed out when Cloud declines', async () => {
    h.session.fam = 'fam-declined'
    h.requestWebSessionToken.mockResolvedValue({ kind: 'declined', status: 404 })

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.signInWithCustomToken).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
    expect(outcomes()).toEqual([{ outcome: 'declined', reason: 'http', http_status: 404 }])
  })

  it('reports only known Cloud error codes', async () => {
    h.session.fam = 'fam-unknown-code'
    h.requestWebSessionToken.mockResolvedValue({
      kind: 'declined',
      status: 403,
      code: 'something_new'
    })

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(outcomes()).toEqual([
      { outcome: 'declined', reason: 'http', http_status: 403, error_code: 'other' }
    ])
  })

  it.each(['web_session_unavailable', 'credential_unsupported', 'oauth_grant_ended'])(
    'reports the Cloud refusal %s by name',
    async (code) => {
      h.session.fam = `fam-${code}`
      h.requestWebSessionToken.mockResolvedValue({ kind: 'declined', status: 403, code })

      await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

      expect(outcomes()).toEqual([
        { outcome: 'declined', reason: 'http', http_status: 403, error_code: code }
      ])
    }
  )

  it('asks Cloud again for a declined grant only once the wait is over, and reports it once', async () => {
    vi.useFakeTimers()
    h.session.fam = 'fam-declined-briefly'
    h.requestWebSessionToken.mockResolvedValue({
      kind: 'declined',
      status: 503,
      code: 'web_session_unavailable'
    })
    const load = (): Promise<void> =>
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    await load()
    await load()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(5 * 60_000)
    await load()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
    expect(outcomes()).toEqual([
      {
        outcome: 'declined',
        reason: 'http',
        http_status: 503,
        error_code: 'web_session_unavailable'
      }
    ])
  })

  it.each([
    ['the endpoint does not exist yet', { status: 404 }],
    ['the exchange is switched off', { status: 503, code: 'desktop_web_session_disabled' }],
    ['the person is rate limited', { status: 429, code: 'rate_limited' }]
  ])('waits an hour before asking Cloud again when %s', async (_name, declined) => {
    vi.useFakeTimers()
    h.session.fam = `fam-lasting-${declined.status}`
    h.requestWebSessionToken.mockResolvedValue({ kind: 'declined', ...declined })
    const load = (): Promise<void> =>
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    await load()
    await vi.advanceTimersByTimeAsync(59 * 60_000)
    await load()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)

    await vi.advanceTimersByTimeAsync(60_000)
    await load()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
  })

  it('asks Cloud straight away for a new Desktop sign-in after a decline', async () => {
    h.session.fam = 'fam-declined-before-sign-in'
    h.requestWebSessionToken.mockResolvedValueOnce({ kind: 'declined', status: 404 })
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    h.session.fam = 'fam-signed-in-again'
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(1)
  })

  it('removes the session on a later sign-out after a removal on the view never settled', async () => {
    vi.useFakeTimers()
    h.session.signedIn = false
    let hangs = true
    const view = fakeView(
      { uid: 'desktop-uid', marker: serializeMarker(marker()) },
      { remove: () => (hangs ? neverSettles() : Promise.resolve('signed_out')) }
    )

    await waitOutPageScript(reconcileCloudViewSession(view.contents))
    hangs = false
    await reconcileCloudViewSession(view.contents)

    expect(removals(view)).toHaveLength(2)
    expect(outcomes()).toEqual([
      { outcome: 'failed', reason: 'page_script_timeout' },
      { outcome: 'signed_out' }
    ])
  })

  it('reads the view again after a read on it never settled', async () => {
    vi.useFakeTimers()
    let hangs = true
    const view = fakeView(
      { uid: null, marker: null },
      { read: () => (hangs ? neverSettles() : Promise.resolve()) }
    )

    await waitOutPageScript(reconcileCloudViewSession(view.contents))
    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    hangs = false
    await reconcileCloudViewSession(view.contents)

    expect(outcomes()).toEqual([
      { outcome: 'failed', reason: 'page_script_timeout' },
      { outcome: 'signed_in' }
    ])
  })

  it('signs the view in on a later load after an injection never settled', async () => {
    vi.useFakeTimers()
    h.injectFirebaseSession.mockReturnValueOnce(neverSettles())
    const partition = {}

    await waitOutPageScript(
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }, { partition }).contents)
    )
    expect(h.releaseFirebaseSessionInjection).toHaveBeenCalledTimes(1)
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }, { partition }).contents)

    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(2)
    expect(outcomes()).toEqual([
      { outcome: 'failed', reason: 'page_script_timeout' },
      { outcome: 'signed_in' }
    ])
  })

  it('drops the token when Desktop signs out during the exchange', async () => {
    h.requestWebSessionToken.mockImplementation(() => {
      h.session.generation += 1
      h.session.signedIn = false
      return Promise.resolve({ kind: 'minted', customToken: 'custom-token' })
    })

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.signInWithCustomToken).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('waits for a sign-in flow the person started', async () => {
    h.hasActiveFirebaseSessionInjection.mockReturnValue(true)

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(h.beginFirebaseSessionInjection).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('stands aside for a sign-in flow the person starts during the exchange', async () => {
    h.requestWebSessionToken.mockImplementation(() => {
      h.hasActiveFirebaseSessionInjection.mockReturnValue(true)
      return Promise.resolve({ kind: 'minted', customToken: 'custom-token' })
    })

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.beginFirebaseSessionInjection).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it("never contacts Cloud for a view signed in with the person's own account", async () => {
    await reconcileCloudViewSession(fakeView({ uid: 'person', marker: null }).contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('keeps the view signed out when the person signs out of an account they signed in to themselves', async () => {
    const state: PageState = { uid: 'person', marker: null }
    const view = fakeView(state)
    await reconcileCloudViewSession(view.contents)

    state.uid = null
    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
    expect(state.marker).toBe(serializeMarker(marker({ uid: 'person', state: 'declined' })))
  })

  it('signs the view in once Desktop signs in again after the person signed out of their own account', async () => {
    const state: PageState = { uid: 'person', marker: null }
    const view = fakeView(state)
    await reconcileCloudViewSession(view.contents)
    state.uid = null

    h.session.fam = 'fam-2'
    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual([{ outcome: 'signed_in' }])
  })

  function removingView(state: PageState): FakeView {
    return fakeView(state, {
      remove: (script) => {
        if (!script.includes(`"${state.uid}"`)) return Promise.resolve('kept')
        state.uid = null
        state.marker = null
        state.tokenFam = null
        return Promise.resolve('signed_out')
      }
    })
  }

  function signedInMarker(): string | undefined {
    const calls = h.injectFirebaseSession.mock.calls
    const [, , , , options] = calls[calls.length - 1] as unknown[]
    return (options as { marker?: { value: string } }).marker?.value
  }

  it('replaces the session it added once Desktop signed out and back in while the view was closed', async () => {
    h.session.fam = 'fam-2'
    const state: PageState = {
      uid: 'desktop-uid',
      marker: serializeMarker(marker()),
      tokenFam: 'fam-1'
    }
    const view = removingView(state)
    await reconcileCloudViewSession(view.contents)
    expect(removals(view)).toHaveLength(1)
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }])

    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(signedInMarker()).toBe(serializeMarker(marker({ fam: 'fam-2' })))
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }, { outcome: 'signed_in' }])
  })

  it('replaces the session in an open view when Desktop signs in again', async () => {
    const state: PageState = {
      uid: 'desktop-uid',
      marker: serializeMarker(marker()),
      tokenFam: 'fam-1'
    }
    const view = removingView(state)
    await reconcileCloudViewSession(view.contents)
    expect(removals(view)).toHaveLength(0)
    expect(h.requestWebSessionToken).not.toHaveBeenCalled()

    h.session.fam = 'fam-2'
    h.session.generation = 2
    await reconcileCloudViewSession(view.contents)
    expect(removals(view)).toHaveLength(1)

    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(signedInMarker()).toBe(serializeMarker(marker({ fam: 'fam-2' })))
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }, { outcome: 'signed_in' }])
  })

  it('replaces a session left on an ended sign-in whose marker an earlier Desktop already rewrote', async () => {
    const state: PageState = {
      uid: 'desktop-uid',
      marker: serializeMarker(marker()),
      tokenFam: 'fam-0'
    }
    const view = removingView(state)
    await reconcileCloudViewSession(view.contents)
    expect(removals(view)).toHaveLength(1)
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }])

    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(signedInMarker()).toBe(serializeMarker(marker()))
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }, { outcome: 'signed_in' }])
  })

  it('signs the replacement in only once a whole second has passed since the old web session ended', async () => {
    vi.useFakeTimers()
    h.session.fam = 'fam-2'
    const view = removingView({
      uid: 'desktop-uid',
      marker: serializeMarker(marker()),
      tokenFam: 'fam-1'
    })
    await reconcileCloudViewSession(view.contents)
    expect(removals(view)).toHaveLength(1)

    const run = reconcileCloudViewSession(view.contents)
    await vi.advanceTimersByTimeAsync(999)
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.signInWithCustomToken).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await run

    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }, { outcome: 'signed_in' }])
  })

  it('waits a whole second after the latest web session another view on the partition ended', async () => {
    vi.useFakeTimers()
    h.session.fam = 'fam-2'
    const partition = {}
    const endingView = (): FakeView =>
      fakeView(
        { uid: 'desktop-uid', marker: serializeMarker(marker()), tokenFam: 'fam-1' },
        { partition }
      )
    await reconcileCloudViewSession(endingView().contents)

    const signingIn = fakeView({ uid: null, marker: null }, { partition })
    const run = reconcileCloudViewSession(signingIn.contents)
    await vi.advanceTimersByTimeAsync(500)
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)

    await reconcileCloudViewSession(endingView().contents)
    await vi.advanceTimersByTimeAsync(999)
    expect(h.signInWithCustomToken).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    await run

    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual([
      { outcome: 'signed_out' },
      { outcome: 'signed_out' },
      { outcome: 'signed_in' }
    ])
  })

  it('signs a view in straight away when its partition ended no web session', async () => {
    vi.useFakeTimers()
    const run = reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    await vi.advanceTimersByTimeAsync(0)

    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1)
    await run
  })

  it("keeps the view signed out when the person swaps Desktop's account for their own and then signs out", async () => {
    const state: PageState = { uid: 'person', marker: serializeMarker(marker()) }
    const view = fakeView(state)
    await reconcileCloudViewSession(view.contents)

    state.uid = null
    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).not.toHaveBeenCalled()
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
    expect(state.marker).toBe(serializeMarker(marker({ state: 'declined' })))
  })

  it('signs the view in again once Desktop signs in again after the person swapped accounts and signed out', async () => {
    const state: PageState = { uid: 'person', marker: serializeMarker(marker()) }
    const view = fakeView(state)
    await reconcileCloudViewSession(view.contents)
    state.uid = null

    h.session.fam = 'fam-2'
    await reconcileCloudViewSession(view.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(outcomes()).toEqual([{ outcome: 'signed_in' }])
  })

  it('removes the session it added once Desktop signs out', async () => {
    h.session.signedIn = false
    const view = fakeView({ uid: 'desktop-uid', marker: serializeMarker(marker()) })

    await reconcileCloudViewSession(view.contents)

    const removal = view.scripts().find((script) => script.includes('expectedUid'))
    expect(removal).toContain('"desktop-uid"')
    expect(removal).toContain(JSON.stringify(serializeMarker(marker())))
    expect(outcomes()).toEqual([{ outcome: 'signed_out' }])
  })

  it.each([
    ['another site', 'https://example.com/'],
    [
      'a Cloud environment other than the one Desktop signs in to',
      'https://stagingcloud.comfy.org/'
    ]
  ])('does not touch %s', async (_name, url) => {
    const view = fakeView({ uid: null, marker: null }, url)

    await reconcileCloudViewSession(view.contents)

    expect(view.executeJavaScript).not.toHaveBeenCalled()
  })

  it('runs again for a sign-out that lands while a sign-in is still running', async () => {
    let finishExchange: (value: unknown) => void = () => {}
    h.requestWebSessionToken.mockReturnValue(
      new Promise((resolve) => {
        finishExchange = resolve
      })
    )
    const state = { uid: null as string | null, marker: null as string | null }
    const view = fakeView(state)

    const first = reconcileCloudViewSession(view.contents)
    await vi.waitFor(() => expect(h.requestWebSessionToken).toHaveBeenCalled())
    h.session.generation += 1
    h.session.signedIn = false
    const second = reconcileCloudViewSession(view.contents)
    finishExchange({ kind: 'minted', customToken: 'custom-token' })
    await first
    await second

    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
    expect(reads(view)).toHaveLength(2)
  })
})

describe('reconcileCloudViewSession across views on one partition', () => {
  it('lets a second view read only after the first finished signing out', async () => {
    h.session.signedIn = false
    const partition = {}
    const removal = deferred()
    const first = fakeView(
      { uid: 'desktop-uid', marker: serializeMarker(marker()) },
      { partition, remove: () => removal.promise }
    )
    const second = fakeView({ uid: null, marker: null }, { partition })

    const firstRun = reconcileCloudViewSession(first.contents)
    await vi.waitFor(() => expect(removals(first)).toHaveLength(1))
    const secondRun = reconcileCloudViewSession(second.contents)
    await Promise.resolve()
    expect(reads(second)).toHaveLength(0)

    removal.resolve('signed_out')
    await firstRun
    await secondRun
    expect(reads(second)).toHaveLength(1)
  })

  it('cancels a running cleanup when the person signs in, then decides again from what the page holds', async () => {
    h.session.signedIn = false
    const state: PageState = { uid: 'desktop-uid', marker: serializeMarker(marker()) }
    const removal = deferred()
    const view = fakeView(state, { remove: () => removal.promise })

    const run = reconcileCloudViewSession(view.contents)
    await vi.waitFor(() => expect(removals(view)).toHaveLength(1))
    const token = /const cleanupToken = "([^"]+)"/.exec(removals(view)[0]!)?.[1]

    preemptPartitionCleanup(view.contents)
    expect(view.scripts().at(-1)).toContain(`"${token}"`)
    state.uid = 'person'
    state.marker = serializeMarker(marker({ state: 'declined' }))
    removal.resolve('superseded')
    await run

    expect(reads(view)).toHaveLength(2)
    expect(removals(view)).toHaveLength(1)
    expect(outcomes()).toEqual([])
  })

  it('never starts a cleanup the person preempted while the view was being read', async () => {
    h.session.signedIn = false
    const state: PageState = { uid: 'desktop-uid', marker: serializeMarker(marker()) }
    const read = deferred()
    let firstRead = true
    const view = fakeView(state, {
      read: () => {
        if (!firstRead) return Promise.resolve()
        firstRead = false
        return read.promise
      }
    })

    const run = reconcileCloudViewSession(view.contents)
    await vi.waitFor(() => expect(reads(view)).toHaveLength(1))
    preemptPartitionCleanup(view.contents)
    state.uid = 'person'
    state.marker = serializeMarker(marker({ state: 'declined' }))
    read.resolve(undefined)
    await run

    expect(removals(view)).toHaveLength(0)
    expect(reads(view)).toHaveLength(2)
  })

  it('gives up retrying a cleanup that keeps being superseded', async () => {
    h.session.signedIn = false
    const view = fakeView(
      { uid: 'desktop-uid', marker: serializeMarker(marker()) },
      { remove: () => Promise.resolve('superseded') }
    )

    await reconcileCloudViewSession(view.contents)

    expect(removals(view)).toHaveLength(4)
  })

  it('asks Cloud for one web session when two views on the partition load at once', async () => {
    const partition = {}
    const exchange = deferred()
    h.requestWebSessionToken.mockReturnValue(exchange.promise)
    const first = fakeView({ uid: null, marker: null }, { partition })
    const second = fakeView({ uid: null, marker: null }, { partition })

    const runs = [
      reconcileCloudViewSession(first.contents),
      reconcileCloudViewSession(second.contents)
    ]
    await vi.waitFor(() => expect(reads(second)).toHaveLength(1))
    exchange.resolve({ kind: 'minted', customToken: 'custom-token' })
    await Promise.all(runs)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(1)
  })

  it('signs a second view in once the first view on another partition finished its own sign-in', async () => {
    const realGuard = await vi.importActual<typeof InjectModule>('../firebaseBridge/inject')
    h.beginFirebaseSessionInjection.mockImplementation(((contents: WebContents) =>
      realGuard.beginFirebaseSessionInjection(contents)) as never)
    h.releaseFirebaseSessionInjection.mockImplementation(((
      injection: Parameters<typeof realGuard.releaseFirebaseSessionInjection>[0]
    ) => realGuard.releaseFirebaseSessionInjection(injection)) as never)
    h.hasActiveFirebaseSessionInjection.mockImplementation(() =>
      realGuard.hasActiveFirebaseSessionInjection()
    )
    h.whenNoFirebaseSessionInjection.mockImplementation(() =>
      realGuard.whenNoFirebaseSessionInjection()
    )
    try {
      const firstInjection = deferred<string>()
      h.injectFirebaseSession
        .mockImplementationOnce(() => firstInjection.promise)
        .mockResolvedValueOnce('injected')
      const first = fakeView({ uid: null, marker: null })
      const second = fakeView({ uid: null, marker: null })

      const firstRun = reconcileCloudViewSession(first.contents)
      await vi.waitFor(() => expect(h.injectFirebaseSession).toHaveBeenCalledTimes(1))
      const secondRun = reconcileCloudViewSession(second.contents)
      await vi.waitFor(() => expect(reads(second)).toHaveLength(1))
      await new Promise((resolve) => setTimeout(resolve, 20))
      expect(h.injectFirebaseSession).toHaveBeenCalledTimes(1)

      firstInjection.resolve('injected')
      await Promise.all([firstRun, secondRun])

      expect(h.injectFirebaseSession).toHaveBeenCalledTimes(2)
      expect(h.bindSignedInUser).toHaveBeenCalledWith(expect.anything(), first.contents, {
        via: 'desktop_web_session'
      })
      expect(h.bindSignedInUser).toHaveBeenCalledWith(expect.anything(), second.contents, {
        via: 'desktop_web_session'
      })
    } finally {
      h.beginFirebaseSessionInjection.mockImplementation(() => ({ token: 'injection' }))
      h.releaseFirebaseSessionInjection.mockImplementation(() => {})
      h.hasActiveFirebaseSessionInjection.mockImplementation(() => false)
      h.whenNoFirebaseSessionInjection.mockImplementation(() => Promise.resolve())
    }
  })

  it('gives up waiting for another view sign-in after a few tries', async () => {
    h.hasActiveFirebaseSessionInjection.mockReturnValue(true)

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.whenNoFirebaseSessionInjection).toHaveBeenCalledTimes(3)
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('asks Cloud once when views on separate partitions sign in at the same time', async () => {
    await Promise.all([
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents),
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    ])

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.signInWithCustomToken).toHaveBeenCalledTimes(1)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(2)
  })

  it('signs in every view waiting at once, one after another, when only one injection can run', async () => {
    let active: object | null = null
    h.beginFirebaseSessionInjection.mockImplementation(() => {
      const injection = { token: `injection-${Math.random()}` }
      active = injection
      return injection
    })
    h.releaseFirebaseSessionInjection.mockImplementation((injection: object) => {
      if (active === injection) active = null
    })
    h.hasActiveFirebaseSessionInjection.mockImplementation(() => active !== null)
    h.injectFirebaseSession.mockImplementation(async (injection: object) => {
      await Promise.resolve()
      return active === injection ? 'injected' : 'kept'
    })
    try {
      const views = Array.from({ length: 5 }, () => fakeView({ uid: null, marker: null }))
      await Promise.all(views.map((view) => reconcileCloudViewSession(view.contents)))

      expect(h.bindSignedInUser).toHaveBeenCalledTimes(5)
      expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
      expect(outcomes()).toEqual(Array.from({ length: 5 }, () => ({ outcome: 'signed_in' })))
    } finally {
      h.beginFirebaseSessionInjection.mockImplementation(() => ({ token: 'injection' }))
      h.releaseFirebaseSessionInjection.mockImplementation(() => {})
    }
  })

  it('keeps a Cloud sign-in going for the other views when the view that asked for it closes', async () => {
    const minted = deferred<{ kind: 'minted'; customToken: string }>()
    h.requestWebSessionToken.mockReturnValueOnce(minted.promise)
    const closing = fakeView({ uid: null, marker: null })
    let closed = false
    const closingSession = closing.contents.session
    Object.defineProperties(closing.contents, {
      getURL: { value: () => (closed ? 'about:blank' : CLOUD_URL) },
      isDestroyed: { value: () => closed },
      session: {
        get: () => {
          if (closed) throw new TypeError('Object has been destroyed')
          return closingSession
        }
      }
    })
    const staying = fakeView({ uid: null, marker: null })

    const closingRun = reconcileCloudViewSession(closing.contents)
    await vi.waitFor(() => expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1))
    const stayingRun = reconcileCloudViewSession(staying.contents)
    closed = true
    minted.resolve({ kind: 'minted', customToken: 'custom-token' })
    await Promise.all([closingRun, stayingRun])

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.bindSignedInUser).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      staying.contents,
      { via: 'desktop_web_session' }
    )

    await reconcileCloudViewSession(
      fakeView({ uid: null, marker: null }, { partition: {} }).contents
    )
    expect(h.requestWebSessionToken, 'a later view reuses the kept sign-in').toHaveBeenCalledTimes(
      1
    )
  })

  it('gives every view signing in at the same time the one refusal Cloud sent', async () => {
    h.session.fam = 'fam-shared-decline'
    h.requestWebSessionToken.mockResolvedValueOnce({ kind: 'declined', status: null })
    await Promise.all([
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents),
      reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    ])
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })
})

describe('reconcileCloudViewSession reusing the Firebase sign-in', () => {
  it('forgets the kept sign-in once Desktop signs out, so the next sign-in asks Cloud again', async () => {
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    forgetHeldSignInNotForDesktopUser()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)

    h.session.signedIn = false
    forgetHeldSignInNotForDesktopUser()
    h.session.signedIn = true
    await reconcileCloudViewSession(
      fakeView({ uid: null, marker: null }, { partition: {} }).contents
    )

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
  })

  it('signs a second view in with the sign-in it already has, without asking Cloud again', async () => {
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    const second = fakeView({ uid: null, marker: null }, { partition: {} })
    await reconcileCloudViewSession(second.contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.refreshFirebaseIdToken).toHaveBeenCalledWith(expect.any(String), 'rt')
    expect(h.buildPersistedUserFromCustomToken).toHaveBeenLastCalledWith(
      expect.anything(),
      { idToken: 'refreshed-id', refreshToken: 'rt', expiresIn: '3600' },
      { localId: 'desktop-uid' }
    )
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(2)
    expect(outcomes()).toEqual([{ outcome: 'signed_in' }, { outcome: 'signed_in' }])
  })

  it('signs more views in than Cloud allows sign-ins an hour with one Cloud sign-in', async () => {
    for (let view = 0; view < 12; view += 1) {
      await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    }

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(1)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(12)
  })

  it('asks Cloud again when the held sign-in can no longer refresh', async () => {
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    h.refreshFirebaseIdToken.mockRejectedValueOnce(new Error('securetoken 400'))

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
    expect(h.injectFirebaseSession).toHaveBeenCalledTimes(2)
  })

  it('asks Cloud again once Desktop holds a new grant', async () => {
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    h.session.fam = 'fam-2'
    h.session.generation = 2

    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)

    expect(h.refreshFirebaseIdToken).not.toHaveBeenCalled()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
  })

  it('drops the held sign-in once a view signs its Desktop session out', async () => {
    await reconcileCloudViewSession(fakeView({ uid: null, marker: null }).contents)
    h.session.signedIn = false
    await reconcileCloudViewSession(
      fakeView({ uid: 'desktop-uid', marker: serializeMarker(marker()) }).contents
    )
    h.session.signedIn = true

    await reconcileCloudViewSession(
      fakeView({ uid: null, marker: null }, { partition: {} }).contents
    )

    expect(h.refreshFirebaseIdToken).not.toHaveBeenCalled()
    expect(h.requestWebSessionToken).toHaveBeenCalledTimes(2)
  })
})

describe('restoreDesktopSignInWithSession', () => {
  it("puts Desktop's Firebase sign-in beside a web session the page already has, without creating another", async () => {
    const view = fakeView({ uid: 'desktop-uid', marker: null })

    expect(await restoreDesktopSignInWithSession(view.contents, 'desktop-uid')).toBe('restored')

    const [, origin, user, , options] = h.injectFirebaseSession.mock.calls[0] as unknown[]
    expect(origin).toBe('https://cloud.comfy.org')
    expect(user).toEqual({ uid: 'desktop-uid' })
    expect(options).toEqual({
      marker: { key: '__comfyDesktopCloudViewSession', value: serializeMarker(marker()) },
      keepWebSession: true,
      expectSessionUid: 'desktop-uid'
    })
    expect(h.bindSignedInUser).toHaveBeenCalledTimes(1)
  })

  it("refuses a web session that belongs to another Cloud account than Desktop's", async () => {
    const view = fakeView({ uid: 'someone-else', marker: null })

    expect(await restoreDesktopSignInWithSession(view.contents, 'someone-else')).toBe(
      'other_account'
    )
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('restores nothing while Desktop is signed out', async () => {
    h.session.signedIn = false

    expect(
      await restoreDesktopSignInWithSession(
        fakeView({ uid: 'desktop-uid', marker: null }).contents,
        'desktop-uid'
      )
    ).toBe('failed')
    expect(h.injectFirebaseSession).not.toHaveBeenCalled()
  })

  it('reports a restore the page did not take', async () => {
    h.injectFirebaseSession.mockResolvedValue('kept')

    expect(
      await restoreDesktopSignInWithSession(
        fakeView({ uid: 'desktop-uid', marker: null }).contents,
        'desktop-uid'
      )
    ).toBe('failed')
    expect(h.bindSignedInUser).not.toHaveBeenCalled()
  })

  it("waits for another view's sign-in to finish before restoring", async () => {
    h.hasActiveFirebaseSessionInjection.mockReturnValueOnce(true)

    expect(
      await restoreDesktopSignInWithSession(
        fakeView({ uid: 'desktop-uid', marker: null }).contents,
        'desktop-uid'
      )
    ).toBe('restored')
    expect(h.whenNoFirebaseSessionInjection).toHaveBeenCalledTimes(1)
  })
})
