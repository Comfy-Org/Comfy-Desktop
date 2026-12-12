import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface StoredCookie {
  name: string
  value: string
  expirationDate?: number
}

const h = vi.hoisted(() => ({
  steps: [] as string[],
  options: [] as unknown[],
  jars: new Map<string, Map<string, StoredCookie>>(),
  identity: { signedIn: true, sub: 'sub-1', fam: 'fam-1' } as
    { signedIn: false } | { signedIn: true; sub: string; fam: string | null },
  sessionUser: 'uid-1' as unknown,
  markers: [] as string[],
  pageMarker: null as string | null,
  loadURL: vi.fn(),
  reconcile: vi.fn(),
  restore: vi.fn(),
  fetches: [] as { partition: string; url: string; method?: string }[],
  destroyed: false
}))

function jar(partition: string): Map<string, StoredCookie> {
  let cookies = h.jars.get(partition)
  if (!cookies) {
    cookies = new Map()
    h.jars.set(partition, cookies)
  }
  return cookies
}

function runOnPage(script: string): unknown {
  const localStorage = {
    getItem: () => h.pageMarker,
    setItem: (_key: string, value: string) => {
      h.pageMarker = value
    },
    removeItem: () => {
      h.pageMarker = null
    }
  }
  const page = new Function('location', 'localStorage', `return ${script}`) as (
    location: { origin: string },
    storage: typeof localStorage
  ) => unknown
  return page({ origin: 'https://cloud.comfy.org' }, localStorage)
}

function marker(overrides: Record<string, unknown> = {}): string {
  return JSON.stringify({
    v: 1,
    uid: 'uid-1',
    sub: 'sub-1',
    fam: 'fam-1',
    state: 'active',
    ...overrides
  })
}

vi.mock('electron', () => ({
  session: {
    fromPartition: (partition: string) => ({
      cookies: {
        get: async ({ name }: { name: string }) => {
          const cookie = jar(partition).get(name)
          return cookie ? [{ ...cookie, domain: 'cloud.comfy.org' }] : []
        },
        set: async (cookie: StoredCookie) => {
          jar(partition).set(cookie.name, {
            name: cookie.name,
            value: cookie.value,
            expirationDate: cookie.expirationDate
          })
        },
        remove: async (_url: string, name: string) => {
          jar(partition).delete(name)
        }
      },
      fetch: async (url: string, init: { method?: string } = {}) => {
        h.fetches.push({ partition, url, method: init.method })
        return { ok: true }
      }
    })
  }
}))

vi.mock('../lib/webContentsViewLifetime', () => ({
  createWebContentsView: (options: unknown) => {
    h.options.push(options)
    return {
      webContents: {
        loadURL: h.loadURL,
        isDestroyed: () => h.destroyed,
        executeJavaScript: async (script: string) => {
          if (script.includes('readSessionUid()')) return h.sessionUser
          if (script.includes('setItem')) h.markers.push(script)
          return runOnPage(script)
        },
        close: () => {
          h.destroyed = true
          h.steps.push('close')
        }
      }
    }
  }
}))

vi.mock('../auth/cloudViewSession', () => ({
  reconcileCloudViewSession: h.reconcile,
  restoreDesktopSignInWithSession: h.restore,
  desktopIdentity: () => h.identity
}))

const {
  HELD_WEB_SESSION_PARTITION,
  forgetHeldWebSessionsNotForDesktopUser,
  signInPartitionBeforeOpen
} = await import('./deploymentSignIn')

const SESSION = '__Host-comfy_session'
const PAGE = 'https://cloud.comfy.org/?workspace=ws-1&deployment=d1'
const SIGN_IN_PAGE = 'https://cloud.comfy.org/api/auth/session'
const OWNER = encodeURIComponent(JSON.stringify(['sub-1', 'fam-1']))

function holdSession(value: string, owner = OWNER): void {
  jar(HELD_WEB_SESSION_PARTITION).set(SESSION, { name: SESSION, value, expirationDate: 99 })
  jar(HELD_WEB_SESSION_PARTITION).set('comfy_desktop_session_owner', {
    name: 'comfy_desktop_session_owner',
    value: owner
  })
}

beforeEach(() => {
  h.steps.length = 0
  h.options.length = 0
  h.markers.length = 0
  h.fetches.length = 0
  h.pageMarker = null
  h.jars.clear()
  h.destroyed = false
  h.identity = { signedIn: true, sub: 'sub-1', fam: 'fam-1' }
  h.sessionUser = 'uid-1'
  h.loadURL.mockReset().mockImplementation(async (url: string) => {
    h.steps.push(`load ${url}`)
  })
  h.restore.mockReset().mockImplementation(async () => {
    h.steps.push('restore')
    return 'restored'
  })
  h.reconcile.mockReset().mockImplementation(async () => {
    h.steps.push('sign in')
    h.sessionUser = 'uid-1'
    h.pageMarker = marker()
    jar('cloud-deployment-d1').set(SESSION, {
      name: SESSION,
      value: 'new-session',
      expirationDate: 42
    })
  })
})

afterEach(() => {
  vi.useRealTimers()
})

describe('signInPartitionBeforeOpen', () => {
  it("signs the deployment's browser session in on a page that never starts the editor, then keeps that session for the next window", async () => {
    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.options).toEqual([
      {
        webPreferences: {
          partition: 'cloud-deployment-d1',
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false
        }
      }
    ])
    expect(h.steps).toEqual([`load ${SIGN_IN_PAGE}`, 'sign in', 'close'])
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('new-session')
    expect(jar(HELD_WEB_SESSION_PARTITION).get('comfy_desktop_session_owner')?.value).toBe(OWNER)
  })

  it('prepares sign-in only for the pinned preview among preview origins', async () => {
    const preview = 'https://pr-42.testenvs.comfy.org'
    vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', preview)
    vi.resetModules()
    try {
      const { signInPartitionBeforeOpen: signInPreview } = await import('./deploymentSignIn')
      await signInPreview('cloud-deployment-d1', 'https://pr-43.testenvs.comfy.org')
      expect(h.loadURL).not.toHaveBeenCalled()

      await signInPreview('cloud-deployment-d1', `${preview}/?workspace=ws-1&deployment=d1`)
      expect(h.loadURL).toHaveBeenCalledExactlyOnceWith(`${preview}/api/auth/session`)
      expect(h.reconcile).toHaveBeenCalledTimes(1)
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('gives a new window the session Desktop already holds, without signing in to Cloud again', async () => {
    holdSession('held-session')

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).not.toHaveBeenCalled()
    expect(jar('cloud-deployment-d1').get(SESSION)).toEqual({
      name: SESSION,
      value: 'held-session',
      expirationDate: 99
    })
    expect(h.restore).toHaveBeenCalledExactlyOnceWith(expect.anything(), 'uid-1')
    expect(h.steps).toEqual([`load ${SIGN_IN_PAGE}`, 'restore', 'close'])
  })

  it("keeps a reopened deployment's own session, even an account the person picked themselves", async () => {
    holdSession('held-session')
    jar('cloud-deployment-d1').set(SESSION, { name: SESSION, value: 'own-session' })
    h.reconcile.mockReset().mockImplementation(async () => {
      h.steps.push('sign in')
    })
    h.sessionUser = 'uid-other'

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.restore).not.toHaveBeenCalled()
    expect(jar('cloud-deployment-d1').get(SESSION)?.value).toBe('own-session')
    expect(h.steps).toEqual([`load ${SIGN_IN_PAGE}`, 'sign in', 'close'])
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('held-session')
  })

  it('signs in afresh and forgets the held session once Cloud says it has ended', async () => {
    holdSession('ended-session')
    h.sessionUser = null

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('new-session')
    expect(h.restore).not.toHaveBeenCalled()
  })

  it('keeps the held session when Cloud could not say whether it is live', async () => {
    holdSession('held-session')
    h.sessionUser = undefined
    h.reconcile.mockImplementation(async () => {})

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar('cloud-deployment-d1').has(SESSION)).toBe(false)
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('held-session')
  })

  it('never hands a session held for another Desktop sign-in to a new window', async () => {
    holdSession('other-session', encodeURIComponent(JSON.stringify(['sub-2', 'fam-9'])))

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('new-session')
  })

  it('holds nothing when Desktop is signed out', async () => {
    h.identity = { signedIn: false }

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(jar(HELD_WEB_SESSION_PARTITION).has(SESSION)).toBe(false)
  })

  it('does nothing for a page outside Comfy Cloud', async () => {
    await signInPartitionBeforeOpen('cloud-deployment-d1', 'https://example.com/?deployment=d1')

    expect(h.options).toEqual([])
    expect(h.loadURL).not.toHaveBeenCalled()
  })

  it('still closes the page when it fails to load', async () => {
    h.loadURL.mockRejectedValueOnce(new Error('ERR_INTERNET_DISCONNECTED'))

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).not.toHaveBeenCalled()
    expect(h.steps).toEqual(['close'])
  })

  it('stops waiting after the time given, and keeps the page until the sign-in finishes', async () => {
    vi.useFakeTimers()
    let finish: () => void = () => {}
    h.reconcile.mockImplementation(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        })
    )

    const run = signInPartitionBeforeOpen('cloud-deployment-d1', PAGE, 1000)
    await vi.advanceTimersByTimeAsync(1000)
    const { finished } = await run
    expect(h.steps).not.toContain('close')

    finish()
    await finished
    expect(h.steps.at(-1)).toBe('close')
  })

  it('closes a page whose sign-in never finishes after two minutes', async () => {
    vi.useFakeTimers()
    h.reconcile.mockImplementation(() => new Promise(() => {}))

    const { finished } = await (async () => {
      const run = signInPartitionBeforeOpen('cloud-deployment-d1', PAGE, 1000)
      await vi.advanceTimersByTimeAsync(1000)
      return run
    })()
    await vi.advanceTimersByTimeAsync(120_000)
    await finished

    expect(h.steps.at(-1)).toBe('close')
  })

  it('signs a partition in once when two opens overlap', async () => {
    const [first, second] = await Promise.all([
      signInPartitionBeforeOpen('cloud-deployment-d1', PAGE),
      signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)
    ])

    expect(first.finished).toBe(second.finished)
    expect(h.options).toHaveLength(1)
    expect(h.reconcile).toHaveBeenCalledTimes(1)
  })

  it('forgets a held session Cloud says belongs to another account than Desktop', async () => {
    holdSession('someone-elses-session')
    h.restore.mockResolvedValueOnce('other_account')

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(h.reconcile).toHaveBeenCalledTimes(1)
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('new-session')
  })

  it("drops the copied session but keeps the held one when Desktop's sign-in could not be restored with it", async () => {
    holdSession('held-session')
    h.restore.mockResolvedValueOnce('failed')
    h.reconcile.mockImplementation(async () => {})

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar('cloud-deployment-d1').has(SESSION)).toBe(false)
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('held-session')
    expect(h.reconcile).toHaveBeenCalledTimes(1)
  })

  it('keeps a newer session the person signed in to while the restore was still running', async () => {
    holdSession('held-session')
    h.restore.mockImplementationOnce(async () => {
      jar('cloud-deployment-d1').set(SESSION, { name: SESSION, value: 'their-new-session' })
      return 'failed'
    })

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar('cloud-deployment-d1').get(SESSION)?.value).toBe('their-new-session')
    expect(h.reconcile).not.toHaveBeenCalled()
  })

  it('keeps a session another window held meanwhile when Cloud says the copied one has ended', async () => {
    holdSession('held-session')
    h.sessionUser = 'none'
    h.loadURL.mockImplementationOnce(async (url: string) => {
      h.steps.push(`load ${url}`)
      holdSession('newer-held-session')
    })
    h.reconcile.mockImplementation(async () => {})

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('newer-held-session')
  })

  it('never holds a session the person signed in to themselves, which sign-in only declined', async () => {
    h.reconcile.mockImplementation(async () => {
      h.pageMarker = marker({ uid: 'someone-else', state: 'declined' })
      jar('cloud-deployment-d1').set(SESSION, { name: SESSION, value: 'their-session' })
    })
    h.sessionUser = 'someone-else'

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar(HELD_WEB_SESSION_PARTITION).has(SESSION)).toBe(false)
  })

  it('never holds a session marked for another Desktop sign-in', async () => {
    h.reconcile.mockImplementation(async () => {
      h.pageMarker = marker({ fam: 'fam-0' })
      jar('cloud-deployment-d1').set(SESSION, { name: SESSION, value: 'old-session' })
    })

    await signInPartitionBeforeOpen('cloud-deployment-d1', PAGE)

    expect(jar(HELD_WEB_SESSION_PARTITION).has(SESSION)).toBe(false)
  })
})

describe('forgetHeldWebSessionsNotForDesktopUser', () => {
  it('ends the held Cloud session and forgets it once Desktop signs out', async () => {
    holdSession('held-session')
    h.identity = { signedIn: false }

    await forgetHeldWebSessionsNotForDesktopUser()

    expect(h.fetches).toEqual([
      { partition: HELD_WEB_SESSION_PARTITION, url: SIGN_IN_PAGE, method: 'DELETE' }
    ])
    expect(jar(HELD_WEB_SESSION_PARTITION).has(SESSION)).toBe(false)
    expect(jar(HELD_WEB_SESSION_PARTITION).has('comfy_desktop_session_owner')).toBe(false)
  })

  it('ends a held session that belongs to the account Desktop was signed in to before', async () => {
    holdSession('held-session')
    h.identity = { signedIn: true, sub: 'sub-2', fam: 'fam-2' }

    await forgetHeldWebSessionsNotForDesktopUser()

    expect(h.fetches).toHaveLength(1)
    expect(jar(HELD_WEB_SESSION_PARTITION).has(SESSION)).toBe(false)
  })

  it("keeps the held session while it still belongs to Desktop's account", async () => {
    holdSession('held-session')

    await forgetHeldWebSessionsNotForDesktopUser()

    expect(h.fetches).toEqual([])
    expect(jar(HELD_WEB_SESSION_PARTITION).get(SESSION)?.value).toBe('held-session')
  })
})
