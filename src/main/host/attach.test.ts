import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as IpcModule from '../lib/ipc'
import type * as ProcessErrorHandlersModule from '../lib/processErrorHandlers'
import type * as SettingsModule from '../settings'
import type * as RegistryModule from './registry'

const mocks = vi.hoisted(() => ({
  forwardDatadogError: vi.fn((_payload: { source: string; level?: string }) => {}),
  stopRunning: vi.fn(async (_id?: string) => {}),
  keepComfyRunning: undefined as boolean | undefined,
  openOrFocusHome: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: { showMessageBox: vi.fn() },
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))
vi.mock('../lib/ipc', async (importOriginal) => ({
  ...(await importOriginal<typeof IpcModule>()),
  stopRunning: (id?: string) => mocks.stopRunning(id)
}))
vi.mock('../settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>()
  return {
    ...actual,
    get: (key: string) =>
      key === 'keepComfyRunningWhenWindowCloses' ? mocks.keepComfyRunning : actual.get(key)
  }
})
vi.mock('./registry', async (importOriginal) => ({
  ...(await importOriginal<typeof RegistryModule>()),
  openOrFocusHomeHostWindow: (page?: string) => mocks.openOrFocusHome(page)
}))
vi.mock('../lib/firebaseAuthIdentity', () => ({
  activateFirebaseAuthReporter: () => {},
  deactivateFirebaseAuthReporter: () => {}
}))
vi.mock('../lib/processErrorHandlers', async (importOriginal) => ({
  ...(await importOriginal<typeof ProcessErrorHandlersModule>()),
  forwardDatadogError: (payload: { source: string; level?: string }) =>
    mocks.forwardDatadogError(payload)
}))
vi.mock('../lib/comfyDownloadManager', () => ({
  attachSessionDownloadHandler: () => {}
}))

import type { InstallationRecord } from '../installations'
import {
  _beginLaunch,
  _endLaunch,
  _operationAborts,
  _runningSessions,
  launchHadWindow,
  type SessionInfo
} from '../lib/ipc/shared'
import { attachInstall, setAttachFactories } from './attach'
import { CRASH_RELOAD_DELAYS_MS, navigatorFor } from './buildNavigator'
import { comfyWindows, getEntryByInstallationId, nextWindowKey } from './registry'
import type { ComfyWindowEntry } from './registry'

const STUDIO = 'studio'

function openWindow(): ComfyWindowEntry {
  const contents = {
    isDestroyed: () => false,
    on: () => {},
    off: () => {},
    loadURL: () => {},
    send: () => {},
    session: {}
  }
  const entry = {
    windowKey: nextWindowKey(),
    window: { isFocused: () => false, isDestroyed: () => false, setTitle: () => {} },
    comfyView: { webContents: contents },
    titleBarView: { webContents: { isDestroyed: () => true } },
    installationId: null,
    comfyUrl: '',
    _installCleanup: null
  } as unknown as ComfyWindowEntry
  comfyWindows.set(entry.windowKey, entry)
  return entry
}

function showBuild(entry: ComfyWindowEntry, isLocal: boolean): void {
  const installation = { id: STUDIO, name: 'Studio', sourceId: 'standalone' } as InstallationRecord
  attachInstall(entry, {
    installation,
    comfyUrl: isLocal ? 'http://127.0.0.1:8188' : 'https://cloud.comfy.org',
    isLocal
  })
}

beforeEach(() => {
  comfyWindows.clear()
  _runningSessions.clear()
  _operationAborts.clear()
  mocks.stopRunning.mockClear()
  mocks.forwardDatadogError.mockClear()
  mocks.keepComfyRunning = undefined
  setAttachFactories({
    comfyZoomResets: new Map(),
    relaunchStates: new Map(),
    computeInstallUpdateAvailable: async () => ({ available: false })
  })
})

describe('closing the window of a build, with keepComfyRunningWhenWindowCloses off', () => {
  beforeEach(() => {
    mocks.keepComfyRunning = false
  })

  it('stops the ComfyUI on this computer', () => {
    _runningSessions.set(STUDIO, { port: 8188, mode: 'window', proc: null } as SessionInfo)
    const entry = openWindow()
    showBuild(entry, true)

    entry._installCleanup?.()

    expect(mocks.stopRunning).toHaveBeenCalledWith(STUDIO)
    expect(_runningSessions.get(STUDIO)?.hadWindow).toBeUndefined()
  })

  it('ends a cloud session', () => {
    const entry = openWindow()
    showBuild(entry, false)

    entry._installCleanup?.()

    expect(mocks.stopRunning).toHaveBeenCalledWith(STUDIO)
  })
})

describe('closing the window of a build', () => {
  it('leaves the ComfyUI on this computer running when keepComfyRunningWhenWindowCloses is absent', () => {
    const entry = openWindow()
    showBuild(entry, true)

    entry._installCleanup?.()

    expect(mocks.stopRunning).not.toHaveBeenCalled()
    expect(entry.installationId).toBeNull()
    expect(getEntryByInstallationId(STUDIO)).toBeUndefined()
  })

  it('leaves the ComfyUI on this computer running when keepComfyRunningWhenWindowCloses is true', () => {
    mocks.keepComfyRunning = true
    const entry = openWindow()
    showBuild(entry, true)

    entry._installCleanup?.()

    expect(mocks.stopRunning).not.toHaveBeenCalled()
  })

  it('remembers that the ComfyUI it leaves running had a window, so Home can open one again', () => {
    _runningSessions.set(STUDIO, { port: 8188, mode: 'console', proc: null } as SessionInfo)
    const entry = openWindow()
    showBuild(entry, true)

    entry._installCleanup?.()

    expect(_runningSessions.get(STUDIO)?.hadWindow).toBe(true)
  })

  it('ends a cloud session, which has nothing to keep running', () => {
    const entry = openWindow()
    showBuild(entry, false)

    entry._installCleanup?.()

    expect(mocks.stopRunning).toHaveBeenCalledWith(STUDIO)
  })
})

describe('a window for one Cloud deployment', () => {
  const CLOUD = { id: 'cloud', name: 'Comfy Cloud', sourceId: 'cloud' } as InstallationRecord

  function showDeployment(entry: ComfyWindowEntry, deploymentId: string): void {
    attachInstall(entry, {
      installation: CLOUD,
      comfyUrl: `https://cloud.comfy.org/?workspace=ws-1&deployment=${deploymentId}`,
      isLocal: false,
      cloudDeploymentId: deploymentId
    })
  }

  it('sits beside the Comfy Cloud window instead of taking its place', () => {
    const cloud = openWindow()
    attachInstall(cloud, {
      installation: CLOUD,
      comfyUrl: 'https://cloud.comfy.org',
      isLocal: false
    })
    const deployment = openWindow()
    showDeployment(deployment, 'd1')

    expect(deployment.cloudDeploymentId).toBe('d1')
    expect(getEntryByInstallationId(CLOUD.id)).toBe(cloud)
  })

  it('closes without ending the Comfy Cloud session or the Comfy Cloud window', () => {
    _runningSessions.set(CLOUD.id, { port: 0, mode: 'window', proc: null } as SessionInfo)
    const cloud = openWindow()
    attachInstall(cloud, {
      installation: CLOUD,
      comfyUrl: 'https://cloud.comfy.org',
      isLocal: false
    })
    const deployment = openWindow()
    showDeployment(deployment, 'd1')

    deployment._installCleanup?.()

    expect(mocks.stopRunning).not.toHaveBeenCalled()
    expect(deployment.installationId).toBeNull()
    expect(deployment.cloudDeploymentId).toBeNull()
    expect(getEntryByInstallationId(CLOUD.id)).toBe(cloud)
  })

  it('resets the zoom of its own page only', () => {
    const zooms = new Map<string, unknown>()
    setAttachFactories({
      comfyZoomResets: zooms as never,
      relaunchStates: new Map(),
      computeInstallUpdateAvailable: async () => ({ available: false })
    })
    const deployment = openWindow()
    showDeployment(deployment, 'd1')

    expect(deployment.resetZoom).toBeTypeOf('function')
    expect(zooms.has(CLOUD.id)).toBe(false)
  })
})

describe('closing the window of a build while its ComfyUI starts again', () => {
  it('leaves the start running and remembers its window closed, so the start opens none', () => {
    const entry = openWindow()
    showBuild(entry, true)
    const launch = _beginLaunch(STUDIO)
    _operationAborts.set(STUDIO, launch.abort)
    try {
      entry._installCleanup?.()

      expect(launch.abort.signal.aborted).toBe(false)
      expect(launchHadWindow(STUDIO)).toBe(true)
    } finally {
      _endLaunch(STUDIO, launch)
    }
  })

  it('cancels the start when keepComfyRunningWhenWindowCloses is off, as closing stops ComfyUI', () => {
    mocks.keepComfyRunning = false
    const entry = openWindow()
    showBuild(entry, true)
    const launch = _beginLaunch(STUDIO)
    _operationAborts.set(STUDIO, launch.abort)
    try {
      entry._installCleanup?.()

      expect(launch.abort.signal.aborted).toBe(true)
      expect(launchHadWindow(STUDIO)).toBe(false)
    } finally {
      _endLaunch(STUDIO, launch)
    }
  })

  it('still cancels an update running for that build', () => {
    const entry = openWindow()
    showBuild(entry, true)
    const update = new AbortController()
    _operationAborts.set(STUDIO, update)

    entry._installCleanup?.()

    expect(update.signal.aborted).toBe(true)
  })
})

function openWindowWithIpc(): {
  entry: ComfyWindowEntry
  sendFromPage: (channel: string, ...args: unknown[]) => void
  emitContents: (event: string, ...args: unknown[]) => void
  flashFrame: ReturnType<typeof vi.fn>
} {
  const entry = openWindow()
  const mainFrame = { processId: 3, routingId: 1, url: 'http://127.0.0.1:8188/' }
  const contentsListeners: Array<[string, (...args: unknown[]) => void]> = []
  const contents = entry.comfyView.webContents as unknown as Record<string, unknown>
  contents.mainFrame = mainFrame
  contents.on = (event: string, listener: (...args: unknown[]) => void) => {
    contentsListeners.push([event, listener])
  }
  const emitContents = (event: string, ...args: unknown[]): void => {
    for (const [name, listener] of contentsListeners) if (name === event) listener(...args)
  }
  const flashFrame = vi.fn()
  Object.assign(entry.window, { flashFrame, on: () => {}, removeListener: () => {} })
  return {
    entry,
    flashFrame,
    emitContents,
    sendFromPage: (channel, ...args) =>
      emitContents('ipc-message', { sender: contents, senderFrame: mainFrame }, channel, ...args)
  }
}

describe('a build page waiting on the user', () => {
  it('flashes the unfocused window when the page reports it needs the user, and stops on detach', () => {
    const { entry, sendFromPage, flashFrame } = openWindowWithIpc()
    showBuild(entry, true)

    sendFromPage('desktop2-attention-needed', true)
    entry._installCleanup?.()

    expect(flashFrame.mock.calls).toEqual([[true], [false]])
  })

  it('ignores attention, theme and script injection on a different site', () => {
    const { entry, sendFromPage, flashFrame, emitContents } = openWindowWithIpc()
    showBuild(entry, true)
    const page = entry.comfyView.webContents
    const executeJavaScript = vi.fn()
    const url = 'https://elsewhere.example/'
    Object.assign(page.mainFrame, { url })
    Object.assign(page, { getURL: () => url, executeJavaScript })

    emitContents('dom-ready')
    sendFromPage('desktop2-attention-needed', true)
    sendFromPage('desktop2-theme-report', { bg: '#123456' })

    expect(flashFrame).not.toHaveBeenCalled()
    expect(entry.lastTheme?.bg).not.toBe('#123456')
    expect(executeJavaScript).not.toHaveBeenCalled()
  })

  it('ignores a report that is not exactly true', () => {
    const { entry, sendFromPage, flashFrame } = openWindowWithIpc()
    showBuild(entry, true)

    sendFromPage('desktop2-attention-needed', 'yes')

    expect(flashFrame).not.toHaveBeenCalled()
  })

  it('ends the wait when the page is replaced, so the next page can ask again', () => {
    const { entry, sendFromPage, emitContents, flashFrame } = openWindowWithIpc()
    showBuild(entry, true)

    sendFromPage('desktop2-attention-needed', true)
    emitContents('did-navigate')
    sendFromPage('desktop2-attention-needed', true)

    expect(flashFrame.mock.calls).toEqual([[true], [false], [true]])
  })
})

describe('a build page asking for Home', () => {
  function openBuildPage(firstUseMode: ComfyWindowEntry['firstUseMode']): {
    sendFromPage: (channel: string) => void
  } {
    mocks.openOrFocusHome.mockClear()
    const { entry, sendFromPage } = openWindowWithIpc()
    entry.firstUseMode = firstUseMode
    showBuild(entry, true)
    return { sendFromPage }
  }

  it.each(['none', 'loading-lockdown'] as const)(
    'opens or focuses the Home window, as the title bar Home button does, in first-use mode %s',
    (mode) => {
      const { sendFromPage } = openBuildPage(mode)

      sendFromPage('desktop2-show-home')

      expect(mocks.openOrFocusHome.mock.calls).toEqual([['home']])
    }
  )

  it.each(['consent-lockdown', 'post-consent'] as const)(
    'does nothing during first-use %s, while the title bar hides Home',
    (mode) => {
      const { sendFromPage } = openBuildPage(mode)

      sendFromPage('desktop2-show-home')

      expect(mocks.openOrFocusHome).not.toHaveBeenCalled()
    }
  )
})

describe('a window opened while its build is still starting', () => {
  it('loads no page, even on a refresh, until the build runs and gives it an address', () => {
    const entry = openWindow()
    const loadURL = vi.fn(async () => {})
    Object.assign(entry.comfyView.webContents, { loadURL, stop: vi.fn() })
    const installation = {
      id: STUDIO,
      name: 'Studio',
      sourceId: 'standalone'
    } as InstallationRecord

    attachInstall(entry, { installation, comfyUrl: '', isLocal: true })
    navigatorFor(entry).refresh()

    expect(getEntryByInstallationId(STUDIO), 'the window belongs to the build').toBe(entry)
    expect(loadURL, 'nothing to load before ComfyUI runs').not.toHaveBeenCalled()
  })
})

describe('a build window whose page keeps crashing', () => {
  function openCrashingWindow(reason = 'launch-failed'): {
    entry: ComfyWindowEntry
    crash: () => void
    loadURL: ReturnType<typeof vi.fn>
  } {
    const entry = openWindow()
    const listeners: Array<[string, (...args: unknown[]) => void]> = []
    const loadURL = vi.fn(async () => {})
    Object.assign(entry.comfyView.webContents, {
      loadURL,
      stop: vi.fn(),
      getURL: () => 'https://cloud.comfy.org',
      on: (event: string, listener: (...args: unknown[]) => void) => {
        listeners.push([event, listener])
      }
    })
    const crash = (): void => {
      for (const [name, listener] of listeners) {
        if (name === 'render-process-gone') listener({}, { reason, exitCode: 18 })
      }
    }
    return { entry, crash, loadURL }
  }

  const sources = (): string[] => mocks.forwardDatadogError.mock.calls.map(([p]) => p.source)

  it('recovers a native crash without forwarding a second Datadog error', () => {
    const { entry, crash, loadURL } = openCrashingWindow('crashed')
    showBuild(entry, false)
    loadURL.mockClear()

    crash()

    expect(sources()).toEqual([])
    expect(loadURL).toHaveBeenCalledTimes(1)
  })

  it('reports a launch failure and reloads the page right away the first time', () => {
    const { entry, crash, loadURL } = openCrashingWindow()
    showBuild(entry, false)
    loadURL.mockClear()

    crash()

    expect(sources()).toEqual(['comfy-window-render-process-gone'])
    expect(loadURL).toHaveBeenCalledTimes(1)
  })

  it('stops reloading after repeated crashes and reports that once as critical', () => {
    vi.useFakeTimers()
    try {
      const { entry, crash } = openCrashingWindow()
      showBuild(entry, false)

      for (const delay of CRASH_RELOAD_DELAYS_MS) {
        crash()
        vi.advanceTimersByTime(delay)
      }
      expect(sources()).not.toContain('comfy-window-crash-reloads-stopped')

      crash()

      const stopped = mocks.forwardDatadogError.mock.calls
        .map(([p]) => p)
        .filter((p) => p.source === 'comfy-window-crash-reloads-stopped')
      expect(stopped).toHaveLength(1)
      expect(stopped[0]?.level).toBe('critical')
    } finally {
      vi.useRealTimers()
    }
  })
})
