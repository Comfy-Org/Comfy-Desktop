import { toRaw } from 'vue'
import { relaunchAfterAction, stopThenRun } from '../lib/relaunchAfterAction'
import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { useDialogs } from './useDialogs'
import { useActionGuard } from './useActionGuard'
import { useMigrateAction } from './useMigrateAction'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import { emitTelemetryAction } from '../lib/telemetry'
import { progressOpKindForActionId, destroysInstanceForActionId } from '../lib/progressOpKind'
import {
  IN_PLACE_RELAUNCH,
  RESTART_NOTICE_ACTION_IDS,
  addRestartNotice,
  augmentActionWithStopWarning,
  stopAndWaitForExit
} from '../lib/stopWarning'
import {
  REQUIRES_STOPPED,
  type ActionDef,
  type Installation,
  type ShowProgressOpts
} from '../types/ipc'
import {
  runConfirmChain,
  runDiskSpaceCheck,
  runFieldSelectsChain,
  runPromptChain,
  runSelectChain
} from './actionShoppingList'
import { progressTitle } from '../lib/progressTitle'

export interface PreparedDetailAction {
  action: ActionDef
  wasRunning: boolean
  requiresStoppedGuard: boolean
}

export interface DetailActionProgressTarget {
  returnTo: ShowProgressOpts['returnTo']
  onShowProgress: (opts: ShowProgressOpts) => void
}

function withIpcCloneableData(action: ActionDef): ActionDef {
  if (action.data === undefined) return action
  return { ...action, data: JSON.parse(JSON.stringify(toRaw(action.data))) }
}

export function useDetailActionPreflight() {
  const { t } = useI18n()
  const modal = useModal()
  const dialogs = useDialogs()
  const actionGuard = useActionGuard()
  const { confirmMigration } = useMigrateAction()
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()

  async function prepareDetailAction(
    inst: Installation,
    action: ActionDef
  ): Promise<PreparedDetailAction | null> {
    const ownsPreflight = action.id === 'migrate-to-standalone'
    const requiresStoppedGuard = REQUIRES_STOPPED.has(action.id)
    const wasRunning = sessionStore.isRunning(inst.id)
    if (requiresStoppedGuard && !ownsPreflight) {
      const proceed = await actionGuard.checkBeforeAction(inst.id, action.label)
      if (!proceed) return null
    }

    let next: ActionDef = { ...action }

    if (ownsPreflight) {
      const migrateResult = await confirmMigration(inst, next.confirm)
      if (!migrateResult) return null
      next = { ...next, data: { ...next.data, ...migrateResult } }
    }

    if (requiresStoppedGuard && wasRunning && !ownsPreflight) {
      const name = inst.name || 'ComfyUI'
      next = RESTART_NOTICE_ACTION_IDS.has(next.id)
        ? addRestartNotice(next, t('errors.willRestartRunning', { name }))
        : augmentActionWithStopWarning(next, t('errors.willStopRunning', { name }))
    }

    const afterFieldSelects = await runFieldSelectsChain(next, dialogs, t)
    if (!afterFieldSelects) return null
    next = afterFieldSelects

    const afterSelect = await runSelectChain(next, inst.id, dialogs, t)
    if (!afterSelect) return null
    next = afterSelect

    const afterPrompt = await runPromptChain(next, dialogs)
    if (!afterPrompt) return null
    next = afterPrompt

    if (!ownsPreflight) {
      const afterConfirm = await runConfirmChain(next, modal, dialogs)
      if (!afterConfirm) return null
      next = afterConfirm
    }

    if (!(await runDiskSpaceCheck(next, inst, modal, t, null, dialogs))) return null

    return { action: withIpcCloneableData(next), wasRunning, requiresStoppedGuard }
  }

  function showDetailActionProgress(
    inst: Installation,
    prepared: PreparedDetailAction,
    target: DetailActionProgressTarget
  ): void {
    const { action, wasRunning, requiresStoppedGuard } = prepared
    const rawTitle = (action.progressTitle || action.label).replace(/\{(\w+)\}/g, (_, k: string) =>
      String((action.data as Record<string, unknown>)?.[k] ?? k)
    )
    const title = progressTitle(rawTitle, inst.name)
    const isRestart = action.id === 'restart'
    const needsSelfStop = wasRunning && requiresStoppedGuard && !isRestart
    const wantsRelaunch = needsSelfStop && IN_PLACE_RELAUNCH.has(action.id)
    const isRunning = (): boolean => sessionStore.isRunning(inst.id)
    const apiCall = isRestart
      ? async (): Promise<ReturnType<typeof window.api.runAction>> => {
          await stopAndWaitForExit(inst.id, isRunning)
          return window.api.runAction(inst.id, 'launch')
        }
      : needsSelfStop
        ? async (): Promise<ReturnType<typeof window.api.runAction>> => {
            const result = await stopThenRun(
              inst.id,
              isRunning,
              () => progressStore.operations.get(inst.id)?.cancelRequested === true,
              () => window.api.runAction(inst.id, action.id, action.data),
              t('errors.buildDidNotStop')
            )
            if (result.cancelled) return result
            return wantsRelaunch ? relaunchAfterAction(inst.id, result) : result
          }
        : (): ReturnType<typeof window.api.runAction> =>
            window.api.runAction(inst.id, action.id, action.data)
    emitTelemetryAction('comfy.desktop.action.invoked', { action_id: action.id })
    target.onShowProgress({
      installationId: inst.id,
      title,
      apiCall,
      cancellable: !!action.cancellable,
      returnTo: target.returnTo,
      triggersInstanceStart: action.id === 'launch' || isRestart || wantsRelaunch,
      opKind: isRestart ? 'launch' : progressOpKindForActionId(action.id),
      destroysInstance: destroysInstanceForActionId(action.id),
      actionId: action.id,
      actionData: action.data
    })
  }

  return { prepareDetailAction, showDetailActionProgress }
}
