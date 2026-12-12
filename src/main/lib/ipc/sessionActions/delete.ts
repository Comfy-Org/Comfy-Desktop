import {
  path,
  fs,
  installations,
  i18n,
  deleteDir,
  formatDeleteStatus,
  findLockingProcesses,
  MARKER_FILE,
  makeSendProgress,
  deleteBrowserPartition,
  instanceModelPathsYaml
} from '../shared'
import type { ActionContext, ActionResult } from './types'
import { withAbortableSessionAction } from './withAbortable'
import { holdAgentPrefetch } from '../../agentRequirementsLaunch'
import { canDeleteFailedInstall, canTryInstallAgain } from '../../installRetryRecovery'
import { ownsInstallFolder } from '../../failedInstallFolder'

function failedInstallChanged(): ActionResult {
  return {
    ok: false,
    message:
      'Desktop could not verify this failed installation. Use Forget to keep its files and remove it from the list.'
  }
}

function removeInstanceModelPathsYaml(installationId: string): void {
  try {
    fs.rmSync(instanceModelPathsYaml(installationId), { force: true })
  } catch {}
}

async function cleanupAdoptedLegacyDir(
  adoptedBaseDir: string,
  sendProgress: (phase: string, detail: Record<string, unknown>) => void,
  signal?: AbortSignal
): Promise<void> {
  if (!fs.existsSync(adoptedBaseDir)) return
  const venvDir = path.join(adoptedBaseDir, '.venv')
  if (fs.existsSync(venvDir)) {
    try {
      sendProgress('delete', { percent: 0, status: 'Removing legacy venv…' })
      await deleteDir(
        venvDir,
        (p) => {
          sendProgress('delete', {
            percent: p.percent,
            status: formatDeleteStatus(p, 'Removing legacy venv…')
          })
        },
        { signal }
      )
    } catch (err) {
      console.warn('Failed to remove legacy venv at', venvDir, err)
    }
  }
  const adoptMarker = path.join(adoptedBaseDir, MARKER_FILE)
  if (fs.existsSync(adoptMarker)) {
    try {
      await fs.promises.unlink(adoptMarker)
    } catch {}
  }
}

export async function handleDelete(ctx: ActionContext): Promise<ActionResult> {
  const { event, installationId, inst } = ctx
  const failedInstallPath = ctx.actionData?.failedInstallPath
  if (failedInstallPath !== undefined) {
    if (failedInstallPath !== inst.installPath || !ownsInstallFolder(inst.installPath, inst.id)) {
      return failedInstallChanged()
    }
  } else if (canTryInstallAgain(inst)) {
    return failedInstallChanged()
  }
  const adopted = inst.adopted === true
  const adoptedBaseDir = adopted ? (inst.adoptedBaseDir as string | undefined) : undefined
  if (!fs.existsSync(inst.installPath)) {
    if (adopted && adoptedBaseDir) {
      const noopProgress = (): void => {}
      await cleanupAdoptedLegacyDir(adoptedBaseDir, noopProgress)
    }
    removeInstanceModelPathsYaml(installationId)
    await installations.remove(installationId)
    await deleteBrowserPartition(inst.id, inst.browserPartition as string | undefined)
    return { ok: true, navigate: 'list' }
  }
  const markerPath = path.join(inst.installPath, MARKER_FILE)
  let markerContent: string | null
  try {
    markerContent = fs.readFileSync(markerPath, 'utf-8').trim()
  } catch {
    markerContent = null
  }
  if (!markerContent) {
    return {
      ok: false,
      message:
        'Safety check failed: this directory was not created by Comfy Desktop. Use Forget to remove it from the list, then delete the files manually.'
    }
  }
  if (markerContent !== inst.id && markerContent !== 'tracked') {
    return {
      ok: false,
      message:
        'Safety check failed: the marker file does not match this installation. Use Forget instead.'
    }
  }
  const sender = event.sender
  const sendProgress = makeSendProgress(sender, installationId)
  sendProgress('delete', { percent: 0, status: 'Counting files…' })

  return withAbortableSessionAction(ctx, async (signal) => {
    const release = await holdAgentPrefetch(inst.installPath)
    try {
      if (failedInstallPath !== undefined) {
        const all = await installations.list()
        const current = all.find((build) => build.id === installationId)
        if (
          !current ||
          current.installPath !== failedInstallPath ||
          !canDeleteFailedInstall(current, all)
        ) {
          return failedInstallChanged()
        }
      }
      return await removeFiles(signal, markerContent)
    } finally {
      release()
    }
  })

  async function removeFiles(signal: AbortSignal, marker: string): Promise<ActionResult> {
    try {
      await deleteDir(
        inst.installPath,
        (p) => {
          sendProgress('delete', { percent: p.percent, status: formatDeleteStatus(p) })
        },
        { signal }
      )
      if (adopted && adoptedBaseDir) {
        await cleanupAdoptedLegacyDir(adoptedBaseDir, sendProgress, signal)
      }
    } catch (err) {
      try {
        fs.mkdirSync(inst.installPath, { recursive: true })
        fs.writeFileSync(markerPath, marker)
      } catch {}
      await installations.update(installationId, { status: 'partial-delete' })
      const raw = err as NodeJS.ErrnoException
      if (raw.code === 'EBUSY' || raw.code === 'EPERM') {
        const lockedPath = raw.path
        if (lockedPath) {
          findLockingProcesses(lockedPath)
            .then((probe) => {
              if (sender.isDestroyed()) return
              if (!probe.ok) {
                console.warn(`Lock probe did not complete (${probe.reason}) for`, lockedPath)
                const detail = i18n.t('errors.deleteLockedUnidentified', {
                  path: lockedPath
                })
                sender.send('error-detail', { installationId, message: detail })
                return
              }
              if (probe.processes.length === 0) return
              const names = [...new Set(probe.processes.map((p) => p.name))].join(', ')
              const detail = i18n.t('errors.deleteLockedBy', {
                processes: names,
                path: lockedPath
              })
              sender.send('error-detail', { installationId, message: detail })
            })
            .catch((err) => {
              console.error('Failed to identify locking processes:', err)
            })
        }
        throw new Error(i18n.t('errors.deleteLocked', { path: raw.path ?? '' }), { cause: err })
      }
      throw err
    }
    removeInstanceModelPathsYaml(installationId)
    await installations.remove(installationId)
    await deleteBrowserPartition(inst.id, inst.browserPartition as string | undefined)
    return { ok: true, navigate: 'list' }
  }
}
