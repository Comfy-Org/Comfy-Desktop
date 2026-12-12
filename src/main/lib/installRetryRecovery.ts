import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { discardSetAsideFailedInstalls, ownsInstallFolder } from './failedInstallFolder'
import { clearInstallFailure, hasInstallFailure } from './installFailureRecord'
import { isInstallRunning } from './ipc/installationVisibility'
import { isSameOrInside } from './pathComparison'

export function canTryInstallAgain(inst: InstallationRecord): boolean {
  return inst.status === 'failed' && !inst.installedOnce && hasInstallFailure(inst.id)
}

export function containsAnotherBuild(inst: InstallationRecord, all: InstallationRecord[]): boolean {
  return all.some(
    (other) =>
      other.id !== inst.id &&
      other.installPath &&
      isSameOrInside(other.installPath, inst.installPath)
  )
}

export function canDeleteFailedInstall(
  inst: InstallationRecord,
  all: InstallationRecord[]
): boolean {
  return (
    !inst.adopted &&
    !isInstallRunning(inst.id) &&
    canTryInstallAgain(inst) &&
    ownsInstallFolder(inst.installPath, inst.id) &&
    !containsAnotherBuild(inst, all)
  )
}

export function forgetFailureOfWorkingBuild(inst: InstallationRecord): void {
  if (inst.status === 'installed') clearInstallFailure(inst.id)
}

export async function backfillInstalledOnce(inst: InstallationRecord): Promise<void> {
  if (inst.status === 'installed' && !inst.installedOnce) {
    await installations.update(inst.id, { installedOnce: true })
  }
}

export async function discardSetAsideInstalls(inst: InstallationRecord): Promise<void> {
  await discardSetAsideFailedInstalls(inst.installPath, inst.id)
}

export async function showInterruptedRetryAsFailed(inst: InstallationRecord): Promise<boolean> {
  if (inst.status !== 'installing' || isInstallRunning(inst.id)) return false
  if (!hasInstallFailure(inst.id)) return false
  await installations.update(inst.id, { status: 'failed' })
  return true
}
