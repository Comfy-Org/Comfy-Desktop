import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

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
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

import {
  _beginLaunch,
  _endLaunch,
  _runningSessions,
  _stoppingInstallationIds,
  launchHadWindow,
  type SessionInfo
} from '../lib/ipc/shared'
import {
  _resetAttachClaimsForTest,
  bringToFront,
  canRestartFromPicker,
  claimAttachHost,
  comfyWindows,
  computeBodyMode,
  computeViewKind,
  consumeAttachClaim,
  dropAttachClaimsForWindow,
  dropInstallationIndex,
  findCloudDeploymentWindow,
  findHostWindowByPanelSender,
  findPreferredHostByVisibility,
  getEntryByInstallationId,
  hostInstallEvents,
  indexInstallationId,
  maximizeIfPendingReveal,
  nextWindowKey,
  openOrFocusHomeHostWindow,
  routeBuildOpen,
  hasRunningSessionForEntry,
  raiseAllHostWindows,
  registerHostEntry,
  revealColdStartHostIfPending,
  setHostFactories,
  setLastFocusedInstallationId,
  shouldConfirmKillForEntry,
  unhostedLaunches,
  unregisterHostEntry,
  type ComfyWindowEntry
} from './registry'

interface FakeWindow {
  destroyed: boolean
  minimized: boolean
  isDestroyed: () => boolean
  isMinimized: () => boolean
  raised: string[]
  show: () => void
  focus: () => void
  maximize: () => void
  restore: () => void
  setAlwaysOnTop: () => void
}

function makeWindow(opts: { destroyed?: boolean; minimized?: boolean } = {}): FakeWindow {
  const win: FakeWindow = {
    destroyed: opts.destroyed ?? false,
    minimized: opts.minimized ?? false,
    isDestroyed: () => win.destroyed,
    isMinimized: () => win.minimized,
    raised: [],
    show: () => win.raised.push('show'),
    focus: () => win.raised.push('focus'),
    maximize: () => win.raised.push('maximize'),
    restore: () => {
      win.minimized = false
      win.raised.push('restore')
    },
    setAlwaysOnTop: () => {}
  }
  return win
}

function makeEntry(opts: {
  installationId?: string | null
  activePanel?: ComfyWindowEntry['activePanel']
  destroyed?: boolean
  minimized?: boolean
  titleBarWebContents?: unknown
  sourceCategory?: ComfyWindowEntry['sourceCategory']
}): ComfyWindowEntry {
  const window = makeWindow({ destroyed: opts.destroyed, minimized: opts.minimized })
  return {
    windowKey: nextWindowKey(),
    window: window as unknown as ComfyWindowEntry['window'],
    comfyView: {} as ComfyWindowEntry['comfyView'],
    titleBarView: {
      webContents: opts.titleBarWebContents ?? {}
    } as unknown as ComfyWindowEntry['titleBarView'],
    panelView: null,
    activePanel: opts.activePanel ?? 'comfy',
    lastTheme: { bg: '#000', text: '#fff' },
    layoutViews: () => {},
    comfyUrl: '',
    installationId: opts.installationId ?? null,
    constructedPartition: null,
    firstUseMode: 'none',
    titleBarText: '',
    sourceCategory: opts.sourceCategory ?? null,
    previewInstallationId: null,
    coldStartPendingReveal: false,
    _installCleanup: null,
    detachInstall: () => {}
  }
}

beforeEach(() => {
  comfyWindows.clear()
  _resetAttachClaimsForTest()
  _runningSessions.clear()
  _stoppingInstallationIds.clear()
})

afterEach(() => {
  comfyWindows.clear()
  _resetAttachClaimsForTest()
  _runningSessions.clear()
  _stoppingInstallationIds.clear()
  setLastFocusedInstallationId(null)
})

describe('nextWindowKey', () => {
  it('returns sequential, strictly-increasing positive integers', () => {
    const a = nextWindowKey()
    const b = nextWindowKey()
    const c = nextWindowKey()
    expect(a).toBeGreaterThan(0)
    expect(b).toBe(a + 1)
    expect(c).toBe(b + 1)
  })

  it('does not collide across many calls', () => {
    const seen = new Set<number>()
    for (let i = 0; i < 100; i++) {
      const key = nextWindowKey()
      expect(seen.has(key)).toBe(false)
      seen.add(key)
    }
  })
})

describe('computeBodyMode', () => {
  it('routes the comfy pill to chooser for install-less hosts', () => {
    const entry = makeEntry({ installationId: null, activePanel: 'comfy' })
    expect(computeBodyMode(entry)).toBe('chooser')
  })

  it('passes non-comfy panels through for install-less hosts', () => {
    const entry = makeEntry({ installationId: null, activePanel: 'feedback' })
    expect(computeBodyMode(entry)).toBe('feedback')
  })

  it('routes the comfy pill to comfy when the install session is running', () => {
    const entry = makeEntry({ installationId: 'inst-A', activePanel: 'comfy' })
    _runningSessions.set('inst-A', {} as never)
    expect(computeBodyMode(entry)).toBe('comfy')
  })

  it('routes the comfy pill to lifecycle when the install session is not running', () => {
    const entry = makeEntry({ installationId: 'inst-A', activePanel: 'comfy' })
    expect(computeBodyMode(entry)).toBe('comfy-lifecycle')
  })

  it('routes a Cloud deployment window to comfy, whether or not the Comfy Cloud session runs', () => {
    const entry = makeEntry({ installationId: 'inst-cloud', activePanel: 'comfy' })
    entry.cloudDeploymentId = 'd1'
    expect(computeBodyMode(entry)).toBe('comfy')
  })

  it('routes a stopping install to lifecycle even while its session is still running', () => {
    const entry = makeEntry({ installationId: 'inst-A', activePanel: 'comfy' })
    _runningSessions.set('inst-A', {} as never)
    _stoppingInstallationIds.add('inst-A')
    expect(computeBodyMode(entry)).toBe('comfy-lifecycle')
  })

  it('passes non-comfy panels through for install-backed hosts', () => {
    const entry = makeEntry({ installationId: 'inst-A', activePanel: 'new-install' })
    expect(computeBodyMode(entry)).toBe('new-install')
  })

  it('returns `progress` for install-backed hosts in progress mode, even while the session is running', () => {
    const entry = makeEntry({ installationId: 'inst-A', activePanel: 'progress' })
    _runningSessions.set('inst-A', {} as never)
    expect(computeBodyMode(entry)).toBe('progress')
  })

  it('returns `progress` for install-less hosts in progress mode (cold-spawn chooser case)', () => {
    const entry = makeEntry({ installationId: null, activePanel: 'progress' })
    expect(computeBodyMode(entry)).toBe('progress')
  })
})

describe('computeViewKind', () => {
  it('returns dashboard for an install-less (chooser) host', () => {
    expect(computeViewKind(makeEntry({ installationId: null }))).toBe('dashboard')
  })

  it('returns instance for a local install-backed host', () => {
    expect(computeViewKind(makeEntry({ installationId: 'inst-A', sourceCategory: 'local' }))).toBe(
      'instance'
    )
  })

  it('folds cloud and remote into the cloud view', () => {
    expect(
      computeViewKind(makeEntry({ installationId: 'inst-cloud', sourceCategory: 'cloud' }))
    ).toBe('cloud')
    expect(
      computeViewKind(makeEntry({ installationId: 'inst-remote', sourceCategory: 'remote' }))
    ).toBe('cloud')
  })

  it('treats an install-backed host with no category as cloud', () => {
    expect(computeViewKind(makeEntry({ installationId: 'inst-A', sourceCategory: null }))).toBe(
      'cloud'
    )
  })

  it('treats an unrecognised category string as cloud (does not throw)', () => {
    expect(
      computeViewKind(makeEntry({ installationId: 'inst-A', sourceCategory: 'future-value' }))
    ).toBe('cloud')
  })
})

describe('shouldConfirmKillForEntry', () => {
  it('returns true for an install-backed local host', () => {
    const entry = makeEntry({ installationId: 'inst-A', sourceCategory: 'local' })
    expect(shouldConfirmKillForEntry(entry)).toBe(true)
  })

  it('returns false for a cloud/remote-backed host (no local process at risk)', () => {
    expect(
      shouldConfirmKillForEntry(
        makeEntry({ installationId: 'inst-cloud', sourceCategory: 'cloud' })
      )
    ).toBe(false)
    expect(
      shouldConfirmKillForEntry(
        makeEntry({ installationId: 'inst-remote', sourceCategory: 'remote' })
      )
    ).toBe(false)
  })

  it('returns false for a chooser/install-less host (nothing to kill)', () => {
    expect(shouldConfirmKillForEntry(makeEntry({ installationId: null }))).toBe(false)
  })

  it('returns false for a preview-chooser host that carries a local sourceCategory without an install', () => {
    expect(
      shouldConfirmKillForEntry(makeEntry({ installationId: null, sourceCategory: 'local' }))
    ).toBe(false)
  })

  it('returns false for null/undefined entries', () => {
    expect(shouldConfirmKillForEntry(null)).toBe(false)
    expect(shouldConfirmKillForEntry(undefined)).toBe(false)
  })
})

describe('hasRunningSessionForEntry', () => {
  it('returns true for an install-backed host with a running session', () => {
    const entry = makeEntry({ installationId: 'inst-A', sourceCategory: 'local' })
    _runningSessions.set('inst-A', {} as never)
    expect(hasRunningSessionForEntry(entry)).toBe(true)
  })

  it('returns true for a running cloud/remote-backed host', () => {
    _runningSessions.set('inst-cloud', {} as never)
    expect(
      hasRunningSessionForEntry(
        makeEntry({ installationId: 'inst-cloud', sourceCategory: 'cloud' })
      )
    ).toBe(true)
  })

  it('returns false for an install-backed host with no running session (stopped/crashed)', () => {
    expect(
      hasRunningSessionForEntry(makeEntry({ installationId: 'inst-A', sourceCategory: 'local' }))
    ).toBe(false)
  })

  it('returns false for a chooser/install-less host', () => {
    expect(hasRunningSessionForEntry(makeEntry({ installationId: null }))).toBe(false)
  })

  it('returns false for null/undefined entries', () => {
    expect(hasRunningSessionForEntry(null)).toBe(false)
    expect(hasRunningSessionForEntry(undefined)).toBe(false)
  })
})

describe('attach-claim helpers', () => {
  it('consumeAttachClaim returns the claimed key and clears the entry', () => {
    claimAttachHost('inst-A', 7)
    claimAttachHost('inst-B', 9)
    expect(consumeAttachClaim('inst-A')).toBe(7)
    expect(consumeAttachClaim('inst-A')).toBeUndefined()
    expect(consumeAttachClaim('inst-B')).toBe(9)
  })

  it('consumeAttachClaim returns undefined when no claim exists', () => {
    expect(consumeAttachClaim('inst-missing')).toBeUndefined()
  })

  it('claimAttachHost overwrites a prior claim for the same id', () => {
    claimAttachHost('inst-A', 1)
    claimAttachHost('inst-A', 42)
    expect(consumeAttachClaim('inst-A')).toBe(42)
  })

  it('dropAttachClaimsForWindow removes only claims targeting that windowKey', () => {
    claimAttachHost('inst-A', 7)
    claimAttachHost('inst-B', 9)
    claimAttachHost('inst-C', 7)
    dropAttachClaimsForWindow(7)
    expect(consumeAttachClaim('inst-A')).toBeUndefined()
    expect(consumeAttachClaim('inst-C')).toBeUndefined()
    expect(consumeAttachClaim('inst-B')).toBe(9)
  })

  it('remembers that a start lost the window it was to open in, and only that start', () => {
    const left = _beginLaunch('inst-A')
    const kept = _beginLaunch('inst-B')
    try {
      claimAttachHost('inst-A', 7)
      claimAttachHost('inst-B', 9)
      dropAttachClaimsForWindow(7)
      expect(launchHadWindow('inst-A')).toBe(true)
      expect(launchHadWindow('inst-B')).toBe(false)
    } finally {
      _endLaunch('inst-A', left)
      _endLaunch('inst-B', kept)
    }
  })

  it('leaves a console Build that finished starting without a window when Home lets go of its claim', () => {
    const session = { mode: 'console' } as SessionInfo
    _runningSessions.set('inst-A', session)
    claimAttachHost('inst-A', 7)
    dropAttachClaimsForWindow(7)
    expect(session.hadWindow).toBeUndefined()
  })
})

describe('launches no window hosts', () => {
  it('lists a launch started on a dashboard card, which no window shows', () => {
    registerHostEntry(makeEntry({ installationId: null }))
    expect(unhostedLaunches(['inst-A'])).toEqual(['inst-A'])
  })

  it('leaves out a launch its own window is booting', () => {
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))
    expect(unhostedLaunches(['inst-A', 'inst-B'])).toEqual(['inst-B'])
  })

  it('leaves out a launch a window previews or has claimed', () => {
    const previewing = makeEntry({ installationId: null })
    previewing.previewInstallationId = 'inst-A'
    registerHostEntry(previewing)
    claimAttachHost('inst-B', previewing.windowKey)
    expect(unhostedLaunches(['inst-A', 'inst-B', 'inst-C'])).toEqual(['inst-C'])
  })

  it('counts a Comfy Cloud launch as unhosted while only a Cloud deployment window is open', () => {
    const deployment = makeEntry({ installationId: 'inst-cloud' })
    deployment.cloudDeploymentId = 'd1'
    registerHostEntry(deployment)
    expect(unhostedLaunches(['inst-cloud'])).toEqual(['inst-cloud'])
  })

  it('counts a launch as unhosted again once the window showing it is destroyed', () => {
    registerHostEntry(makeEntry({ installationId: 'inst-A', destroyed: true }))
    expect(unhostedLaunches(['inst-A'])).toEqual(['inst-A'])
  })
})

describe('findCloudDeploymentWindow', () => {
  function deploymentWindow(deploymentId: string, destroyed = false): ComfyWindowEntry {
    const entry = makeEntry({ installationId: 'inst-cloud', destroyed })
    entry.cloudDeploymentId = deploymentId
    comfyWindows.set(entry.windowKey, entry)
    return entry
  }

  it('finds the open window showing that deployment', () => {
    deploymentWindow('d1')
    const d2 = deploymentWindow('d2')
    expect(findCloudDeploymentWindow('inst-cloud', 'd2')).toBe(d2)
  })

  it('finds nothing for a closed window, another Cloud install or the Comfy Cloud window', () => {
    deploymentWindow('d1', true)
    deploymentWindow('d2')
    const cloud = makeEntry({ installationId: 'inst-cloud' })
    comfyWindows.set(cloud.windowKey, cloud)
    expect(findCloudDeploymentWindow('inst-cloud', 'd1')).toBeNull()
    expect(findCloudDeploymentWindow('inst-other', 'd2')).toBeNull()
    expect(findCloudDeploymentWindow('inst-cloud', 'd3')).toBeNull()
  })
})

describe('canRestartFromPicker', () => {
  it('lets a window restart the build it hosts or previews', () => {
    const host = makeEntry({ installationId: 'inst-A' })
    const previewing = makeEntry({ installationId: null })
    previewing.previewInstallationId = 'inst-B'
    expect(canRestartFromPicker(host, 'inst-A', [])).toBe(true)
    expect(canRestartFromPicker(previewing, 'inst-B', [])).toBe(true)
  })

  it('refuses to restart Comfy Cloud from a Cloud deployment window, which other windows share', () => {
    const deployment = makeEntry({ installationId: 'inst-cloud' })
    deployment.cloudDeploymentId = 'd1'
    expect(canRestartFromPicker(deployment, 'inst-cloud', [])).toBe(false)
  })

  it('refuses to restart a different build from a window that hosts one', () => {
    const host = makeEntry({ installationId: 'inst-A' })
    expect(canRestartFromPicker(host, 'inst-B', ['inst-B'])).toBe(false)
  })

  it('lets the dashboard restart a build that is starting with no window', () => {
    const dashboard = makeEntry({ installationId: null })
    registerHostEntry(dashboard)
    expect(canRestartFromPicker(dashboard, 'inst-A', ['inst-A'])).toBe(true)
  })

  it('refuses the dashboard when the build is not starting', () => {
    const dashboard = makeEntry({ installationId: null })
    registerHostEntry(dashboard)
    expect(canRestartFromPicker(dashboard, 'inst-A', [])).toBe(false)
  })

  it('refuses the dashboard when another window is already booting the build', () => {
    const dashboard = makeEntry({ installationId: null })
    registerHostEntry(dashboard)
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))
    expect(canRestartFromPicker(dashboard, 'inst-A', ['inst-A'])).toBe(false)
  })
})

describe('register/unregister + getEntryByInstallationId', () => {
  it('round-trips an install-backed entry through the secondary index', () => {
    const entry = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(entry)
    expect(getEntryByInstallationId('inst-A')).toBe(entry)
    unregisterHostEntry(entry)
    expect(getEntryByInstallationId('inst-A')).toBeUndefined()
  })

  it('does not index install-less entries', () => {
    const entry = makeEntry({ installationId: null })
    registerHostEntry(entry)
    expect(getEntryByInstallationId('inst-A')).toBeUndefined()
  })

  it('survives a re-index when a new entry takes over the installation id', () => {
    const first = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(first)
    const second = makeEntry({ installationId: null })
    registerHostEntry(second)
    second.installationId = 'inst-A'
    indexInstallationId('inst-A', second.windowKey)
    expect(getEntryByInstallationId('inst-A')).toBe(second)
    unregisterHostEntry(first)
    expect(getEntryByInstallationId('inst-A')).toBe(second)
  })
})

describe('hostInstallEvents', () => {
  let events: string[]
  let listener: () => void
  beforeEach(() => {
    events = []
    listener = () => events.push('changed')
    hostInstallEvents.on('changed', listener)
  })
  afterEach(() => {
    hostInstallEvents.off('changed', listener)
  })

  it('fires on indexInstallationId (attach)', () => {
    indexInstallationId('inst-A', 1)
    expect(events).toEqual(['changed'])
  })

  it('fires on dropInstallationIndex when the index actually shrinks', () => {
    indexInstallationId('inst-A', 1)
    events.length = 0
    dropInstallationIndex('inst-A')
    expect(events).toEqual(['changed'])
  })

  it('does NOT fire on dropInstallationIndex when the id was already absent', () => {
    dropInstallationIndex('inst-never-indexed')
    expect(events).toEqual([])
  })

  it('fires on registerHostEntry when the entry is install-backed', () => {
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))
    expect(events).toEqual(['changed'])
  })

  it('does NOT fire on registerHostEntry for an install-less (chooser) host', () => {
    registerHostEntry(makeEntry({ installationId: null }))
    expect(events).toEqual([])
  })

  it('fires on unregisterHostEntry (detach via close handler) for an install-backed host', () => {
    const entry = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(entry)
    events.length = 0
    unregisterHostEntry(entry)
    expect(events).toEqual(['changed'])
  })

  it('does NOT fire on unregisterHostEntry for an install-less host', () => {
    const entry = makeEntry({ installationId: null })
    registerHostEntry(entry)
    unregisterHostEntry(entry)
    expect(events).toEqual([])
  })
})

describe('findPreferredHostByVisibility', () => {
  it('returns null when nothing matches the predicate', () => {
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))
    expect(findPreferredHostByVisibility(() => false)).toBeNull()
  })

  it('skips destroyed entries', () => {
    const dead = makeEntry({ installationId: null, destroyed: true })
    registerHostEntry(dead)
    expect(findPreferredHostByVisibility(() => true)).toBeNull()
  })

  it('prefers a visible match over an earlier minimised one', () => {
    const minimised = makeEntry({ installationId: null, minimized: true })
    const visible = makeEntry({ installationId: null })
    registerHostEntry(minimised)
    registerHostEntry(visible)
    expect(findPreferredHostByVisibility(() => true)).toBe(visible)
  })

  it('falls back to the first minimised match when none are visible', () => {
    const earlier = makeEntry({ installationId: null, minimized: true })
    const later = makeEntry({ installationId: null, minimized: true })
    registerHostEntry(earlier)
    registerHostEntry(later)
    expect(findPreferredHostByVisibility(() => true)).toBe(earlier)
  })

  it('returns the first visible match in insertion order', () => {
    const a = makeEntry({ installationId: null })
    const b = makeEntry({ installationId: null })
    registerHostEntry(a)
    registerHostEntry(b)
    expect(findPreferredHostByVisibility(() => true)).toBe(a)
  })

  it('honours the predicate so install-less and install-backed buckets stay separate', () => {
    const install = makeEntry({ installationId: 'inst-A' })
    const chooser = makeEntry({ installationId: null })
    registerHostEntry(install)
    registerHostEntry(chooser)
    expect(findPreferredHostByVisibility((e) => e.installationId === null)).toBe(chooser)
    expect(findPreferredHostByVisibility((e) => e.installationId !== null)).toBe(install)
  })
})

describe('findHostWindowByPanelSender', () => {
  it('returns the window whose panel sent the message', () => {
    const panelSender = {}
    const other = makeEntry({ installationId: 'inst-A' })
    const owner = makeEntry({ installationId: null })
    owner.panelView = { webContents: panelSender } as unknown as ComfyWindowEntry['panelView']
    registerHostEntry(other)
    registerHostEntry(owner)

    expect(findHostWindowByPanelSender(panelSender as never)).toBe(owner.window)
    expect(findHostWindowByPanelSender({} as never)).toBeNull()
  })
})

describe('raiseAllHostWindows', () => {
  function fakeWin(entry: ComfyWindowEntry): FakeWindow {
    return entry.window as unknown as FakeWindow
  }

  it('spawns a fresh chooser host when no live host exists', () => {
    const spawned = makeWindow()
    const createChooser = vi.fn(() => spawned as unknown as ComfyWindowEntry['window'])
    setHostFactories({ createChooser })
    const result = raiseAllHostWindows()
    expect(createChooser).toHaveBeenCalledTimes(1)
    expect(result).toBe(spawned as unknown as ComfyWindowEntry['window'])
  })

  it('raises every live host window to the front', () => {
    const a = makeEntry({ installationId: null })
    const b = makeEntry({ installationId: null })
    const c = makeEntry({ installationId: null })
    registerHostEntry(a)
    registerHostEntry(b)
    registerHostEntry(c)
    raiseAllHostWindows()
    expect(fakeWin(a).raised).toContain('focus')
    expect(fakeWin(b).raised).toContain('focus')
    expect(fakeWin(c).raised).toContain('focus')
  })

  it('skips destroyed entries', () => {
    const live = makeEntry({ installationId: null })
    const dead = makeEntry({ installationId: null, destroyed: true })
    registerHostEntry(live)
    registerHostEntry(dead)
    raiseAllHostWindows()
    expect(fakeWin(live).raised).toContain('focus')
    expect(fakeWin(dead).raised).toEqual([])
  })

  it('leaves the preferred install host frontmost (raised last)', () => {
    const order: string[] = []
    const chooser = makeEntry({ installationId: null })
    const install = makeEntry({ installationId: 'inst-A' })
    fakeWin(chooser).focus = () => order.push('chooser')
    fakeWin(install).focus = () => order.push('install')
    registerHostEntry(chooser)
    registerHostEntry(install)
    const result = raiseAllHostWindows()
    expect(order[order.length - 1]).toBe('install')
    expect(result).toBe(install.window)
  })

  it('restores a minimised host before focusing it', () => {
    const min = makeEntry({ installationId: null, minimized: true })
    registerHostEntry(min)
    raiseAllHostWindows()
    expect(fakeWin(min).raised).toContain('restore')
    expect(fakeWin(min).raised).toContain('focus')
  })
})

describe('revealColdStartHostIfPending', () => {
  function fakeWin(entry: ComfyWindowEntry): FakeWindow {
    return entry.window as unknown as FakeWindow
  }

  it('maximizes a hidden window that opens maximized when it is revealed', () => {
    const chooser = makeEntry({ installationId: null })
    chooser.coldStartPendingReveal = true
    chooser.maximizeOnReveal = true
    registerHostEntry(chooser)

    revealColdStartHostIfPending(chooser.windowKey)
    expect(fakeWin(chooser).raised).toEqual(['maximize', 'show', 'focus'])
    expect(chooser.maximizeOnReveal).toBe(false)
  })

  it('reveals a window that does not open maximized at its own size', () => {
    const chooser = makeEntry({ installationId: null })
    chooser.coldStartPendingReveal = true
    registerHostEntry(chooser)

    revealColdStartHostIfPending(chooser.windowKey)
    expect(fakeWin(chooser).raised).toEqual(['show', 'focus'])
  })

  it('maximizes only on the first reveal, so a window the user unmaximized stays that size', () => {
    const chooser = makeEntry({ installationId: null })
    chooser.coldStartPendingReveal = true
    chooser.maximizeOnReveal = true
    registerHostEntry(chooser)

    revealColdStartHostIfPending(chooser.windowKey)
    bringToFront(chooser.window)
    expect(fakeWin(chooser).raised).toEqual(['maximize', 'show', 'focus', 'show', 'focus'])
  })

  it('maximizes a window shown before its cold-start reveal once, on that first show', () => {
    const chooser = makeEntry({ installationId: null })
    chooser.coldStartPendingReveal = true
    chooser.maximizeOnReveal = true
    registerHostEntry(chooser)

    maximizeIfPendingReveal(chooser.window)
    chooser.window.show()
    revealColdStartHostIfPending(chooser.windowKey)
    expect(fakeWin(chooser).raised).toEqual(['maximize', 'show', 'show', 'focus'])
  })

  it('leaves a window that was already revealed at its own size', () => {
    const chooser = makeEntry({ installationId: null })
    registerHostEntry(chooser)

    maximizeIfPendingReveal(chooser.window)
    expect(fakeWin(chooser).raised).toEqual([])
  })
})

describe('openOrFocusHomeHostWindow', () => {
  function fakeWin(entry: ComfyWindowEntry): FakeWindow {
    return entry.window as unknown as FakeWindow
  }

  function trackChooserFactory(): ReturnType<typeof vi.fn> {
    const createChooser = vi.fn(() => makeWindow() as unknown as ComfyWindowEntry['window'])
    setHostFactories({ createChooser })
    return createChooser
  }

  it('brings the open Desktop window to the front instead of opening another', () => {
    const createChooser = trackChooserFactory()
    const home = makeEntry({ installationId: null })
    const build = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(home)
    registerHostEntry(build)

    expect(openOrFocusHomeHostWindow()).toBe(home.window)
    expect(fakeWin(home).raised).toContain('focus')
    expect(fakeWin(build).raised).toEqual([])
    expect(createChooser).not.toHaveBeenCalled()
  })

  it('restores a minimised Desktop window', () => {
    const createChooser = trackChooserFactory()
    const home = makeEntry({ installationId: null, minimized: true })
    registerHostEntry(home)

    expect(openOrFocusHomeHostWindow()).toBe(home.window)
    expect(fakeWin(home).raised).toEqual(expect.arrayContaining(['restore', 'focus']))
    expect(createChooser).not.toHaveBeenCalled()
  })

  it('opens a Desktop window when only build windows are open', () => {
    const createChooser = trackChooserFactory()
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))
    registerHostEntry(makeEntry({ installationId: 'inst-B' }))

    openOrFocusHomeHostWindow()
    expect(createChooser).toHaveBeenCalledTimes(1)
  })

  it('opens a new Desktop window on the page asked for', () => {
    const createChooser = trackChooserFactory()
    registerHostEntry(makeEntry({ installationId: 'inst-A' }))

    openOrFocusHomeHostWindow('home')
    expect(createChooser).toHaveBeenCalledWith('home')
  })

  it('leaves the page to the start page setting when none is asked for', () => {
    const createChooser = trackChooserFactory()

    openOrFocusHomeHostWindow()
    expect(createChooser).toHaveBeenCalledWith(undefined)
  })

  it('opens a Desktop window when the only one is turning into a build window', () => {
    const createChooser = trackChooserFactory()
    const claimed = makeEntry({ installationId: null })
    const previewing = makeEntry({ installationId: null })
    previewing.previewInstallationId = 'inst-B'
    registerHostEntry(claimed)
    registerHostEntry(previewing)
    claimAttachHost('inst-A', claimed.windowKey)

    openOrFocusHomeHostWindow()
    expect(createChooser).toHaveBeenCalledTimes(1)
    expect(fakeWin(claimed).raised).toEqual([])
    expect(fakeWin(previewing).raised).toEqual([])
  })

  it('skips a closed Desktop window', () => {
    const createChooser = trackChooserFactory()
    registerHostEntry(makeEntry({ installationId: null, destroyed: true }))

    openOrFocusHomeHostWindow()
    expect(createChooser).toHaveBeenCalledTimes(1)
  })
})

describe('routeBuildOpen', () => {
  it('focuses the window a build already has, whoever asks', () => {
    const buildWindow = makeEntry({ installationId: 'inst-B' })
    const desktop = makeEntry({ installationId: null })
    registerHostEntry(buildWindow)
    registerHostEntry(desktop)

    expect(routeBuildOpen('inst-B', desktop, [])).toEqual({ kind: 'focus', entry: buildWindow })
    expect(routeBuildOpen('inst-B', undefined, [])).toEqual({ kind: 'focus', entry: buildWindow })
  })

  it('starts Comfy Cloud from Home when it is picked in a Cloud deployment window', () => {
    const deployment = makeEntry({ installationId: 'inst-cloud' })
    deployment.cloudDeploymentId = 'd1'
    comfyWindows.set(deployment.windowKey, deployment)

    expect(routeBuildOpen('inst-cloud', deployment, [])).toEqual({ kind: 'start-from-home' })
  })

  it('focuses the Desktop window that is becoming the build window, instead of opening another Desktop window', () => {
    const becomingB = makeEntry({ installationId: null })
    const buildA = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(becomingB)
    registerHostEntry(buildA)
    claimAttachHost('inst-B', becomingB.windowKey)

    expect(routeBuildOpen('inst-B', buildA, ['inst-B'])).toEqual({
      kind: 'focus',
      entry: becomingB
    })
  })

  it('shows a build that is already starting from the Desktop window instead of starting it again', () => {
    const desktop = makeEntry({ installationId: null })
    const buildA = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(desktop)
    registerHostEntry(buildA)

    expect(routeBuildOpen('inst-B', buildA, ['inst-B'])).toEqual({
      kind: 'show-starting',
      entry: null
    })
    expect(routeBuildOpen('inst-B', desktop, ['inst-B'])).toEqual({
      kind: 'show-starting',
      entry: desktop
    })
  })

  it('shows a starting build in the Desktop window that asked, not the first one registered', () => {
    const firstDesktop = makeEntry({ installationId: null })
    const secondDesktop = makeEntry({ installationId: null })
    registerHostEntry(firstDesktop)
    registerHostEntry(secondDesktop)

    expect(routeBuildOpen('inst-B', secondDesktop, ['inst-B'])).toEqual({
      kind: 'show-starting',
      entry: secondDesktop
    })
  })

  it('starts a build from the Desktop window that asked for it', () => {
    const desktop = makeEntry({ installationId: null })
    registerHostEntry(desktop)

    expect(routeBuildOpen('inst-B', desktop, [])).toEqual({ kind: 'start-from', entry: desktop })
  })

  it('never hands another build to a build window: it starts from the Desktop window instead', () => {
    const buildA = makeEntry({ installationId: 'inst-A' })
    registerHostEntry(buildA)

    expect(routeBuildOpen('inst-B', buildA, [])).toEqual({ kind: 'start-from-home' })
  })

  it('treats a Desktop window that is becoming a build window like a build window', () => {
    const claimed = makeEntry({ installationId: null })
    registerHostEntry(claimed)
    claimAttachHost('inst-A', claimed.windowKey)

    expect(routeBuildOpen('inst-B', claimed, [])).toEqual({ kind: 'start-from-home' })
  })

  it('does nothing when a build window asks for itself', () => {
    const buildA = makeEntry({ installationId: 'inst-A' })
    buildA.window.isDestroyed = () => false
    comfyWindows.set(buildA.windowKey, buildA)

    expect(routeBuildOpen('inst-A', buildA, [])).toEqual({ kind: 'ignore' })
  })

  it('starts from the Desktop window when the request names no window', () => {
    expect(routeBuildOpen('inst-B', undefined, [])).toEqual({ kind: 'start-from-home' })
  })
})
