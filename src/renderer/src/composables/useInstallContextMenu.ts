import { ref, computed } from 'vue'
import {
  ArrowRightLeft,
  ArrowUpCircle,
  CircleStop,
  Copy,
  Download,
  EyeOff,
  FolderSearch,
  History,
  Pencil,
  Power,
  PowerOff,
  Rocket,
  Settings2,
  Trash2
} from '@lucide/vue'
import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import { useModal } from './useModal'
import { useDialogs } from './useDialogs'
import { useStopAction } from './useStopAction'
import { isPromotingToWorkspace, openDeployToCloud } from './useDeployToCloud'
import type { AutoStartBuild } from './useAutoStartBuild'
import { revealInFolderKey } from './usePlatform'
import { progressOpKindForActionId, destroysInstanceForActionId } from '../lib/progressOpKind'
import { shareLatestSnapshot } from '../lib/snapshots'
import { isBuildInstall } from '../devplatform/buildState'
import type { ContextMenuItem } from '../types/context-menu'
import { productLink } from '../../../shared/productLink'
import type { Installation, ShowProgressOpts } from '../types/ipc'
import { progressTitle } from '../lib/progressTitle'
import { augmentMessageWithStopWarning } from '../lib/stopWarning'
import { stopThenRun } from '../lib/relaunchAfterAction'

export type InstallMenuActionId =
  | 'manage'
  | 'update'
  | 'migrate'
  | 'restore-snapshot'
  | 'stop'
  | 'reveal-in-folder'
  | 'share'
  | 'promote-to-workspace'
  | 'copy-install'
  | 'rename'
  | 'auto-start'
  | 'untrack'
  | 'delete'

export interface ManageOpenOptions {
  initialTab?: string
  autoAction?: string | null
}

export { isPromotingToWorkspace }

export function useInstallContextMenu(
  opts: {
    onManage?: (inst: Installation, options?: ManageOpenOptions) => void
    onShowProgress?: (showOpts: ShowProgressOpts) => void
    onUpdate?: (inst: Installation) => Promise<void>
    canPromoteToWorkspace?: (inst: Installation) => boolean
    autoStart?: AutoStartBuild
    onStartAgain?: (inst: Installation) => void | Promise<void>
  } = {}
) {
  const { t } = useI18n()
  const modal = useModal()
  const dialogs = useDialogs()
  const { confirmAndStop } = useStopAction({
    confirm: (o) => modal.confirm(o),
    alert: (o) => modal.alert(o)
  })
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()

  const ctxMenu = ref({
    open: false,
    x: 0,
    y: 0,
    inst: null as Installation | null
  })
  function isLocalLikeInstall(inst: Installation): boolean {
    return inst.sourceCategory !== 'cloud'
  }

  function hasTaskRunning(inst: Installation): boolean {
    return progressStore.getProgressInfo(inst.id) !== null
  }

  function isAdopted(inst: Installation): boolean {
    return inst.adopted === true
  }

  function isInstalled(inst: Installation): boolean {
    return inst.status === 'installed'
  }

  function hasUpdateTag(inst: Installation): boolean {
    return inst.statusTag?.style === 'update'
  }

  function hasMigratePrompt(inst: Installation): boolean {
    return inst.statusTag?.style === 'migrate'
  }

  function hasInstallPath(inst: Installation): boolean {
    return !!inst.installPath
  }

  function isStoppedActionGated(inst: Installation): boolean {
    return (
      sessionStore.isRunning(inst.id) ||
      sessionStore.isStopping(inst.id) ||
      progressStore.getProgressInfo(inst.id) !== null
    )
  }

  function isBusyActionGated(inst: Installation): boolean {
    return sessionStore.isStopping(inst.id) || progressStore.getProgressInfo(inst.id) !== null
  }

  function stoppedActionGatedReason(inst: Installation): string | undefined {
    if (sessionStore.isRunning(inst.id) && !sessionStore.isStopping(inst.id))
      return t('chooser.stoppedActionGatedReason')
    return busyActionGatedReason(inst)
  }

  function busyActionGatedReason(inst: Installation): string | undefined {
    if (sessionStore.isStopping(inst.id)) return t('chooser.gatedReasonStopping')
    const op = progressStore.operations.get(inst.id)
    if (!op || op.finished) return undefined
    if (op.opKind === 'install' || op.chainSpan === 'install')
      return t('chooser.gatedReasonInstalling')
    if (op.opKind === 'launch') return t('chooser.gatedReasonStarting')
    if (op.opKind === 'update') return t('chooser.gatedReasonUpdating')
    return t('chooser.gatedReasonBusy')
  }

  function getMenuItems(inst: Installation): ContextMenuItem[] {
    const items: ContextMenuItem[] = []
    const stoppedActionGated = isStoppedActionGated(inst)
    const supportsSnapshotActions =
      isInstalled(inst) && hasInstallPath(inst) && isLocalLikeInstall(inst) && !isBuildInstall(inst)
    const gatedTitle = stoppedActionGated ? stoppedActionGatedReason(inst) : undefined
    const busyActionGated = isBusyActionGated(inst)
    const busyTitle = busyActionGated ? busyActionGatedReason(inst) : undefined

    if (opts.onManage) {
      items.push({
        id: 'manage',
        label: t('chooser.manageInstall'),
        icon: Settings2
      })

      if (isInstalled(inst) && hasUpdateTag(inst)) {
        items.push({
          id: 'update',
          label: t('chooser.menuUpdate'),
          icon: ArrowUpCircle,
          disabled: stoppedActionGated,
          title: gatedTitle
        })
      }
      if (hasMigratePrompt(inst)) {
        items.push({
          id: 'migrate',
          label: t('chooser.menuMigrate'),
          icon: ArrowRightLeft,
          disabled: stoppedActionGated,
          title: gatedTitle
        })
      }
    }

    if (opts.onManage && isInstalled(inst) && isLocalLikeInstall(inst)) {
      items.push({ id: 'rename', label: t('actions.rename'), icon: Pencil })
    }

    if (isInstalled(inst) && (inst.sourceId === 'standalone' || isBuildInstall(inst))) {
      items.push({
        id: 'copy-install',
        label: t('actions.copyInstallation'),
        icon: Copy,
        disabled: busyActionGated,
        title: busyTitle
      })
    }

    if (hasInstallPath(inst) && isLocalLikeInstall(inst)) {
      items.push({
        id: 'reveal-in-folder',
        label: t(revealInFolderKey(window.api?.platform)),
        icon: FolderSearch
      })
    }

    const snapshotCluster: ContextMenuItem[] = []

    if (supportsSnapshotActions) {
      snapshotCluster.push({
        id: 'share',
        label: t('chooser.menuExportSnapshot'),
        icon: Download
      })
    }

    if (opts.onManage && supportsSnapshotActions) {
      snapshotCluster.push({
        id: 'restore-snapshot',
        label: t('chooser.menuRestoreSnapshot'),
        icon: History,
        disabled: busyActionGated,
        title: busyTitle
      })
    }

    if (opts.canPromoteToWorkspace?.(inst)) {
      const promoting = isPromotingToWorkspace(inst)
      const taskRunning = !promoting && progressStore.getProgressInfo(inst.id) !== null
      snapshotCluster.push({
        id: 'promote-to-workspace',
        icon: Rocket,
        label: promoting
          ? t('devPlatform.workspace.promoting')
          : t('devPlatform.workspace.promoteToWorkspace'),
        hint: t('devPlatform.workspace.promoteToWorkspaceHint'),
        hintUrl: productLink(
          'https://platform.comfy.org/profile/deploy',
          'promote_to_workspace_hint'
        ),
        hintLinkLabel: t('devPlatform.workspace.readMore'),
        disabled: promoting || taskRunning,
        title: taskRunning ? t('chooser.busyActionGatedReason') : undefined
      })
    }

    const [snapshotClusterHead] = snapshotCluster
    if (snapshotClusterHead) {
      snapshotClusterHead.separator = items.length > 0
      items.push(...snapshotCluster)
    }

    const cluster: ContextMenuItem[] = []
    if (isLocalLikeInstall(inst) && sessionStore.isRunning(inst.id)) {
      cluster.push({ id: 'stop', label: t('actions.stop'), icon: CircleStop })
    }
    if (opts.onManage && isLocalLikeInstall(inst) && !isAdopted(inst)) {
      const taskRunning = hasTaskRunning(inst)
      cluster.push({
        id: 'untrack',
        label: t('actions.untrack'),
        icon: EyeOff,
        disabled: taskRunning,
        title: taskRunning ? t('chooser.busyActionGatedReason') : undefined
      })
    }
    if (isLocalLikeInstall(inst) && (isInstalled(inst) || isBuildInstall(inst))) {
      cluster.push({
        id: 'delete',
        label: t('chooser.menuDelete'),
        icon: Trash2,
        disabled: busyActionGated,
        title: busyTitle,
        style: 'danger'
      })
    }
    const [clusterHead] = cluster
    if (clusterHead) {
      clusterHead.separator = items.length > 0
      items.push(...cluster)
    }

    if (opts.autoStart && isLocalLikeInstall(inst) && isInstalled(inst)) {
      const startsOnOpen = opts.autoStart.startsOnOpen(inst.id)
      const [head] = items
      if (head) head.separator = true
      items.unshift({
        id: 'auto-start',
        label: startsOnOpen ? t('home.turnOffAutoStart') : t('home.turnOnAutoStart'),
        icon: startsOnOpen ? PowerOff : Power
      })
    }

    return items
  }

  function openCardMenu(event: MouseEvent, inst: Installation): void {
    const items = getMenuItems(inst)
    if (items.length === 0) return
    event.preventDefault()
    ctxMenu.value = { open: true, x: event.clientX, y: event.clientY, inst }
  }

  function openKebabMenu(event: MouseEvent, inst: Installation): void {
    const items = getMenuItems(inst)
    if (items.length === 0) return
    event.stopPropagation()
    event.preventDefault()
    const rect = (event.currentTarget as HTMLElement | null)?.getBoundingClientRect?.()
    const x = rect ? rect.right - 180 : event.clientX
    const y = (rect?.bottom ?? event.clientY) + 4
    ctxMenu.value = { open: true, x, y, inst }
  }

  const ctxMenuItems = computed<ContextMenuItem[]>(() => {
    const inst = ctxMenu.value.inst
    if (!inst) return []
    return getMenuItems(inst)
  })

  async function runInstantActionWithAlert(
    inst: Installation,
    actionId: string,
    actionLabel: string
  ): Promise<void> {
    try {
      const result = await window.api.runAction(inst.id, actionId)
      if (result.ok === false && result.message) {
        await modal.alert({ title: actionLabel, message: result.message })
      }
    } catch (err) {
      const message = (err as Error)?.message || String(err)
      await modal.alert({ title: actionLabel, message })
    }
  }

  async function triggerAction(
    id: string,
    inst: Installation,
    actionOpts: { confirmed?: boolean } = {}
  ): Promise<void> {
    if (id === 'manage') {
      opts.onManage?.(inst)
    } else if (id === 'update') {
      if (opts.onUpdate) await opts.onUpdate(inst)
      else opts.onManage?.(inst, { initialTab: 'update', autoAction: 'update-comfyui' })
    } else if (id === 'migrate') {
      opts.onManage?.(inst, { autoAction: 'migrate-to-standalone' })
    } else if (id === 'restore-snapshot') {
      opts.onManage?.(inst, { initialTab: 'snapshots' })
    } else if (id === 'stop') {
      await confirmAndStop(inst.id)
    } else if (id === 'reveal-in-folder') {
      await runInstantActionWithAlert(
        inst,
        'open-folder',
        t(revealInFolderKey(window.api?.platform))
      )
    } else if (id === 'share') {
      const label = t('chooser.menuExportSnapshot')
      try {
        const result = await shareLatestSnapshot(inst.id)
        if (!result.ok) {
          await modal.alert({
            title: label,
            message:
              result.reason === 'none'
                ? t('snapshots.noSnapshotsToExport')
                : (result.message ?? t('snapshots.shareFailed'))
          })
        }
      } catch (err) {
        await modal.alert({ title: label, message: (err as Error)?.message || String(err) })
      }
    } else if (id === 'promote-to-workspace') {
      if (isPromotingToWorkspace(inst)) return
      openDeployToCloud(inst)
    } else if (id === 'auto-start') {
      await opts.autoStart?.setStartsOnOpen(inst.id, !opts.autoStart.startsOnOpen(inst.id))
    } else if (id === 'copy-install') {
      opts.onManage?.(inst, { autoAction: 'copy' })
    } else if (id === 'rename') {
      opts.onManage?.(inst, { autoAction: 'rename' })
    } else if (id === 'untrack') {
      if (hasTaskRunning(inst)) return
      opts.onManage?.(inst, { autoAction: 'remove' })
    } else if (id === 'delete') {
      if (opts.onShowProgress) {
        const deleteLabel = t('actions.delete')
        const deleteMessage = `${t('actions.deleteConfirmMessage')} ${t('actions.deleteConfirmDetail')}`
        const isRunning = (): boolean => sessionStore.isRunning(inst.id)
        const warnedStop = isRunning()
        const confirmed =
          actionOpts.confirmed === true ||
          (await dialogs.confirm({
            title: t('actions.deleteConfirmTitle'),
            message: warnedStop
              ? augmentMessageWithStopWarning(
                  deleteMessage,
                  t('errors.willStopRunning', { name: inst.name || 'ComfyUI' })
                )
              : deleteMessage,
            hint: inst.installPath || undefined,
            confirmLabel: deleteLabel,
            tone: 'danger'
          })) === 'primary'
        if (!confirmed || isBusyActionGated(inst) || (isRunning() && !warnedStop)) return
        const runDelete = () => window.api.runAction(inst.id, 'delete')
        opts.onShowProgress({
          installationId: inst.id,
          title: progressTitle(deleteLabel, inst.name),
          apiCall: isRunning()
            ? async () => {
                const didNotStop = t('errors.buildDidNotStop')
                const result = await stopThenRun(
                  inst.id,
                  isRunning,
                  () => progressStore.operations.get(inst.id)?.cancelRequested === true,
                  runDelete,
                  didNotStop
                )
                if (result.running) void modal.alert({ title: deleteLabel, message: didNotStop })
                return result
              }
            : runDelete,
          cancellable: true,
          returnTo: 'list',
          opKind: progressOpKindForActionId('delete'),
          destroysInstance: destroysInstanceForActionId('delete'),
          actionId: 'delete'
        })
        return
      }
      if (opts.onManage) {
        opts.onManage(inst, { autoAction: 'delete' })
      } else {
        await runInstantActionWithAlert(inst, 'delete', t('chooser.menuDelete'))
      }
    }
  }

  async function handleCtxMenuSelect(id: string): Promise<void> {
    const inst = ctxMenu.value.inst
    if (!inst) return
    await triggerAction(id, inst)
  }

  function closeMenu(): void {
    ctxMenu.value.open = false
  }

  function viewError(inst: Installation): void {
    const err = sessionStore.errorInstances.get(inst.id)
    if (!err) return
    let message = err.message
    if (!message) {
      if (err.signal && err.exitCode != null) {
        message = t('comfyLifecycle.crashedDescWithCodeAndSignal', {
          code: err.exitCode,
          signal: err.signal
        })
      } else if (err.signal) {
        message = t('comfyLifecycle.crashedDescWithSignal', { signal: err.signal })
      } else if (err.exitCode != null) {
        message = t('comfyLifecycle.crashedDescWithCode', { code: err.exitCode })
      } else {
        message = t('comfyLifecycle.crashedDesc')
      }
    }
    if (err.lastStderr) message = `${message}\n\n${err.lastStderr}`
    if (!err.startFailed) {
      void modal.alert({ title: t('chooser.errorTitle'), message })
      return
    }
    const title = t('installProgress.launchFailedTitle')
    const startAgain = opts.onStartAgain
    if (!startAgain) {
      void modal.alert({ title, message })
      return
    }
    void modal
      .confirm({
        title,
        message,
        confirmLabel: t('installProgress.startAgain'),
        confirmStyle: 'primary'
      })
      .then((again) => {
        if (again) void startAgain(inst)
      })
  }

  function viewDanger(inst: Installation): void {
    const tag = inst.statusTag
    if (!tag || tag.style !== 'danger') return
    void modal.alert({ title: tag.label, message: tag.detail || tag.label })
  }

  return {
    ctxMenu,
    ctxMenuItems,
    getMenuItems,
    openCardMenu,
    openKebabMenu,
    handleCtxMenuSelect,
    closeMenu,
    triggerAction,
    viewError,
    viewDanger,
    isStoppedActionGated,
    stoppedActionGatedReason,
    isPromotingToWorkspace
  }
}
