import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type * as SystemModalModule from '../popups/systemModal'
import type * as SettingsModule from '../settings'
import zh from '@comfyorg/shell-ui/locales/zh.json'

const mocks = vi.hoisted(() => ({
  confirmBeforeClosing: false,
  appsBuildRunning: false,
  agrees: true,
  asked: [] as {
    spec: {
      title?: string
      message: string
      confirmLabel?: string
      cancelLabel?: string
      confirmStyle?: string
      secondaryLabel?: string
      note?: string
      details?: { label?: string; items: string[] }[]
    }
    callback?: (action: 'confirm' | 'secondary' | 'cancel') => void
  }[],
  locale: 'en' as 'en' | 'zh',
  stopAppsBuilds: vi.fn(async () => {}),
  keepComfyRunning: undefined as boolean | undefined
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

vi.mock('../lib/i18n', async () => {
  const { translateMessage } = await import('../lib/localeTestHelper')
  return {
    t: (key: string, params?: Record<string, string | number>) =>
      translateMessage(mocks.locale, key, params)
  }
})

vi.mock('../apps/localComfy', () => ({
  hasBuildsRunningForAppsOnly: () => mocks.appsBuildRunning,
  stopEveryBuildRunningForAppsOnly: () => mocks.stopAppsBuilds()
}))
vi.mock('../auth/firebaseBridge/restoreParentWindow', () => ({ restoreParentWindow: vi.fn() }))
vi.mock('../popups/systemModal', async (importOriginal) => ({
  ...(await importOriginal<typeof SystemModalModule>()),
  openSystemModalAsync: async (options: (typeof mocks.asked)[number]) => {
    mocks.asked.push(options)
    if (options.spec.secondaryLabel) options.callback?.(mocks.agrees ? 'secondary' : 'confirm')
    return mocks.agrees
  }
}))
vi.mock('../settings', async (importOriginal) => {
  const actual = await importOriginal<typeof SettingsModule>()
  return {
    ...actual,
    get: (key: string) =>
      key === 'confirmBeforeClosingWindow'
        ? mocks.confirmBeforeClosing
        : key === 'keepComfyRunningWhenWindowCloses'
          ? mocks.keepComfyRunning
          : actual.get(key)
  }
})

import { confirmHostWindowClose } from './createHostWindow'
import { forgetAgreedWork, workStoppedBy } from './interruptedWork'
import { confirmQuitStopsInstalls, quitNeedsInstallAnswer } from './installQuitPrompt'
import { trackUnfinishedShares } from '../devplatform/unfinishedShares'
import * as ipc from '../lib/ipc'
import { markInstallRunning, markInstallSettled } from '../lib/ipc/installationVisibility'
import { _beginLaunch, _endLaunch, _runningSessions, type SessionInfo } from '../lib/ipc/shared'
import {
  comfyWindows,
  dropInstallationIndex,
  indexInstallationId,
  nextWindowKey,
  type ComfyWindowEntry
} from './registry'
import {
  closeAllHostWindows,
  confirmAndCloseAllHostWindows,
  confirmCloseInstanceWindow,
  detachOrphanedInstallHosts,
  preClearedClose,
  returnToDashboard
} from './detach'

interface FakeWindow {
  destroyed: boolean
  closed: boolean
  isDestroyed: () => boolean
  close: () => void
}

function makeWindow(opts: { destroyed?: boolean } = {}): FakeWindow {
  const win: FakeWindow = {
    destroyed: opts.destroyed ?? false,
    closed: false,
    isDestroyed: () => win.destroyed,
    close: () => {
      win.closed = true
    }
  }
  return win
}

function makeEntry(window: FakeWindow): ComfyWindowEntry {
  return {
    windowKey: nextWindowKey(),
    window: window as unknown as ComfyWindowEntry['window'],
    comfyView: {} as ComfyWindowEntry['comfyView'],
    titleBarView: { webContents: {} } as unknown as ComfyWindowEntry['titleBarView'],
    panelView: null,
    activePanel: 'comfy',
    lastTheme: { bg: '#000', text: '#fff' },
    layoutViews: () => {},
    comfyUrl: '',
    installationId: null,
    constructedPartition: null,
    firstUseMode: 'none',
    titleBarText: '',
    sourceCategory: null,
    previewInstallationId: null,
    coldStartPendingReveal: false,
    _installCleanup: null,
    detachInstall: () => {}
  }
}

async function confirmAndCloseHostWindow(window: Electron.BrowserWindow): Promise<void> {
  const entry = [...comfyWindows.values()].find((candidate) => candidate.window === window)!
  if (
    await confirmHostWindowClose(window, entry.windowKey, {
      consultPanelRendererClose: async () => 'defer',
      confirmCloseInstanceWindow,
      quitNeedsInstallAnswer,
      confirmQuitStopsInstalls,
      preClearedClose
    })
  )
    window.close()
}

beforeEach(() => {
  forgetAgreedWork()
  comfyWindows.clear()
  _runningSessions.clear()
})

afterEach(() => {
  comfyWindows.clear()
  _runningSessions.clear()
  mocks.keepComfyRunning = undefined
})

describe('closeAllHostWindows', () => {
  it('calls close() on every live host window', () => {
    const a = makeWindow()
    const b = makeWindow()
    const c = makeWindow()
    const entryA = makeEntry(a)
    const entryB = makeEntry(b)
    const entryC = makeEntry(c)
    comfyWindows.set(entryA.windowKey, entryA)
    comfyWindows.set(entryB.windowKey, entryB)
    comfyWindows.set(entryC.windowKey, entryC)

    closeAllHostWindows()

    expect(a.closed).toBe(true)
    expect(b.closed).toBe(true)
    expect(c.closed).toBe(true)
  })

  it('skips windows that are already destroyed', () => {
    const live = makeWindow()
    const dead = makeWindow({ destroyed: true })
    const entryLive = makeEntry(live)
    const entryDead = makeEntry(dead)
    comfyWindows.set(entryLive.windowKey, entryLive)
    comfyWindows.set(entryDead.windowKey, entryDead)

    closeAllHostWindows()

    expect(live.closed).toBe(true)
    expect(dead.closed).toBe(false)
  })

  it('is safe to call when no windows are open', () => {
    expect(() => closeAllHostWindows()).not.toThrow()
  })

  it('snapshots the entry list so a synchronous closed-callback delete during iteration does not skip windows', () => {
    const a = makeWindow()
    const b = makeWindow()
    const entryA = makeEntry(a)
    const entryB = makeEntry(b)
    comfyWindows.set(entryA.windowKey, entryA)
    comfyWindows.set(entryB.windowKey, entryB)
    a.close = () => {
      a.closed = true
      comfyWindows.delete(entryA.windowKey)
    }
    b.close = () => {
      b.closed = true
      comfyWindows.delete(entryB.windowKey)
    }

    closeAllHostWindows()

    expect(a.closed).toBe(true)
    expect(b.closed).toBe(true)
  })
})

describe('detachOrphanedInstallHosts', () => {
  function makeInstallEntry(installationId: string | null): ComfyWindowEntry {
    const win = makeWindow()
    const entry = makeEntry(win)
    entry.installationId = installationId
    entry.detachInstall = vi.fn()
    return entry
  }

  it('detaches install-backed entries whose install id is no longer in the registry', () => {
    const live = makeInstallEntry('inst-A')
    const orphan = makeInstallEntry('inst-B')
    comfyWindows.set(live.windowKey, live)
    comfyWindows.set(orphan.windowKey, orphan)

    detachOrphanedInstallHosts(new Set(['inst-A']))

    expect(live.detachInstall).not.toHaveBeenCalled()
    expect(orphan.detachInstall).toHaveBeenCalledTimes(1)
  })

  it('leaves chooser hosts (no installationId) untouched', () => {
    const chooser = makeInstallEntry(null)
    comfyWindows.set(chooser.windowKey, chooser)

    detachOrphanedInstallHosts(new Set())

    expect(chooser.detachInstall).not.toHaveBeenCalled()
  })

  it('skips destroyed windows', () => {
    const dead = makeInstallEntry('inst-X')
    ;(dead.window as unknown as FakeWindow).destroyed = true
    comfyWindows.set(dead.windowKey, dead)

    detachOrphanedInstallHosts(new Set())

    expect(dead.detachInstall).not.toHaveBeenCalled()
  })

  it('is safe when comfyWindows is empty', () => {
    expect(() => detachOrphanedInstallHosts(new Set(['inst-A']))).not.toThrow()
  })
})

describe('preClearedClose', () => {
  it('reports membership for added windows and ignores unknowns', () => {
    const a = makeWindow()
    const b = makeWindow()
    expect(preClearedClose.has(a as unknown as Electron.BrowserWindow)).toBe(false)
    preClearedClose.add(a as unknown as Electron.BrowserWindow)
    expect(preClearedClose.has(a as unknown as Electron.BrowserWindow)).toBe(true)
    expect(preClearedClose.has(b as unknown as Electron.BrowserWindow)).toBe(false)
  })

  it('drops membership on delete()', () => {
    const a = makeWindow()
    preClearedClose.add(a as unknown as Electron.BrowserWindow)
    expect(preClearedClose.delete(a as unknown as Electron.BrowserWindow)).toBe(true)
    expect(preClearedClose.has(a as unknown as Electron.BrowserWindow)).toBe(false)
  })
})

describe('closing the last Desktop window while an app uses a ComfyUI Desktop started for it', () => {
  function openDashboard(): FakeWindow {
    const win = makeWindow()
    const entry = makeEntry(win)
    comfyWindows.set(entry.windowKey, entry)
    return win
  }

  beforeEach(() => {
    mocks.keepComfyRunning = false
    mocks.confirmBeforeClosing = true
    mocks.appsBuildRunning = true
    mocks.agrees = true
    mocks.asked = []
    mocks.stopAppsBuilds.mockClear()
  })

  it('asks first, and Cancel keeps both the window and that ComfyUI', async () => {
    mocks.agrees = false
    const win = openDashboard()

    await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

    expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
      'Close this window? This stops ComfyUI and quits Comfy.'
    ])
    expect(mocks.asked[0]?.spec.confirmStyle, 'closing deletes nothing, so it is white').toBe(
      'primary'
    )
    expect(win.closed).toBe(false)
    expect(mocks.stopAppsBuilds).not.toHaveBeenCalled()
  })

  it('asks in the app language', async () => {
    mocks.locale = 'zh'
    onTestFinished(() => {
      mocks.locale = 'en'
    })
    mocks.agrees = false

    await confirmAndCloseHostWindow(openDashboard() as unknown as Electron.BrowserWindow)

    expect(mocks.asked[0]?.spec).toMatchObject({
      title: zh.fileMenu.exitWindow,
      message: '要关闭此窗口吗？这将停止 ComfyUI 并退出 Comfy。',
      confirmLabel: zh.fileMenu.exitWindow,
      cancelLabel: zh.common.cancel
    })
  })

  it.each([
    [false, "Studio hasn't finished sharing. Closing stops it. This quits Comfy."],
    [
      true,
      "Studio hasn't finished sharing. It continues when you open Comfy again. This quits Comfy."
    ]
  ])(
    'names an unfinished share (continues: %s), and Cancel keeps the window',
    async (continuesNextStart, message) => {
      mocks.appsBuildRunning = false
      mocks.confirmBeforeClosing = false
      mocks.agrees = false
      trackUnfinishedShares(() => [
        { id: 'studio', name: 'Studio', continuesNextStart, stopsWithPanel: null }
      ])
      onTestFinished(() => trackUnfinishedShares(() => []))
      const win = openDashboard()

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.asked).toHaveLength(1)
      expect(mocks.asked[0]?.spec).toMatchObject({
        title: 'Close anyway?',
        message,
        confirmLabel: 'Close window'
      })
      expect(win.closed).toBe(false)
    }
  )

  it('stops that ComfyUI and closes once the person agrees', async () => {
    const win = openDashboard()

    await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

    expect(mocks.stopAppsBuilds).toHaveBeenCalledTimes(1)
    expect(win.closed).toBe(true)
  })
})

describe('closing a window while ComfyUI runs on this computer', () => {
  const realPlatform = process.platform

  function onPlatform(platform: NodeJS.Platform): void {
    Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  }

  function comfyRunning(): void {
    _runningSessions.set('studio', {
      port: 8188,
      mode: 'window',
      installationName: 'Studio'
    } as SessionInfo)
  }

  function openWindow(installationId: string | null = null): FakeWindow {
    const win = makeWindow()
    const entry = makeEntry(win)
    entry.installationId = installationId
    entry.sourceCategory = installationId === null ? null : 'local'
    comfyWindows.set(entry.windowKey, entry)
    return win
  }

  beforeEach(() => {
    mocks.keepComfyRunning = false
    mocks.confirmBeforeClosing = true
    mocks.appsBuildRunning = false
    mocks.agrees = true
    mocks.asked = []
    mocks.stopAppsBuilds.mockClear()
    comfyRunning()
  })

  afterEach(() => {
    onPlatform(realPlatform)
  })

  it('with keepComfyRunningWhenWindowCloses off, asks before closing a ComfyUI window while other windows are open', async () => {
    onPlatform('win32')
    mocks.agrees = false
    const win = openWindow('studio')
    openWindow()

    await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

    expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
      'Close this window? This stops the running ComfyUI build.'
    ])
    expect(win.closed).toBe(false)
  })

  it('with keepComfyRunningWhenWindowCloses off, asks before the last ComfyUI window on macOS closes', async () => {
    onPlatform('darwin')
    const win = openWindow('studio')

    await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

    expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
      'Close this window? This stops ComfyUI and quits Comfy.'
    ])
    expect(mocks.stopAppsBuilds).toHaveBeenCalledTimes(1)
    expect(win.closed).toBe(true)
  })

  describe('with keepComfyRunningWhenWindowCloses absent, so on by default', () => {
    beforeEach(() => {
      mocks.keepComfyRunning = undefined
    })

    it('closes a ComfyUI window without asking while other windows are open', async () => {
      onPlatform('win32')
      const win = openWindow('studio')
      openWindow()

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.asked).toEqual([])
      expect(win.closed).toBe(true)
    })

    it('closes the last ComfyUI window on macOS without asking, since ComfyUI keeps running', async () => {
      onPlatform('darwin')
      const win = openWindow('studio')

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.asked).toEqual([])
      expect(mocks.stopAppsBuilds).not.toHaveBeenCalled()
      expect(win.closed).toBe(true)
    })

    it.each(['win32', 'linux'] as const)(
      'asks on %s before the last window closes, since that stops ComfyUI and quits, and Cancel keeps the window',
      async (platform) => {
        onPlatform(platform)
        mocks.agrees = false
        const win = openWindow()

        await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

        expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
          'Close this window? This stops ComfyUI and quits Comfy.'
        ])
        expect(win.closed).toBe(false)
      }
    )

    it('closes the last window once the person agrees, leaving the stop to quitting', async () => {
      onPlatform('win32')
      const win = openWindow()

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.stopAppsBuilds).not.toHaveBeenCalled()
      expect(win.closed).toBe(true)
    })

    it('closes the last window on macOS without saying it quits while its build starts, since Desktop stays', async () => {
      onPlatform('darwin')
      _runningSessions.clear()
      const launch = _beginLaunch('studio')
      onTestFinished(() => _endLaunch('studio', launch))
      const win = openWindow('studio')

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.asked).toEqual([])
      expect(win.closed).toBe(true)
    })
  })
})

describe('quitting while a ComfyUI runs with no window', () => {
  beforeEach(() => {
    mocks.keepComfyRunning = false
    mocks.agrees = true
    mocks.asked = []
    _runningSessions.set('studio', {
      port: 8188,
      mode: 'window',
      installationName: 'Studio'
    } as SessionInfo)
  })

  it('translates the untitled build and all three detail groups when quitting', async () => {
    mocks.locale = 'zh'
    const details = vi.spyOn(ipc, 'getActiveDetails').mockResolvedValue([
      { type: 'operation', name: 'Studio' },
      { type: 'download', name: 'model.safetensors' }
    ])
    onTestFinished(() => {
      details.mockRestore()
      mocks.locale = 'en'
    })
    const entry = makeEntry(makeWindow())
    entry.installationId = 'studio'
    entry.sourceCategory = 'local'
    comfyWindows.set(entry.windowKey, entry)

    await confirmAndCloseAllHostWindows(null, vi.fn())

    expect(mocks.asked[0]?.spec.details).toEqual([
      { label: zh.quitDesktop.openBuilds, items: [zh.quitDesktop.untitled] },
      { label: zh.quitDesktop.operations, items: ['Studio'] },
      { label: zh.quitDesktop.downloads, items: ['model.safetensors'] }
    ])
  })

  it('asks about unfinished work and the running build once, before quitting', async () => {
    const entry = makeEntry(makeWindow())
    entry.installationId = 'studio'
    entry.titleBarText = 'Studio'
    entry.sourceCategory = 'local'
    comfyWindows.set(entry.windowKey, entry)
    trackUnfinishedShares(() => [
      { id: 'share', name: 'Studio', continuesNextStart: false, stopsWithPanel: null }
    ])
    onTestFinished(() => trackUnfinishedShares(() => []))
    const quit = vi.fn()

    await confirmAndCloseAllHostWindows(null, quit)

    expect(mocks.asked).toHaveLength(1)
    expect(mocks.asked[0]?.spec.message).toContain('Quitting stops it.')
    expect(quit).toHaveBeenCalledTimes(1)
    expect(workStoppedBy('quit')).toEqual([])
  })

  it('with keepComfyRunningWhenWindowCloses off, quits without asking, as only windows are counted', async () => {
    const entry = makeEntry(makeWindow())
    comfyWindows.set(entry.windowKey, entry)
    const performQuit = vi.fn()

    await confirmAndCloseAllHostWindows(null, performQuit)

    expect(mocks.asked).toEqual([])
    expect(performQuit).toHaveBeenCalledTimes(1)
  })

  describe('with keepComfyRunningWhenWindowCloses absent, so on by default', () => {
    beforeEach(() => {
      mocks.keepComfyRunning = undefined
    })

    it('warns that quitting stops it, and names it', async () => {
      const entry = makeEntry(makeWindow())
      comfyWindows.set(entry.windowKey, entry)
      const performQuit = vi.fn()

      await confirmAndCloseAllHostWindows(null, performQuit)

      expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
        'Quit Comfy? This will close the running ComfyUI build.'
      ])
      expect(mocks.asked[0]?.spec.title).toBe('Quit Comfy')
      expect(mocks.asked[0]?.spec.details?.[0]?.label).toBe('Open builds')
      expect(mocks.asked[0]?.spec.details?.[0]?.items).toEqual(['Studio'])
      expect(mocks.asked[0]?.spec.confirmStyle, 'Quit deletes nothing, so it is white').toBe(
        'primary'
      )
      expect(performQuit).toHaveBeenCalledTimes(1)
    })

    it('asks in the app language', async () => {
      mocks.locale = 'zh'
      onTestFinished(() => {
        mocks.locale = 'en'
      })
      const entry = makeEntry(makeWindow())
      comfyWindows.set(entry.windowKey, entry)

      await confirmAndCloseAllHostWindows(null, vi.fn())

      expect(mocks.asked[0]?.spec).toMatchObject({
        title: '退出 Comfy',
        message: '要退出 Comfy 吗？这将关闭正在运行的 ComfyUI 构建。',
        confirmLabel: zh.settings.closeQuitConfirm,
        cancelLabel: zh.common.cancel
      })
      expect(mocks.asked[0]?.spec.details?.[0]?.label).toBe(zh.quitDesktop.openBuilds)
    })

    it('does not count it as windowless while its window is open', async () => {
      const entry = makeEntry(makeWindow())
      entry.installationId = 'studio'
      entry.sourceCategory = 'local'
      entry.titleBarText = 'Studio'
      comfyWindows.set(entry.windowKey, entry)
      indexInstallationId('studio', entry.windowKey)

      await confirmAndCloseAllHostWindows(null, vi.fn())
      dropInstallationIndex('studio')

      expect(mocks.asked[0]?.spec.details?.[0]?.items).toEqual(['Studio'])
    })
  })
})

describe('leaving Comfy while a build installs', () => {
  let installs = 0

  function startInstall(): string {
    const id = `new-build-${++installs}`
    markInstallRunning(id)
    onTestFinished(() => markInstallSettled(id))
    return id
  }

  function openDashboard(): FakeWindow {
    const win = makeWindow()
    const entry = makeEntry(win)
    comfyWindows.set(entry.windowKey, entry)
    return win
  }

  beforeEach(() => {
    mocks.confirmBeforeClosing = true
    mocks.asked = []
    mocks.stopAppsBuilds.mockClear()
    _runningSessions.set('studio', {
      port: 8188,
      mode: 'window',
      installationName: 'Studio'
    } as SessionInfo)
  })

  it.each([true, false])(
    'asks one question for the last window, and stops the ComfyUI used by apps only after Quit: %s',
    async (quits) => {
      mocks.keepComfyRunning = false
      mocks.appsBuildRunning = true
      mocks.agrees = quits
      startInstall()
      const win = openDashboard()

      await confirmAndCloseHostWindow(win as unknown as Electron.BrowserWindow)

      expect(mocks.asked.map((asked) => asked.spec.title)).toEqual(['Quit while installing?'])
      expect(mocks.asked[0]?.spec.note).toBe('This also stops the running ComfyUI build.')
      expect(mocks.stopAppsBuilds).toHaveBeenCalledTimes(quits ? 1 : 0)
      expect(win.closed).toBe(quits)
    }
  )

  it.each([true, false])(
    'asks one question for Quit Comfy, listing the open builds but not the install again: %s',
    async (quits) => {
      mocks.keepComfyRunning = undefined
      mocks.agrees = quits
      const installing = startInstall()
      const getDetails = vi.spyOn(ipc, 'getActiveDetails').mockResolvedValue([])
      onTestFinished(() => getDetails.mockRestore())
      openDashboard()
      const performQuit = vi.fn()

      await confirmAndCloseAllHostWindows(null, performQuit)

      expect(mocks.asked.map((asked) => asked.spec.title)).toEqual(['Quit while installing?'])
      expect(mocks.asked[0]?.spec.details).toEqual([{ label: 'Open builds', items: ['Studio'] }])
      expect(getDetails).toHaveBeenCalledWith([installing])
      expect(performQuit).toHaveBeenCalledTimes(quits ? 1 : 0)
    }
  )
})

describe('returning to the dashboard from a running ComfyUI', () => {
  function openRunningComfy(): ComfyWindowEntry {
    _runningSessions.set('studio', { port: 8188, mode: 'window' } as SessionInfo)
    const entry = makeEntry(makeWindow())
    entry.installationId = 'studio'
    entry.sourceCategory = 'local'
    entry.detachInstall = vi.fn()
    comfyWindows.set(entry.windowKey, entry)
    return entry
  }

  beforeEach(() => {
    mocks.asked = []
    mocks.agrees = false
  })

  it('asks first when the window has no panel to ask, and Cancel keeps it, with keepComfyRunningWhenWindowCloses off', async () => {
    mocks.keepComfyRunning = false
    const entry = openRunningComfy()

    await returnToDashboard(entry.windowKey)

    expect(mocks.asked.map((asked) => asked.spec.message)).toEqual([
      'This will stop the current ComfyUI.'
    ])
    expect(entry.detachInstall).not.toHaveBeenCalled()
  })

  it('returns a running Remote Connection without asking, with keepComfyRunningWhenWindowCloses off', async () => {
    mocks.keepComfyRunning = false
    const entry = openRunningComfy()
    entry.sourceCategory = 'remote'

    await returnToDashboard(entry.windowKey)

    expect(mocks.asked).toEqual([])
    expect(entry.detachInstall).toHaveBeenCalledTimes(1)
  })

  it('leaves it running and does not ask with keepComfyRunningWhenWindowCloses absent', async () => {
    const entry = openRunningComfy()

    await returnToDashboard(entry.windowKey)

    expect(mocks.asked).toEqual([])
    expect(entry.detachInstall).toHaveBeenCalledTimes(1)
  })
})
