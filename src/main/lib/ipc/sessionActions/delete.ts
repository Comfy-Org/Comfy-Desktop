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

function refuseDelete(inst: ActionContext['inst'], reason: string): ActionResult {
  const next = inst.adopted
    ? i18n.t('errors.checkMigratedFolder')
    : i18n.t('errors.keepBuildFiles', { forget: i18n.t('actions.untrack') })
  return { ok: false, message: `${reason}\n\n${next}` }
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
      sendProgress('delete', { percent: 0, status: i18n.t('progress.removingLegacyEnv') })
      await deleteDir(
        venvDir,
        (p) => {
          sendProgress('delete', {
            percent: p.percent,
            status: formatDeleteStatus(p, i18n.t('progress.removingLegacyEnv'))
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
      return refuseDelete(inst, i18n.t('errors.failedInstallChanged'))
    }
  } else if (canTryInstallAgain(inst)) {
    return refuseDelete(inst, i18n.t('errors.failedInstallChanged'))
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
  if (!markerContent) return refuseDelete(inst, i18n.t('errors.markerMissing'))
  if (markerContent !== inst.id && markerContent !== 'tracked') {
    return refuseDelete(inst, i18n.t('errors.markerMismatch'))
  }
  const sender = event.sender
  const sendProgress = makeSendProgress(sender, installationId)
  sendProgress('delete', { percent: 0, status: i18n.t('progress.countingFiles') })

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
          return refuseDelete(inst, i18n.t('errors.failedInstallChanged'))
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
