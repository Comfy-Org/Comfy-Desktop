import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { stubWindowApi } from '../lib/stubWindowApi'
import { createPinia, setActivePinia, type Pinia } from 'pinia'
import { defineComponent, h } from 'vue'
import { mount } from '@vue/test-utils'
import zh from '@locales/zh.json'
import { resetAppLocale, switchAppLocaleToChinese } from '../lib/switchAppLocale'

const modalMock = {
  confirm: vi.fn(),
  alert: vi.fn(),
  prompt: vi.fn(),
  select: vi.fn(),
  confirmWithOptions: vi.fn()
}
const dialogsMock = vi.hoisted(() => ({ confirm: vi.fn() }))
vi.mock('./useDialogs', () => ({ useDialogs: () => dialogsMock }))
vi.mock('./useModal', () => ({
  useModal: () => modalMock
}))

import { useInstallContextMenu } from './useInstallContextMenu'
import { closeDeployToCloud, deployToCloudTarget } from './useDeployToCloud'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import type { Installation, ShowProgressOpts } from '../types/ipc'
import type { ContextMenuItem } from '../types/context-menu'

const apiMock = {
  platform: 'darwin' as const,
  runAction: vi.fn().mockResolvedValue({ ok: true }),
  getDetailSections: vi.fn().mockResolvedValue([]),
  onErrorDetail: vi.fn(() => () => {}),
  getSnapshots: vi.fn().mockResolvedValue({ snapshots: [] }),
  exportSnapshot: vi.fn().mockResolvedValue({ ok: true }),
  stopComfyUI: vi.fn().mockResolvedValue(undefined),
  closeComfyWindow: vi.fn().mockResolvedValue(true),
  comfybuilder: {
    promoteLocalInstance: vi.fn().mockResolvedValue({ ok: true })
  }
}
stubWindowApi(apiMock)

function makeInstall(overrides: Partial<Installation> = {}): Installation {
  return {
    id: 'inst-1',
    name: 'Inst 1',
    sourceId: 'standalone',
    sourceLabel: 'Standalone',
    sourceCategory: 'local',
    status: 'installed',
    installPath: '/tmp/inst-1',
    statusTag: { style: 'update', label: 'Update available' },
    ...overrides
  } as unknown as Installation
}

interface HarnessHandles {
  menu: ReturnType<typeof useInstallContextMenu>
  session: ReturnType<typeof useSessionStore>
  progress: ReturnType<typeof useProgressStore>
}

let _harnessSetup: (() => void) | null = null
const HarnessComponent = defineComponent({
  setup() {
    _harnessSetup?.()
    return () => h('div')
  }
})

function mountHarness(
  inst: Installation,
  mutate?: (h: HarnessHandles) => void,
  canPromoteToWorkspace?: (inst: Installation) => boolean
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  let handles!: HarnessHandles
  _harnessSetup = () => {
    const menu = useInstallContextMenu({ onManage: () => {}, canPromoteToWorkspace })
    const session = useSessionStore()
    const progress = useProgressStore()
    handles = { menu, session, progress }
    mutate?.(handles)
    menu.openCardMenu(new MouseEvent('contextmenu', { clientX: 0, clientY: 0 }), inst)
  }
  const wrapper = mount(HarnessComponent, { global: { plugins: [pinia] } })
  _harnessSetup = null
  return { wrapper, ...handles }
}

function findItem(items: ContextMenuItem[], id: string): ContextMenuItem | undefined {
  return items.find((i) => i.id === id)
}

let _activePinia: Pinia | undefined
beforeEach(() => {
  _activePinia = createPinia()
  setActivePinia(_activePinia)
  vi.clearAllMocks()
})

it('groups common desktop-card actions in the requested order', () => {
  const inst = makeInstall()
  const { menu } = mountHarness(inst, undefined, () => true)
  const items = menu.ctxMenuItems.value

  expect(items.map(({ id }) => id)).toEqual([
    'manage',
    'update',
    'rename',
    'copy-install',
    'reveal-in-folder',
    'share',
    'restore-snapshot',
    'promote-to-workspace',
    'untrack',
    'delete'
  ])
  expect(items.filter(({ separator }) => separator).map(({ id }) => id)).toEqual([
    'share',
    'untrack'
  ])
})

describe('menu language', () => {
  afterEach(resetAppLocale)

  it('names Show in Finder in the app language', () => {
    switchAppLocaleToChinese()
    const { menu } = mountHarness(makeInstall())

    expect(findItem(menu.ctxMenuItems.value, 'reveal-in-folder')?.label).toBe(
      zh.assets.showInFinder
    )
  })
})

it('leaves Forget out for a build adopted from an existing folder', () => {
  const { menu } = mountHarness(makeInstall({ adopted: true }))

  expect(findItem(menu.ctxMenuItems.value, 'untrack')).toBeUndefined()
  expect(findItem(menu.ctxMenuItems.value, 'rename')).toBeDefined()
})

it('turns Forget off while a task runs on the build', () => {
  const inst = makeInstall()
  const { menu } = mountHarness(inst, ({ progress }) => {
    progress.operations.set(inst.id, {
      title: 'Updating...',
      steps: null,
      activePhase: null,
      activePercent: 0,
      lastStatus: {},
      flatStatus: 'Working...',
      flatPercent: 0.5,
      terminalOutput: '',
      done: false,
      finished: false,
      error: null,
      cancelRequested: false,
      result: null,
      unsubProgress: null,
      unsubOutput: null,
      apiCall: null
    } as never)
  })

  expect(findItem(menu.ctxMenuItems.value, 'untrack')).toMatchObject({ disabled: true })
})

describe('useInstallContextMenu - gated REQUIRES_STOPPED items', () => {
  it.each(['failed', 'partial-delete'])(
    'offers Uninstall for a managed Build in the %s state',
    (status) => {
      const inst = makeInstall({
        sourceId: 'comfybuilder',
        distributionId: 'build-1',
        status
      })
      const { menu } = mountHarness(inst)

      expect(findItem(menu.ctxMenuItems.value, 'delete')).toMatchObject({
        label: 'Uninstall',
        disabled: false
      })
    }
  )

  it('does not offer local Uninstall for a failed cloud record', () => {
    const inst = makeInstall({
      sourceId: 'comfybuilder',
      sourceCategory: 'cloud',
      distributionId: 'build-1',
      status: 'failed'
    })
    const { menu } = mountHarness(inst)

    expect(findItem(menu.ctxMenuItems.value, 'delete')).toBeUndefined()
  })

  it('renders update / restore-snapshot / delete enabled when the install is idle', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst)
    const items = menu.ctxMenuItems.value

    expect(findItem(items, 'update')?.disabled).toBeFalsy()
    expect(findItem(items, 'restore-snapshot')?.disabled).toBeFalsy()
    expect(findItem(items, 'delete')?.disabled).toBeFalsy()
    expect(menu.isStoppedActionGated(inst)).toBe(false)
  })

  it('renders migrate / restore-snapshot / delete enabled when the install is idle', () => {
    const inst = makeInstall({ statusTag: { style: 'migrate', label: 'Migrate to Standalone' } })
    const { menu } = mountHarness(inst)
    const items = menu.ctxMenuItems.value

    expect(findItem(items, 'migrate')?.disabled).toBeFalsy()
    expect(findItem(items, 'restore-snapshot')?.disabled).toBeFalsy()
    expect(findItem(items, 'delete')?.disabled).toBeFalsy()
    expect(menu.isStoppedActionGated(inst)).toBe(false)
  })

  it('disables REQUIRES_STOPPED items when the install is running, except Duplicate, Restore snapshot and Uninstall, which stop it first', () => {
    const inst = makeInstall({ statusTag: { style: 'migrate', label: 'Migrate to Standalone' } })
    const { menu } = mountHarness(inst, ({ session }) => {
      session.runningInstances.set(inst.id, {
        installationId: inst.id,
        installationName: inst.name
      } as never)
    })
    const items = menu.ctxMenuItems.value

    expect(findItem(items, 'migrate')?.disabled).toBe(true)
    expect(findItem(items, 'restore-snapshot')).toMatchObject({ disabled: false, title: undefined })
    expect(findItem(items, 'copy-install')).toMatchObject({ disabled: false, title: undefined })
    expect(findItem(items, 'delete')).toMatchObject({ disabled: false, title: undefined })
    expect(menu.isStoppedActionGated(inst)).toBe(true)

    expect(findItem(items, 'manage')?.disabled).toBeFalsy()
    expect(findItem(items, 'reveal-in-folder')?.disabled).toBeFalsy()
  })

  it('disables REQUIRES_STOPPED items when the install is stopping', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst, ({ session }) => {
      session.stoppingInstances.add(inst.id)
    })
    expect(menu.isStoppedActionGated(inst)).toBe(true)
    expect(findItem(menu.ctxMenuItems.value, 'delete')?.disabled).toBe(true)
  })

  it('disables REQUIRES_STOPPED items when a long-running operation is in flight', () => {
    const inst = makeInstall({
      sourceId: 'comfybuilder',
      distributionId: 'build-1',
      status: 'failed'
    })
    const { menu } = mountHarness(inst, ({ progress }) => {
      progress.operations.set(inst.id, {
        title: 'Updating...',
        steps: null,
        activePhase: null,
        activePercent: 0,
        lastStatus: {},
        flatStatus: 'Working...',
        flatPercent: 0.5,
        terminalOutput: '',
        done: false,
        finished: false,
        error: null,
        cancelRequested: false,
        result: null,
        unsubProgress: null,
        unsubOutput: null,
        apiCall: null
      } as never)
    })
    expect(menu.isStoppedActionGated(inst)).toBe(true)
    expect(findItem(menu.ctxMenuItems.value, 'delete')?.disabled).toBe(true)
  })
})

describe('useInstallContextMenu - gated items say what to wait for', () => {
  function operation(overrides: Record<string, unknown>) {
    return {
      title: 'Working…',
      opKind: 'generic',
      chainSpan: null,
      steps: null,
      activePhase: null,
      activePercent: 0,
      lastStatus: {},
      flatStatus: 'Working…',
      flatPercent: 0.5,
      terminalOutput: '',
      done: false,
      finished: false,
      error: null,
      cancelRequested: false,
      result: null,
      ...overrides
    } as never
  }

  function gatedTitle(id: string, mutate: (h: HarnessHandles) => void): string | undefined {
    const { menu } = mountHarness(makeInstall(), mutate)
    const item = findItem(menu.ctxMenuItems.value, id)
    expect(item?.disabled).toBe(true)
    return item?.title
  }

  function deleteTitle(mutate: (h: HarnessHandles) => void): string | undefined {
    return gatedTitle('delete', mutate)
  }

  it('asks to stop a running build first', () => {
    expect(
      gatedTitle('update', ({ session }) => {
        session.runningInstances.set('inst-1', { installationId: 'inst-1' } as never)
      })
    ).toBe('Stop the running build first.')
  })

  it('asks to wait while the build stops', () => {
    expect(
      deleteTitle(({ session }) => {
        session.stoppingInstances.add('inst-1')
      })
    ).toBe('Wait for the build to stop.')
  })

  it.each([
    [{ opKind: 'install' }, 'Wait for the install to finish.'],
    [{ opKind: 'launch', chainSpan: 'install' }, 'Wait for the install to finish.'],
    [{ opKind: 'launch' }, 'Wait for the build to start.'],
    [{ opKind: 'update' }, 'Wait for the update to finish.'],
    [{ opKind: 'snapshot' }, 'Wait for the current task to finish.']
  ])('names the task in flight (%o)', (overrides, reason) => {
    expect(
      deleteTitle(({ progress }) => {
        progress.operations.set('inst-1', operation(overrides))
      })
    ).toBe(reason)
  })

  it('gives no reason when nothing gates the item', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst)
    expect(menu.stoppedActionGatedReason(inst)).toBeUndefined()
    expect(findItem(menu.ctxMenuItems.value, 'delete')?.title).toBeUndefined()
  })
})

function mountHarnessWithProgress(
  _inst: Installation,
  onShowProgress: (opts: ShowProgressOpts) => void
): {
  menu: ReturnType<typeof useInstallContextMenu>
  session: ReturnType<typeof useSessionStore>
} {
  const pinia = createPinia()
  setActivePinia(pinia)
  let menu!: ReturnType<typeof useInstallContextMenu>
  let session!: ReturnType<typeof useSessionStore>
  _harnessSetup = () => {
    menu = useInstallContextMenu({
      onManage: () => {},
      onShowProgress
    })
    session = useSessionStore()
  }
  mount(HarnessComponent, { global: { plugins: [pinia] } })
  _harnessSetup = null
  return { menu, session }
}

describe('useInstallContextMenu - delete fast path (regression for #582)', () => {
  beforeEach(() => {
    apiMock.getDetailSections.mockClear()
    apiMock.runAction.mockClear()
    dialogsMock.confirm.mockReset()
  })

  it('shows the shared confirm box, with the folder in its own box, without calling getDetailSections', async () => {
    dialogsMock.confirm.mockResolvedValue('primary')
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall({ name: 'My Install', installPath: '/tmp/my' })
    const { menu } = mountHarnessWithProgress(inst, onShowProgress)

    await menu.triggerAction('delete', inst)

    expect(apiMock.getDetailSections).not.toHaveBeenCalled()
    expect(dialogsMock.confirm).toHaveBeenCalledTimes(1)
    const confirmArgs = dialogsMock.confirm.mock.calls[0][0]
    expect(confirmArgs.title).toBe('Uninstall')
    expect(confirmArgs.message).toContain('permanently removes this ComfyUI build')
    expect(confirmArgs.message).toContain('This cannot be undone. Other installs are not affected.')
    expect(confirmArgs.message).not.toContain('\n')
    expect(confirmArgs.hint).toBe('/tmp/my')
    expect(confirmArgs.messageDetails).toBeUndefined()
    expect(confirmArgs.confirmLabel).toBe('Uninstall')
    expect(confirmArgs.tone).toBe('danger')
  })

  it('on confirm true, emits showProgress with the correct shape and does not pre-run the action', async () => {
    dialogsMock.confirm.mockResolvedValue('primary')
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall({ name: 'My Install', installPath: '/tmp/my' })
    const { menu } = mountHarnessWithProgress(inst, onShowProgress)

    await menu.triggerAction('delete', inst)

    expect(onShowProgress).toHaveBeenCalledTimes(1)
    const opts = onShowProgress.mock.calls[0][0]
    expect(opts.installationId).toBe(inst.id)
    expect(opts.title).toBe('Uninstall · My Install')
    expect(opts.cancellable).toBe(true)
    expect(opts.returnTo).toBe('list')
    expect(opts.destroysInstance).toBe(true)

    expect(apiMock.runAction).not.toHaveBeenCalled()
  })

  it('says a running build will be stopped first, in the same words as the build popup', async () => {
    dialogsMock.confirm.mockResolvedValue('cancel')
    const inst = makeInstall({ name: 'My Install' })
    const { menu, session } = mountHarnessWithProgress(inst, vi.fn())
    session.runningInstances.set(inst.id, { installationId: inst.id } as never)

    await menu.triggerAction('delete', inst)

    expect(dialogsMock.confirm.mock.calls[0][0].message).toBe(
      'My Install is running and will be stopped first.\n\nThis permanently removes this ComfyUI build and all its files. This cannot be undone. Other installs are not affected.'
    )
  })

  it('stops a running build, waits for it to exit, then uninstalls it', async () => {
    dialogsMock.confirm.mockResolvedValue('primary')
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall()
    const { menu, session } = mountHarnessWithProgress(inst, onShowProgress)
    session.runningInstances.set(inst.id, { installationId: inst.id } as never)
    apiMock.stopComfyUI.mockImplementationOnce(async () => {
      session.runningInstances.delete(inst.id)
    })

    await menu.triggerAction('delete', inst)

    expect(onShowProgress).toHaveBeenCalledTimes(1)
    expect(apiMock.stopComfyUI).not.toHaveBeenCalled()
    await onShowProgress.mock.calls[0][0].apiCall()
    expect(apiMock.stopComfyUI).toHaveBeenCalledWith(inst.id)
    expect(apiMock.runAction).toHaveBeenCalledWith(inst.id, 'delete')
    expect(apiMock.stopComfyUI.mock.invocationCallOrder[0]).toBeLessThan(
      apiMock.runAction.mock.invocationCallOrder[0]
    )
  })

  it('tells the person when the build did not stop, and uninstalls nothing', async () => {
    dialogsMock.confirm.mockResolvedValue('primary')
    modalMock.alert.mockClear()
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall()
    const { menu, session } = mountHarnessWithProgress(inst, onShowProgress)
    session.runningInstances.set(inst.id, { installationId: inst.id } as never)

    await menu.triggerAction('delete', inst)
    vi.useFakeTimers()
    try {
      const result = onShowProgress.mock.calls[0][0].apiCall()
      await vi.advanceTimersByTimeAsync(10_100)
      const message =
        "The build didn't stop, so nothing was changed. Stop it from its menu, then try again."

      await expect(result).resolves.toEqual({ ok: false, running: true, message })
      expect(apiMock.runAction).not.toHaveBeenCalledWith(inst.id, 'delete')
      expect(modalMock.alert).toHaveBeenCalledWith(expect.objectContaining({ message }))
    } finally {
      vi.useRealTimers()
    }
  })

  it('uninstalls a stopped build without stopping it', async () => {
    dialogsMock.confirm.mockResolvedValue('primary')
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall()
    const { menu } = mountHarnessWithProgress(inst, onShowProgress)

    await menu.triggerAction('delete', inst)
    await onShowProgress.mock.calls[0][0].apiCall()

    expect(dialogsMock.confirm.mock.calls[0][0].message).not.toContain('will be stopped first')
    expect(apiMock.stopComfyUI).not.toHaveBeenCalled()
    expect(apiMock.runAction).toHaveBeenCalledWith(inst.id, 'delete')
  })

  it('does not uninstall when the build began stopping while the confirm was open', async () => {
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall()
    const { menu, session } = mountHarnessWithProgress(inst, onShowProgress)
    dialogsMock.confirm.mockImplementation(async () => {
      session.stoppingInstances.add(inst.id)
      return 'primary'
    })

    await menu.triggerAction('delete', inst)

    expect(onShowProgress).not.toHaveBeenCalled()
  })

  it('on confirm cancel, does not emit showProgress and does not call runAction', async () => {
    dialogsMock.confirm.mockResolvedValue('cancel')
    const onShowProgress = vi.fn<(opts: ShowProgressOpts) => void>()
    const inst = makeInstall()
    const { menu } = mountHarnessWithProgress(inst, onShowProgress)

    await menu.triggerAction('delete', inst)

    expect(onShowProgress).not.toHaveBeenCalled()
    expect(apiMock.runAction).not.toHaveBeenCalled()
    expect(apiMock.getDetailSections).not.toHaveBeenCalled()
  })
})

function mountHarnessWithManage(
  onManage: (
    inst: Installation,
    options?: { initialTab?: string; autoAction?: string | null }
  ) => void,
  onUpdate?: (inst: Installation) => Promise<void>
): { menu: ReturnType<typeof useInstallContextMenu> } {
  const pinia = createPinia()
  setActivePinia(pinia)
  let menu!: ReturnType<typeof useInstallContextMenu>
  _harnessSetup = () => {
    menu = useInstallContextMenu({ onManage, onUpdate })
  }
  mount(HarnessComponent, { global: { plugins: [pinia] } })
  _harnessSetup = null
  return { menu }
}

describe('useInstallContextMenu - copy-install routing', () => {
  beforeEach(() => {
    apiMock.runAction.mockClear()
  })

  it('offers Duplicate for standalone and managed Build installs only', () => {
    expect(
      findItem(mountHarness(makeInstall()).menu.ctxMenuItems.value, 'copy-install')
    ).toBeTruthy()
    expect(
      findItem(
        mountHarness(makeInstall({ sourceId: 'comfybuilder', distributionId: 'build-1' })).menu
          .ctxMenuItems.value,
        'copy-install'
      )
    ).toBeTruthy()
    expect(
      findItem(
        mountHarness(makeInstall({ sourceId: 'portable' })).menu.ctxMenuItems.value,
        'copy-install'
      )
    ).toBeUndefined()
  })

  it('copy-install routes through onManage with autoAction "copy" and does not call runAction directly', async () => {
    const onManage = vi.fn<(inst: Installation, options?: { autoAction?: string | null }) => void>()
    const inst = makeInstall({ sourceId: 'comfybuilder', distributionId: 'build-1' })
    const { menu } = mountHarnessWithManage(onManage)

    await menu.triggerAction('copy-install', inst)

    expect(onManage).toHaveBeenCalledTimes(1)
    expect(onManage.mock.calls[0][0]).toBe(inst)
    expect(onManage.mock.calls[0][1]).toEqual({ autoAction: 'copy' })
    expect(apiMock.runAction).not.toHaveBeenCalled()
  })

  it('update opens the Update tab AND auto-fires the update (matches the title-bar pill)', async () => {
    const onManage =
      vi.fn<
        (inst: Installation, options?: { initialTab?: string; autoAction?: string | null }) => void
      >()
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(onManage)

    await menu.triggerAction('update', inst)

    expect(onManage).toHaveBeenCalledTimes(1)
    expect(onManage.mock.calls[0][1]).toEqual({
      initialTab: 'update',
      autoAction: 'update-comfyui'
    })
  })

  it('update runs in place through onUpdate without opening the build manager', async () => {
    const onManage = vi.fn()
    const onUpdate = vi.fn<(inst: Installation) => Promise<void>>().mockResolvedValue()
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(onManage, onUpdate)

    await menu.triggerAction('update', inst)

    expect(onUpdate).toHaveBeenCalledWith(inst)
    expect(onManage).not.toHaveBeenCalled()
  })
})

describe('useInstallContextMenu - migrate item keys off the migrate status tag', () => {
  it.each([
    ['portable', 'standalone'],
    ['git', 'standalone'],
    ['desktop', 'desktop']
  ])('shows the Migrate item for a %s install carrying a migrate tag', (_label, sourceId) => {
    const inst = makeInstall({
      sourceId,
      sourceCategory: 'local',
      statusTag: { style: 'migrate', label: 'Migrate to Standalone' }
    } as Partial<Installation>)
    const { menu } = mountHarness(inst)
    expect(findItem(menu.ctxMenuItems.value, 'migrate')).toBeTruthy()
  })

  it('hides the Migrate item when there is no migrate tag (e.g. an update is pending)', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst)
    expect(findItem(menu.ctxMenuItems.value, 'migrate')).toBeUndefined()
  })
})

describe('useInstallContextMenu - export latest snapshot', () => {
  beforeEach(() => {
    apiMock.getSnapshots.mockReset()
    apiMock.exportSnapshot.mockReset()
    modalMock.alert.mockReset()
  })

  it('shows Export Snapshot for an installed local install', () => {
    const { menu } = mountHarness(makeInstall({ sourceCategory: 'local' }))
    expect(findItem(menu.ctxMenuItems.value, 'share')?.label).toBe('Export snapshot')
  })

  it('hides Export Snapshot for cloud installs (snapshots are local-only)', () => {
    const { menu } = mountHarness(makeInstall({ sourceCategory: 'cloud' }))
    expect(findItem(menu.ctxMenuItems.value, 'share')).toBeUndefined()
  })

  it('hides snapshot actions for workspace-managed installs', () => {
    const { menu } = mountHarness(makeInstall({ sourceId: 'comfybuilder' }))
    expect(findItem(menu.ctxMenuItems.value, 'share')).toBeUndefined()
    expect(findItem(menu.ctxMenuItems.value, 'restore-snapshot')).toBeUndefined()
  })

  it('exports the newest snapshot and shows no alert on success', async () => {
    apiMock.getSnapshots.mockResolvedValue({
      snapshots: [{ filename: 'snap-newest.json' }, { filename: 'snap-older.json' }]
    })
    apiMock.exportSnapshot.mockResolvedValue({ ok: true })
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('share', inst)

    expect(apiMock.exportSnapshot).toHaveBeenCalledWith(inst.id, 'snap-newest.json')
    expect(modalMock.alert).not.toHaveBeenCalled()
  })

  it('alerts and skips export when there are no snapshots', async () => {
    apiMock.getSnapshots.mockResolvedValue({ snapshots: [] })
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('share', inst)

    expect(apiMock.exportSnapshot).not.toHaveBeenCalled()
    expect(modalMock.alert).toHaveBeenCalledTimes(1)
    expect(modalMock.alert.mock.calls[0]![0].message).toBe('There are no snapshots to export.')
  })

  it('surfaces a real export error but stays silent on a dialog cancel', async () => {
    apiMock.getSnapshots.mockResolvedValue({ snapshots: [{ filename: 'snap.json' }] })
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    apiMock.exportSnapshot.mockResolvedValueOnce({ ok: false })
    await menu.triggerAction('share', inst)
    expect(modalMock.alert).not.toHaveBeenCalled()

    apiMock.exportSnapshot.mockResolvedValueOnce({ ok: false, message: 'Disk full' })
    await menu.triggerAction('share', inst)
    expect(modalMock.alert).toHaveBeenCalledTimes(1)
    expect(modalMock.alert.mock.calls[0]![0].message).toBe('Disk full')
  })
})

describe('useInstallContextMenu - promote to workspace', () => {
  beforeEach(() => {
    apiMock.comfybuilder.promoteLocalInstance.mockReset().mockResolvedValue({ ok: true })
    modalMock.alert.mockReset()
    closeDeployToCloud()
  })

  it('shows the item only when the dashboard eligibility gate accepts the install', () => {
    const eligible = mountHarness(makeInstall(), undefined, () => true)
    expect(findItem(eligible.menu.ctxMenuItems.value, 'promote-to-workspace')).toMatchObject({
      label: 'Deploy to Cloud',
      hint: 'Run this build on Comfy Cloud.',
      hintUrl:
        'https://platform.comfy.org/profile/deploy?utm_source=comfy_desktop&utm_medium=product&utm_campaign=promote_to_workspace_hint',
      hintLinkLabel: 'Read more'
    })

    const ineligible = mountHarness(makeInstall(), undefined, () => false)
    expect(findItem(ineligible.menu.ctxMenuItems.value, 'promote-to-workspace')).toBeUndefined()
  })

  it('keeps Deploy to Cloud unavailable while a task is changing the build', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(
      inst,
      ({ progress }) => {
        progress.operations.set(inst.id, {
          title: 'Updating ComfyUI',
          steps: null,
          activePhase: null,
          flatStatus: 'Pulling',
          flatPercent: 40,
          finished: false,
          cancelRequested: false,
          result: null
        } as never)
      },
      () => true
    )

    expect(findItem(menu.ctxMenuItems.value, 'promote-to-workspace')).toMatchObject({
      disabled: true,
      title: 'Wait for the current task on this build to finish.'
    })
  })

  it('opens the Deploy to Cloud dialog instead of creating the draft', async () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst, undefined, () => true)

    await menu.triggerAction('promote-to-workspace', inst)

    expect(deployToCloudTarget.value).toEqual(inst)
    expect(apiMock.comfybuilder.promoteLocalInstance).not.toHaveBeenCalled()
    expect(modalMock.alert).not.toHaveBeenCalled()
  })
})

describe('useInstallContextMenu - stop and close the build window', () => {
  beforeEach(() => {
    apiMock.stopComfyUI.mockClear()
    modalMock.confirm.mockReset()
    modalMock.alert.mockReset()
  })

  it('shows the Stop item only when the install is running', () => {
    const inst = makeInstall()
    const { menu: idle } = mountHarness(inst)
    expect(findItem(idle.ctxMenuItems.value, 'stop')).toBeUndefined()

    const { menu: running } = mountHarness(inst, ({ session }) => {
      session.runningInstances.set(inst.id, {
        installationId: inst.id,
        installationName: inst.name
      } as never)
    })
    expect(findItem(running.ctxMenuItems.value, 'stop')).toBeTruthy()
  })

  it('shows Stop as a plain item and Uninstall as the red one, since only Uninstall deletes', () => {
    const inst = makeInstall()
    const { menu } = mountHarness(inst, ({ session }) => {
      session.runningInstances.set(inst.id, {
        installationId: inst.id,
        installationName: inst.name
      } as never)
    })
    expect(findItem(menu.ctxMenuItems.value, 'stop')?.style).toBeUndefined()
    expect(findItem(menu.ctxMenuItems.value, 'delete')?.style).toBe('danger')
  })

  it('hides the Stop item for cloud installs (no local Python to stop)', () => {
    const inst = makeInstall({ sourceCategory: 'cloud' })
    const { menu } = mountHarness(inst, ({ session }) => {
      session.runningInstances.set(inst.id, {
        installationId: inst.id,
        installationName: inst.name
      } as never)
    })
    expect(findItem(menu.ctxMenuItems.value, 'stop')).toBeUndefined()
  })

  it('shows a white confirm, stops the backend, and closes its window on confirm', async () => {
    modalMock.confirm.mockResolvedValue(true)
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('stop', inst)

    expect(modalMock.confirm).toHaveBeenCalledTimes(1)
    const args = modalMock.confirm.mock.calls[0]![0]
    expect(args.title).toBe('Stop ComfyUI')
    expect(args.message).toBe('This will stop ComfyUI. Any unsaved work will be lost.')
    expect(args.confirmLabel).toBe('Stop')
    expect(args.confirmStyle, 'Stop is not destructive, so its confirm is not red').toBeUndefined()
    expect(apiMock.stopComfyUI).toHaveBeenCalledTimes(1)
    expect(apiMock.stopComfyUI).toHaveBeenCalledWith(inst.id)
    expect(apiMock.closeComfyWindow).toHaveBeenCalledExactlyOnceWith(inst.id, {
      skipConfirm: true,
      keepDesktopOpen: true
    })
  })

  it('waits for the backend to stop before closing its window', async () => {
    modalMock.confirm.mockResolvedValue(true)
    const stopped = Promise.withResolvers<void>()
    apiMock.stopComfyUI.mockReturnValueOnce(stopped.promise)
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    const pending = menu.triggerAction('stop', inst)
    await vi.waitFor(() => expect(apiMock.stopComfyUI).toHaveBeenCalledWith(inst.id))
    expect(apiMock.closeComfyWindow).not.toHaveBeenCalled()

    stopped.resolve()
    await pending
    expect(apiMock.closeComfyWindow).toHaveBeenCalledExactlyOnceWith(inst.id, {
      skipConfirm: true,
      keepDesktopOpen: true
    })
  })

  it('does not stop the backend or close its window when the confirm is cancelled', async () => {
    modalMock.confirm.mockResolvedValue(false)
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('stop', inst)

    expect(apiMock.stopComfyUI).not.toHaveBeenCalled()
    expect(apiMock.closeComfyWindow).not.toHaveBeenCalled()
  })

  it('surfaces a stop failure via an alert', async () => {
    modalMock.confirm.mockResolvedValue(true)
    apiMock.stopComfyUI.mockRejectedValueOnce(new Error('kill failed'))
    const inst = makeInstall()
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('stop', inst)

    expect(modalMock.alert).toHaveBeenCalledTimes(1)
    expect(modalMock.alert.mock.calls[0]![0].message).toBe('kill failed')
    expect(apiMock.closeComfyWindow).not.toHaveBeenCalled()
  })

  it('accepts a stopped build with no open window', async () => {
    modalMock.confirm.mockResolvedValue(true)
    apiMock.closeComfyWindow.mockResolvedValueOnce(false)
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('stop', makeInstall())

    expect(apiMock.stopComfyUI).toHaveBeenCalledExactlyOnceWith('inst-1')
    expect(apiMock.closeComfyWindow).toHaveBeenCalledExactlyOnceWith('inst-1', {
      skipConfirm: true,
      keepDesktopOpen: true
    })
    expect(modalMock.alert).not.toHaveBeenCalled()
  })

  it('surfaces a window-close failure via an alert', async () => {
    modalMock.confirm.mockResolvedValue(true)
    apiMock.closeComfyWindow.mockRejectedValueOnce(new Error('close failed'))
    const { menu } = mountHarnessWithManage(() => {})

    await menu.triggerAction('stop', makeInstall())

    expect(apiMock.stopComfyUI).toHaveBeenCalledExactlyOnceWith('inst-1')
    expect(modalMock.alert).toHaveBeenCalledExactlyOnceWith({
      title: 'Stop',
      message: 'close failed'
    })
  })
})

describe('useInstallContextMenu - error details for a build that went wrong', () => {
  function mountViewError(onStartAgain?: (inst: Installation) => void) {
    let menu!: ReturnType<typeof useInstallContextMenu>
    let session!: ReturnType<typeof useSessionStore>
    const pinia = createPinia()
    setActivePinia(pinia)
    _harnessSetup = () => {
      menu = useInstallContextMenu({ onStartAgain })
      session = useSessionStore()
    }
    mount(HarnessComponent, { global: { plugins: [pinia] } })
    _harnessSetup = null
    return { menu, session }
  }

  beforeEach(() => {
    modalMock.alert.mockReset()
    modalMock.confirm.mockReset()
  })

  it('names a start that failed with no start logs, shows its reason and offers Try again', async () => {
    modalMock.confirm.mockResolvedValue(true)
    const onStartAgain = vi.fn()
    const inst = makeInstall()
    const { menu, session } = mountViewError(onStartAgain)
    session.errorInstances.set(inst.id, {
      installationName: inst.name,
      startFailed: true,
      message: 'Port 8188 is in use'
    })

    menu.viewError(inst)
    await Promise.resolve()
    await Promise.resolve()

    expect(modalMock.alert).not.toHaveBeenCalled()
    expect(modalMock.confirm).toHaveBeenCalledWith({
      title: "ComfyUI didn't start",
      message: 'Port 8188 is in use',
      confirmLabel: 'Try again',
      confirmStyle: 'primary'
    })
    expect(onStartAgain).toHaveBeenCalledWith(inst)
  })

  it('does not start again when the details are closed', async () => {
    modalMock.confirm.mockResolvedValue(false)
    const onStartAgain = vi.fn()
    const inst = makeInstall()
    const { menu, session } = mountViewError(onStartAgain)
    session.errorInstances.set(inst.id, { installationName: inst.name, startFailed: true })

    menu.viewError(inst)
    await Promise.resolve()
    await Promise.resolve()

    expect(onStartAgain).not.toHaveBeenCalled()
  })

  it('keeps a crash as Error details with no Try again', () => {
    const inst = makeInstall()
    const { menu, session } = mountViewError(vi.fn())
    session.errorInstances.set(inst.id, { installationName: inst.name, exitCode: 1 })

    menu.viewError(inst)

    expect(modalMock.confirm).not.toHaveBeenCalled()
    expect(modalMock.alert).toHaveBeenCalledWith(expect.objectContaining({ title: 'Error' }))
  })
})
