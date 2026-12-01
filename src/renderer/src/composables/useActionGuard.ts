import { useI18n } from 'vue-i18n'
import { useSessionStore } from '../stores/sessionStore'
import { useProgressStore } from '../stores/progressStore'
import { useInstallationStore } from '../stores/installationStore'
import { useModal } from './useModal'

export function useActionGuard() {
  const { t } = useI18n()
  const sessionStore = useSessionStore()
  const progressStore = useProgressStore()
  const installationStore = useInstallationStore()
  const modal = useModal()

  async function checkBeforeAction(installationId: string, actionLabel: string): Promise<boolean> {
    const activeSession = sessionStore.activeSessions.get(installationId)
    const isBusy =
      sessionStore.isLaunching(installationId) ||
      (activeSession && !sessionStore.isRunning(installationId)) ||
      progressStore.getProgressInfo(installationId) !== null
    if (isBusy) {
      const operation = activeSession?.label || t('running.title')
      const name = installationStore.installations.find((i) => i.id === installationId)?.name
      const starting = sessionStore.isLaunching(installationId)
      const message = !name
        ? t('errors.operationInProgress', { operation })
        : starting
          ? t('errors.buildStarting', { name })
          : t('errors.buildBusy', { name, operation })
      const confirmed = await modal.confirm({
        title: actionLabel,
        message,
        confirmLabel: starting ? t('errors.cancelStart') : t('errors.cancelOperation')
      })
      if (!confirmed) return false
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
