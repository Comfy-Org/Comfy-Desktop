import { beforeEach, describe, expect, it, vi } from 'vitest'

type Handler = (event: unknown, ...args: unknown[]) => Promise<unknown>

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, Handler>(),
  isAppsPage: true,
  pageAdmitted: true,
  localState: vi.fn(),
  startLocal: vi.fn(),
  updateLocal: vi.fn(),
  localFetch: vi.fn(),
  localDownload: vi.fn(),
  cancelLocalDownload: vi.fn(),
  openInComfy: vi.fn(),
  localBuilds: vi.fn(),
  localBuildsForEach: vi.fn(),
  refreshModelListsIn: vi.fn(),
  pageBuildId: vi.fn(),
  loadedApp: 'product-ads' as string | null,
  document: 1,
  pageTest: null as { key: string; variant: string; pageUrl: string | null } | null,
  whileChecking: () => {},
  pages: [] as { send: ReturnType<typeof vi.fn>; isDestroyed: () => boolean }[],
  refusedPages: new Set<unknown>(),
  runsChanged: null as (() => void) | null,
  settingsChanged: null as ((key: unknown) => void) | null,
  machine: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: Handler) => mocks.handlers.set(channel, handler)
  }
}))
vi.mock('../../apps/appPageView', () => ({
  loadedAppPage: () =>
    mocks.loadedApp
      ? {
          appId: mocks.loadedApp,
          document: mocks.document,
          ...(mocks.pageTest ? { pageTest: mocks.pageTest } : {})
        }
      : null
}))
vi.mock('../../apps/appsPages', () => ({
  appsPageAdmits: async (page: unknown) => {
    mocks.whileChecking()
    return mocks.pageAdmitted && !mocks.refusedPages.has(page)
  },
  isAppsPageSender: () => mocks.isAppsPage,
  liveAppsPages: () => mocks.pages
}))
vi.mock('../../apps/localAppEvents', () => ({
  onRunsChanged: (watcher: () => void) => {
    mocks.runsChanged = watcher
    return () => {}
  }
}))
vi.mock('../../apps/updateLocal', () => ({ updateLocal: mocks.updateLocal }))
vi.mock('../../apps/machine', () => ({ machine: mocks.machine }))
vi.mock('../../apps/localComfy', () => ({
  localState: mocks.localState,
  startLocal: mocks.startLocal,
  localFetch: mocks.localFetch,
  localDownload: mocks.localDownload,
  cancelLocalDownload: mocks.cancelLocalDownload,
  pageBuildId: mocks.pageBuildId
}))
vi.mock('../../apps/openInComfy', () => ({
  openInComfy: mocks.openInComfy,
  localBuilds: mocks.localBuilds,
  localBuildsForEach: mocks.localBuildsForEach,
  refreshModelListsIn: mocks.refreshModelListsIn
}))
vi.mock('../globalSettingsEvents', () => ({
  globalSettingsEvents: {
    on: (event: string, listener: (key: unknown) => void) => {
      if (event === 'changed') mocks.settingsChanged = listener
    }
  }
}))
vi.mock('../i18n', () => ({ t: (key: string) => key }))

import { APPS_LOCAL_CHANNELS, registerAppsLocalHandlers } from './registerAppsLocalHandlers'

const EVENT = { sender: { isDestroyed: () => false }, senderFrame: {} }
const WANT = { minVersion: '0.41.0' }
const RUNNING = { state: 'running', own: true, name: 'Studio', clientId: 'desktop-client' }
const OPEN = {
  prompt: { '9': { class_type: 'SaveImage', inputs: {} } },
  where: 'local',
  name: 'Remove Background'
}
const BUILDS = [{ id: 'inst-1', name: 'Studio' }]
const MACHINE = { platform: 'win32', gpuMemoryGb: 8 }

function call(channel: string, ...args: unknown[]): Promise<unknown> {
  const handler = mocks.handlers.get(channel)
  if (!handler) throw new Error(`No handler for ${channel}`)
  return handler(EVENT, ...args)
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.handlers.clear()
  mocks.isAppsPage = true
  mocks.pageAdmitted = true
  mocks.loadedApp = 'product-ads'
  mocks.document = 1
  mocks.pageTest = null
  mocks.whileChecking = () => {}
  mocks.pages = []
  mocks.refusedPages = new Set()
  mocks.localState.mockResolvedValue({ state: 'stopped', own: true, name: 'Studio' })
  mocks.updateLocal.mockResolvedValue({ state: 'done' })
  mocks.startLocal.mockResolvedValue(RUNNING)
  mocks.localFetch.mockResolvedValue({ status: 200, contentType: 'application/json', body: null })
  mocks.localDownload.mockResolvedValue({ state: 'done' })
  mocks.cancelLocalDownload.mockReturnValue(true)
  mocks.openInComfy.mockResolvedValue({ opened: true })
  mocks.localBuilds.mockResolvedValue(BUILDS)
  mocks.localBuildsForEach.mockImplementation(async (askers: unknown[]) => askers.map(() => BUILDS))
  mocks.machine.mockResolvedValue(MACHINE)
  mocks.refreshModelListsIn.mockResolvedValue(true)
  mocks.pageBuildId.mockReturnValue('inst-1')
  registerAppsLocalHandlers()
})

describe('the ComfyUI on this computer, for the hosted Apps page', () => {
  it('is found, started, called and given a model on behalf of the page', async () => {
    const request = { path: '/queue' }
    const model = { url: 'https://huggingface.co/a/b/resolve/main/vae/x.safetensors' }

    expect(await call(APPS_LOCAL_CHANNELS.get, WANT)).toMatchObject({ state: 'stopped' })
    expect(await call(APPS_LOCAL_CHANNELS.start, WANT)).toEqual(RUNNING)
    expect(await call(APPS_LOCAL_CHANNELS.fetch, request)).toMatchObject({ status: 200 })
    expect(await call(APPS_LOCAL_CHANNELS.download, model)).toEqual({ state: 'done' })
    expect(await call(APPS_LOCAL_CHANNELS.cancelDownload, model)).toBe(true)

    expect(mocks.cancelLocalDownload).toHaveBeenCalledWith(EVENT.sender, model, 1)
    expect(mocks.localState).toHaveBeenCalledWith(EVENT.sender, WANT)
    expect(mocks.startLocal).toHaveBeenCalledWith(EVENT.sender, WANT, 'product-ads', null)
    expect(mocks.localFetch).toHaveBeenCalledWith(EVENT.sender, request, 'product-ads', null)
    expect(mocks.localDownload).toHaveBeenCalledWith(EVENT.sender, model, 'product-ads', null, 1)
  })

  it("refreshes the model lists in the build's open ComfyUI once a model download finishes", async () => {
    const model = { url: 'https://huggingface.co/a/b/resolve/main/vae/x.safetensors' }
    mocks.pageBuildId.mockReturnValue('inst-2')

    await call(APPS_LOCAL_CHANNELS.download, model)
    expect(mocks.refreshModelListsIn).toHaveBeenCalledWith('inst-2')

    mocks.refreshModelListsIn.mockClear()
    mocks.localDownload.mockResolvedValue({ state: 'failed', error: 'Disk is full.' })
    await call(APPS_LOCAL_CHANNELS.download, model)
    mocks.localDownload.mockResolvedValue({ state: 'cancelled' })
    await call(APPS_LOCAL_CHANNELS.download, model)
    expect(mocks.refreshModelListsIn).not.toHaveBeenCalled()
  })

  it('updates only for the same admitted document, including after native confirmation', async () => {
    const request = { build: 'inst-1', minVersion: '0.42.1' }
    expect(await call(APPS_LOCAL_CHANNELS.update, request)).toEqual({ state: 'done' })
    expect(mocks.updateLocal).toHaveBeenCalledWith(EVENT.sender, request, expect.any(Function))
    const current = mocks.updateLocal.mock.calls[0]![2]
    expect(await current()).toBe(true)
    mocks.document++
    expect(await current()).toBe(false)
  })

  it('declines an update before an app document loads', async () => {
    mocks.loadedApp = null
    expect(await call(APPS_LOCAL_CHANNELS.update, { build: 'inst-1' })).toMatchObject({
      state: 'failed'
    })
    expect(mocks.updateLocal).not.toHaveBeenCalled()
  })

  it('hands on the page_test group of the document that called, for its runs and setup', async () => {
    const shown = { key: 't2i-2026-12', variant: 'comfy', pageUrl: 'https://comfy.org/apps/x/' }
    mocks.pageTest = shown
    const request = { path: '/prompt' }
    const model = { url: 'https://huggingface.co/a/b/resolve/main/vae/x.safetensors' }

    await call(APPS_LOCAL_CHANNELS.start, WANT)
    await call(APPS_LOCAL_CHANNELS.fetch, request)
    await call(APPS_LOCAL_CHANNELS.download, model)

    expect(mocks.startLocal).toHaveBeenCalledWith(EVENT.sender, WANT, 'product-ads', shown)
    expect(mocks.localFetch).toHaveBeenCalledWith(EVENT.sender, request, 'product-ads', shown)
    expect(mocks.localDownload).toHaveBeenCalledWith(EVENT.sender, model, 'product-ads', shown, 1)
  })

  it('names no app when the view has no app page loaded', async () => {
    mocks.loadedApp = null
    const request = { path: '/queue' }

    await call(APPS_LOCAL_CHANNELS.start, WANT)
    await call(APPS_LOCAL_CHANNELS.fetch, request)

    expect(mocks.startLocal).toHaveBeenCalledWith(EVENT.sender, WANT, null, null)
    expect(mocks.localFetch).toHaveBeenCalledWith(EVENT.sender, request, null, null)
  })

  describe('when the view loads another app while Desktop checks the call', () => {
    beforeEach(() => {
      mocks.whileChecking = () => {
        mocks.loadedApp = 'upscale'
        mocks.document = 2
      }
    })

    it('refuses to start ComfyUI for either app', async () => {
      expect(await call(APPS_LOCAL_CHANNELS.start, WANT)).toMatchObject({ state: 'unsupported' })
      expect(mocks.startLocal).not.toHaveBeenCalled()
    })

    it('refuses to update a build for either app', async () => {
      expect(await call(APPS_LOCAL_CHANNELS.update, { build: 'inst-1' })).toMatchObject({
        state: 'failed'
      })
      expect(mocks.updateLocal).not.toHaveBeenCalled()
    })

    it('refuses to call ComfyUI for either app', async () => {
      await expect(call(APPS_LOCAL_CHANNELS.fetch, { path: '/queue' })).rejects.toThrow()
      expect(mocks.localFetch).not.toHaveBeenCalled()
    })

    it('refuses to download a model for either app', async () => {
      expect(await call(APPS_LOCAL_CHANNELS.download, {})).toMatchObject({ state: 'failed' })
      expect(mocks.localDownload).not.toHaveBeenCalled()
    })

    it('refuses to give up a model download for either app', async () => {
      expect(await call(APPS_LOCAL_CHANNELS.cancelDownload, {})).toBe(false)
      expect(mocks.cancelLocalDownload).not.toHaveBeenCalled()
    })
  })

  it('opens a workflow in ComfyUI and lists this computer builds for the page', async () => {
    expect(await call(APPS_LOCAL_CHANNELS.openInComfy, OPEN)).toEqual({ opened: true })
    expect(await call(APPS_LOCAL_CHANNELS.builds)).toEqual(BUILDS)
    expect(await call(APPS_LOCAL_CHANNELS.machine)).toEqual(MACHINE)

    expect(mocks.openInComfy).toHaveBeenCalledWith(EVENT.sender, OPEN)
  })

  it.each([
    ['a sender that is not the hosted Apps page', { isAppsPage: false }],
    ['a draft app page whose draft was dropped', { isAppsPage: true, pageAdmitted: false }]
  ])('does nothing for %s', async (_who, state) => {
    Object.assign(mocks, state)

    expect(await call(APPS_LOCAL_CHANNELS.get, WANT)).toMatchObject({ state: 'unsupported' })
    expect(await call(APPS_LOCAL_CHANNELS.start, WANT)).toMatchObject({ state: 'unsupported' })
    await expect(call(APPS_LOCAL_CHANNELS.fetch, { path: '/queue' })).rejects.toThrow()
    expect(await call(APPS_LOCAL_CHANNELS.download, {})).toMatchObject({ state: 'failed' })
    expect(await call(APPS_LOCAL_CHANNELS.cancelDownload, {})).toBe(false)
    expect(mocks.cancelLocalDownload).not.toHaveBeenCalled()
    expect(await call(APPS_LOCAL_CHANNELS.openInComfy, OPEN)).toEqual({
      opened: false,
      error: 'apps.local.notRunning'
    })
    expect(await call(APPS_LOCAL_CHANNELS.builds)).toEqual([])
    await expect(call(APPS_LOCAL_CHANNELS.machine)).rejects.toThrow()

    expect(await call(APPS_LOCAL_CHANNELS.update, { build: 'inst-1' })).toMatchObject({
      state: 'failed'
    })
    expect(mocks.updateLocal).not.toHaveBeenCalled()
    expect(mocks.localState).not.toHaveBeenCalled()
    expect(mocks.startLocal).not.toHaveBeenCalled()
    expect(mocks.localFetch).not.toHaveBeenCalled()
    expect(mocks.localDownload).not.toHaveBeenCalled()
    expect(mocks.openInComfy).not.toHaveBeenCalled()
    expect(mocks.localBuilds).not.toHaveBeenCalled()
    expect(mocks.machine).not.toHaveBeenCalled()
  })
})

describe('telling app pages that a build became busy or free', () => {
  function runsChange(): Promise<void> {
    mocks.runsChanged?.()
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('sends every open app page the builds as they are now', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    const closed = { send: vi.fn(), isDestroyed: () => true }
    mocks.pages = [page, closed]

    await runsChange()

    expect(page.send).toHaveBeenCalledExactlyOnceWith(APPS_LOCAL_CHANNELS.buildsChanged, BUILDS)
    expect(closed.send).not.toHaveBeenCalled()
  })

  it('drops an older answer that arrives after a newer one', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    mocks.pages = [page]
    let answerFirst: (builds: unknown) => void = () => {}
    const busy = [{ id: 'inst-1', name: 'Studio', busyWith: { appId: 'a', title: 'A' } }]
    mocks.localBuildsForEach
      .mockImplementationOnce(() => new Promise((resolve) => (answerFirst = resolve)))
      .mockResolvedValueOnce([BUILDS])

    mocks.runsChanged?.()
    await runsChange()
    answerFirst([busy])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(page.send.mock.calls).toEqual([[APPS_LOCAL_CHANNELS.buildsChanged, BUILDS]])
  })

  it('asks for the builds as each page sees them, so a page is never told it waits for itself', async () => {
    mocks.pages = [{ send: vi.fn(), isDestroyed: () => false }]

    await runsChange()

    expect(mocks.localBuildsForEach).toHaveBeenCalledExactlyOnceWith(['product-ads'])
  })

  it('tells a page nothing when it switched to another app during the lookup', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    mocks.pages = [page]
    let answer: (builds: unknown) => void = () => {}
    mocks.localBuildsForEach.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve))
    )

    await runsChange()
    expect(mocks.localBuildsForEach).toHaveBeenCalledExactlyOnceWith(['product-ads'])
    mocks.loadedApp = 'remove-background'
    answer([BUILDS])
    await new Promise((resolve) => setTimeout(resolve, 0))

    expect(page.send).not.toHaveBeenCalled()
  })

  it('tells a draft page Desktop no longer admits nothing, and the other pages as usual', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    const refused = { send: vi.fn(), isDestroyed: () => false }
    mocks.pages = [page, refused]
    mocks.refusedPages.add(refused)

    await runsChange()

    expect(page.send).toHaveBeenCalledExactlyOnceWith(APPS_LOCAL_CHANNELS.buildsChanged, BUILDS)
    expect(refused.send).not.toHaveBeenCalled()
  })

  it('does not look up the builds when no app page is open', async () => {
    await runsChange()

    expect(mocks.localBuildsForEach).not.toHaveBeenCalled()
  })
})

describe('telling app pages that another workspace was picked in the sidebar', () => {
  function settingChanges(key: string): Promise<void> {
    mocks.settingsChanged?.(key)
    return new Promise((resolve) => setTimeout(resolve, 0))
  }

  it('sends every open app page the builds of that workspace', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    mocks.pages = [page]

    await settingChanges('dashboardWorkspaceId')

    expect(page.send).toHaveBeenCalledExactlyOnceWith(APPS_LOCAL_CHANNELS.buildsChanged, BUILDS)
  })

  it('sends nothing when another setting changes', async () => {
    const page = { send: vi.fn(), isDestroyed: () => false }
    mocks.pages = [page]

    await settingChanges('theme')

    expect(mocks.localBuildsForEach).not.toHaveBeenCalled()
    expect(page.send).not.toHaveBeenCalled()
  })
})
