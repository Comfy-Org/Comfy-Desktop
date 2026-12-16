import * as i18n from './i18n'
import { occupiesInstall } from '@comfyorg/desktop-host-contract/src/shared/occupiesInstall'

export interface WorkStoppedByUpdate {
  builds: boolean
  installs: boolean
}

export function appUpdateVersionLabel(version: string): string {
  return version.startsWith('v') ? version : `v${version}`
}

export function appUpdateReadyTitle(version: string | null): string {
  return version
    ? i18n.t('appUpdate.readyTitle', { version: appUpdateVersionLabel(version) })
    : i18n.t('appUpdate.readyTitleNoVersion')
}

export function appUpdateReadyMessage(stopped: WorkStoppedByUpdate): string {
  if (stopped.builds && stopped.installs) {
    return i18n.t('appUpdate.readyMessageStopsBuildsAndInstalls')
  }
  if (stopped.builds) return i18n.t('appUpdate.readyMessageStopsBuilds')
  if (stopped.installs) return i18n.t('appUpdate.readyMessageStopsInstalls')
  return i18n.t('appUpdate.readyMessage')
}

export function localBuildsWillStop(
  runningSessions: Iterable<{ proc: unknown }>,
  launchingCategories: readonly (string | undefined)[]
): boolean {
  for (const session of runningSessions) {
    if (session.proc) return true
  }
  return launchingCategories.includes('local')
}

const STARTS_A_BUILD: ReadonlySet<string> = new Set(['launch', 'restart'])

export function installsWillStop(
  activeOperations: Iterable<{ actionId: string }>,
  installRunning: boolean
): boolean {
  if (installRunning) return true
  for (const operation of activeOperations) {
    if (!STARTS_A_BUILD.has(operation.actionId) && occupiesInstall(operation.actionId)) return true
  }
  return false
}
