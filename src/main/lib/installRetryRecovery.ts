import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { containsRegisteredBuild, ownsInstallFolder } from './failedInstallFolder'
import {
  clearInstallFailure,
  hasInstallFailure,
  readInstallFailureOutcome
} from './installFailureRecord'
import { isInstallRunning } from './ipc/installationVisibility'

export function canTryInstallAgain(inst: InstallationRecord): boolean {
  return inst.status === 'failed' && !inst.installedOnce && hasInstallFailure(inst.id)
}

export function shouldPreserveRetry(inst: InstallationRecord): boolean {
  if (inst.installedOnce || (inst.status !== 'failed' && inst.status !== 'installing')) return false
  return readInstallFailureOutcome(inst.id).kind !== 'absent'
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
    !containsRegisteredBuild(inst.installPath, all, inst.id)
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

const RECOVERY_DELAYS_MS = [1000, 5000, 30000]

export async function showInterruptedRetryAsFailed(
  inst: InstallationRecord,
  onDeferredRecovery?: () => void,
  attempt = 0
): Promise<boolean> {
  if (inst.status !== 'installing' || inst.installedOnce || isInstallRunning(inst.id)) return false
  const { kind } = readInstallFailureOutcome(inst.id)
  if (kind === 'saved') {
    await installations.update(inst.id, { status: 'failed' })
    return true
  }
  const delay = RECOVERY_DELAYS_MS[attempt]
  if (kind === 'unreadable' && onDeferredRecovery && delay !== undefined) {
    setTimeout(async () => {
      try {
        const current = await installations.get(inst.id)
        if (
          current &&
          (await showInterruptedRetryAsFailed(current, onDeferredRecovery, attempt + 1))
        ) {
          onDeferredRecovery()
        }
      } catch (err) {
        console.warn('[install] could not recheck interrupted retry', inst.id, err)
      }
    }, delay).unref()
  }
  return false
}
