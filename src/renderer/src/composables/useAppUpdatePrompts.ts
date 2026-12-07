import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { useSessionStore } from '../stores/sessionStore'
import { useInstallationStore } from '../stores/installationStore'

export function useAppUpdatePrompts(): {
  showAppUpdateRestartPrompt: (version: string | null) => Promise<void>
  showAppUpdateDownloadPrompt: (version: string | null) => Promise<void>
} {
  const { t } = useI18n()
  const modal = useModal()
  const sessionStore = useSessionStore()
  const installationStore = useInstallationStore()

  function versionLabel(version: string | null): string {
    return version ? `v${version}` : t('appUpdate.fallbackVersion')
  }

  function stopsWithDesktop(installationId: string): boolean {
    const category = installationStore.getById(installationId)?.sourceCategory
    return category !== 'remote' && category !== 'cloud'
  }

  function buildsWillStop(): boolean {
    const activeIds = [
      ...sessionStore.runningInstances.keys(),
      ...sessionStore.launchingInstances.keys()
    ]
    return activeIds.some(stopsWithDesktop)
  }

  async function showAppUpdateRestartPrompt(version: string | null): Promise<void> {
    const ok = await modal.confirm({
      title: version ? t('appUpdate.readyTitle', { version }) : t('appUpdate.readyTitleNoVersion'),
      message: buildsWillStop()
        ? t('appUpdate.readyMessageStopsBuilds')
        : t('appUpdate.readyMessage'),
      confirmLabel: t('appUpdate.restartNow'),
      confirmStyle: 'primary'
    })
    if (!ok) return
    await window.api.installUpdate()
  }

  async function showAppUpdateDownloadPrompt(version: string | null): Promise<void> {
    const ok = await modal.confirm({
      title: t('appUpdate.availableTitle'),
      message: t('appUpdate.availableMessage', { version: versionLabel(version) }),
      confirmLabel: t('appUpdate.download'),
      confirmStyle: 'primary'
    })
    if (!ok) return
    await window.api.downloadUpdate()
  }

  return { showAppUpdateRestartPrompt, showAppUpdateDownloadPrompt }
}
