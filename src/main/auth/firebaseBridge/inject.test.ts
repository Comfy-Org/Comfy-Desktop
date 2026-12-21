import { describe, expect, it, vi } from 'vitest'

import {
  beginFirebaseSessionInjection,
  buildIndexedDbInjectScript,
  FIREBASE_SESSION_INJECTION_OWNER_FIELD,
  injectFirebaseSession,
  isFirebaseSessionInjectionRecordOwnedBy,
  releaseFirebaseSessionInjection,
  WEB_SESSION_CREATE_TIMEOUT_MS,
  whenNoFirebaseSessionInjection
} from './inject'
import { INJECTION_OWNER_KEY } from './injectScript'
import { runOnPartition, trackPartitionCleanup } from './partitionCoordinator'

const ORIGIN = 'https://cloud.comfy.org'
const LOCAL_ORIGIN = 'http://127.0.0.1:8188'
const OWNER = 'owner-token'
const SAMPLE_USER = {
  uid: 'abc123',
  email: 'user@example.com',
  stsTokenManager: { refreshToken: 'rt', accessToken: 'at', expirationTime: 0 }
}

describe('buildIndexedDbInjectScript', () => {
  it('embeds the user JSON verbatim', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    expect(script).toContain('"uid":"abc123"')
    expect(script).toContain('"refreshToken":"rt"')
  })

  it("uses Firebase's documented IDB schema", () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    expect(script).toContain("'firebaseLocalStorageDb'")
    expect(script).toContain("'firebaseLocalStorage'")
    expect(script).toContain('fbase_key')
    expect(script).toContain("firebase:authUser:' + apiKey + ':[DEFAULT]")
  })

  it('reloads the page after the IDB write commits', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    expect(script).toContain('location.reload()')
  })

  it('creates the web session from the new ID token before reloading', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    const create = script.indexOf("fetch('/api/auth/session'")
    expect(create).toBeGreaterThan(script.indexOf('if (!committed || !isCurrent()) return false'))
    expect(create).toBeLessThan(script.indexOf('location.reload()'))
    expect(script).toContain("method: 'POST'")
    expect(script).toContain("credentials: 'include'")
    expect(script).toContain("Authorization: 'Bearer ' + idToken")
    expect(script).toContain('userValue.stsTokenManager.accessToken')
    expect(script).toContain(`AbortSignal.timeout(${WEB_SESSION_CREATE_TIMEOUT_MS})`)
  })

  it('does not reload for a flow superseded while the web session was being created', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    const afterCreate = script.slice(script.indexOf("fetch('/api/auth/session'"))
    expect(afterCreate.indexOf('if (!isCurrent()) return false')).toBeLessThan(
      afterCreate.indexOf('location.reload()')
    )
  })

  it('is parseable as JavaScript', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    expect(() => new Function(script)).not.toThrow()
  })

  it('escapes embedded values to prevent script breakage', () => {
    const tricky = { malicious: '"; alert(1); //' }
    const script = buildIndexedDbInjectScript(tricky, 'AIza', ORIGIN, OWNER)
    expect(() => new Function(script)).not.toThrow()
  })

  it('checks document origin and flow ownership before materializing credentials', () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER)
    expect(script.indexOf('if (!isCurrent()) return false')).toBeLessThan(
      script.indexOf('const userValue')
    )
    expect(script).toContain('location.origin === expectedOrigin')
    expect(script).toContain('globalThis[ownerKey] === ownerToken')
    expect(script).toContain('current.result[recordOwnerKey] === ownerToken')
    expect(script).toContain('cleanupStore.delete(storageKey)')
  })

  it('does not let stale cleanup delete a replacement flow record', () => {
    const staleOwner = 'stale-owner'
    const replacementOwner = 'replacement-owner'
    let currentRecord: Record<string, unknown> | null = {
      fbase_key: 'firebase:authUser:key:[DEFAULT]',
      value: { uid: 'old-user' },
      [FIREBASE_SESSION_INJECTION_OWNER_FIELD]: staleOwner
    }
    expect(isFirebaseSessionInjectionRecordOwnedBy(currentRecord, staleOwner)).toBe(true)

    currentRecord = {
      fbase_key: 'firebase:authUser:key:[DEFAULT]',
      value: { uid: 'new-user' },
      [FIREBASE_SESSION_INJECTION_OWNER_FIELD]: replacementOwner
    }
    if (isFirebaseSessionInjectionRecordOwnedBy(currentRecord, staleOwner)) currentRecord = null

    expect(currentRecord).toMatchObject({
      value: { uid: 'new-user' },
      [FIREBASE_SESSION_INJECTION_OWNER_FIELD]: replacementOwner
    })
  })
})

interface PageRun {
  result: unknown
  reloads: number
  idbRecords: Map<string, Record<string, unknown>>
  localStorage: Map<string, string>
  storageEvents: Array<{ key: string | null; newValue: string | null; storageArea: unknown }>
}

function fakeStorage(entries: Map<string, string>, { full = false } = {}) {
  return {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      if (full) throw new Error('QuotaExceededError')
      entries.set(key, String(value))
    },
    removeItem: (key: string) => void entries.delete(key)
  }
}

function fakeIndexedDb(records: Map<string, Record<string, unknown>>) {
  const later = (fn: () => void) => queueMicrotask(fn)
  const db = {
    objectStoreNames: { contains: () => true },
    close: () => {},
    transaction: () => {
      const tx: Record<string, (() => void) | unknown> & {
        oncomplete?: () => void
        onabort?: () => void
      } = {}
      tx.abort = () => later(() => tx.onabort?.())
      tx.objectStore = () => ({
        put: (record: Record<string, unknown>) => {
          records.set(record.fbase_key as string, record)
          later(() => tx.oncomplete?.())
        },
        get: (key: string) => {
          const request: { result?: unknown; onsuccess?: () => void } = {}
          later(() => {
            request.result = records.get(key)
            request.onsuccess?.()
          })
          return request
        },
        delete: (key: string) => void records.delete(key)
      })
      return tx
    }
  }
  return {
    open: () => {
      const request: { result?: unknown; onsuccess?: () => void } = {}
      later(() => {
        request.result = db
        request.onsuccess?.()
      })
      return request
    }
  }
}

interface PageHooks {
  duringSessionCreate?: (pageGlobal: Record<string, unknown>) => void
  localStorageFull?: boolean
  sessionUid?: string | null
  storedUser?: Record<string, unknown>
}

async function runInPage(
  script: string,
  origin = ORIGIN,
  { duringSessionCreate, localStorageFull = false, sessionUid, storedUser }: PageHooks = {}
): Promise<PageRun> {
  const storageKey = 'firebase:authUser:AIzaTEST:[DEFAULT]'
  const run: PageRun = {
    result: undefined,
    reloads: 0,
    idbRecords: new Map(
      storedUser ? [[storageKey, { fbase_key: storageKey, value: storedUser }]] : []
    ),
    localStorage: new Map(),
    storageEvents: []
  }
  const pageGlobal: Record<string, unknown> = { [INJECTION_OWNER_KEY]: OWNER }
  const localStorage = fakeStorage(run.localStorage, { full: localStorageFull })
  const window = {
    dispatchEvent: (event: PageRun['storageEvents'][number]) => {
      run.storageEvents.push(event)
      return true
    }
  }
  class StorageEvent {
    readonly key: string | null
    readonly newValue: string | null
    readonly storageArea: unknown
    constructor(
      readonly type: string,
      init: { key?: string | null; newValue?: string | null; storageArea?: unknown }
    ) {
      this.key = init.key ?? null
      this.newValue = init.newValue ?? null
      this.storageArea = init.storageArea ?? null
    }
  }
  const page = new Function(
    'indexedDB',
    'localStorage',
    'sessionStorage',
    'location',
    'fetch',
    'globalThis',
    'window',
    'StorageEvent',
    `return ${script}`
  ) as (...args: unknown[]) => Promise<unknown>
  run.result = await page(
    fakeIndexedDb(run.idbRecords),
    localStorage,
    fakeStorage(new Map()),
    { origin, href: `${origin}/`, reload: () => void run.reloads++ },
    (_url: string, init: { method?: string }) => {
      if (init.method === 'GET') {
        return Promise.resolve({
          ok: sessionUid != null,
          status: sessionUid != null ? 200 : 401,
          json: () => Promise.resolve({ user: sessionUid != null ? { id: sessionUid } : null })
        })
      }
      duringSessionCreate?.(pageGlobal)
      return Promise.resolve({ ok: true })
    },
    pageGlobal,
    window,
    StorageEvent
  )
  return run
}

describe('signing a page in', () => {
  const storageKey = 'firebase:authUser:AIzaTEST:[DEFAULT]'

  it('reloads a page that is not signed in live', async () => {
    const run = await runInPage(buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER))

    expect(run.result).toBe(true)
    expect(run.reloads).toBe(1)
    expect(run.idbRecords.get(storageKey)).toMatchObject({ value: SAMPLE_USER })
  })

  it('signs a live page in without reloading it, so in-memory state such as previews stays', async () => {
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', LOCAL_ORIGIN, OWNER, {
        signInWithoutReload: true
      }),
      LOCAL_ORIGIN
    )

    expect(run.result).toBe(true)
    expect(run.reloads).toBe(0)
    expect(JSON.parse(run.localStorage.get(storageKey) ?? 'null')).toEqual(SAMPLE_USER)
    expect(run.storageEvents).toHaveLength(1)
    expect(run.storageEvents[0]).toMatchObject({
      type: 'storage',
      key: storageKey,
      newValue: JSON.stringify(SAMPLE_USER)
    })
  })

  it('leaves no user to restore on reload after the person signs out of a live page', async () => {
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', LOCAL_ORIGIN, OWNER, {
        signInWithoutReload: true
      }),
      LOCAL_ORIGIN
    )
    expect(run.result).toBe(true)

    run.localStorage.delete(storageKey)

    expect(
      run.idbRecords.has(storageKey),
      'a user left in IndexedDB signs the person back in on the next reload'
    ).toBe(false)
  })

  it('keeps the web session the page already has instead of creating one', async () => {
    let sessionsCreated = 0
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER, { keepWebSession: true }),
      ORIGIN,
      {
        duringSessionCreate: () => {
          sessionsCreated += 1
        }
      }
    )

    expect(run.result).toBe(true)
    expect(sessionsCreated).toBe(0)
    expect(run.idbRecords.get(storageKey)).toMatchObject({ value: SAMPLE_USER })
  })

  it("restores Desktop's account on a page whose web session is still that account", async () => {
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER, {
        keepWebSession: true,
        expectSessionUid: 'abc123'
      }),
      ORIGIN,
      { sessionUid: 'abc123', storedUser: SAMPLE_USER }
    )

    expect(run.result).toBe(true)
    expect(run.idbRecords.get(storageKey)).toMatchObject({ value: SAMPLE_USER })
  })

  it('leaves a page alone when the person signed in to another account before the restore wrote', async () => {
    const theirs = { ...SAMPLE_USER, uid: 'someone-else' }
    const signedInElsewhere = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER, {
        keepWebSession: true,
        expectSessionUid: 'abc123'
      }),
      ORIGIN,
      { sessionUid: 'someone-else' }
    )
    const storedElsewhere = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', ORIGIN, OWNER, {
        keepWebSession: true,
        expectSessionUid: 'abc123'
      }),
      ORIGIN,
      { sessionUid: 'abc123', storedUser: theirs }
    )

    expect(signedInElsewhere.result).toBe(false)
    expect(signedInElsewhere.idbRecords.has(storageKey)).toBe(false)
    expect(storedElsewhere.result).toBe(false)
    expect(storedElsewhere.idbRecords.get(storageKey)).toMatchObject({ value: theirs })
  })

  it('does not sign a live page in when a newer flow takes over while the web session is created', async () => {
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', LOCAL_ORIGIN, OWNER, {
        signInWithoutReload: true
      }),
      LOCAL_ORIGIN,
      {
        duringSessionCreate: (pageGlobal) => {
          pageGlobal[INJECTION_OWNER_KEY] = 'newer-flow'
        }
      }
    )

    expect(run.result).toBe(false)
    expect(run.localStorage.has(storageKey)).toBe(false)
    expect(run.storageEvents).toHaveLength(0)
    expect(run.reloads).toBe(0)
  })

  it('reports a live sign-in that could not be saved in the page instead of counting it', async () => {
    const run = await runInPage(
      buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', LOCAL_ORIGIN, OWNER, {
        signInWithoutReload: true
      }),
      LOCAL_ORIGIN,
      { localStorageFull: true }
    )

    expect(run.result).toBe('session_unsaved')
    expect(run.storageEvents).toHaveLength(0)
    expect(run.reloads).toBe(0)
  })

  it('does not touch a live page that a newer flow owns', async () => {
    const script = buildIndexedDbInjectScript(SAMPLE_USER, 'AIzaTEST', LOCAL_ORIGIN, 'stale', {
      signInWithoutReload: true
    })
    const run = await runInPage(script, LOCAL_ORIGIN)

    expect(run.result).toBe(false)
    expect(run.localStorage.size).toBe(0)
    expect(run.storageEvents).toHaveLength(0)
  })
})

function fakeContents() {
  const frame = {
    executeJavaScript: vi.fn((script: string): Promise<unknown> =>
      Promise.resolve(script.includes('location.reload()') ? true : undefined)
    ),
    isDestroyed: vi.fn(() => false)
  }
  const contents = {
    getURL: vi.fn(() => `${ORIGIN}/workspaces/test`),
    isDestroyed: vi.fn(() => false),
    executeJavaScript: vi.fn(() => Promise.resolve(true)),
    session: {},
    mainFrame: frame
  }
  return { frame, contents, electron: contents as unknown as Electron.WebContents }
}

function deferred(): { promise: Promise<void>; resolve: () => void } {
  let resolve: () => void = () => {}
  const promise = new Promise<void>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

describe('injectFirebaseSession', () => {
  it('tells a waiting sign-in when the running one ends, not when it is replaced', async () => {
    const { electron } = fakeContents()
    const ended = vi.fn()

    const first = beginFirebaseSessionInjection(electron)
    void whenNoFirebaseSessionInjection().then(ended)
    const second = beginFirebaseSessionInjection(electron)
    releaseFirebaseSessionInjection(first)
    await Promise.resolve()
    expect(ended).not.toHaveBeenCalled()

    releaseFirebaseSessionInjection(second)
    await vi.waitFor(() => expect(ended).toHaveBeenCalledOnce())
    await expect(whenNoFirebaseSessionInjection()).resolves.toBeUndefined()
  })

  it('executes on the captured main frame and invalidates it when superseded', async () => {
    const { frame, electron } = fakeContents()

    const first = beginFirebaseSessionInjection(electron)
    await expect(injectFirebaseSession(first, ORIGIN, SAMPLE_USER, 'AIzaTEST')).resolves.toBe(
      'injected'
    )

    const second = beginFirebaseSessionInjection(electron)
    expect(frame.executeJavaScript).toHaveBeenLastCalledWith(expect.stringContaining('= null'))

    releaseFirebaseSessionInjection(second)
  })

  it('reports a marker that could not be saved apart from a view that kept its own session', async () => {
    const { frame, electron } = fakeContents()
    frame.executeJavaScript.mockImplementation((script: string) =>
      Promise.resolve(script.includes('location.reload()') ? 'marker_unsaved' : undefined)
    )
    const injection = beginFirebaseSessionInjection(electron)

    await expect(
      injectFirebaseSession(injection, ORIGIN, SAMPLE_USER, 'AIzaTEST', { onlyIfSignedOut: true })
    ).resolves.toBe('marker_unsaved')

    releaseFirebaseSessionInjection(injection)
  })

  it('reports a session the page could not save', async () => {
    const { frame, electron } = fakeContents()
    frame.executeJavaScript.mockImplementation((script: string) =>
      Promise.resolve(script.includes('firebaseLocalStorageDb') ? 'session_unsaved' : undefined)
    )
    const injection = beginFirebaseSessionInjection(electron)

    await expect(
      injectFirebaseSession(injection, ORIGIN, SAMPLE_USER, 'AIzaTEST', {
        signInWithoutReload: true
      })
    ).resolves.toBe('session_unsaved')

    releaseFirebaseSessionInjection(injection)
  })

  it("cancels a Desktop sign-out cleanup on the same partition and waits for it to settle before the person's sign-in writes", async () => {
    const cleanupView = fakeContents()
    const signInView = fakeContents()
    signInView.contents.session = cleanupView.contents.session
    const untrack = trackPartitionCleanup(cleanupView.electron, 'cleanup-token')
    const cleanup = deferred()
    const cleanupRun = runOnPartition(cleanupView.electron, () => cleanup.promise)

    const injection = beginFirebaseSessionInjection(signInView.electron)
    const injecting = injectFirebaseSession(injection, ORIGIN, SAMPLE_USER, 'AIzaTEST')

    expect(cleanupView.contents.executeJavaScript).toHaveBeenCalledWith(
      expect.stringContaining('"cleanup-token"')
    )
    await Promise.resolve()
    expect(signInView.frame.executeJavaScript).not.toHaveBeenCalled()

    untrack()
    cleanup.resolve()
    await cleanupRun
    await expect(injecting).resolves.toBe('injected')
    expect(signInView.frame.executeJavaScript).toHaveBeenCalled()

    releaseFirebaseSessionInjection(injection)
  })

  it("lets Desktop's own sign-in wait for a cleanup without cancelling it", async () => {
    const { contents, electron } = fakeContents()
    const untrack = trackPartitionCleanup(electron, 'cleanup-token')
    const cleanup = deferred()
    const cleanupRun = runOnPartition(electron, () => cleanup.promise)

    const injection = beginFirebaseSessionInjection(electron)
    const injecting = injectFirebaseSession(injection, ORIGIN, SAMPLE_USER, 'AIzaTEST', {
      onlyIfSignedOut: true
    })

    expect(contents.executeJavaScript).not.toHaveBeenCalled()

    untrack()
    cleanup.resolve()
    await cleanupRun
    await expect(injecting).resolves.toBe('injected')

    releaseFirebaseSessionInjection(injection)
  })

  it('keeps separate partitions independent', async () => {
    const busy = fakeContents()
    const other = fakeContents()
    const cleanup = deferred()
    void runOnPartition(busy.electron, () => cleanup.promise)

    const injection = beginFirebaseSessionInjection(other.electron)
    await expect(injectFirebaseSession(injection, ORIGIN, SAMPLE_USER, 'AIzaTEST')).resolves.toBe(
      'injected'
    )

    cleanup.resolve()
    releaseFirebaseSessionInjection(injection)
  })
})
