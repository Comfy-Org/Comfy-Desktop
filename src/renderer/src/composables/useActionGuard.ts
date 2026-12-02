import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import { useModal } from './useModal'

export function useActionGuard() {
  const { t } = useI18n()
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()
  const modal = useModal()

  async function checkBeforeAction(
    target: string | { id: string; name: string },
    actionLabel: string,
    { continues = true }: { continues?: boolean } = {}
  ): Promise<boolean> {
    const installationId = typeof target === 'string' ? target : target.id
    const name = typeof target === 'string' ? undefined : target.name
    const activeSession = sessionStore.activeSessions.get(installationId)
    const isBusy =
      sessionStore.isLaunching(installationId) ||
      (activeSession && !sessionStore.isRunning(installationId)) ||
      progressStore.getProgressInfo(installationId) !== null
    if (isBusy) {
      const operation = activeSession?.label || t('running.title')
      const starting = sessionStore.isLaunching(installationId)
      const message = !name
        ? t('errors.operationInProgress', { operation })
        : starting
          ? t('errors.buildStarting', { name })
          : t('errors.buildBusy', { name, operation })
      const confirmed = await modal.confirm({
        title: actionLabel,
        message,
        confirmLabel: continues ? t('errors.stopAndContinue') : t('errors.stopOperation')
      })
      if (!confirmed) return false
      if (starting && sessionStore.isRunning(installationId)) return true
      await window.api.cancelOperation(installationId)
      const deadline = Date.now() + 10_000
      while (
        (progressStore.getProgressInfo(installationId) !== null ||
          sessionStore.isStopping(installationId)) &&
        Date.now() < deadline
      ) {
        await new Promise((r) => setTimeout(r, 100))
      }
    }

    return true
  }

  return { checkBeforeAction }
}
