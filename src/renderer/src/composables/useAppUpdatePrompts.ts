import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { useSessionStore } from '../stores/sessionStore'
import { useInstallationStore } from '../stores/installationStore'
import { useProgressStore } from '../stores/progressStore'
import { installationIdOf } from '@comfyorg/desktop-host-contract/src/shared/performanceTestSession'
import { occupiesInstall } from '@comfyorg/desktop-host-contract/src/shared/occupiesInstall'

export function useAppUpdatePrompts(): {
  showAppUpdateRestartPrompt: (version: string | null) => Promise<void>
  showAppUpdateDownloadPrompt: (version: string | null) => Promise<void>
} {
  const { t } = useI18n()
  const modal = useModal()
  const sessionStore = useSessionStore()
  const installationStore = useInstallationStore()
  const progressStore = useProgressStore()

  function versionLabel(version: string | null): string {
    if (!version) return t('appUpdate.fallbackVersion')
    return version.startsWith('v') ? version : `v${version}`
  }

  function stopsWithDesktop(sessionId: string): boolean {
    const category = installationStore.getById(installationIdOf(sessionId))?.sourceCategory
    return category !== 'remote' && category !== 'cloud'
  }

  function buildsWillStop(): boolean {
    const activeIds = [
      ...sessionStore.runningInstances.keys(),
      ...sessionStore.launchingInstances.keys()
    ]
    return activeIds.some(stopsWithDesktop)
  }

  function installRunsInThisWindow(): boolean {
    for (const operation of progressStore.operations.values()) {
      if (!operation.finished && operation.opKind !== 'launch') return true
    }
    return false
  }

  async function installsWillStop(): Promise<boolean> {
    if (installRunsInThisWindow()) return true
    const [installRunning, operations] = await Promise.all([
      window.api.isInstallRunning(),
      window.api.getActiveOperations()
    ])
    if (installRunning) return true
    return operations.some(
      (operation) => operation.actionId !== 'launch' && occupiesInstall(operation.actionId)
    )
  }

  async function readyMessage(): Promise<string> {
    const builds = buildsWillStop()
    const installs = await installsWillStop()
    if (builds && installs) return t('appUpdate.readyMessageStopsBuildsAndInstalls')
    if (builds) return t('appUpdate.readyMessageStopsBuilds')
    if (installs) return t('appUpdate.readyMessageStopsInstalls')
    return t('appUpdate.readyMessage')
  }

  async function showAppUpdateRestartPrompt(version: string | null): Promise<void> {
    const ok = await modal.confirm({
      title: version
        ? t('appUpdate.readyTitle', { version: versionLabel(version) })
        : t('appUpdate.readyTitleNoVersion'),
      message: await readyMessage(),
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
