// @vitest-environment node
import type { WebContents } from 'electron'
import { runInNewContext } from 'vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

interface FakeBuild {
  id: string
  name: string
  port: number | null
  version?: string | null
  updateVersion?: string
  lastLaunchedAt?: number
}

const mocks = vi.hoisted(() => ({
  records: [] as Record<string, unknown>[],
  builds: [] as FakeBuild[],
  buildsInOtherWorkspaces: [] as FakeBuild[],
  sessions: new Map<string, Record<string, unknown>>(),
  windows: new Map<string, unknown>(),
  launchesUnderWay: new Set<string>(),
  hostedElsewhere: new Set<string>(),
  pageBuild: null as string | null,
  launchOnce: vi.fn(),
  launchQuietly: vi.fn(),
  otherLaunchSettled: vi.fn(),
  onLaunch: vi.fn(),
  onBuildStarting: vi.fn(),
  noteStartHadWindow: vi.fn(),
  starting: new Set<string>(),
  lifecycleListeners: new Set<() => void>(),
  setActivePanel: vi.fn(),
  syncCloudWindowWorkspace: vi.fn(),
  maximizeIfPendingReveal: vi.fn(),
  navigatorOpen: vi.fn(async (_url: string) => 'loaded'),
  presetPick: vi.fn(async () => true),
  savedPick: vi.fn(async (): Promise<{ value: string } | null | 'unreadable'> => ({
    value: 'ws-2|d-old'
  })),
  restorePick: vi.fn(async () => {}),
  rememberPick: vi.fn(async (..._args: unknown[]) => {}),
  steps: [] as string[]
}))

vi.mock('../cloud/stagingPreviewProfileEntry', () => ({}))

vi.mock('../host/buildNavigator', () => ({
  navigatorFor: () => ({ open: mocks.navigatorOpen })
}))

vi.mock('../lib/cloudWorkspace', () => ({
  syncCloudWindowWorkspace: mocks.syncCloudWindowWorkspace
}))
vi.mock('../cloud/deploymentPick', () => ({
  presetCloudDeploymentPick: mocks.presetPick,
  savedCloudDeploymentPick: mocks.savedPick,
  restoreCloudDeploymentPick: mocks.restorePick,
  rememberDesktopDeploymentPick: mocks.rememberPick,
  UNREADABLE_PICK: 'unreadable'
}))
vi.mock('../host/panelView', () => ({ setActivePanel: mocks.setActivePanel }))
vi.mock('../host/registry', () => ({
  getEntryByInstallationId: (id: string) => mocks.windows.get(id),
  maximizeIfPendingReveal: mocks.maximizeIfPendingReveal,
  unhostedLaunches: (ids: readonly string[]) =>
    ids.filter((id) => !mocks.windows.has(id) && !mocks.hostedElsewhere.has(id))
}))
vi.mock('../installations', () => ({
  CLOUD_SOURCE_ID: 'cloud',
  list: async () => mocks.records,
  get: async (id: string) => mocks.records.find((record) => record['id'] === id) ?? null
}))
vi.mock('../lib/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${Object.values(params).join(' ')}` : key
}))
vi.mock('../lib/ipc/shared', () => ({
  _onLaunch: (info: unknown) => mocks.onLaunch(info),
  _onBuildStarting: (installation: unknown) => mocks.onBuildStarting(installation),
  noteStartHadWindow: (id: string) => mocks.noteStartHadWindow(id),
  _getLaunchingInstallationIds: () => [...mocks.starting],
  sessionLifecycleEvents: {
    on: (_event: string, listener: () => void) => mocks.lifecycleListeners.add(listener),
    off: (_event: string, listener: () => void) => mocks.lifecycleListeners.delete(listener)
  },
  _hasActiveLaunch: (id: string) => mocks.launchesUnderWay.has(id),
  _runningSessions: mocks.sessions
}))
vi.mock('./appsCatalog', () => ({
  titleForListedApp: (id: string) => (id === 'remove-background' ? 'Remove Background' : null)
}))
vi.mock('./localBuild', () => ({
  usableLocalBuilds: async () => mocks.builds,
  usableLocalBuildsInAnyWorkspace: async () => [...mocks.builds, ...mocks.buildsInOtherWorkspaces],
  runningPortOf: (id: string) => (mocks.sessions.get(id)?.['port'] as number | undefined) ?? null,
  chooseLocalBuild: (builds: FakeBuild[]) => {
    const build = builds.find((one) => one.port !== null) ?? builds[0]
    return build ? { kind: 'build', build } : { kind: 'no-builds' }
  }
}))
vi.mock('./localComfy', () => ({
  launchOnce: mocks.launchOnce,
  launchQuietly: mocks.launchQuietly,
  otherLaunchSettled: mocks.otherLaunchSettled,
  pageBuildId: () => mocks.pageBuild
}))

import { releaseWindowWorkspaceClaim } from './workspaceClaims'
import {
  _resetForTest,
  LOAD_TIMEOUT_MS,
  localBuilds,
  localBuildsForEach,
  NO_WORKFLOW_GRACE_MS,
  openCatalogInComfy,
  openCloudDeployment,
  openEmbeddedWorkflow,
  openInComfy,
  openSavedWorkflow,
  refreshModelListsIn,
  WINDOW_TIMEOUT_MS
} from './openInComfy'
import { _resetForTest as forgetRuns, finishRun, runAccepted } from './localAppEvents'
import {
  COMFY_STATE_SCRIPT,
  MARK_PAGE_STALE_SCRIPT,
  openPersistedWorkflowScript,
  REFRESH_MODEL_LISTS_SCRIPT
} from './openRequest'
import type { ComfyPageState } from './openRequest'

const PAGE = {} as WebContents
const STUDIO = { id: 'inst-studio', name: 'Studio', port: null }
const LAB = { id: 'inst-lab', name: 'Lab', port: null }
const CLOUD = { id: 'inst-cloud', name: 'Comfy Cloud', sourceId: 'cloud', status: 'installed' }
const CLOUD_URL = 'https://cloud.comfy.org/'
const PROMPT = { '9': { class_type: 'SaveImage', inputs: { images: ['8', 0] } } }
const ON_THIS_COMPUTER = { prompt: PROMPT, where: 'local', name: 'Remove Background' }
const ON_CLOUD = { prompt: PROMPT, where: 'cloud', name: 'Remove Background' }
const WITH_KEY = { a: { class_type: 'X', inputs: { api_key_comfy_org: 'key' } } }

class FakeWindow {
  comfyUrl: string
  shown = false
  scripts: string[] = []
  state: ComfyPageState = 'ready'
  takesWorkflow = true
  finishesLoading = true
  leftFromAnEarlierRun = false
  markedStale = false
  loadedIntoAnEarlierRun = false
  reloads: string[] = []
  windowKey = 7
  activePanel = 'comfy'
  page: Record<string, unknown> | null = null
  titleBarText = 'Comfy Cloud'
  titleBarView = { webContents: { isDestroyed: () => false, send: vi.fn() } }

  constructor(comfyUrl: string) {
    this.comfyUrl = comfyUrl
  }

  window = {
    isDestroyed: () => false,
    isMinimized: () => false,
    restore: vi.fn(),
    show: () => {
      this.shown = true
    },
    focus: vi.fn()
  }

  comfyView = {
    webContents: {
      isDestroyed: () => false,
      isLoading: () => false,
      getURL: () => this.comfyUrl,
      executeJavaScript: (script: string): Promise<unknown> => {
        this.scripts.push(script)
        if (script === MARK_PAGE_STALE_SCRIPT) {
          this.markedStale = true
          return Promise.resolve(true)
        }
        if (script === COMFY_STATE_SCRIPT) {
          return Promise.resolve(this.markedStale ? 'starting' : this.state)
        }
        if (this.page && script.includes('app.loadApiJson(data,name)')) {
          return Promise.resolve(runInNewContext(script, this.page) as unknown)
        }
        if (!this.finishesLoading) return new Promise(() => {})
        this.loadedIntoAnEarlierRun ||= this.leftFromAnEarlierRun
        return Promise.resolve(this.takesWorkflow)
      }
    }
  }

  reload(comfyUrl: string): void {
    this.reloads.push(comfyUrl)
    this.comfyUrl = comfyUrl
    this.leftFromAnEarlierRun = false
    this.markedStale = false
  }

  loaded(): string[] {
    return this.scripts.filter((script) => script.includes('app.loadApiJson(data,name)'))
  }

  loadedGraphs(): string[] {
    return this.scripts.filter((script) => script.includes('app.loadGraphData(data'))
  }
}

let launchCount = 0

function runLocal(id: string, port: number, mode = 'console'): void {
  launchCount += 1
  mocks.sessions.set(id, { port, proc: null, mode, startedAt: launchCount })
}

function runCloud(id: string, url = CLOUD_URL): void {
  launchCount += 1
  mocks.sessions.set(id, {
    port: 0,
    url,
    proc: null,
    mode: 'window',
    startedAt: launchCount
  })
}

function windowFor(id: string, url: string): FakeWindow {
  const window = new FakeWindow(url)
  mocks.windows.set(id, window)
  return window
}

function openWindowsOnLaunch(): void {
  mocks.onLaunch.mockImplementation(
    (info: { installation: { id: string }; port: number; url?: string }) => {
      const comfyUrl = info.url ?? `http://127.0.0.1:${info.port}/`
      const open = mocks.windows.get(info.installation.id) as FakeWindow | undefined
      if (open) open.reload(comfyUrl)
      else windowFor(info.installation.id, comfyUrl)
    }
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.steps = []
  _resetForTest()
  forgetRuns()
  mocks.records = [
    { id: STUDIO.id, name: STUDIO.name, sourceId: 'standalone', status: 'installed' },
    { id: LAB.id, name: LAB.name, sourceId: 'standalone', status: 'installed' }
  ]
  mocks.builds = [{ ...STUDIO }, { ...LAB }]
  mocks.buildsInOtherWorkspaces = []
  mocks.sessions.clear()
  mocks.windows.clear()
  mocks.launchesUnderWay.clear()
  mocks.hostedElsewhere.clear()
  mocks.starting.clear()
  mocks.lifecycleListeners.clear()
  mocks.pageBuild = STUDIO.id
  mocks.launchOnce.mockResolvedValue({ ok: false })
  mocks.launchQuietly.mockResolvedValue({ ok: false })
  mocks.otherLaunchSettled.mockResolvedValue(undefined)
  openWindowsOnLaunch()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('opening a run workflow in the ComfyUI on this computer', () => {
  it('loads it into the window of the build the page runs on and brings it forward', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(studio.shown).toBe(true)
    expect(studio.loaded()).toHaveLength(1)
    expect(studio.loaded()[0]).toContain('Remove Background')
    expect(mocks.setActivePanel).toHaveBeenCalledWith(7, 'comfy')
    expect(mocks.launchOnce).not.toHaveBeenCalled()
    expect(mocks.onLaunch).not.toHaveBeenCalled()
  })

  it("loads it laid out the way the app author arranged it, with the run's outputs", async () => {
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const layout = {
      nodes: { '9': { pos: [480, 0] } },
      groups: [{ title: '2. Result', box: [460, -60, 360, 300] }]
    }

    expect(await openInComfy(PAGE, { ...ON_THIS_COMPUTER, layout, promptId: 'run-7' })).toEqual({
      opened: true
    })

    expect(studio.loaded()).toHaveLength(1)
    expect(studio.loaded()[0]).toContain('placeNodes')
    expect(studio.loaded()[0]).toContain('2. Result')
    expect(studio.loaded()[0]).toContain('run-7')
  })

  it('opens the run without a layout that breaks the limits', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const layout = { nodes: { '9': { pos: [Infinity, 0] } } }

    expect(await openInComfy(PAGE, { ...ON_THIS_COMPUTER, layout })).toEqual({ opened: true })

    expect(studio.loaded()).toHaveLength(1)
    expect(studio.loaded()[0]).not.toContain('placeNodes')
  })

  it('maximizes a window still waiting for its first reveal before it shows it', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const shownWhenMaximized: boolean[] = []
    mocks.maximizeIfPendingReveal.mockImplementationOnce(() => {
      shownWhenMaximized.push(studio.shown)
    })

    await openInComfy(PAGE, ON_THIS_COMPUTER)

    expect(mocks.maximizeIfPendingReveal).toHaveBeenCalledExactlyOnceWith(studio.window)
    expect(shownWhenMaximized).toEqual([false])
    expect(studio.shown).toBe(true)
  })

  it('shows a window for the build when it runs without one', async () => {
    runLocal(STUDIO.id, 8190)

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(mocks.onLaunch).toHaveBeenCalledWith(
      expect.objectContaining({ port: 8190, mode: 'window', installation: mocks.records[0] })
    )
    expect(mocks.windows.get(STUDIO.id)).toBeInstanceOf(FakeWindow)
    expect((mocks.windows.get(STUDIO.id) as FakeWindow).loaded()).toHaveLength(1)
  })

  it('starts the build when it is not running, then shows its window', async () => {
    mocks.launchOnce.mockImplementation(async (id: string) => {
      runLocal(id, 8190)
      return { ok: true }
    })

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(mocks.launchOnce).toHaveBeenCalledWith(STUDIO.id)
    expect(mocks.onLaunch).toHaveBeenCalledWith(expect.objectContaining({ mode: 'window' }))
    expect(
      mocks.onBuildStarting,
      'only the workflow page opens a window early'
    ).not.toHaveBeenCalled()
  })

  it('reloads a window left open since the build last stopped, then loads into the fresh page', async () => {
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8188/')
    studio.leftFromAnEarlierRun = true
    mocks.launchOnce.mockImplementation(async (id: string) => {
      runLocal(id, 8190)
      return { ok: true }
    })

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(studio.reloads).toEqual(['http://127.0.0.1:8190/'])
    expect(studio.loaded()).toHaveLength(1)
    expect(studio.loadedIntoAnEarlierRun).toBe(false)
  })

  it('never loads into the page of an earlier run while its window reloads', async () => {
    vi.useFakeTimers()
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    studio.leftFromAnEarlierRun = true
    runLocal(STUDIO.id, 8190)
    mocks.onLaunch.mockImplementation(() => {})

    const opening = openInComfy(PAGE, ON_THIS_COMPUTER)
    await vi.advanceTimersByTimeAsync(5_000)

    expect(studio.loaded()).toHaveLength(0)

    studio.reload('http://127.0.0.1:8190/')
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await opening).toEqual({ opened: true })
    expect(studio.loadedIntoAnEarlierRun).toBe(false)
  })

  it('leaves the window as it is for the next workflow', async () => {
    runLocal(STUDIO.id, 8190)

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })
    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    const studio = mocks.windows.get(STUDIO.id) as FakeWindow
    expect(mocks.onLaunch).toHaveBeenCalledTimes(1)
    expect(studio.reloads).toEqual([])
    expect(studio.loaded()).toHaveLength(2)
  })

  it('waits for ComfyUI to finish starting before it loads the workflow', async () => {
    vi.useFakeTimers()
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    studio.state = 'starting'

    const opening = openInComfy(PAGE, ON_THIS_COMPUTER)
    await vi.advanceTimersByTimeAsync(3_000)

    expect(studio.loaded()).toHaveLength(0)

    studio.state = 'ready'
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await opening).toEqual({ opened: true })
    expect(studio.loaded()).toHaveLength(1)
  })

  it('gives a ComfyUI with no workflow open a few seconds to open one, then loads anyway', async () => {
    vi.useFakeTimers()
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    studio.state = 'no-workflow'

    const opening = openInComfy(PAGE, ON_THIS_COMPUTER)
    await vi.advanceTimersByTimeAsync(NO_WORKFLOW_GRACE_MS - 1_000)

    expect(studio.loaded()).toHaveLength(0)

    await vi.advanceTimersByTimeAsync(2_000)

    expect(await opening).toEqual({ opened: true })
    expect(studio.loaded()).toHaveLength(1)
  })

  it('opens in the build the page names instead of the one it runs on', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    runLocal(LAB.id, 8191, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const lab = windowFor(LAB.id, 'http://127.0.0.1:8191/')

    expect(await openInComfy(PAGE, { ...ON_THIS_COMPUTER, build: LAB.id })).toEqual({
      opened: true
    })

    expect(lab.loaded()).toHaveLength(1)
    expect(studio.loaded()).toHaveLength(0)
  })

  it('picks a build on this computer when the page has not used one yet', async () => {
    mocks.pageBuild = null
    runLocal(LAB.id, 8191, 'window')
    mocks.builds = [{ ...STUDIO }, { ...LAB, port: 8191 }]
    const lab = windowFor(LAB.id, 'http://127.0.0.1:8191/')

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(lab.loaded()).toHaveLength(1)
  })

  it('refuses a build that is not one of this computer builds and starts nothing', async () => {
    expect(await openInComfy(PAGE, { ...ON_THIS_COMPUTER, build: 'inst-gone' })).toEqual({
      opened: false,
      error: 'apps.local.openUnknownBuild'
    })
    expect(mocks.launchOnce).not.toHaveBeenCalled()
  })

  it('asks for a build when this computer has none', async () => {
    mocks.builds = []

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({
      opened: false,
      error: 'apps.local.noBuilds'
    })
  })

  it('opens in the build the page runs on after the sidebar moves to another workspace', async () => {
    mocks.builds = [{ ...LAB }]
    mocks.buildsInOtherWorkspaces = [{ ...STUDIO }]
    runLocal(STUDIO.id, 8190, 'window')
    runLocal(LAB.id, 8191, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const lab = windowFor(LAB.id, 'http://127.0.0.1:8191/')

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({ opened: true })

    expect(studio.loaded()).toHaveLength(1)
    expect(lab.loaded()).toHaveLength(0)
  })

  it('says to switch workspaces for a named build that is in another workspace', async () => {
    mocks.builds = [{ ...LAB }]
    mocks.buildsInOtherWorkspaces = [{ ...STUDIO }]

    expect(await openInComfy(PAGE, { ...ON_THIS_COMPUTER, build: STUDIO.id })).toEqual({
      opened: false,
      error: 'apps.local.buildInOtherWorkspace'
    })
    expect(mocks.launchOnce).not.toHaveBeenCalled()
  })

  it('says to switch workspaces when every build on this computer is in another workspace', async () => {
    mocks.pageBuild = null
    mocks.builds = []
    mocks.buildsInOtherWorkspaces = [{ ...STUDIO }]

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({
      opened: false,
      error: 'apps.local.noBuildsInWorkspace'
    })
  })

  it('says why the build did not start', async () => {
    mocks.launchOnce.mockResolvedValueOnce({ ok: false, message: 'Port 8188 is taken.' })

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({
      opened: false,
      error: 'Port 8188 is taken.'
    })
    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({
      opened: false,
      error: 'apps.local.couldNotStart Studio'
    })
    expect(mocks.onLaunch).not.toHaveBeenCalled()
  })
})

describe('opening a run workflow in Comfy Cloud', () => {
  it('asks the person to add Comfy Cloud when there is none', async () => {
    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({
      opened: false,
      error: 'apps.local.openNoCloud'
    })
    expect(mocks.launchQuietly).not.toHaveBeenCalled()
  })

  it('loads it into the Comfy Cloud window when Comfy Cloud is open', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloud = windowFor(CLOUD.id, CLOUD_URL)

    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({ opened: true })

    expect(cloud.loaded()).toHaveLength(1)
    expect(mocks.launchQuietly).not.toHaveBeenCalled()
  })

  it('opens Comfy Cloud first when it is not open', async () => {
    mocks.records.push(CLOUD)
    mocks.launchQuietly.mockImplementation(async (inst: { id: string }) => {
      runCloud(inst.id)
      windowFor(inst.id, CLOUD_URL)
      return { ok: true }
    })

    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({ opened: true })

    expect(mocks.launchQuietly).toHaveBeenCalledWith(CLOUD)
    expect(mocks.onLaunch).not.toHaveBeenCalled()
  })

  it('opens Comfy Cloud once for two workflows sent together', async () => {
    mocks.records.push(CLOUD)
    mocks.launchQuietly.mockImplementation(async (inst: { id: string }) => {
      runCloud(inst.id)
      windowFor(inst.id, CLOUD_URL)
      return { ok: true }
    })

    expect(await Promise.all([openInComfy(PAGE, ON_CLOUD), openInComfy(PAGE, ON_CLOUD)])).toEqual([
      { opened: true },
      { opened: true }
    ])

    expect(mocks.launchQuietly).toHaveBeenCalledTimes(1)
    expect((mocks.windows.get(CLOUD.id) as FakeWindow).loaded()).toHaveLength(2)
  })

  it('waits for a Comfy Cloud that is already opening instead of opening it again', async () => {
    mocks.records.push(CLOUD)
    mocks.launchesUnderWay.add(CLOUD.id)
    mocks.otherLaunchSettled.mockImplementation(async (id: string) => {
      runCloud(id)
      windowFor(id, CLOUD_URL)
      mocks.launchesUnderWay.delete(id)
    })

    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({ opened: true })

    expect(mocks.launchQuietly).not.toHaveBeenCalled()
    expect((mocks.windows.get(CLOUD.id) as FakeWindow).loaded()).toHaveLength(1)
  })

  it('reports why Comfy Cloud did not open instead of asking to add it again', async () => {
    mocks.records.push(CLOUD)
    mocks.launchQuietly.mockResolvedValueOnce({ ok: false, message: 'Sign in to Comfy first.' })

    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({
      opened: false,
      error: 'Sign in to Comfy first.'
    })
    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({
      opened: false,
      error: 'apps.local.openCloudFailed'
    })
  })

  it('skips a Comfy Cloud that is still being set up', async () => {
    mocks.records.push({ ...CLOUD, status: 'installing' })

    expect(await openInComfy(PAGE, ON_CLOUD)).toEqual({
      opened: false,
      error: 'apps.local.openNoCloud'
    })
  })
})

describe('when the workflow does not open', () => {
  it.each([
    ['not a workflow', { ...ON_THIS_COMPUTER, prompt: { a: {} } }, 'apps.local.openNotWorkflow'],
    ['somewhere else', { ...ON_THIS_COMPUTER, where: 'browser' }, 'apps.local.openUnknownPlace'],
    ['a bad build id', { ...ON_THIS_COMPUTER, build: '../x' }, 'apps.local.openUnknownBuild'],
    ['carrying a key', { ...ON_THIS_COMPUTER, prompt: WITH_KEY }, 'apps.local.openCarriesKeys']
  ])('refuses a request %s and starts nothing', async (_what, request, error) => {
    expect(await openInComfy(PAGE, request)).toEqual({ opened: false, error })
    expect(mocks.launchOnce).not.toHaveBeenCalled()
    expect(mocks.launchQuietly).not.toHaveBeenCalled()
  })

  it('says ComfyUI did not take the workflow', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    windowFor(STUDIO.id, 'http://127.0.0.1:8190/').takesWorkflow = false

    expect(await openInComfy(PAGE, ON_THIS_COMPUTER)).toEqual({
      opened: false,
      error: 'apps.local.openNotTaken'
    })
  })

  it('stops waiting on a workflow ComfyUI never finishes loading', async () => {
    vi.useFakeTimers()
    runLocal(STUDIO.id, 8190, 'window')
    windowFor(STUDIO.id, 'http://127.0.0.1:8190/').finishesLoading = false

    const opening = openInComfy(PAGE, ON_THIS_COMPUTER)
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS + 1_000)

    expect(await opening).toEqual({ opened: false, error: 'apps.local.openNotTaken' })
  })

  it("says it opened a run whose graph loads just before the deadline, with the run's outputs still on the way", async () => {
    vi.useFakeTimers()
    runLocal(STUDIO.id, 8190, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const app = {
      graph: { getNodeById: () => null },
      canvas: {},
      nodeOutputs: {},
      api: { getJobDetail: () => new Promise(() => {}), fetchApi: vi.fn() },
      extensionManager: {
        workflow: { activeWorkflow: { path: 'workflows/Remove Background.json' } }
      },
      loadApiJson: () => new Promise<void>((done) => setTimeout(done, LOAD_TIMEOUT_MS - 2_000))
    }
    studio.page = {
      window: { app },
      setTimeout: (run: () => void, ms: number) => setTimeout(run, ms)
    }

    const opening = openInComfy(PAGE, { ...ON_THIS_COMPUTER, promptId: 'run-7' })
    await vi.advanceTimersByTimeAsync(LOAD_TIMEOUT_MS + 1_000)

    expect(await opening).toEqual({ opened: true })
  })

  it('gives up when no ComfyUI window appears', async () => {
    vi.useFakeTimers()
    mocks.onLaunch.mockImplementation(() => {})
    runLocal(STUDIO.id, 8190)

    const opening = openInComfy(PAGE, ON_THIS_COMPUTER)
    await vi.advanceTimersByTimeAsync(WINDOW_TIMEOUT_MS + 1_000)

    expect(await opening).toEqual({ opened: false, error: 'apps.local.openNoWindow' })
  })
})

describe('the builds a page can pick from', () => {
  it('are this computer builds by id and name, with whether each is running', async () => {
    expect(await localBuilds()).toEqual([
      { id: STUDIO.id, name: STUDIO.name, running: false },
      { id: LAB.id, name: LAB.name, running: false }
    ])
  })

  it('give the ComfyUI version of each build Desktop knows it for', async () => {
    mocks.builds = [
      { ...STUDIO, version: '0.42.1', port: 8188 },
      { ...LAB, version: null }
    ]

    expect(await localBuilds()).toEqual([
      { id: STUDIO.id, name: STUDIO.name, version: '0.42.1', running: true },
      { id: LAB.id, name: LAB.name, running: false }
    ])
  })

  it('includes only available update labels known to Desktop', async () => {
    mocks.builds = [{ ...STUDIO, updateVersion: 'v0.43.0' }, LAB]
    expect((await localBuilds()).map((build) => build.updateVersion)).toEqual([
      'v0.43.0',
      undefined
    ])
  })

  it('name the app a build is busy with, so the page can mark it Busy', async () => {
    runAccepted('run-1', STUDIO.id, 'remove-background', 1)

    expect(await localBuilds()).toEqual([
      {
        id: STUDIO.id,
        name: STUDIO.name,
        running: false,
        busyWith: { appId: 'remove-background', title: 'Remove Background' }
      },
      { id: LAB.id, name: LAB.name, running: false }
    ])
  })

  it('leave the name out for an app the catalog has no name for, and never name the asking app', async () => {
    runAccepted('run-1', STUDIO.id, 'unlisted-app', 1)
    runAccepted('run-2', LAB.id, 'remove-background', 2)

    const builds = await localBuilds('remove-background')

    expect(builds[0]?.busyWith).toEqual({ appId: 'unlisted-app' })
    expect(builds[1]).not.toHaveProperty('busyWith')
  })

  it('show a build as free again once its run ends', async () => {
    runAccepted('run-1', STUDIO.id, 'remove-background', 1)
    finishRun('run-1', { outcome: 'success', at: 2 })

    expect((await localBuilds())[0]).not.toHaveProperty('busyWith')
  })

  it('can be described for several asking apps with one look at the builds', async () => {
    runAccepted('run-1', STUDIO.id, 'remove-background', 1)

    const [forCutout, forAds] = await localBuildsForEach(['remove-background', 'product-ads'])

    expect(forCutout?.[0]).not.toHaveProperty('busyWith')
    expect(forAds?.[0]?.busyWith).toEqual({
      appId: 'remove-background',
      title: 'Remove Background'
    })
  })

  it('come most recently launched first, which the page labels Last used', async () => {
    mocks.builds = [
      { ...STUDIO, lastLaunchedAt: 100 },
      { ...LAB, lastLaunchedAt: 300 },
      { id: 'inst-never', name: 'Never launched', port: null, lastLaunchedAt: 0 }
    ]

    expect((await localBuilds()).map((build) => build.id)).toEqual([
      LAB.id,
      STUDIO.id,
      'inst-never'
    ])
  })
})

describe('opening a catalog graph in a workspace build', () => {
  const graph = { nodes: [{ id: 1, type: 'SaveImage' }], links: [] }
  const scope = {
    workspaceId: 'team',
    minComfyUIVersion: '0.3.66',
    isCurrent: () => true
  }

  it('opens the editable graph in the selected local build', async () => {
    const build = { ...STUDIO, version: '0.3.66', workspaceId: 'team' }
    mocks.builds = [build]
    mocks.records = [build]
    const entry = new FakeWindow('http://127.0.0.1:8188')
    mocks.windows.set(build.id, entry)
    runLocal(build.id, 8188, 'window')

    expect(
      await openCatalogInComfy(
        PAGE,
        { graph, where: 'local', build: build.id, name: 'Example' },
        scope
      )
    ).toEqual({ opened: true })
    expect(entry.loadedGraphs()).toHaveLength(1)
  })

  function markStarting(id: string): void {
    mocks.starting.add(id)
    for (const listener of [...mocks.lifecycleListeners]) listener()
  }

  function stoppedBuildThatStartsOnCue(): { start: () => void; fail: () => void } {
    const build = { ...STUDIO, version: '0.3.66', workspaceId: 'team' }
    mocks.builds = [build]
    mocks.records = [build]
    let settle: (result: { ok: boolean; message?: string }) => void = () => {}
    mocks.launchOnce.mockImplementation(() => new Promise((resolve) => (settle = resolve)))
    mocks.onBuildStarting.mockImplementation((installation: { id: string }) => {
      windowFor(installation.id, '')
    })
    return {
      start: () => {
        mocks.starting.delete(build.id)
        runLocal(build.id, 8190)
        settle({ ok: true })
      },
      fail: () => {
        mocks.starting.delete(build.id)
        settle({ ok: false, message: 'Port 8190 is in use' })
      }
    }
  }

  const inStudio = { graph, where: 'local', build: STUDIO.id, name: 'Example' } as const

  it('opens the build window as soon as a stopped build starts, then loads the graph once it runs', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    expect(mocks.onBuildStarting, 'no window before the start begins').not.toHaveBeenCalled()
    markStarting(STUDIO.id)
    await vi.waitFor(() =>
      expect(mocks.onBuildStarting).toHaveBeenCalledWith(expect.objectContaining({ id: STUDIO.id }))
    )
    const early = mocks.windows.get(STUDIO.id) as FakeWindow
    build.start()

    expect(await opening).toEqual({ opened: true })
    expect(mocks.windows.get(STUDIO.id), 'the early window is the one that loads').toBe(early)
    expect(early.reloads).toEqual(['http://127.0.0.1:8190/'])
    expect(early.scripts, 'an empty window has no earlier page to mark').not.toContain(
      MARK_PAGE_STALE_SCRIPT
    )
    expect(early.loadedGraphs()).toHaveLength(1)
    expect(mocks.lifecycleListeners.size, 'stops listening once the window is open').toBe(0)
  })

  it('tells a start that fails after its early window opened to show why in that window', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await vi.waitFor(() => expect(mocks.onBuildStarting).toHaveBeenCalled())
    build.fail()

    expect(await opening).toEqual({ opened: false, error: 'Port 8190 is in use' })
    expect(mocks.noteStartHadWindow).toHaveBeenCalledWith(STUDIO.id)
  })

  it('leaves a window the person closed while the build started closed, opens nothing, and reports no error', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await vi.waitFor(() => expect(mocks.onBuildStarting).toHaveBeenCalled())
    mocks.windows.delete(STUDIO.id)
    build.start()

    expect(await opening).toEqual({ opened: false, error: '', dismissed: true })
    expect(mocks.onLaunch, 'no window comes back').not.toHaveBeenCalled()
    expect(mocks.windows.has(STUDIO.id)).toBe(false)
  })

  it('reports no error when the build stops because the person closed the window it was starting in', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await vi.waitFor(() => expect(mocks.onBuildStarting).toHaveBeenCalled())
    mocks.windows.delete(STUDIO.id)
    build.fail()

    expect(await opening).toEqual({ opened: false, error: '', dismissed: true })
  })

  it('closes a recent workflow quietly when the person closed the window its build was starting in', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openSavedWorkflow({ where: 'local', build: STUDIO.id }, 'portrait.json', scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await vi.waitFor(() => expect(mocks.onBuildStarting).toHaveBeenCalled())
    mocks.windows.delete(STUDIO.id)
    build.start()

    expect(await opening).toEqual({ opened: false, error: '', dismissed: true })
  })

  it('still opens the workflow when the early window could not be made', async () => {
    const build = stoppedBuildThatStartsOnCue()
    mocks.onBuildStarting.mockImplementation(() => {
      throw new Error('no window')
    })

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await vi.waitFor(() => expect(mocks.onBuildStarting).toHaveBeenCalled())
    build.start()

    expect(await opening).toEqual({ opened: true })
  })

  it('opens no early window when the build fails before it starts, and says why', async () => {
    const build = stoppedBuildThatStartsOnCue()

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    build.fail()

    expect(await opening).toEqual({ opened: false, error: 'Port 8190 is in use' })
    expect(mocks.onBuildStarting).not.toHaveBeenCalled()
    expect(mocks.noteStartHadWindow).not.toHaveBeenCalled()
    expect(mocks.lifecycleListeners.size).toBe(0)
  })

  it('opens no early window when another window already holds or previews the build', async () => {
    const build = stoppedBuildThatStartsOnCue()
    mocks.hostedElsewhere.add(STUDIO.id)

    const opening = openCatalogInComfy(PAGE, inStudio, scope)
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    markStarting(STUDIO.id)
    await new Promise((resolve) => setTimeout(resolve, 20))
    build.start()

    expect(await opening).toEqual({ opened: true })
    expect(mocks.onBuildStarting).not.toHaveBeenCalled()
    expect(mocks.noteStartHadWindow).not.toHaveBeenCalled()
  })

  it('opens no early window once the workflow page has moved on', async () => {
    stoppedBuildThatStartsOnCue()
    let current = true

    void openCatalogInComfy(PAGE, inStudio, { ...scope, isCurrent: () => current })
    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(1))
    current = false
    markStarting(STUDIO.id)

    await vi.waitFor(() => expect(mocks.lifecycleListeners.size).toBe(0))
    expect(mocks.onBuildStarting).not.toHaveBeenCalled()
  })

  it('refuses to open a build in a different workspace or below the catalog minimum', async () => {
    const other = { ...STUDIO, version: '0.3.67' }
    const old = { ...LAB, version: '0.3.65', workspaceId: 'team' }
    mocks.builds = [other, old]
    mocks.records = [other, old]
    const request = { graph, where: 'local', name: 'Example' } as const

    expect(await openCatalogInComfy(PAGE, { ...request, build: other.id }, scope)).toEqual({
      opened: false,
      error: 'apps.local.openUnknownBuild'
    })
    expect(await openCatalogInComfy(PAGE, { ...request, build: old.id }, scope)).toEqual({
      opened: false,
      error: 'workflowLaunch.updateBuild 0.3.66'
    })
    expect(mocks.launchOnce).not.toHaveBeenCalled()
  })

  it('synchronizes an already-open Cloud window with the selected workspace before import', async () => {
    const entry = new FakeWindow(CLOUD_URL)
    mocks.records.push(CLOUD)
    mocks.windows.set(CLOUD.id, entry)
    runCloud(CLOUD.id)
    mocks.syncCloudWindowWorkspace.mockResolvedValue(true)

    expect(
      await openCatalogInComfy(PAGE, { graph, where: 'cloud', name: 'Example' }, scope)
    ).toEqual({
      opened: true
    })
    expect(mocks.syncCloudWindowWorkspace).toHaveBeenCalledWith(entry, {
      pickerWorkspaceId: 'team'
    })
    expect(entry.loadedGraphs()).toHaveLength(1)
  })

  it('drops a Cloud import once a later launch has moved the same window to another workspace', async () => {
    vi.useFakeTimers()
    const entry = new FakeWindow(CLOUD_URL)
    entry.state = 'starting'
    mocks.records.push(CLOUD)
    mocks.windows.set(CLOUD.id, entry)
    runCloud(CLOUD.id)
    mocks.syncCloudWindowWorkspace.mockResolvedValue(true)
    const request = { graph, where: 'cloud', name: 'Example' } as const

    const first = openCatalogInComfy(PAGE, request, scope)
    await vi.advanceTimersByTimeAsync(1_000)
    const second = openCatalogInComfy(PAGE, request, { ...scope, workspaceId: 'studio' })
    await vi.advanceTimersByTimeAsync(1_000)
    entry.state = 'ready'
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await first).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })
    expect(await second).toEqual({ opened: true })
    expect(entry.loadedGraphs()).toHaveLength(1)
    expect(mocks.syncCloudWindowWorkspace).toHaveBeenLastCalledWith(entry, {
      pickerWorkspaceId: 'studio'
    })
  })
})

describe('refreshing the model lists after a download', () => {
  it('refreshes the open ComfyUI window of that build, and nothing when it has none', async () => {
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8188/')

    expect(await refreshModelListsIn(STUDIO.id)).toBe(true)
    expect(studio.scripts).toEqual([REFRESH_MODEL_LISTS_SCRIPT])
    expect(await refreshModelListsIn(LAB.id)).toBe(false)
  })
})

describe('who owns a Comfy Cloud window while a catalog graph waits to load', () => {
  const graph = { nodes: [{ id: 1, type: 'SaveImage' }], links: [] }
  const request = { graph, where: 'cloud', name: 'Example' } as const
  const scope = { workspaceId: 'team', minComfyUIVersion: null, isCurrent: () => true }

  function cloudWindowStillStarting(): FakeWindow {
    const entry = new FakeWindow(CLOUD_URL)
    entry.state = 'starting'
    mocks.records.push(CLOUD)
    mocks.windows.set(CLOUD.id, entry)
    runCloud(CLOUD.id)
    mocks.syncCloudWindowWorkspace.mockResolvedValue(true)
    return entry
  }

  it('drops the import when the window is focused for another workspace meanwhile', async () => {
    vi.useFakeTimers()
    const entry = cloudWindowStillStarting()

    const opening = openCatalogInComfy(PAGE, request, scope)
    await vi.advanceTimersByTimeAsync(1_000)
    releaseWindowWorkspaceClaim(CLOUD.id)
    entry.state = 'ready'
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await opening).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })
    expect(entry.loadedGraphs()).toHaveLength(0)
  })

  it('lets a launch whose page has gone stop without taking the window from a newer one', async () => {
    vi.useFakeTimers()
    const entry = cloudWindowStillStarting()
    let firstPageOpen = true

    const second = openCatalogInComfy(PAGE, request, scope)
    await vi.advanceTimersByTimeAsync(1_000)
    firstPageOpen = false
    const first = openCatalogInComfy(PAGE, request, { ...scope, isCurrent: () => firstPageOpen })
    await vi.advanceTimersByTimeAsync(1_000)
    entry.state = 'ready'
    await vi.advanceTimersByTimeAsync(1_000)

    expect(await first).toEqual({ opened: false, error: 'workflowLaunch.openFailed' })
    expect(await second).toEqual({ opened: true })
    expect(entry.loadedGraphs()).toHaveLength(1)
  })
})

describe('reopening a workflow saved in a build', () => {
  const scope = { workspaceId: 'team-a', minComfyUIVersion: null, isCurrent: () => true }

  it('asks the editor to open the stored file by its path, under no new name', async () => {
    const build = { ...LAB, workspaceId: 'team-a' }
    mocks.builds = [build]
    mocks.records = [build]
    runLocal(build.id, 8191, 'window')
    const lab = windowFor(build.id, 'http://127.0.0.1:8191/')

    expect(
      await openSavedWorkflow({ where: 'local', build: build.id }, 'portrait.json', scope)
    ).toEqual({ opened: true })

    expect(lab.scripts).toContain(openPersistedWorkflowScript('portrait.json'))
    expect(lab.scripts.join('\n')).not.toContain('(2)')
    expect(lab.loadedGraphs()).toEqual([])
  })

  it('refuses a local build that belongs to another workspace', async () => {
    runLocal(LAB.id, 8191, 'window')
    const lab = windowFor(LAB.id, 'http://127.0.0.1:8191/')

    expect(await openSavedWorkflow({ where: 'local', build: LAB.id }, 'a.json', scope)).toEqual({
      opened: false,
      error: 'apps.local.openUnknownBuild'
    })
    expect(lab.scripts).toEqual([])
  })

  it('moves the Cloud window to the listed workspace before the editor opens the file', async () => {
    const entry = new FakeWindow(CLOUD_URL)
    mocks.records.push(CLOUD)
    mocks.windows.set(CLOUD.id, entry)
    runCloud(CLOUD.id)
    mocks.syncCloudWindowWorkspace.mockResolvedValue(true)

    expect(await openSavedWorkflow({ where: 'cloud' }, 'upscale.json', scope)).toEqual({
      opened: true
    })
    expect(mocks.syncCloudWindowWorkspace).toHaveBeenCalledWith(entry, {
      pickerWorkspaceId: 'team-a'
    })
    expect(entry.scripts).toContain(openPersistedWorkflowScript('upscale.json'))
  })

  it('opens nothing in a Cloud window that could not be moved to the listed workspace', async () => {
    const entry = new FakeWindow(CLOUD_URL)
    mocks.records.push(CLOUD)
    mocks.windows.set(CLOUD.id, entry)
    runCloud(CLOUD.id)
    mocks.syncCloudWindowWorkspace.mockResolvedValue(false)

    expect(await openSavedWorkflow({ where: 'cloud' }, 'upscale.json', scope)).toEqual({
      opened: false,
      error: 'workflowLaunch.openFailed'
    })
    expect(entry.scripts).not.toContain(openPersistedWorkflowScript('upscale.json'))
  })
})

describe('opening the workflow saved in a file', () => {
  const GRAPH = { nodes: [{ id: 1, type: 'SaveImage' }], links: [] }

  it('loads the graph into the build it is asked for, and not the one an app page used', async () => {
    runLocal(STUDIO.id, 8190, 'window')
    runLocal(LAB.id, 8191, 'window')
    const studio = windowFor(STUDIO.id, 'http://127.0.0.1:8190/')
    const lab = windowFor(LAB.id, 'http://127.0.0.1:8191/')

    expect(
      await openEmbeddedWorkflow(
        { where: 'local', build: LAB.id },
        { format: 'graph', data: GRAPH },
        'ComfyUI_00001_'
      )
    ).toEqual({ opened: true })

    expect(lab.loadedGraphs()).toHaveLength(1)
    expect(lab.loadedGraphs()[0]).toContain('"ComfyUI_00001_"')
    expect(studio.loadedGraphs()).toHaveLength(0)
  })

  it('loads a file that only has a prompt into Comfy Cloud', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloud = windowFor(CLOUD.id, CLOUD_URL)

    expect(
      await openEmbeddedWorkflow({ where: 'cloud' }, { format: 'api', data: PROMPT }, 'fox')
    ).toEqual({ opened: true })

    expect(cloud.loaded()).toHaveLength(1)
  })

  it('refuses a prompt that holds a Comfy key and opens nothing', async () => {
    expect(
      await openEmbeddedWorkflow({ where: 'cloud' }, { format: 'api', data: WITH_KEY }, 'x')
    ).toEqual({ opened: false, error: 'apps.local.openCarriesKeys' })
    expect(mocks.launchOnce).not.toHaveBeenCalled()
    expect(mocks.onLaunch).not.toHaveBeenCalled()
  })

  it('refuses a build that is not one of this computer builds', async () => {
    expect(
      await openEmbeddedWorkflow(
        { where: 'local', build: 'inst-gone' },
        { format: 'graph', data: GRAPH },
        'x'
      )
    ).toEqual({ opened: false, error: 'apps.local.openUnknownBuild' })
  })
})

describe('opening a Cloud deployment in the Comfy Cloud window', () => {
  it('starts Comfy Cloud straight at the deployment, then keeps plain Cloud as its address', async () => {
    mocks.records.push(CLOUD)
    mocks.launchQuietly.mockImplementation(async (inst: { id: string }) => {
      runCloud(inst.id)
      windowFor(inst.id, `${CLOUD_URL}?workspace=ws-1&deployment=d1`)
      return { ok: true, cloudDeploymentId: 'd1' }
    })

    expect(await openCloudDeployment('ws-1', 'd1')).toBe(true)

    expect(mocks.launchQuietly).toHaveBeenCalledWith(CLOUD, {
      pickerWorkspaceId: 'ws-1',
      cloudDeploymentId: 'd1'
    })
    expect(mocks.navigatorOpen).not.toHaveBeenCalled()
    expect(mocks.presetPick).not.toHaveBeenCalled()
    expect((mocks.windows.get(CLOUD.id) as FakeWindow).comfyUrl).toBe(CLOUD_URL)
    expect((mocks.windows.get(CLOUD.id) as FakeWindow).shown).toBe(true)
  })

  it('picks the deployment for the Cloud page before an open window loads it', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    windowFor(CLOUD.id, CLOUD_URL)
    mocks.presetPick.mockImplementationOnce(async () => {
      mocks.steps.push('pick')
      return true
    })
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      mocks.steps.push('load')
      return 'loaded'
    })

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.presetPick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', 'd1')
    expect(mocks.steps).toEqual(['pick', 'load'])
  })

  it('moves an open Comfy Cloud window to the deployment in one load', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    windowFor(CLOUD.id, CLOUD_URL)

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.launchQuietly).not.toHaveBeenCalled()
    expect(mocks.syncCloudWindowWorkspace).not.toHaveBeenCalled()
    expect(mocks.navigatorOpen).toHaveBeenCalledExactlyOnceWith(
      `${CLOUD_URL}?workspace=ws-2&deployment=d1`
    )
  })

  it('opens a deployment inside the already-running pinned Cloud preview', async () => {
    const preview = 'https://pr-42.testenvs.comfy.org'
    vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', preview)
    vi.resetModules()
    try {
      const { openCloudDeployment: openPreviewDeployment } = await import('./openInComfy')
      mocks.records.push(CLOUD)
      runCloud(CLOUD.id, preview)
      windowFor(CLOUD.id, preview)

      expect(await openPreviewDeployment('ws-2', 'd1')).toBe(true)
      expect(mocks.navigatorOpen).toHaveBeenCalledExactlyOnceWith(
        `${preview}/?workspace=ws-2&deployment=d1`
      )
    } finally {
      vi.unstubAllGlobals()
      vi.resetModules()
    }
  })

  it('remembers the pick it made in an open window, so a plain Cloud open can undo it', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    windowFor(CLOUD.id, CLOUD_URL)

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.rememberPick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', 'd1', {
      value: 'ws-2|d-old'
    })
  })

  it('remembers no pick that could not be written', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    windowFor(CLOUD.id, CLOUD_URL)
    mocks.presetPick.mockResolvedValueOnce(false)

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.rememberPick).not.toHaveBeenCalled()
  })

  it('reopens a closed Comfy Cloud window straight at the deployment while Cloud still runs', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)

    expect(await openCloudDeployment('ws-1', 'd2')).toBe(true)

    expect(mocks.presetPick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-1', 'd2')
    expect(mocks.onLaunch).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ url: `${CLOUD_URL}?workspace=ws-1&deployment=d2` })
    )
    expect(mocks.navigatorOpen).not.toHaveBeenCalled()
    expect((mocks.windows.get(CLOUD.id) as FakeWindow).comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-1`)
    expect(mocks.rememberPick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-1', 'd2', {
      value: 'ws-2|d-old'
    })
  })

  it('leaves the pick alone when the earlier pick cannot be read', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    mocks.savedPick.mockResolvedValueOnce('unreadable')

    expect(await openCloudDeployment('ws-1', 'd2')).toBe(true)

    expect(mocks.presetPick).not.toHaveBeenCalled()
    expect(mocks.rememberPick).not.toHaveBeenCalled()
  })

  it('keeps the new workspace and leaves the deployment title off when the picker moves during the start', async () => {
    mocks.records.push(CLOUD)
    let cloudWindow: FakeWindow | undefined
    mocks.launchQuietly.mockImplementation(async (inst: { id: string }) => {
      runCloud(inst.id)
      cloudWindow = windowFor(inst.id, `${CLOUD_URL}?workspace=ws-2`)
      return { ok: true }
    })

    expect(await openCloudDeployment('ws-1', 'd1', 'hunyuan-prod')).toBe(true)

    expect(mocks.navigatorOpen).not.toHaveBeenCalled()
    expect(cloudWindow?.shown).toBe(true)
    expect(cloudWindow?.titleBarText).not.toBe('hunyuan-prod')
    expect(cloudWindow?.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-2`)
  })

  it('does nothing more when the Cloud start is cancelled', async () => {
    mocks.records.push(CLOUD)
    mocks.launchQuietly.mockResolvedValueOnce({ ok: false, cancelled: true })

    expect(await openCloudDeployment('ws-1', 'd1')).toBe(true)

    expect(mocks.windows.has(CLOUD.id)).toBe(false)
  })

  it('shows the deployment name in the Comfy Cloud title bar', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, CLOUD_URL)

    expect(await openCloudDeployment('ws-1', 'd1', 'hunyuan-prod')).toBe(true)

    expect(cloudWindow.titleBarText).toBe('hunyuan-prod')
    expect(cloudWindow.titleBarView.webContents.send).toHaveBeenCalledWith(
      'comfy-titlebar:title-changed',
      'hunyuan-prod'
    )
  })

  it('leaves an open Comfy Cloud window, its pick and its title alone when the person stays on unsaved work', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    })

    expect(await openCloudDeployment('ws-2', 'd1', 'hunyuan-prod')).toBe(true)

    expect(mocks.restorePick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', {
      value: 'ws-2|d-old'
    })
    expect(cloudWindow.titleBarText).toBe('Comfy Cloud')
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-1`)
    expect((cloudWindow as unknown as { leaveConsent: unknown }).leaveConsent).toBeNull()
    expect(mocks.rememberPick).not.toHaveBeenCalled()
  })

  it('asks before leaving unsaved work, then retries a failed load in the deployment workspace', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    let consentWhileLoading: unknown
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      consentWhileLoading = (cloudWindow as unknown as { leaveConsent: unknown }).leaveConsent
      return 'loaded'
    })

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(consentWhileLoading).toBe('ask')
    expect(mocks.restorePick).not.toHaveBeenCalled()
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-2`)
  })

  it('puts back an explicit Comfy Cloud pick when the person stays', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.savedPick.mockResolvedValueOnce({ value: 'ws-2|' })
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    })

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.restorePick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', {
      value: 'ws-2|'
    })
  })

  it('clears the pick again when the person stays and the workspace had none', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.savedPick.mockResolvedValueOnce(null)
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    })

    expect(await openCloudDeployment('ws-2', 'd1')).toBe(true)

    expect(mocks.restorePick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', null)
  })

  it('keeps the pick and points a reload at the deployment workspace when the load fails', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.navigatorOpen.mockRejectedValueOnce(new Error('ERR_CONNECTION_RESET'))

    expect(await openCloudDeployment('ws-2', 'd1', 'hunyuan-prod')).toBe(true)

    expect(mocks.restorePick).not.toHaveBeenCalled()
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-2`)
    expect(cloudWindow.titleBarText).toBe('hunyuan-prod')
  })

  it('leaves the address, title and pick to a newer navigation that took over the window', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.navigatorOpen.mockResolvedValueOnce('superseded')

    expect(await openCloudDeployment('ws-2', 'd1', 'hunyuan-prod')).toBe(true)

    expect(mocks.restorePick).not.toHaveBeenCalled()
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-1`)
    expect(cloudWindow.titleBarText).toBe('Comfy Cloud')
  })

  it('leaves the window alone when its page moved on while the deployment loaded', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.navigatorOpen.mockImplementationOnce(async () => {
      cloudWindow.comfyUrl = `${CLOUD_URL}?workspace=ws-3`
      return 'loaded'
    })

    expect(await openCloudDeployment('ws-2', 'd1', 'hunyuan-prod')).toBe(true)

    expect(mocks.restorePick).not.toHaveBeenCalled()
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-3`)
    expect(cloudWindow.titleBarText).toBe('Comfy Cloud')
  })

  it('runs a second open only after the first settles, so each Stay puts back its own pick', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    const refuse = async (): Promise<string> => {
      ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    }
    let refuseFirst: () => void = () => {}
    mocks.savedPick
      .mockResolvedValueOnce({ value: 'ws-2|d-old' })
      .mockResolvedValueOnce({ value: 'ws-3|' })
    mocks.navigatorOpen
      .mockImplementationOnce(
        () =>
          new Promise<string>((_resolve, reject) => {
            refuseFirst = () => {
              ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
              reject(new Error('ERR_ABORTED'))
            }
          })
      )
      .mockImplementationOnce(refuse)

    const first = openCloudDeployment('ws-2', 'd1', 'first')
    await vi.waitFor(() => expect(mocks.navigatorOpen).toHaveBeenCalledTimes(1))
    const second = openCloudDeployment('ws-3', 'd2', 'second')
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(mocks.presetPick).toHaveBeenCalledTimes(1)
    refuseFirst()

    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(mocks.restorePick.mock.calls).toEqual([
      [CLOUD, CLOUD_URL, 'ws-2', { value: 'ws-2|d-old' }],
      [CLOUD, CLOUD_URL, 'ws-3', { value: 'ws-3|' }]
    ])
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-1`)
    expect(cloudWindow.titleBarText).toBe('Comfy Cloud')
  })

  it('reads the pick a second open in the same workspace puts back only after the first settled', async () => {
    mocks.records.push(CLOUD)
    runCloud(CLOUD.id)
    const cloudWindow = windowFor(CLOUD.id, `${CLOUD_URL}?workspace=ws-1`)
    mocks.savedPick
      .mockResolvedValueOnce({ value: 'ws-2|d-old' })
      .mockResolvedValueOnce({ value: 'ws-2|d1' })
    mocks.navigatorOpen.mockResolvedValueOnce('loaded').mockImplementationOnce(async () => {
      ;(cloudWindow as unknown as { leaveConsent: string }).leaveConsent = 'refused'
      throw new Error('ERR_ABORTED')
    })

    const first = openCloudDeployment('ws-2', 'd1', 'first')
    const second = openCloudDeployment('ws-2', 'd2', 'second')

    expect(await first).toBe(true)
    expect(await second).toBe(true)
    expect(mocks.restorePick).toHaveBeenCalledExactlyOnceWith(CLOUD, CLOUD_URL, 'ws-2', {
      value: 'ws-2|d1'
    })
    expect(cloudWindow.comfyUrl).toBe(`${CLOUD_URL}?workspace=ws-2`)
    expect(cloudWindow.titleBarText).toBe('first')
  })

  it('says no when there is no Comfy Cloud to open it in', async () => {
    expect(await openCloudDeployment('ws-1', 'd1')).toBe(false)
    expect(mocks.launchQuietly).not.toHaveBeenCalled()
  })
})
