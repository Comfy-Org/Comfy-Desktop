import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import {
  discardFailedInstall,
  findInterruptedRetry,
  restoreFailedInstall
} from './failedInstallFolder'
import { readInstallFailure } from './installFailureRecord'

export function discardInBackground(folder: string): void {
  discardFailedInstall(folder).catch((err) => {
    console.warn('[install] could not remove a failed install folder', folder, err)
  })
}

export async function finishInterruptedRetry(inst: InstallationRecord): Promise<boolean> {
  const { restore, discard } = findInterruptedRetry(
    inst.installPath,
    inst.id,
    inst.status === 'installed'
  )
  let restored = false
  if (restore) {
    const leftovers = await restoreFailedInstall(inst.installPath, restore)
    if (leftovers) discard.push(leftovers)
    restored = true
  }
  for (const folder of discard) discardInBackground(folder)

  const stuckInstalling = inst.status === 'installing' && readInstallFailure(inst.id) !== null
  if ((restored || stuckInstalling) && inst.status !== 'failed') {
    await installations.update(inst.id, { status: 'failed' })
    return true
  }
  return restored
}
