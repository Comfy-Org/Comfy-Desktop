import {
  _runningSessions,
  fs,
  installations,
  i18n,
  keepsComfyRunningWhenWindowCloses,
  openPath,
  stopRunning
} from '../shared'
import type { BuildFolder } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { customNodesFolderOf, effectiveFolderOf } from '../../effectiveFolders'
import { resolveDownloadContext } from '../../modelDownloadPaths'
import type { InstallationRecord } from '../shared'
import type { ActionContext, ActionResult } from './types'

function sessionIdsOfBuild(installationId: string): string[] {
  return [..._runningSessions]
    .filter(
      ([sessionId, session]) => (session.sourceInstallationId ?? sessionId) === installationId
    )
    .map(([sessionId]) => sessionId)
}

export async function handleRemove({ installationId }: ActionContext): Promise<ActionResult> {
  await installations.remove(installationId)
  if (keepsComfyRunningWhenWindowCloses()) {
    for (const sessionId of sessionIdsOfBuild(installationId)) void stopRunning(sessionId)
  }
  return { ok: true, navigate: 'list' }
}

export async function handleRename({
  installationId,
  inst,
  actionData
}: ActionContext): Promise<ActionResult> {
  const name = String(actionData?.name ?? '').trim()
  if (!name) return { ok: false, message: i18n.t('errors.nameRequired') }
  if (name !== inst.name) {
    if (await installations.hasNameConflict(installationId, name)) {
      return { ok: false, message: i18n.t('errors.duplicateName', { name }) }
    }
    await installations.update(installationId, { name })
  }
  return { ok: true, navigate: 'detail' }
}

function requestedFolder(inst: InstallationRecord, folder: BuildFolder | undefined): string {
  switch (folder) {
    case 'models':
      return resolveDownloadContext(inst).downloadBaseDir
    case 'input':
    case 'output': {
      const inUse = effectiveFolderOf(inst, folder, _runningSessions.get(inst.id))
      return (inUse ?? effectiveFolderOf(inst, folder, undefined))?.path ?? inst.installPath
    }
    case 'custom-nodes':
      return customNodesFolderOf(inst)
    default:
      return inst.installPath
  }
}

export async function handleOpenFolder({ inst, actionData }: ActionContext): Promise<ActionResult> {
  if (!inst.installPath) return { ok: true }
  const folder = requestedFolder(inst, actionData?.folder as BuildFolder | undefined)
  if (!fs.existsSync(folder)) {
    return { ok: false, message: i18n.t('errors.dirNotExist', { path: folder }) }
  }
  const err = await openPath(folder)
  return err ? { ok: false, message: i18n.t('errors.cannotOpenDir', { error: err }) } : { ok: true }
}
