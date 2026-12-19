import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: vi.fn() },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../lib/telemetry', () => ({ emit: vi.fn() }))

vi.mock('../lib/ipc/registerSettingsHandlers', async () => ({
  ...(await vi.importActual('../lib/ipc/registerSettingsHandlers')),
  applySettingSet: vi.fn()
}))

vi.mock('../lib/openExternal', async () => ({
  ...(await vi.importActual('../lib/openExternal')),
  tryOpenExternalUrl: vi.fn().mockResolvedValue(true)
}))

import {
  _test_buildGlobalSettingsSnapshot,
  _test_centeredCardBounds,
  _test_modalBounds,
  _test_deleteTitlePopupEntry,
  _test_setTitlePopupEntry,
  activateTitlePopupMenuItem,
  buildInstancePickerSnapshot,
  resolvePickerSelectedInstallId,
  scopeInstancePicker,
  buildTitlePopupMenuItems,
  buildWhatsNewMenuItems,
  computePopupHeight,
  isGlobalSettingsSender,
  parseGlobalSettingsTarget,
  registerTitlePopupIpc,
  requiresPerOpenConfigSync,
  runsPopupWindowKey,
  showPendingDiskSpaceWarning,
  syncTitlePopupConfig,
  type InstancePickerInstall,
  type TitlePopupEntry,
  type TitlePopupHostBindings
} from './titlePopup'
import { BrowserWindow } from 'electron'
import * as embedded from './embeddedPopupView'
import * as downloads from '../lib/comfyDownloadManager'
import { comfyWindows, nextWindowKey, type ComfyWindowEntry } from '../host/registry'
import { applySettingSet } from '../lib/ipc/registerSettingsHandlers'
import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import { tryOpenExternalUrl } from '../lib/openExternal'
import * as settings from '../settings'

beforeEach(() => {
  vi.clearAllMocks()
})

afterEach(() => {
  comfyWindows.clear()
})

interface FakeComfyWebContents {
  destroyed: boolean
  zoomLevel: number
  isDestroyed: () => boolean
  getZoomLevel: () => number
}

function makeEntry(
  opts: {
    installationId?: string | null
    activePanel?: ComfyWindowEntry['activePanel']
    firstUseMode?: ComfyWindowEntry['firstUseMode']
    comfyDestroyed?: boolean
    zoomLevel?: number
  } = {}
): ComfyWindowEntry {
  const wc: FakeComfyWebContents = {
    destroyed: opts.comfyDestroyed ?? false,
    zoomLevel: opts.zoomLevel ?? 0,
    isDestroyed: () => wc.destroyed,
    getZoomLevel: () => wc.zoomLevel
  }
  return {
    windowKey: nextWindowKey(),
    window: {} as ComfyWindowEntry['window'],
    comfyView: {
      webContents: wc as unknown
    } as unknown as ComfyWindowEntry['comfyView'],
    titleBarView: { webContents: {} } as unknown as ComfyWindowEntry['titleBarView'],
    panelView: null,
    activePanel: opts.activePanel ?? 'comfy',
    lastTheme: { bg: '#000', text: '#fff' },
    layoutViews: () => {},
    comfyUrl: '',
    installationId: opts.installationId ?? null,
    constructedPartition: null,
    firstUseMode: opts.firstUseMode ?? 'none',
    titleBarText: '',
    sourceCategory: null,
    previewInstallationId: null,
    coldStartPendingReveal: false,
    _installCleanup: null,
    detachInstall: () => {}
  }
}

describe('opening Downloads for a disk space warning', () => {
  it('waits for the active host and opens once without toggling or reopening a dismissed tray', () => {
    const host = makeEntry()
    const show = vi.fn()
    const send = vi.fn()
    const setBounds = vi.fn()
    let focused = false
    Object.assign(host.window, {
      id: 321,
      on: vi.fn(),
      isFocused: () => focused,
      isDestroyed: () => false,
      getContentBounds: () => ({ width: 1280, height: 800 })
    })
    Object.assign(host.titleBarView.webContents, { isDestroyed: () => false, send })
    comfyWindows.set(host.windowKey, host)
    const popup = {
      parentWindow: host.window,
      parentWindowId: host.window.id,
      popupWebContentsId: 322,
      isDestroyed: () => false,
      isOpen: false,
      rendererReady: true,
      pendingShowTimer: null,
      cancelPendingShow: vi.fn(),
      showOnTop() {
        this.isOpen = true
        show()
      },
      popup: { setBounds, webContents: { isDestroyed: () => false, send } }
    }
    let destroyPopup: (() => void) | undefined
    let closeParent: (() => void) | undefined
    const constructor = vi.spyOn(embedded, 'EmbeddedPopupView').mockImplementation(
      class {
        constructor(opts: embedded.EmbeddedPopupViewOpts) {
          closeParent = opts.onParentClosed
          destroyPopup = opts.onDestroyed
          Object.assign(popup, { hide: opts.onHide })
          return popup
        }
      } as unknown as typeof embedded.EmbeddedPopupView
    )
    const row = {
      id: 'one',
      url: 'model',
      filename: 'one.safetensors',
      status: 'paused' as const,
      progress: 0.5,
      needsDiskSpace: true
    }
    const state = vi
      .spyOn(downloads, 'getDownloadsTrayState')
      .mockReturnValue({ active: [row], recent: [] })
    registerTitlePopupIpc({} as TitlePopupHostBindings)
    try {
      vi.mocked(BrowserWindow.getFocusedWindow).mockReturnValue(null)
      downloads.downloadEvents.emit('disk-space-required', row.id)
      expect(show).not.toHaveBeenCalled()
      focused = true
      vi.mocked(BrowserWindow.getFocusedWindow).mockReturnValue(host.window)
      showPendingDiskSpaceWarning(host)
      expect(send).toHaveBeenCalledWith('comfy-titlebar:menu-opened', { menu: 'downloads' })
      expect(setBounds).toHaveBeenCalledWith(expect.objectContaining({ x: 867, width: 405 }))
      downloads.downloadEvents.emit('disk-space-required', row.id)
      popup.isOpen = false
      downloads.downloadEvents.emit('tray-state-changed')
      showPendingDiskSpaceWarning(host)
      expect(show).toHaveBeenCalledTimes(1)
      row.needsDiskSpace = false
      downloads.downloadEvents.emit('disk-space-required', row.id)
      expect(show).toHaveBeenCalledTimes(1)
      row.needsDiskSpace = true
      downloads.downloadEvents.emit('disk-space-required', row.id)
      expect(show).toHaveBeenCalledTimes(2)
      destroyPopup?.()
      expect(send).toHaveBeenCalledWith('comfy-titlebar:menu-closed', { menu: 'downloads' })
    } finally {
      closeParent?.()
      constructor.mockRestore()
      state.mockRestore()
      vi.mocked(BrowserWindow.getFocusedWindow).mockReset()
    }
  })
})

describe('computePopupHeight', () => {
  it('counts items at 28px and separators at 9px plus the 10px chrome budget', () => {
    const h = computePopupHeight([
      { id: 'a', label: 'A' },
      { kind: 'separator' },
      { id: 'b', label: 'B' },
      { kind: 'separator' },
      { id: 'c', label: 'C' }
    ])
    expect(h).toBe(112)
  })

  it('returns chrome-only height for an empty item list', () => {
    expect(computePopupHeight([])).toBe(10)
  })

  it('handles a single item', () => {
    expect(computePopupHeight([{ id: 'a', label: 'A' }])).toBe(38)
  })

  it('handles a single separator', () => {
    expect(computePopupHeight([{ kind: 'separator' }])).toBe(19)
  })

  it('adds a 2px gap between rows when the menu has icons', () => {
    const h = computePopupHeight([
      { id: 'performance-test', label: 'Performance tests', icon: 'performance-test' },
      { id: 'benchmarks', label: 'Benchmarks', icon: 'benchmarks' }
    ])
    expect(h).toBe(68)
  })

  it('adds the same 2px gap between rows of apps', () => {
    const h = computePopupHeight([
      { id: 'running-app:a', label: 'A', app: { picture: null, state: 'running' } },
      { id: 'running-app:b', label: 'B', app: { picture: null, state: 'ready' } }
    ])
    expect(h).toBe(68)
  })
})

describe('buildWhatsNewMenuItems', () => {
  it("lists Take the tour as the What's new menu item", () => {
    expect(buildWhatsNewMenuItems()).toEqual([
      { id: 'take-tour', label: 'Take the tour', labelKey: 'homeTour.replay' }
    ])
  })
})

describe('buildTitlePopupMenuItems', () => {
  it('returns only Skip Onboarding during post-consent first-use', () => {
    const entry = makeEntry({ firstUseMode: 'post-consent' })
    const items = buildTitlePopupMenuItems(entry)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ id: 'skip-onboarding', label: 'Skip onboarding' })
  })

  it('labels the build window menu in sentence case', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1', zoomLevel: 2 }))
    expect(items.flatMap((item) => (item.label ? [item.label] : []))).toEqual([
      'Performance tests',
      'Benchmarks',
      'Desktop settings',
      'Reset zoom (144%)',
      'Close window',
      'Quit Comfy Desktop'
    ])
  })

  it('the Desktop window menu holds only Performance tests and Benchmarks, with icons', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: null }))
    expect(items).toEqual([
      {
        id: 'performance-test',
        label: 'Performance tests',
        labelKey: 'fileMenu.performanceTests',
        icon: 'performance-test'
      },
      { id: 'benchmarks', label: 'Benchmarks', labelKey: 'fileMenu.benchmarks', icon: 'benchmarks' }
    ])
  })

  it('the Desktop window menu leaves closing and quitting to the OS', () => {
    const ids = buildTitlePopupMenuItems(makeEntry({ installationId: null })).map((i) => i.id)
    expect(ids).not.toContain('exit-window')
    expect(ids).not.toContain('close-all-windows')
    expect(ids).not.toContain('settings')
  })

  it('build windows keep their menu without icons', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1' }))
    expect(items.some((item) => item.icon)).toBe(false)
    expect(items[0]).toMatchObject({
      label: 'Performance tests',
      labelKey: 'fileMenu.performanceTest'
    })
  })

  it('install host keeps Desktop Settings because it has no sidebar', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1' }))
    expect(items.map((item) => item.id ?? 'separator')).toEqual([
      'performance-test',
      'benchmarks',
      'separator',
      'settings',
      'separator',
      'exit-window',
      'close-all-windows'
    ])
  })

  it('install host lists Reset Zoom after Desktop Settings when zoomed', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1', zoomLevel: 2 }))
    const ids = items.map((i) => i.id ?? null).filter((id) => id !== null)
    expect(ids).toEqual([
      'performance-test',
      'benchmarks',
      'settings',
      'reset-zoom',
      'exit-window',
      'close-all-windows'
    ])
  })

  it('keeps the post-consent menu to Skip Onboarding', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ firstUseMode: 'post-consent' }))
    expect(items.map((i) => i.id ?? null)).toEqual(['skip-onboarding'])
  })

  it('install host omits Return to Dashboard — picker Home is the canonical dashboard escape', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1' }))
    const ids = items.map((i) => i.id ?? null)
    expect(ids).not.toContain('return-to-dashboard')
  })

  it('omits Reset Zoom on chooser hosts even if the dummy comfy view has a zoom level', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: null, zoomLevel: 2 }))
    expect(items.find((i) => i.id === 'reset-zoom')).toBeUndefined()
  })

  it('exposes Reset Zoom on install host when comfy zoom is non-zero', () => {
    const zoomed = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1', zoomLevel: 2 }))
    const resetZoom = zoomed.find((i) => i.id === 'reset-zoom')
    expect(resetZoom).toBeDefined()
    expect(resetZoom).toMatchObject({
      label: 'Reset zoom (144%)',
      labelKey: 'fileMenu.resetZoom',
      labelParams: { percent: 144 }
    })
  })

  it('omits Reset Zoom from the install host menu when the comfy webContents has been destroyed', () => {
    const items = buildTitlePopupMenuItems(
      makeEntry({ installationId: 'inst-1', comfyDestroyed: true, zoomLevel: 2 })
    )
    expect(items.find((i) => i.id === 'reset-zoom')).toBeUndefined()
  })

  it('places Performance Tests first and Quit Comfy Desktop last in a build window', () => {
    const items = buildTitlePopupMenuItems(makeEntry({ installationId: 'inst-1' }))
    const ids = items.map((i) => i.id ?? null)
    expect(ids[0]).toBe('performance-test')
    expect(ids).not.toContain('new-window')
    expect(ids[ids.length - 1]).toBe('close-all-windows')
  })

  it('returns the same item set during loading-lockdown as in normal mode', () => {
    for (const installationId of [null, 'inst-1'] as const) {
      const normal = buildTitlePopupMenuItems(makeEntry({ installationId }))
      const locked = buildTitlePopupMenuItems(
        makeEntry({ installationId, firstUseMode: 'loading-lockdown' })
      )
      expect(locked.map((i) => i.id ?? null)).toEqual(normal.map((i) => i.id ?? null))
    }
  })
})

describe('activateTitlePopupMenuItem', () => {
  function makePopupEntry(parentEntryId: number) {
    return {
      kind: 'menu',
      parentEntryId,
      view: { isOpen: false, pendingShowTimer: null, hide: vi.fn() }
    } as unknown as Parameters<typeof activateTitlePopupMenuItem>[0]
  }

  it.each(['performance-test', 'benchmarks'] as const)(
    'switches the dashboard window to %s in place',
    (tool) => {
      const host = makeEntry({ installationId: null })
      comfyWindows.set(host.windowKey, host)
      const bindings = {
        openChooserHostWindow: vi.fn(),
        setActivePanel: vi.fn()
      } as unknown as TitlePopupHostBindings

      activateTitlePopupMenuItem(makePopupEntry(host.windowKey), tool, bindings)

      expect(bindings.setActivePanel).toHaveBeenCalledExactlyOnceWith(host.windowKey, tool)
      expect(bindings.openChooserHostWindow).not.toHaveBeenCalled()
    }
  )

  it.each(['performance-test', 'benchmarks'] as const)(
    'opens %s in a dashboard window from a build window',
    (tool) => {
      const host = makeEntry({ installationId: 'inst-1' })
      comfyWindows.set(host.windowKey, host)
      const bindings = {
        openChooserHostWindow: vi.fn(),
        setActivePanel: vi.fn()
      } as unknown as TitlePopupHostBindings

      activateTitlePopupMenuItem(makePopupEntry(host.windowKey), tool, bindings)

      expect(bindings.openChooserHostWindow).toHaveBeenCalledExactlyOnceWith(tool, {
        nearWindow: host.window
      })
      expect(bindings.setActivePanel).not.toHaveBeenCalled()
    }
  )

  it('opens New Window on the screen of the window it was chosen from', () => {
    const host = makeEntry({ installationId: 'inst-1' })
    comfyWindows.set(host.windowKey, host)
    const bindings = { openChooserHostWindow: vi.fn() } as unknown as TitlePopupHostBindings

    activateTitlePopupMenuItem(makePopupEntry(host.windowKey), 'new-window', bindings)

    expect(bindings.openChooserHostWindow).toHaveBeenCalledExactlyOnceWith('comfy', {
      nearWindow: host.window
    })
  })

  it("starts the home tour from the What's new menu of the window it was chosen from", () => {
    const host = makeEntry({ installationId: 'inst-1' })
    comfyWindows.set(host.windowKey, host)
    const bindings = { startHomeTour: vi.fn() } as unknown as TitlePopupHostBindings

    activateTitlePopupMenuItem(makePopupEntry(host.windowKey), 'take-tour', bindings)

    expect(bindings.startHomeTour).toHaveBeenCalledExactlyOnceWith(host.windowKey)
  })

  it('routes Reset Zoom through resetComfyZoom with the window it was picked in', () => {
    const host = makeEntry({ installationId: 'inst-1', zoomLevel: 3 })
    comfyWindows.set(host.windowKey, host)
    const bindings = { resetComfyZoom: vi.fn() } as unknown as TitlePopupHostBindings

    activateTitlePopupMenuItem(makePopupEntry(host.windowKey), 'reset-zoom', bindings)

    expect(bindings.resetComfyZoom).toHaveBeenCalledExactlyOnceWith(host)
  })

  it('opens a running app picked from the title bar menu in the panel of its window', () => {
    const send = vi.fn()
    const host = {
      ...makeEntry({ installationId: null }),
      panelView: { webContents: { send, isDestroyed: () => false } }
    } as unknown as ComfyWindowEntry
    comfyWindows.set(host.windowKey, host)
    const popup = makePopupEntry(host.windowKey)

    activateTitlePopupMenuItem(popup, 'running-app:sdr-to-hdr', {} as TitlePopupHostBindings)

    expect(send).toHaveBeenCalledExactlyOnceWith('apps:open-running-app', 'sdr-to-hdr')
    expect(popup.view.hide).toHaveBeenCalledOnce()
  })

  it('defensively ignores Reset Zoom on an install-less host', () => {
    const host = makeEntry({ installationId: null })
    comfyWindows.set(host.windowKey, host)
    const bindings = { resetComfyZoom: vi.fn() } as unknown as TitlePopupHostBindings

    activateTitlePopupMenuItem(makePopupEntry(host.windowKey), 'reset-zoom', bindings)

    expect(bindings.resetComfyZoom).not.toHaveBeenCalled()
  })
})

describe('requiresPerOpenConfigSync', () => {
  it('forces a config re-send for a global-settings open with a requested tab', () => {
    expect(
      requiresPerOpenConfigSync({ kind: 'global-settings', snapshot: { initialTab: 'storage' } })
    ).toBe(true)
  })

  it('keeps the fast path for a global-settings open without a requested tab', () => {
    expect(
      requiresPerOpenConfigSync({ kind: 'global-settings', snapshot: { initialTab: null } })
    ).toBe(false)
  })

  it('re-sends the run overview on every open so the pop-up measures its height again', () => {
    expect(requiresPerOpenConfigSync({ kind: 'runs' })).toBe(true)
  })

  it('keeps the fast path for non-global-settings kinds', () => {
    expect(requiresPerOpenConfigSync({ kind: 'menu' })).toBe(false)
    expect(requiresPerOpenConfigSync({ kind: 'downloads' })).toBe(false)
    expect(
      requiresPerOpenConfigSync({ kind: 'instance-picker', snapshot: { initialTab: 'storage' } })
    ).toBe(false)
  })
})

describe('resolvePickerSelectedInstallId', () => {
  function makeInstall(overrides: Partial<InstancePickerInstall>): InstancePickerInstall {
    return {
      id: 'x',
      name: 'X',
      sourceLabel: 'Standalone',
      sourceCategory: 'local',
      ...overrides
    } as InstancePickerInstall
  }

  it('prefers an explicit selection over the host install', () => {
    const installs = [makeInstall({ id: 'a' }), makeInstall({ id: 'b' })]
    expect(resolvePickerSelectedInstallId('b', 'a', installs)).toBe('b')
  })

  it('falls back to the host install when no explicit selection', () => {
    const installs = [makeInstall({ id: 'a' }), makeInstall({ id: 'b' })]
    expect(resolvePickerSelectedInstallId(null, 'b', installs)).toBe('b')
  })

  it('defaults to the most-recently-launched install on an install-less host', () => {
    const installs = [
      makeInstall({ id: 'a', lastLaunchedAt: 1000 }),
      makeInstall({ id: 'b', lastLaunchedAt: 5000 }),
      makeInstall({ id: 'c', lastLaunchedAt: 2000 })
    ]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('b')
  })

  it('defaults to the build that ran 09:00 to 18:00 over one that ran 12:00 to 12:30', () => {
    const day = (hour: number, minute = 0) => new Date(2026, 10, 18, hour, minute).getTime()
    const installs = [
      makeInstall({ id: 'short-run', lastLaunchedAt: day(12), lastStoppedAt: day(12, 30) }),
      makeInstall({ id: 'long-run', lastLaunchedAt: day(9), lastStoppedAt: day(18) })
    ]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('long-run')
  })

  it('falls back to the first install on an install-less host when none have been launched', () => {
    const installs = [makeInstall({ id: 'a' }), makeInstall({ id: 'b' })]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('a')
  })

  it('does not default to the seeded cloud entry just because it sorts first', () => {
    const installs = [
      makeInstall({ id: 'cloud', sourceCategory: 'cloud' }),
      makeInstall({ id: 'local-a', sourceCategory: 'local' }),
      makeInstall({ id: 'local-b', sourceCategory: 'local' })
    ]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('local-a')
  })

  it('still defaults to cloud when it was genuinely launched most-recently', () => {
    const installs = [
      makeInstall({ id: 'local-a', sourceCategory: 'local', lastLaunchedAt: 1000 }),
      makeInstall({ id: 'cloud', sourceCategory: 'cloud', lastLaunchedAt: 5000 })
    ]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('cloud')
  })

  it('falls back to cloud when it is the only install', () => {
    const installs = [makeInstall({ id: 'cloud', sourceCategory: 'cloud' })]
    expect(resolvePickerSelectedInstallId(null, null, installs)).toBe('cloud')
  })

  it('returns null when there are no installs to select', () => {
    expect(resolvePickerSelectedInstallId(null, null, [])).toBeNull()
  })
})

describe('scopeInstancePicker', () => {
  function makeInstall(overrides: Partial<InstancePickerInstall>): InstancePickerInstall {
    return {
      id: 'x',
      name: 'X',
      sourceLabel: 'Standalone',
      sourceCategory: 'local',
      ...overrides
    } as InstancePickerInstall
  }

  function mockSettings(values: Record<string, unknown>): void {
    vi.spyOn(settings, 'get').mockImplementation(
      ((key: string) => values[key]) as typeof settings.get
    )
  }

  const workspaceInstalls = [
    makeInstall({ id: 'legacy', lastLaunchedAt: 900 }),
    makeInstall({ id: 'personal', workspaceId: 'personal' }),
    makeInstall({ id: 'team-a', workspaceId: 'team-a' }),
    makeInstall({ id: 'team-b', workspaceId: 'team-b' })
  ]

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it.each([
    ['personal', null, ['legacy', 'personal']],
    ['team-a', null, ['team-a']],
    ['team-b', null, ['team-b']],
    ['empty-team', null, []],
    ['team-a', 'personal', ['legacy', 'personal']],
    ['personal', 'team-a', ['team-a']],
    ['personal', 'team-b', ['team-b']]
  ] as const)(
    'scopes dashboard workspace %s with host %s',
    (workspaceId, hostInstallationId, expectedIds) => {
      mockSettings({ dashboardWorkspaceId: workspaceId })
      const scope = scopeInstancePicker(workspaceInstalls, hostInstallationId, 'legacy', null)
      expect(scope.installs.map((install) => install.id)).toEqual(expectedIds)
      expect(scope.selectedInstallationId).toBe(expectedIds[0] ?? null)
    }
  )

  it('scopes to the requested build workspace when the saved dashboard workspace is stale', () => {
    mockSettings({ dashboardWorkspaceId: 'personal' })
    const scope = scopeInstancePicker(workspaceInstalls, null, 'team-a', 'team-a')
    expect(scope.installs.map((install) => install.id)).toEqual(['team-a'])
    expect(scope.selectedInstallationId).toBe('team-a')
  })

  it('lets the host workspace win over the requested build', () => {
    mockSettings({ dashboardWorkspaceId: 'personal' })
    const scope = scopeInstancePicker(workspaceInstalls, 'team-b', 'team-a', 'team-a')
    expect(scope.installs.map((install) => install.id)).toEqual(['team-b'])
    expect(scope.selectedInstallationId).toBe('team-b')
  })

  it('applies the cloud visibility preference within the selected workspace', () => {
    mockSettings({ dashboardWorkspaceId: 'team', hideCloudFromPicker: true })
    const scope = scopeInstancePicker(
      [
        makeInstall({ id: 'cloud', workspaceId: 'team', sourceCategory: 'cloud' }),
        makeInstall({ id: 'local', workspaceId: 'team' })
      ],
      null,
      'cloud',
      'cloud'
    )
    expect(scope.installs.map((install) => install.id)).toEqual(['local'])
    expect(scope.selectedInstallationId).toBe('local')
  })

  it('keeps the shared Cloud host picker in the selected team workspace', () => {
    mockSettings({ dashboardWorkspaceId: 'team-a' })
    const cloud = makeInstall({ id: 'cloud', sourceId: 'cloud', sourceCategory: 'cloud' })
    const scope = scopeInstancePicker([...workspaceInstalls, cloud], 'cloud', null, null)

    expect(scope.installs.map((install) => install.id)).toEqual(['team-a', 'cloud'])
    expect(scope.selectedInstallationId).toBe('cloud')
  })

  it('applies the hide Cloud preference to the shared tile in a team workspace', () => {
    mockSettings({ dashboardWorkspaceId: 'team-a', hideCloudFromPicker: true })
    const cloud = makeInstall({ id: 'cloud', sourceId: 'cloud', sourceCategory: 'cloud' })
    const scope = scopeInstancePicker([...workspaceInstalls, cloud], null, null, null)

    expect(scope.installs.map((install) => install.id)).toEqual(['team-a'])
  })

  it('keeps a hidden cloud host visible and selected', () => {
    mockSettings({ hideCloudFromPicker: true })
    const scope = scopeInstancePicker(
      [
        makeInstall({ id: 'local', lastLaunchedAt: 900 }),
        makeInstall({ id: 'cloud', sourceCategory: 'cloud' })
      ],
      'cloud',
      null,
      null
    )
    expect(scope.installs.map((install) => install.id)).toEqual(['local', 'cloud'])
    expect(scope.selectedInstallationId).toBe('cloud')
  })
})

describe('buildInstancePickerSnapshot', () => {
  function makeInstall(overrides: Partial<InstancePickerInstall>): InstancePickerInstall {
    return {
      id: 'x',
      name: 'X',
      sourceLabel: 'Standalone',
      sourceCategory: 'local',
      ...overrides
    } as InstancePickerInstall
  }

  const EMPTY_STORAGE = {
    sharedDirectoriesFields: [],
    modelsDirs: [],
    modelsSystemDefault: ''
  }

  it('forwards the install array verbatim under `installs`', () => {
    const installs = [makeInstall({ id: 'a', name: 'A' }), makeInstall({ id: 'b', name: 'B' })]
    const snap = buildInstancePickerSnapshot({
      installs,
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.installs).toEqual(installs)
  })

  it('echoes the host installation id under `activeInstallationId`', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [makeInstall({ id: 'a' })],
      hostInstallationId: 'a',
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.activeInstallationId).toBe('a')
  })

  it('sets `activeInstallationId` to null on an install-less host', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.activeInstallationId).toBeNull()
  })

  it("carries each running session's start time, defaulting to none", () => {
    const withStarts = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: ['a'],
      runningSessionStartedAt: { a: 123 },
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(withStarts.runningSessionStartedAt).toEqual({ a: 123 })
    const without = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(without.runningSessionStartedAt).toEqual({})
  })

  it('flattens running ids into a stable string array', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: ['b', 'a', 'c'],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.runningInstallationIds).toEqual(['b', 'a', 'c'])
  })

  it('returns an empty runningInstallationIds when nothing is running', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [makeInstall({ id: 'a' })],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.runningInstallationIds).toEqual([])
  })

  it('falls back to previewInstallationId when no real attach yet', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [makeInstall({ id: 'a' })],
      hostInstallationId: null,
      previewInstallationId: 'a',
      runningInstallationIds: [],
      launchingInstallationIds: ['a'],
      storage: EMPTY_STORAGE
    })
    expect(snap.activeInstallationId).toBe('a')
  })

  it('prefers the real hostInstallationId over previewInstallationId', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [makeInstall({ id: 'a' }), makeInstall({ id: 'b' })],
      hostInstallationId: 'a',
      previewInstallationId: 'b',
      runningInstallationIds: ['a'],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.activeInstallationId).toBe('a')
  })

  it('surfaces launchingInstallationIds verbatim for popup hydration', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [makeInstall({ id: 'a' })],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: ['a', 'b'],
      storage: EMPTY_STORAGE
    })
    expect(snap.launchingInstallationIds).toEqual(['a', 'b'])
  })

  it('defaults pickerSelectionEpoch to 0 when not provided', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      storage: EMPTY_STORAGE
    })
    expect(snap.pickerSelectionEpoch).toBe(0)
  })

  it('preserves pickerSelectionEpoch verbatim when provided', () => {
    const snap = buildInstancePickerSnapshot({
      installs: [],
      hostInstallationId: null,
      runningInstallationIds: [],
      launchingInstallationIds: [],
      pickerSelectionEpoch: 7,
      storage: EMPTY_STORAGE
    })
    expect(snap.pickerSelectionEpoch).toBe(7)
  })
})

describe('parseGlobalSettingsTarget', () => {
  it.each(['general', 'updates', 'storage', 'advanced', 'logs'])('accepts the %s tab', (tab) => {
    expect(parseGlobalSettingsTarget({ tab }).initialTab).toBe(tab)
  })

  it.each([undefined, 'beta', 7, null])('drops an unknown tab %j', (tab) => {
    expect(parseGlobalSettingsTarget({ tab }).initialTab).toBeNull()
  })

  it('forwards a non-empty highlight field id as-is', () => {
    expect(
      parseGlobalSettingsTarget({ tab: 'general', highlightField: 'betaFeaturesEnabled' })
    ).toEqual({ initialTab: 'general', highlightFieldId: 'betaFeaturesEnabled' })
  })

  it.each(['', 3, undefined])('drops an unusable highlight field %j', (highlightField) => {
    expect(parseGlobalSettingsTarget({ highlightField }).highlightFieldId).toBeNull()
  })

  it('tolerates a missing payload', () => {
    expect(parseGlobalSettingsTarget(undefined)).toEqual({
      initialTab: null,
      highlightFieldId: null
    })
  })
})

describe('title popup renderer readiness', () => {
  type IpcListener = (event: Electron.IpcMainEvent) => void
  let ready: IpcListener

  beforeAll(async () => {
    const { ipcMain } = await import('electron')
    registerTitlePopupIpc({} as TitlePopupHostBindings)
    const call = vi
      .mocked(ipcMain.on)
      .mock.calls.find(([channel]) => channel === 'comfy-titlepopup:ready')
    if (!call) throw new Error('IPC listener not registered: comfy-titlepopup:ready')
    ready = call[1] as IpcListener
  })

  afterAll(() => {
    _test_deleteTitlePopupEntry(404)
  })

  it('reads current telemetry consent when Settings reloads', () => {
    vi.spyOn(settings, 'telemetryConsent').mockReturnValue(false)
    vi.spyOn(settings, 'resolveBetaFeaturesEnabled').mockReturnValue(false)
    const send = vi.fn()
    const config = {
      kind: 'global-settings',
      snapshot: { telemetryGranted: true, initialTab: 'storage', highlightFieldId: null }
    }
    _test_setTitlePopupEntry(404, {
      view: { rendererReady: true, popup: { webContents: { isDestroyed: () => false, send } } },
      pendingConfig: null,
      lastConfigJson: JSON.stringify(config)
    } as unknown as TitlePopupEntry)
    ready({ sender: { id: 404 } } as Electron.IpcMainEvent)
    expect(send.mock.calls[0]?.[1].snapshot).toMatchObject({
      telemetryGranted: false,
      initialTab: 'storage'
    })
  })

  it('replays the last config when the cached popup renderer reloads', () => {
    const config = {
      kind: 'menu' as const,
      items: [{ id: 'settings', label: 'Desktop settings' }],
      theme: { bg: '#111111', text: '#eeeeee' }
    }
    const send = vi.fn()
    const entry = {
      view: {
        rendererReady: false,
        popup: { webContents: { isDestroyed: () => false, send } }
      },
      pendingConfig: null,
      lastConfigJson: JSON.stringify(config),
      lastSyncedConfigJson: JSON.stringify(config)
    } as unknown as TitlePopupEntry
    _test_setTitlePopupEntry(404, entry)

    ready({ sender: { id: 404 } } as Electron.IpcMainEvent)

    expect(entry.view.rendererReady).toBe(true)
    expect(entry.lastSyncedConfigJson).toBeNull()
    expect(send).toHaveBeenCalledExactlyOnceWith('comfy-titlepopup:set-config', config)
  })
})

describe('title popup config sync', () => {
  type IpcListener = (event: Electron.IpcMainEvent) => void
  type PopupConfig = Parameters<typeof syncTitlePopupConfig>[1]

  const POPUP_WEB_CONTENTS_ID = 405
  const theme = { bg: '#111111', text: '#eeeeee' }
  const menuConfig: PopupConfig = {
    kind: 'menu',
    items: [{ id: 'settings', label: 'Desktop settings' }],
    theme
  }
  const downloadsConfig: PopupConfig = { kind: 'downloads', theme }
  const rendererAck = { sender: { id: POPUP_WEB_CONTENTS_ID } } as Electron.IpcMainEvent

  let rendered: IpcListener

  function registerEntrySyncedTo(config: PopupConfig): {
    entry: TitlePopupEntry
    send: ReturnType<typeof vi.fn>
  } {
    const send = vi.fn()
    const entry = {
      view: {
        rendererReady: true,
        pendingShowTimer: null,
        popup: { webContents: { isDestroyed: () => false, send } }
      },
      pendingConfig: null,
      lastConfigJson: JSON.stringify(config),
      lastSyncedConfigJson: JSON.stringify(config)
    } as unknown as TitlePopupEntry
    _test_setTitlePopupEntry(POPUP_WEB_CONTENTS_ID, entry)
    return { entry, send }
  }

  beforeAll(async () => {
    const { ipcMain } = await import('electron')
    registerTitlePopupIpc({} as TitlePopupHostBindings)
    const call = vi
      .mocked(ipcMain.on)
      .mock.calls.find(([channel]) => channel === 'comfy-titlepopup:rendered')
    if (!call) throw new Error('IPC listener not registered: comfy-titlepopup:rendered')
    rendered = call[1] as IpcListener
  })

  afterEach(() => {
    _test_deleteTitlePopupEntry(POPUP_WEB_CONTENTS_ID)
  })

  it('skips the resend while the renderer holds the acknowledged config', () => {
    const { entry, send } = registerEntrySyncedTo(menuConfig)

    syncTitlePopupConfig(entry, menuConfig, false)

    expect(send).not.toHaveBeenCalled()
  })

  it('resends an acknowledged config when every open must sync', () => {
    const { entry, send } = registerEntrySyncedTo(menuConfig)

    syncTitlePopupConfig(entry, menuConfig, true)

    expect(send).toHaveBeenCalledExactlyOnceWith('comfy-titlepopup:set-config', menuConfig)
  })

  it('resends the earlier config after a replacement the renderer never acknowledged', () => {
    const { entry, send } = registerEntrySyncedTo(menuConfig)

    syncTitlePopupConfig(entry, downloadsConfig, false)
    syncTitlePopupConfig(entry, menuConfig, false)

    expect(send.mock.calls).toEqual([
      ['comfy-titlepopup:set-config', downloadsConfig],
      ['comfy-titlepopup:set-config', menuConfig]
    ])
  })

  it('skips the resend again once the renderer acknowledges the replacement', () => {
    const { entry, send } = registerEntrySyncedTo(menuConfig)

    syncTitlePopupConfig(entry, downloadsConfig, false)
    rendered(rendererAck)
    syncTitlePopupConfig(entry, downloadsConfig, false)

    expect(send).toHaveBeenCalledExactlyOnceWith('comfy-titlepopup:set-config', downloadsConfig)
  })

  it('queues the config until the popup renderer is ready', () => {
    const { entry, send } = registerEntrySyncedTo(menuConfig)
    entry.view.rendererReady = false

    syncTitlePopupConfig(entry, downloadsConfig, false)

    expect(send).not.toHaveBeenCalled()
    expect(entry.pendingConfig).toEqual(downloadsConfig)
  })
})

describe('global settings IPC handlers', () => {
  type IpcHandler = (
    event: Electron.IpcMainInvokeEvent,
    payload?: Record<string, unknown>
  ) => unknown

  type IpcListener = (event: Electron.IpcMainEvent, payload?: Record<string, unknown>) => void

  let updateField: IpcHandler
  let setModelsDirs: IpcHandler
  let openLink: IpcListener

  const eventFor = (id: number): Electron.IpcMainInvokeEvent =>
    ({ sender: { id } }) as unknown as Electron.IpcMainInvokeEvent
  const sentBy = (id: number): Electron.IpcMainEvent =>
    ({ sender: { id } }) as unknown as Electron.IpcMainEvent

  beforeAll(async () => {
    const { ipcMain } = await import('electron')
    registerTitlePopupIpc({} as TitlePopupHostBindings)
    const handlerFor = (channel: string): IpcHandler => {
      const call = vi.mocked(ipcMain.handle).mock.calls.find(([name]) => name === channel)
      if (!call) throw new Error(`IPC handler not registered: ${channel}`)
      return call[1] as IpcHandler
    }
    updateField = handlerFor('comfy-titlepopup:global-settings-update-field')
    setModelsDirs = handlerFor('comfy-titlepopup:global-settings-set-models-dirs')
    const openLinkCall = vi
      .mocked(ipcMain.on)
      .mock.calls.find(([name]) => name === 'comfy-titlepopup:global-settings-open-external')
    if (!openLinkCall) throw new Error('IPC listener not registered: open-external')
    openLink = openLinkCall[1] as IpcListener
    _test_setTitlePopupEntry(101, { kind: 'global-settings' } as TitlePopupEntry)
    _test_setTitlePopupEntry(102, { kind: 'instance-picker' } as TitlePopupEntry)
    _test_setTitlePopupEntry(103, { kind: 'downloads' } as TitlePopupEntry)
  })

  beforeEach(() => {
    vi.mocked(applySettingSet).mockReset()
    vi.mocked(tryOpenExternalUrl).mockClear()
  })

  it.each([
    ['global-settings', 101],
    ['instance-picker', 102]
  ])('opens a link the %s popup asks for', (_kind, senderId) => {
    openLink(sentBy(senderId), { url: 'https://docs.comfy.org/' })
    expect(tryOpenExternalUrl).toHaveBeenCalledExactlyOnceWith('https://docs.comfy.org/')
  })

  it.each([
    ['a popup that is not showing settings', 103],
    ['an unknown sender', 999]
  ])('opens no link for %s', (_sender, senderId) => {
    openLink(sentBy(senderId), { url: 'https://docs.comfy.org/' })
    expect(tryOpenExternalUrl).not.toHaveBeenCalled()
  })

  afterAll(() => {
    _test_deleteTitlePopupEntry(101)
    _test_deleteTitlePopupEntry(102)
    _test_deleteTitlePopupEntry(103)
  })

  it('updates a field for a global-settings sender', () => {
    expect(updateField(eventFor(101), { fieldId: 'inputDir', value: '/shared/in' })).toEqual({
      ok: true
    })
    expect(applySettingSet).toHaveBeenCalledExactlyOnceWith('inputDir', '/shared/in')
  })

  it('updates a field for an instance-picker sender', () => {
    expect(updateField(eventFor(102), { fieldId: 'theme', value: 'dark' })).toEqual({ ok: true })
    expect(applySettingSet).toHaveBeenCalledExactlyOnceWith('theme', 'dark')
  })

  it('rejects an unknown sender updating a field', () => {
    expect(updateField(eventFor(999), { fieldId: 'inputDir', value: '/shared/in' })).toEqual({
      ok: false,
      message: 'Global Settings popup not active.'
    })
    expect(applySettingSet).not.toHaveBeenCalled()
  })

  it('rejects a non-settings popup updating a field', () => {
    expect(updateField(eventFor(103), { fieldId: 'inputDir', value: '/shared/in' })).toEqual({
      ok: false,
      message: 'Global Settings popup not active.'
    })
    expect(applySettingSet).not.toHaveBeenCalled()
  })

  it.each([undefined, ''])('rejects invalid field id %j', (fieldId) => {
    expect(updateField(eventFor(101), { fieldId })).toEqual({
      ok: false,
      message: 'Invalid field id.'
    })
    expect(applySettingSet).not.toHaveBeenCalled()
  })

  it('returns an applySettingSet error when updating a field', () => {
    vi.mocked(applySettingSet).mockImplementationOnce(() => {
      throw new Error('boom')
    })
    expect(updateField(eventFor(101), { fieldId: 'inputDir', value: '/shared/in' })).toEqual({
      ok: false,
      message: 'boom'
    })
  })

  it('sets models directories for a settings sender', () => {
    const dirs = ['/a', '/b']
    expect(setModelsDirs(eventFor(101), { dirs })).toEqual({ ok: true })
    expect(applySettingSet).toHaveBeenCalledExactlyOnceWith('modelsDirs', dirs)
  })

  it.each(['/a', undefined])('rejects non-array models directories %j', (dirs) => {
    expect(setModelsDirs(eventFor(101), { dirs })).toEqual({ ok: false })
    expect(applySettingSet).not.toHaveBeenCalled()
  })

  it('rejects models directories containing a non-string', () => {
    expect(setModelsDirs(eventFor(101), { dirs: ['/a', 5] })).toEqual({ ok: false })
    expect(applySettingSet).not.toHaveBeenCalled()
  })

  it('rejects an unknown sender setting models directories', () => {
    expect(setModelsDirs(eventFor(999), { dirs: ['/a'] })).toEqual({ ok: false })
    expect(applySettingSet).not.toHaveBeenCalled()
  })
})

describe('buildGlobalSettingsSnapshot telemetry grant', () => {
  afterEach(() => {
    vi.restoreAllMocks()
  })

  function snapshotWithConsent(consent: boolean | undefined): { telemetryGranted: boolean } {
    vi.spyOn(settings, 'telemetryConsent').mockReturnValue(consent)
    vi.spyOn(settings, 'resolveBetaFeaturesEnabled').mockReturnValue(false)
    return _test_buildGlobalSettingsSnapshot()
  }

  it('grants only on an explicit opt-in', () => {
    expect(snapshotWithConsent(true).telemetryGranted).toBe(true)
  })

  it('does not grant when consent was never recorded', () => {
    expect(snapshotWithConsent(undefined).telemetryGranted).toBe(false)
  })

  it('does not grant on an explicit opt-out', () => {
    expect(snapshotWithConsent(false).telemetryGranted).toBe(false)
  })
})

describe('buildGlobalSettingsSnapshot general rows', () => {
  it('puts the start page first in app behavior, not beside the language', () => {
    const snapshot = _test_buildGlobalSettingsSnapshot()
    expect(snapshot.languageFields.map((field) => field['id'])).toEqual(['language'])
    expect(snapshot.generalFields.map((field) => field['id'])[0]).toBe('startPage')
  })
})

describe('desktop2-open-terminal', () => {
  it('opens no instance picker for a Remote Connection', async () => {
    const { ipcMain } = await import('electron')
    const getInstancePickerInstalls = vi.fn(async () => [])
    registerTitlePopupIpc({ getInstancePickerInstalls } as unknown as TitlePopupHostBindings)
    const call = vi
      .mocked(ipcMain.handle)
      .mock.calls.findLast(([name]) => name === 'desktop2-open-terminal')
    const senderFrame = { url: 'https://remote.example/', processId: 1, routingId: 2 }
    const sender = { mainFrame: senderFrame }
    const windowKey = nextWindowKey()
    comfyWindows.set(windowKey, {
      windowKey,
      comfyUrl: senderFrame.url,
      installationId: 'inst-remote',
      sourceCategory: 'remote',
      comfyView: { webContents: sender },
      titleBarView: { webContents: {} },
      window: { isDestroyed: () => true }
    } as unknown as ComfyWindowEntry)

    expect(call![1]({ sender, senderFrame } as never)).toBe(false)
    expect(getInstancePickerInstalls).not.toHaveBeenCalled()
  })

  it('hands a local install to the instance picker', async () => {
    const { ipcMain } = await import('electron')
    const getInstancePickerInstalls = vi.fn(async () => [])
    registerTitlePopupIpc({ getInstancePickerInstalls } as unknown as TitlePopupHostBindings)
    const call = vi
      .mocked(ipcMain.handle)
      .mock.calls.findLast(([name]) => name === 'desktop2-open-terminal')
    const senderFrame = { url: 'http://127.0.0.1:8188/', processId: 1, routingId: 2 }
    const sender = { mainFrame: senderFrame }
    const windowKey = nextWindowKey()
    comfyWindows.set(windowKey, {
      windowKey,
      comfyUrl: senderFrame.url,
      installationId: 'inst-local-terminal',
      sourceCategory: 'local',
      comfyView: { webContents: sender },
      titleBarView: { webContents: {} },
      window: { isDestroyed: () => true }
    } as unknown as ComfyWindowEntry)

    expect(call![1]({ sender, senderFrame } as never)).toBe(true)
    expect(getInstancePickerInstalls).toHaveBeenCalledOnce()
  })
})

describe('global settings remove app data', () => {
  type IpcListener = (event: Electron.IpcMainEvent, payload: unknown) => void

  const CHANNEL = 'comfy-titlepopup:global-settings-remove-app-data'
  const POPUP_WEB_CONTENTS_ID = 406
  const removeAppDataAndQuit = vi.fn()
  let removeAppData: IpcListener

  beforeAll(async () => {
    const { ipcMain } = await import('electron')
    registerTitlePopupIpc({ removeAppDataAndQuit } as unknown as TitlePopupHostBindings)
    const calls = vi.mocked(ipcMain.on).mock.calls.filter(([channel]) => channel === CHANNEL)
    const call = calls.at(-1)
    if (!call) throw new Error(`IPC listener not registered: ${CHANNEL}`)
    removeAppData = call[1] as IpcListener
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    _test_deleteTitlePopupEntry(POPUP_WEB_CONTENTS_ID)
  })

  function openPopup(kind: string): Electron.IpcMainEvent {
    _test_setTitlePopupEntry(POPUP_WEB_CONTENTS_ID, { kind } as unknown as TitlePopupEntry)
    return { sender: { id: POPUP_WEB_CONTENTS_ID } } as Electron.IpcMainEvent
  }

  it.each(['darwin', 'linux'] as const)('relaunches into the cleanup on %s', (platform) => {
    vi.stubGlobal('process', { ...process, platform })
    removeAppData(openPopup('global-settings'), { deleteInstances: true, deleteModels: 'yes' })
    expect(removeAppDataAndQuit).toHaveBeenCalledExactlyOnceWith({
      deleteInstances: true,
      deleteModels: false,
      deleteInputOutput: false
    })
  })

  it('passes the input and output box only when it is exactly true', () => {
    vi.stubGlobal('process', { ...process, platform: 'linux' })
    removeAppData(openPopup('global-settings'), { deleteInputOutput: true })
    removeAppData(openPopup('global-settings'), { deleteInputOutput: 'true' })
    expect(removeAppDataAndQuit.mock.calls).toEqual([
      [{ deleteInstances: false, deleteModels: false, deleteInputOutput: true }],
      [{ deleteInstances: false, deleteModels: false, deleteInputOutput: false }]
    ])
  })

  it('ignores the request on Windows, where the uninstaller does the cleanup', () => {
    vi.stubGlobal('process', { ...process, platform: 'win32' })
    removeAppData(openPopup('global-settings'), { deleteInstances: true, deleteModels: true })
    expect(removeAppDataAndQuit).not.toHaveBeenCalled()
  })

  it('ignores a request from any popup other than global settings', () => {
    vi.stubGlobal('process', { ...process, platform: 'darwin' })
    removeAppData(openPopup('menu'), { deleteInstances: true, deleteModels: true })
    expect(removeAppDataAndQuit).not.toHaveBeenCalled()
  })
})

describe('isGlobalSettingsSender', () => {
  const POPUP_WEB_CONTENTS_ID = 407

  afterEach(() => {
    _test_deleteTitlePopupEntry(POPUP_WEB_CONTENTS_ID)
  })

  function sender(): Electron.WebContents {
    return { id: POPUP_WEB_CONTENTS_ID } as Electron.WebContents
  }

  it('knows the Desktop settings popup', () => {
    _test_setTitlePopupEntry(POPUP_WEB_CONTENTS_ID, {
      kind: 'global-settings'
    } as unknown as TitlePopupEntry)
    expect(isGlobalSettingsSender(sender())).toBe(true)
  })

  it.each(['menu', 'instance-picker', 'downloads'])('turns away the %s popup', (kind) => {
    _test_setTitlePopupEntry(POPUP_WEB_CONTENTS_ID, { kind } as unknown as TitlePopupEntry)
    expect(isGlobalSettingsSender(sender())).toBe(false)
  })

  it('turns away a page that is not a popup', () => {
    expect(isGlobalSettingsSender(sender())).toBe(false)
  })
})

describe('runsPopupWindowKey', () => {
  const POPUP_WEB_CONTENTS_ID = 410
  const WINDOW_KEY = 12

  afterEach(() => {
    _test_deleteTitlePopupEntry(POPUP_WEB_CONTENTS_ID)
  })

  function sender(): Electron.WebContents {
    return { id: POPUP_WEB_CONTENTS_ID } as Electron.WebContents
  }

  function setPopup(kind: string, isOpen: boolean): void {
    _test_setTitlePopupEntry(POPUP_WEB_CONTENTS_ID, {
      kind,
      parentEntryId: WINDOW_KEY,
      view: { isOpen }
    } as unknown as TitlePopupEntry)
  }

  it('gives the window of an open run overview', () => {
    setPopup('runs', true)
    expect(runsPopupWindowKey(sender())).toBe(WINDOW_KEY)
  })

  it('turns away a run overview that is hidden', () => {
    setPopup('runs', false)
    expect(runsPopupWindowKey(sender())).toBeNull()
  })

  it.each(['menu', 'downloads', 'global-settings'])('turns away an open %s popup', (kind) => {
    setPopup(kind, true)
    expect(runsPopupWindowKey(sender())).toBeNull()
  })

  it('turns away a page that is not a popup', () => {
    expect(runsPopupWindowKey(sender())).toBeNull()
  })
})

describe('telling Desktop settings the sign-in changed', () => {
  const SETTINGS_ID = 408
  const MENU_ID = 409

  afterEach(() => {
    _test_deleteTitlePopupEntry(SETTINGS_ID)
    _test_deleteTitlePopupEntry(MENU_ID)
    cloudAuthEvents.removeAllListeners()
  })

  function popupEntry(kind: string, isDestroyed = false) {
    const send = vi.fn()
    const entry = {
      kind,
      view: { popup: { webContents: { isDestroyed: () => isDestroyed, send } } }
    } as unknown as TitlePopupEntry
    return { entry, send }
  }

  it('sends auth-changed to the Desktop settings popup only', () => {
    const settingsPopup = popupEntry('global-settings')
    const menuPopup = popupEntry('menu')
    _test_setTitlePopupEntry(SETTINGS_ID, settingsPopup.entry)
    _test_setTitlePopupEntry(MENU_ID, menuPopup.entry)
    registerTitlePopupIpc({} as TitlePopupHostBindings)

    cloudAuthEvents.emit('changed')

    expect(settingsPopup.send).toHaveBeenCalledWith('comfy-titlepopup:auth-changed')
    expect(menuPopup.send).not.toHaveBeenCalled()
  })

  it('skips a settings popup that is already gone', () => {
    const gone = popupEntry('global-settings', true)
    _test_setTitlePopupEntry(SETTINGS_ID, gone.entry)
    registerTitlePopupIpc({} as TitlePopupHostBindings)

    cloudAuthEvents.emit('changed')

    expect(gone.send).not.toHaveBeenCalled()
  })
})

describe('settings popups', () => {
  function parentOf(width: number, height: number): Electron.BrowserWindow {
    return {
      getContentBounds: () => ({ x: 0, y: 0, width, height })
    } as unknown as Electron.BrowserWindow
  }

  it.each([
    [1280, 800],
    [1024, 720],
    [1600, 1000]
  ] as const)(
    'opens Desktop settings with the same size and place as build settings in a %ix%i window',
    (width, height) => {
      const parent = parentOf(width, height)
      expect(_test_modalBounds('global-settings', parent)).toEqual(
        _test_modalBounds('instance-picker', parent)
      )
    }
  )
})

describe('centered card popups', () => {
  function parentOf(width: number, height: number): Electron.BrowserWindow {
    return {
      getContentBounds: () => ({ x: 0, y: 0, width, height })
    } as unknown as Electron.BrowserWindow
  }

  it('leaves room beside the downloads-full card for the round close button outside it', () => {
    const bounds = _test_centeredCardBounds('downloads-full', parentOf(1400, 900))
    expect(bounds.width).toBe(900 + 48)
  })

  it.each([
    ['downloads-full', 640],
    ['downloads-full', 1000]
  ] as const)(
    'shrinks the %s card in a %ipx window so the close button stays inside it',
    (kind, windowWidth) => {
      const bounds = _test_centeredCardBounds(kind, parentOf(windowWidth, 480))
      const cardLeft = bounds.x
      const cardRight = bounds.x + bounds.width - 48
      const closeLeft = cardRight + 12
      const closeRight = cardRight + 48
      expect(cardLeft).toBeGreaterThanOrEqual(16)
      expect(closeLeft).toBeGreaterThan(cardRight)
      expect(closeRight).toBeLessThanOrEqual(windowWidth - 16)
      expect(bounds.x + bounds.width).toBeLessThanOrEqual(windowWidth)
    }
  )

  it('keeps the card centered in a narrow window', () => {
    const bounds = _test_centeredCardBounds('downloads-full', parentOf(640, 480))
    const cardWidth = bounds.width - 48
    expect(cardWidth).toBe(640 - 128)
    expect(bounds.x).toBe((640 - cardWidth) / 2)
  })
})
