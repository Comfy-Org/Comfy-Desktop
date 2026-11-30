import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { discardFailedInstall, findSetAsideFailedInstalls } from './failedInstallFolder'
import { clearInstallFailure, hasInstallFailure } from './installFailureRecord'
import { isInstallRunning } from './ipc/installationVisibility'

export function canTryInstallAgain(inst: InstallationRecord): boolean {
  return inst.status === 'failed' && !inst.installedOnce && hasInstallFailure(inst.id)
}

export function forgetFailureOfWorkingBuild(inst: InstallationRecord): void {
  if (inst.status === 'installed') clearInstallFailure(inst.id)
}

export async function discardSetAsideInstalls(inst: InstallationRecord): Promise<void> {
  for (const folder of await findSetAsideFailedInstalls(inst.installPath, inst.id)) {
    try {
      await discardFailedInstall(folder)
    } catch (err) {
      console.warn('[install] could not remove a failed install folder', folder, err)
    }
  }
}

export async function showInterruptedRetryAsFailed(inst: InstallationRecord): Promise<boolean> {
  if (inst.status !== 'installing' || isInstallRunning(inst.id)) return false
  if (!hasInstallFailure(inst.id)) return false
  await installations.update(inst.id, { status: 'failed' })
  return true
}
