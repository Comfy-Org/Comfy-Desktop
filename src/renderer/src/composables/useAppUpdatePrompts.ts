import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { useSessionStore } from '../stores/sessionStore'

export function useAppUpdatePrompts(): {
  showAppUpdateRestartPrompt: (version: string | null) => Promise<void>
  showAppUpdateDownloadPrompt: (version: string | null) => Promise<void>
} {
  const { t } = useI18n()
  const modal = useModal()
  const sessionStore = useSessionStore()

  function versionLabel(version: string | null): string {
    return version ? `v${version}` : t('appUpdate.fallbackVersion')
  }

  function buildsWillStop(): boolean {
    return sessionStore.runningInstances.size > 0 || sessionStore.launchingInstances.size > 0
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
