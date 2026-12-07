import { computed, inject, provide, type Component, type InjectionKey } from 'vue'
import {
  CircleStop,
  Info,
  OctagonAlert,
  Play,
  RotateCw,
  ScrollText,
  TriangleAlert,
  X
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { until } from '@vueuse/core'
import { useAutoStartBuild } from '../../composables/useAutoStartBuild'
import { buildProgressOf, launchFailed, useBuildProgress } from '../../composables/useBuildProgress'
import { useCanPromoteToWorkspace } from '../../composables/useCanPromoteToWorkspace'
import {
  isPromotingToWorkspace,
  useInstallContextMenu,
  type InstallActionOptions,
  type ManageOpenOptions
} from '../../composables/useInstallContextMenu'
import { useModal } from '../../composables/useModal'
import { useQuickUpdate } from '../../composables/useQuickUpdate'
import { openInstallManager } from '../../lib/openInstallManager'
import { useProgressStore } from '../../stores/progressStore'
import { useSessionStore } from '../../stores/sessionStore'
import type { Installation, ShowProgressOpts } from '../../types/ipc'
import { homeBuildStatus, isBuildOpenBlocked } from './homeBuild'

export interface BuildMenuHost {
  launch: (build: Installation, opts?: { isRestart?: boolean }) => void | Promise<void>
  openDetails: (build: Installation, opts?: ManageOpenOptions) => void | Promise<void>
  showProgress: (opts: ShowProgressOpts) => void | Promise<void>
}

export interface BuildMenuEntry {
  id: string
  label: string
  icon?: Component
  separator?: boolean
  danger?: boolean
  disabled?: boolean
  title?: string
  hint?: string
}

const BUILD_MENU_HOST: InjectionKey<BuildMenuHost> = Symbol('buildMenuHost')
const NO_HOST: BuildMenuHost = {
  launch: () => {},
  openDetails: (build, opts) => {
    if (opts) openInstallManager(build, opts)
  },
  showProgress: () => {}
}
const STOP_WAIT_MS = 15_000

export function provideBuildMenuHost(host: BuildMenuHost): void {
  provide(BUILD_MENU_HOST, host)
}

export function useBuildMenuHost(): BuildMenuHost {
  return inject(BUILD_MENU_HOST, NO_HOST)
}

function withoutPageItems(items: BuildMenuEntry[]): BuildMenuEntry[] {
  const kept: BuildMenuEntry[] = []
  let pendingSeparator = false
  for (const item of items) {
    if (ON_PAGE_HIDDEN.has(item.id)) {
      pendingSeparator ||= item.separator === true
      continue
    }
    kept.push({ ...item, separator: kept.length > 0 && (item.separator || pendingSeparator) })
    pendingSeparator = false
  }
  return kept
}

const restartsInFlight = new Set<string>()

export function isRestartingOtherThan(installationId: string): boolean {
  return [...restartsInFlight].some((id) => id !== installationId)
}

export function useRestartBuild(): (inst: Installation) => Promise<void> {
  const { t } = useI18n()
  const host = useBuildMenuHost()
  const modal = useModal()
  const sessionStore = useSessionStore()

  return async function restart(inst: Installation): Promise<void> {
    const confirmed = await modal.confirm({
      title: t('actions.restartConfirmTitle'),
      message: t('actions.restartConfirmMessage'),
      confirmLabel: t('actions.restartConfirm')
    })
    if (!confirmed || restartsInFlight.has(inst.id)) return
    restartsInFlight.add(inst.id)
    let stopFailure: unknown
    try {
      stopFailure = await stopAndLaunch(inst)
    } finally {
      restartsInFlight.delete(inst.id)
    }
    if (stopFailure === undefined) return
    await modal.alert({
      title: t('actions.restart'),
      message: (stopFailure as Error)?.message || String(stopFailure)
    })
  }

  async function stopAndLaunch(inst: Installation): Promise<unknown> {
    try {
      await window.api.stopComfyUI(inst.id)
    } catch (err) {
      return err ?? new Error(String(err))
    }
    await until(() => sessionStore.isRunning(inst.id)).toBe(false, { timeout: STOP_WAIT_MS })
    if (sessionStore.isRunning(inst.id)) return undefined
    await host.launch(inst, { isRestart: true })
    return undefined
  }
}

function startsGroup(entries: BuildMenuEntry[], items: BuildMenuEntry[]): void {
  const [head] = entries
  if (!head) return
  head.separator = items.length > 0
  items.push(...entries)
}

const ON_PAGE_HIDDEN = new Set(['launch', 'manage'])
const LAST_GROUP = new Set(['untrack', 'delete'])

export function useBuildMenu(
  build: () => Installation,
  opts: { whyCloud?: () => boolean; onPage?: boolean } = {}
) {
  const { t } = useI18n()
  const modal = useModal()
  const host = useBuildMenuHost()
  const restart = useRestartBuild()
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()
  const install = useBuildProgress(build)
  const { runQuickUpdate } = useQuickUpdate({
    onShowProgress: (opts) => void host.showProgress(opts),
    onUnavailable: (inst) => void host.openDetails(inst, { initialTab: 'update' })
  })
  const installMenu = useInstallContextMenu({
    onManage: (inst, options) => void host.openDetails(inst, options),
    onShowProgress: (opts) => void host.showProgress(opts),
    onUpdate: runQuickUpdate,
    canPromoteToWorkspace: useCanPromoteToWorkspace(),
    autoStart: useAutoStartBuild(),
    onStartAgain: (inst) => host.launch(inst)
  })
  const status = computed(() => homeBuildStatus(build(), sessionStore))
  const canLaunch = computed(
    () =>
      !install.progress.value &&
      !isPromotingToWorkspace(build()) &&
      !isBuildOpenBlocked(status.value) &&
      status.value !== 'starting'
  )

  function isLocal(inst: Installation): boolean {
    return inst.sourceCategory !== 'cloud'
  }

  function hasError(inst: Installation): boolean {
    return sessionStore.errorInstances.has(inst.id) || inst.statusTag?.style === 'danger'
  }

  function viewWarnings(inst: Installation): void {
    const warning = sessionStore.warningInstances.get(inst.id)
    if (!warning) return
    void modal.alert({
      title: t('installProgress.installedWithWarningsTitle'),
      message: warning.message
    })
  }

  function viewError(inst: Installation): void {
    if (!sessionStore.errorInstances.has(inst.id)) return installMenu.viewDanger(inst)
    if (launchFailed(progressStore, inst.id)) return install.viewLogs()
    installMenu.viewError(inst)
  }

  function isStarting(inst: Installation): boolean {
    const operation = sessionStore.operationInstances.get(inst.id)
    return (
      sessionStore.isLaunching(inst.id) ||
      (operation?.actionId === 'launch' && operation.sessionId === undefined)
    )
  }

  const items = computed<BuildMenuEntry[]>(() => {
    const inst = build()
    const progress = buildProgressOf(progressStore, inst.id)
    const running = canLaunch.value && isLocal(inst) && status.value === 'running'
    const items: BuildMenuEntry[] = []

    const now: BuildMenuEntry[] = []
    if (!progress && hasError(inst)) {
      now.push({ id: 'view-error', label: t('chooser.menuViewError'), icon: OctagonAlert })
    } else if (!progress && sessionStore.warningInstances.has(inst.id)) {
      now.push({ id: 'view-warnings', label: t('chooser.menuViewWarnings'), icon: TriangleAlert })
    }
    if (progress) {
      if (progress.kind !== 'uninstall') {
        now.push({ id: 'view-logs', label: t('installProgress.viewLogs'), icon: ScrollText })
      }
      if (progress.cancellable) {
        now.push({
          id: 'cancel',
          label: t('common.cancel'),
          icon: X,
          disabled: progress.cancelling
        })
      }
    } else if (running) {
      now.push(
        { id: 'view-logs', label: t('installProgress.viewLogs'), icon: ScrollText },
        { id: 'restart', label: t('actions.restart'), icon: RotateCw },
        { id: 'stop', label: t('actions.stop'), icon: CircleStop }
      )
    } else if (isLocal(inst) && isStarting(inst)) {
      now.push(
        { id: 'view-logs', label: t('installProgress.viewLogs'), icon: ScrollText },
        { id: 'cancel', label: t('common.cancel'), icon: X }
      )
    } else if (canLaunch.value) {
      now.push({ id: 'launch', label: t('actions.launch'), icon: Play })
    }
    startsGroup(now, items)

    const existing = installMenu
      .getMenuItems(inst)
      .map(({ id, label, icon, disabled, title, hint, style, separator }): BuildMenuEntry => ({
        id,
        label,
        icon,
        disabled,
        title,
        hint,
        separator,
        danger: style === 'danger'
      }))

    startsGroup(
      existing.filter((item) => item.id === 'auto-start'),
      items
    )

    const rest = existing.filter(
      (item) => item.id !== 'stop' && item.id !== 'auto-start' && !LAST_GROUP.has(item.id)
    )
    if (opts.whyCloud?.()) {
      rest.push({ id: 'why-cloud', label: t('chooser.menuWhyTryCloud'), icon: Info })
    }
    startsGroup(rest, items)
    startsGroup(
      existing.filter((item) => LAST_GROUP.has(item.id)),
      items
    )
    return opts.onPage ? withoutPageItems(items) : items
  })

  async function cancelLeftStart(inst: Installation): Promise<void> {
    await window.api.cancelOperation(inst.id)
    await window.api.stopComfyUI(inst.id)
  }

  async function run(id: string, opts: InstallActionOptions = {}): Promise<void> {
    const inst = build()
    switch (id) {
      case 'launch':
        if (canLaunch.value) return host.launch(inst)
        return
      case 'view-logs':
        if (install.progress.value) install.viewLogs()
        else await window.api.openLogsWindow(inst.id)
        return
      case 'cancel':
        return install.progress.value ? install.cancel() : cancelLeftStart(inst)
      case 'view-error':
        return viewError(inst)
      case 'view-warnings':
        return viewWarnings(inst)
      case 'restart':
        if (canLaunch.value) return restart(inst)
        return
      default:
        return installMenu.triggerAction(id, inst, opts)
    }
  }

  return { items, run }
}
