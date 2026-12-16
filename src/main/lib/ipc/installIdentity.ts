import { allocateUniqueDir, findDuplicatePath, i18n, sanitizeDirName, uniqueName } from './shared'
import type { AddFailureReason } from '@comfyorg/desktop-host-contract/src/types/ipc'

export type InstallIdentity =
  | { ok: true; name: string; installPath?: string }
  | { ok: false; message: string; reason: AddFailureReason }

export async function allocateInstallIdentity(
  baseName: string,
  installRoot?: string
): Promise<InstallIdentity> {
  const name = await uniqueName(baseName)
  if (!installRoot) return { ok: true, name }
  const installPath = allocateUniqueDir(installRoot, sanitizeDirName(name))
  const duplicate = await findDuplicatePath(installPath)
  if (duplicate) {
    return {
      ok: false,
      message: i18n.t('errors.directoryInUse', { name: duplicate.name }),
      reason: 'location'
    }
  }
  return { ok: true, name, installPath }
}
