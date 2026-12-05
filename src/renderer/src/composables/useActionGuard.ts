import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import { useModal } from './useModal'

type GuardTarget = string | { id: string; name: string }

const STOP_TIMEOUT_MS = 10_000
const STOP_POLL_MS = 100

function targetId(target: GuardTarget): string {
  return typeof target === 'string' ? target : target.id
}

function targetName(target: GuardTarget): string | undefined {
  return typeof target === 'string' ? undefined : target.name
}

export function useActionGuard() {
  const { t } = useI18n()
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()
  const modal = useModal()

  function isBusy(installationId: string): boolean {
    const activeSession = sessionStore.activeSessions.get(installationId)
    return (
      sessionStore.isLaunching(installationId) ||
      (activeSession !== undefined && !sessionStore.isRunning(installationId)) ||
      progressStore.getProgressInfo(installationId) !== null
    )
  }

  function busyMessage(
    installationId: string,
    name: string | undefined,
    { starting, continues }: { starting: boolean; continues: boolean }
  ): string {
    const operation = sessionStore.activeSessions.get(installationId)?.label || t('running.title')
    if (!name) return t('errors.operationInProgress', { operation })
    if (starting) {
      return t(continues ? 'errors.buildStarting' : 'errors.buildStartingStopOnly', { name })
    }
    return t(continues ? 'errors.buildBusy' : 'errors.buildBusyStopOnly', { name, operation })
  }

  function isStillStopping(installationId: string): boolean {
    return (
      progressStore.getProgressInfo(installationId) !== null ||
      sessionStore.isStopping(installationId)
    )
  }

  async function stopOperation(installationId: string): Promise<void> {
    await window.api.cancelOperation(installationId)
    const deadline = Date.now() + STOP_TIMEOUT_MS
    while (isStillStopping(installationId) && Date.now() < deadline) {
      await new Promise((r) => setTimeout(r, STOP_POLL_MS))
    }
  }

  async function checkBeforeAction(
    target: GuardTarget,
    actionLabel: string,
    { continues = true }: { continues?: boolean } = {}
  ): Promise<boolean> {
    const installationId = targetId(target)
    if (!isBusy(installationId)) return true
    const starting = sessionStore.isLaunching(installationId)
    const confirmed = await modal.confirm({
      title: actionLabel,
      message: busyMessage(installationId, targetName(target), { starting, continues }),
      confirmLabel: continues ? t('errors.stopAndContinue') : t('errors.stopOperation')
    })
    if (!confirmed) return false
    if (starting && sessionStore.isRunning(installationId)) return true
    await stopOperation(installationId)
    return true
  }

  return { checkBeforeAction }
}
