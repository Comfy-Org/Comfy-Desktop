import fs from 'fs'
import path from 'path'
import { fetchLatestRelease } from '../../lib/comfyui-releases'
import * as releaseCache from '../../lib/release-cache'
import { formatComfyVersion } from '../../lib/version'
import type { ComfyVersion } from '../../lib/version'
import { resolveLocalVersion } from '../../lib/version-resolve'
import { readGitHead, rollbackComfySource } from '../../lib/git'
import { writeOpMarker, completeOpMarker } from '../../lib/opMarker'
import { installFilteredRequirementsDetailed } from '../../lib/pip'
import { withOutputTail } from '../../lib/logged-process'
import { copyDirWithProgress } from '../../lib/copy'
import { listCustomNodes, findComfyUIDir, backupDir, mergeDirFlat } from '../../lib/migrate'
import { resolveLauncherModelDirs } from '../../lib/models'
import { t } from '../../lib/i18n'
import { MSG_CANCELLED } from '@comfyorg/desktop-host-contract/src/shared/operationStatus'
import * as installations from '../../installations'
import * as settings from '../../settings'
import * as snapshots from '../../lib/snapshots'
import {
  getActivePythonPath,
  getActiveUvPath,
  getInstalledTorchTuple,
  getMasterPythonPath
} from './envPaths'
import {
  stackVersionMatches,
  torchTupleMatches,
  torchTupleReacquirable,
  observedTuple,
  hasFullObservedTuple,
  stackAppliesViaPip,
  parseAnyIndexStackId
} from './torchStackTypes'
import type { TorchStackPackages } from './torchStackTypes'
import { COMFYUI_REPO, getEffectiveChannel } from './updateSections'
import { runComfyUIUpdate } from './updateOrchestrator'
import {
  resolveTorchStack,
  resolveSnapshotManagedTarget,
  refreshTorchStackCatalog
} from './torchStackCatalog'
import type { TorchStackEntry } from './torchStackCatalog'
import {
  preflightDiskSpace,
  prepareBundleStack,
  preparePipStack,
  applyTorchStackTransaction,
  recoverTorchStackTransaction,
  DiskSpaceError
} from './torchStackTransaction'
import type { PreparedStack, TorchStackTools } from './torchStackTransaction'
import { releaseInstallTerminalForFsOp } from '../../lib/popoutWindows'
import type { InstallationRecord } from '../../installations'
import type { ActionResult, ActionTools } from '../../types/sources'

const VENV_MUTATING_ACTIONS = new Set([
  'snapshot-restore',
  'change-pytorch',
  'update-comfyui',
  'migrate-from'
])

async function acquireTorchBundle(
  installation: InstallationRecord,
  entry: TorchStackEntry,
  tools: TorchStackTools
): Promise<
  { prepared: PreparedStack; failure?: never } | { prepared?: never; failure: ActionResult }
> {
  if (stackAppliesViaPip(entry.source, installation.adopted === true)) {
    return { prepared: preparePipStack(entry.packages, entry) }
  }
  let prepared: PreparedStack | undefined
  try {
    prepared = await prepareBundleStack(installation, entry, tools)
    if (tools.signal?.aborted) throw new Error('Cancelled')
    await preflightDiskSpace(installation, entry, tools.signal, { staged: true })
    return { prepared }
  } catch (err) {
    if (prepared && prepared.kind === 'bundle') {
      await fs.promises.rm(prepared.stagingDir, { recursive: true, force: true }).catch(() => {})
    }
    if (tools.signal?.aborted)
      return { failure: { ok: false, message: t('instancePicker.progressCancelled') } }
    if (err instanceof DiskSpaceError) return { failure: { ok: false, message: err.message } }
    return {
      failure: {
        ok: false,
        message: t('standalone.pytorchDownloadFailed', { message: (err as Error).message })
      }
    }
  }
}

export async function handleAction(
  actionId: string,
  installation: InstallationRecord,
  actionData: Record<string, unknown> | undefined,
  { update, sendProgress, sendOutput, signal }: ActionTools
): Promise<ActionResult> {
  if (VENV_MUTATING_ACTIONS.has(actionId)) {
    try {
      await recoverTorchStackTransaction(installation)
    } catch (err) {
      return { ok: false, message: t('errors.recoveryFailed', { message: (err as Error).message }) }
    }
  }

  if (actionId === 'snapshot-save') {
    const label = (actionData?.label as string | undefined) || undefined
    const filename = await snapshots.saveSnapshot(
      installation.installPath,
      installation,
      'manual',
      label
    )
    const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
    await update({ lastSnapshot: filename, snapshotCount })
    return { ok: true, navigate: 'detail' }
  }

  if (actionId === 'snapshot-restore') {
    const file = actionData?.file as string | undefined
    const restoreToken = actionData?.restoreToken as string | undefined
    if (!file && !restoreToken) return { ok: false, message: t('standalone.snapshotNoFile') }

    const modeRaw = actionData?.mode
    const mode: snapshots.RestoreMode =
      modeRaw === 'exact' || modeRaw === 'compatible'
        ? modeRaw
        : restoreToken
          ? 'compatible'
          : 'exact'

    releaseInstallTerminalForFsOp(installation.id)

    sendOutput('Loading snapshot…\n')
    const stagedEnvelope = restoreToken
      ? await snapshots.loadStagedSnapshotEnvelope(restoreToken, installation.id)
      : undefined
    const targetSnapshot = stagedEnvelope
      ? stagedEnvelope.snapshots[0]!
      : await snapshots.loadSnapshot(installation.installPath, file!)

    const snapTorch = targetSnapshot.torchStack
    const installedTorch = getInstalledTorchTuple(installation)
    const torchBefore = installedTorch.torch
    const adopted = installation.adopted === true
    let torchTarget: Awaited<ReturnType<typeof resolveTorchStack>> = null
    let torchObservedTuple: TorchStackPackages | null = null
    let torchNote: string | null = null
    if (
      snapTorch?.kind === 'managed' &&
      !torchTupleMatches(snapTorch.ref.packages, installedTorch)
    ) {
      try {
        torchTarget = await resolveSnapshotManagedTarget(installation, snapTorch.ref)
      } catch (err) {
        if (mode === 'exact') {
          return {
            ok: false,
            message: t('standalone.pytorchCatalogError', { message: (err as Error).message })
          }
        }
        torchTarget = null
      }
      if (!torchTarget) {
        if (mode === 'exact') {
          return {
            ok: false,
            message: t('standalone.pytorchSnapshotStackUnavailable', {
              version: snapTorch.ref.packages.torch
            })
          }
        }
        torchNote = t('standalone.pytorchSnapshotStackKeptLocal', {
          version: snapTorch.ref.packages.torch
        })
      }
      if (torchTarget) {
        try {
          const viaPip = stackAppliesViaPip(torchTarget.source, adopted)
          await preflightDiskSpace(
            installation,
            viaPip ? null : torchTarget,
            signal,
            viaPip ? { pipSource: torchTarget.source } : undefined
          )
        } catch (err) {
          if (err instanceof DiskSpaceError) return { ok: false, message: err.message }
          throw err
        }
      }
    } else if (snapTorch?.kind === 'observed' && snapTorch.torchVersion) {
      const full = hasFullObservedTuple(snapTorch)
      const tuple = observedTuple(snapTorch)
      const differs = full
        ? !torchTupleMatches(tuple, installedTorch)
        : !torchBefore || !stackVersionMatches(torchBefore, snapTorch.torchVersion)
      if (differs) {
        if (full && torchTupleReacquirable(tuple)) {
          torchObservedTuple = tuple
          try {
            await preflightDiskSpace(installation, null, signal)
          } catch (err) {
            if (err instanceof DiskSpaceError) return { ok: false, message: err.message }
            throw err
          }
        } else if (mode === 'exact') {
          return {
            ok: false,
            message: t('standalone.pytorchSnapshotStackUnavailable', {
              version: snapTorch.torchVersion
            })
          }
        } else {
          torchNote = t('standalone.pytorchSnapshotObservedSkip', {
            version: snapTorch.torchVersion
          })
        }
      }
    }

    sendProgress('steps', {
      steps: [
        { phase: 'restore-comfyui', label: t('standalone.snapshotRestoreComfyUIPhase') },
        { phase: 'restore-nodes', label: t('standalone.snapshotRestoreNodesPhase') },
        { phase: 'restore-pip', label: t('standalone.snapshotRestorePipPhase') },
        ...(torchTarget || torchObservedTuple
          ? [{ phase: 'restore-torch', label: t('standalone.snapshotRestoreTorchPhase') }]
          : [])
      ]
    })
    sendProgress('restore-comfyui', { percent: 0, status: 'Loading snapshot…' })

    const torchProgress = (phase: string, data: Record<string, unknown>): void =>
      sendProgress(
        phase === 'download' || phase === 'extract' || phase === 'torch-swap'
          ? 'restore-torch'
          : phase,
        data
      )
    let torchPrepared: PreparedStack | null = null
    if (torchTarget) {
      if (!stackAppliesViaPip(torchTarget.source, adopted))
        sendOutput('\n── Download PyTorch Bundle ──\n')
      const acquired = await acquireTorchBundle(installation, torchTarget, {
        sendProgress: torchProgress,
        sendOutput,
        update,
        signal
      })
      if (acquired.failure) return acquired.failure
      torchPrepared = acquired.prepared
    } else if (torchObservedTuple) {
      torchPrepared = preparePipStack(torchObservedTuple, null)
    }
    const cleanupTorchStaging = async (): Promise<void> => {
      if (torchPrepared?.kind === 'bundle') {
        await fs.promises
          .rm(torchPrepared.stagingDir, { recursive: true, force: true })
          .catch(() => {})
      }
    }

    try {
      const comfyuiDir = path.join(installation.installPath, 'ComfyUI')
      const preRestoreHead = readGitHead(comfyuiDir)

      if (preRestoreHead) {
        await writeOpMarker(installation.installPath, {
          op: 'restore',
          preHead: preRestoreHead,
          startedAt: Date.now()
        })
      }

      const ensureLiveStateOnTop = async (opts?: { incomplete?: boolean }): Promise<void> => {
        try {
          const currentInstallation = (await installations.get(installation.id)) || installation
          const { filename } = await snapshots.ensureCurrentSnapshotOnTop(
            installation.installPath,
            currentInstallation,
            opts?.incomplete ? t('snapshots.labelRestoreIncomplete') : undefined
          )
          if (filename) {
            const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
            await update({ lastSnapshot: filename, snapshotCount })
          }
        } catch (err) {
          console.warn('Failed to record rolled-back restore state:', err)
        }
      }

      const revertSourceIfMoved = async (): Promise<boolean> =>
        preRestoreHead ? rollbackComfySource(comfyuiDir, preRestoreHead, sendOutput) : true

      const cancelledResult = async (note?: string): Promise<ActionResult> => {
        const rolledBack = await revertSourceIfMoved()
        await ensureLiveStateOnTop({ incomplete: true })
        if (rolledBack) {
          sendOutput(`\nCancelled; ComfyUI source was rolled back.${note ? ` ${note}` : ''}\n`)
          return { ok: false, cancelled: true, message: MSG_CANCELLED }
        }
        const message = [t('snapshotRestore.cancelRollbackFailed'), note].filter(Boolean).join('\n')
        sendOutput(`\n${message}\n`)
        return { ok: false, message }
      }

      sendOutput('\n── Restore ComfyUI Version ──\n')
      const comfyResult = await snapshots.restoreComfyUIVersion(
        installation.installPath,
        targetSnapshot,
        sendOutput,
        signal
      )
      sendProgress('restore-comfyui', {
        percent: 100,
        status: comfyResult.changed ? t('standalone.snapshotPostRestore') : 'Up to date'
      })

      if (signal?.aborted) {
        return await cancelledResult()
      }

      if (comfyResult.error) {
        await ensureLiveStateOnTop({ incomplete: true })
        return {
          ok: false,
          message: t('snapshotRestore.sourceFailed', { detail: comfyResult.error })
        }
      }

      sendOutput('\n── Restore Nodes ──\n')
      const nodeResult = await snapshots.restoreCustomNodes(
        installation.installPath,
        installation,
        targetSnapshot,
        sendProgress,
        sendOutput,
        signal,
        settings.getMirrorConfig()
      )

      if (signal?.aborted) {
        return await cancelledResult(t('snapshotRestore.partialNodes'))
      }

      let pipResult: snapshots.RestoreResult = {
        installed: [],
        removed: [],
        changed: [],
        protectedSkipped: [],
        failed: [],
        errors: []
      }
      let pipError: string | null = null
      if (targetSnapshot.skipPipSync) {
        sendOutput('\n── Restore Packages (skipped: snapshot has skipPipSync) ──\n')
        sendProgress('restore-pip', { percent: 100, status: t('snapshotRestore.skipped') })
      } else {
        sendOutput('\n── Restore Packages ──\n')
        try {
          pipResult = await snapshots.restorePipPackages(
            installation.installPath,
            installation,
            targetSnapshot,
            (phase, data) => sendProgress(phase === 'restore' ? 'restore-pip' : phase, data),
            sendOutput,
            signal,
            settings.getMirrorConfig()
          )
        } catch (err) {
          pipError = (err as Error).message
        }
      }

      if (pipError || pipResult.failed.length > 0 || signal?.aborted) {
        const packageNote = targetSnapshot.skipPipSync
          ? t('snapshotRestore.packagesSkipped')
          : snapshots.describePackageRevert(pipResult.revert)
        if (signal?.aborted) {
          if (pipResult.revert?.complete === false) {
            const rolledBack = await revertSourceIfMoved()
            await ensureLiveStateOnTop({ incomplete: true })
            const message = [
              t('snapshotRestore.cancelPackages'),
              packageNote,
              rolledBack ? '' : t('snapshotRestore.sourceRevertFailed')
            ]
              .filter(Boolean)
              .join('\n')
            sendOutput(`\n${message}\n`)
            return { ok: false, message }
          }
          return await cancelledResult(packageNote)
        }
        const rolledBack = await revertSourceIfMoved()
        const headline = [t('snapshotRestore.packagesFailed'), pipError].filter(Boolean).join('\n')
        const tail = [packageNote]
        if (preRestoreHead)
          tail.push(
            rolledBack
              ? t('snapshotRestore.sourceReverted')
              : t('snapshotRestore.sourceRevertFailed')
          )
        const shownErrors = pipResult.errors.slice(0, 20)
        const omittedErrors = pipResult.errors.length - shownErrors.length
        const pkgDetail =
          shownErrors.length > 0
            ? `\n\n${shownErrors.join('\n')}${omittedErrors > 0 ? `\n${t('snapshotRestore.omitted', { count: omittedErrors })}` : ''}`
            : ''
        await ensureLiveStateOnTop({ incomplete: true })
        return { ok: false, message: `${headline}${pkgDetail}\n\n${tail.join('\n')}` }
      }

      await completeOpMarker(installation.installPath)

      let repairResult: snapshots.RequirementsRepairResult = { changed: [], errors: [] }
      if (mode === 'compatible' && !targetSnapshot.skipPipSync && !signal?.aborted) {
        sendOutput('\n── Repair Requirements ──\n')
        sendProgress('restore-pip', { percent: -1, status: t('standalone.snapshotRepairPhase') })
        try {
          repairResult = await snapshots.repairNodeRequirements(
            installation.installPath,
            installation,
            sendOutput,
            signal,
            settings.getMirrorConfig()
          )
        } catch (err) {
          repairResult = {
            changed: [],
            errors: [`Requirements repair failed: ${(err as Error).message}`]
          }
        }
        if (repairResult.changed.length > 0) {
          sendOutput(`Requirements repair adjusted ${repairResult.changed.length} package(s)\n`)
        }
        if (signal?.aborted) {
          await ensureLiveStateOnTop({ incomplete: true })
          sendOutput('\nCancelled during requirements repair; completed changes stand.\n')
          return { ok: false, cancelled: true, message: MSG_CANCELLED }
        }
      }

      let torchApplied = false
      let torchFailure: string | null = null
      if (torchPrepared) {
        sendOutput('\n── Restore PyTorch ──\n')
        try {
          const torchResult = await applyTorchStackTransaction(installation, torchPrepared, {
            sendProgress: torchProgress,
            sendOutput,
            update,
            signal
          })
          if (torchResult.ok) torchApplied = true
          else torchFailure = torchResult.message
        } catch (err) {
          torchFailure = (err as Error).message
        }
      }

      let protectedDrift: snapshots.ProtectedDriftEntry[] = []
      let protectedDriftUnknown = false
      if (!targetSnapshot.skipPipSync && !signal?.aborted && !torchFailure) {
        try {
          protectedDrift = await snapshots.protectedPackageDrift(
            installation,
            targetSnapshot.pipPackages
          )
        } catch (err) {
          protectedDriftUnknown = true
          console.warn('Protected package drift check failed:', err)
        }
      }

      const summary: string[] = []

      if (comfyResult.changed) {
        summary.push(
          `ComfyUI: checked out ${(comfyResult.commit || targetSnapshot.comfyui.commit || '').slice(0, 7)}`
        )
      }
      const nodeActions =
        nodeResult.installed.length +
        nodeResult.switched.length +
        nodeResult.enabled.length +
        nodeResult.disabled.length +
        nodeResult.removed.length
      if (nodeActions > 0) {
        const parts: string[] = []
        if (nodeResult.installed.length > 0) parts.push(`${nodeResult.installed.length} installed`)
        if (nodeResult.switched.length > 0) parts.push(`${nodeResult.switched.length} switched`)
        if (nodeResult.enabled.length > 0) parts.push(`${nodeResult.enabled.length} enabled`)
        if (nodeResult.removed.length > 0) parts.push(`${nodeResult.removed.length} removed`)
        if (nodeResult.disabled.length > 0) parts.push(`${nodeResult.disabled.length} disabled`)
        summary.push(`Nodes: ${parts.join(', ')}`)
      }
      if (nodeResult.failed.length > 0) summary.push(`${nodeResult.failed.length} node(s) failed`)
      if (nodeResult.unreportable.length > 0)
        summary.push(`${nodeResult.unreportable.length} standalone .py file(s) not restorable`)

      if (
        pipResult.installed.length > 0 ||
        pipResult.changed.length > 0 ||
        pipResult.removed.length > 0
      ) {
        const parts: string[] = []
        if (pipResult.installed.length > 0) parts.push(`${pipResult.installed.length} installed`)
        if (pipResult.changed.length > 0) parts.push(`${pipResult.changed.length} changed`)
        if (pipResult.removed.length > 0) parts.push(`${pipResult.removed.length} removed`)
        summary.push(`Packages: ${parts.join(', ')}`)
      }
      if (pipResult.protectedSkipped.length > 0)
        summary.push(`${pipResult.protectedSkipped.length} protected (skipped)`)
      if (pipResult.failed.length > 0) summary.push(`${pipResult.failed.length} package(s) failed`)
      if (repairResult.changed.length > 0)
        summary.push(`Requirements repair: ${repairResult.changed.length} package(s) adjusted`)
      if (repairResult.errors.length > 0)
        summary.push(`${repairResult.errors.length} requirements repair warning(s)`)

      if (torchApplied) {
        const torchAfter = torchTarget?.packages.torch ?? torchObservedTuple?.torch
        if (torchAfter) summary.push(`PyTorch: ${torchBefore ?? '?'} → ${torchAfter}`)
      }
      if (torchFailure) summary.push('PyTorch restore failed (previous PyTorch kept)')
      if (torchNote) {
        sendOutput(`\n${torchNote}\n`)
        summary.push(torchNote)
      }

      let protectedDriftNote: string | null = null
      if (protectedDrift.length > 0) {
        protectedDriftNote = t('standalone.snapshotProtectedDrift', {
          count: protectedDrift.length
        })
        const detail = protectedDrift
          .map((d) => `  ${d.name}: ${d.live ?? '(absent)'} (snapshot: ${d.target ?? '(absent)'})`)
          .join('\n')
        sendOutput(`\n${protectedDriftNote}\n${detail}\n`)
        summary.push(protectedDriftNote)
      } else if (protectedDriftUnknown) {
        protectedDriftNote = t('standalone.snapshotProtectedDriftUnknown')
        sendOutput(`\n${protectedDriftNote}\n`)
        summary.push(protectedDriftNote)
      }

      const protectedDriftForImport = Boolean(
        stagedEnvelope && mode === 'exact' && (protectedDrift.length > 0 || protectedDriftUnknown)
      )
      const totalFailures =
        nodeResult.failed.length +
        nodeResult.unreportable.length +
        (torchFailure ? 1 : 0) +
        (protectedDriftForImport ? 1 : 0)

      const failureDetails: string[] = []
      for (const f of nodeResult.failed)
        failureDetails.push(t('snapshotRestore.nodeFailed', { node: f.id, detail: f.error }))
      for (const id of nodeResult.unreportable)
        failureDetails.push(t('snapshotRestore.nodeMissing', { node: id }))
      for (const e of pipResult.errors) failureDetails.push(e)
      if (torchFailure) failureDetails.push(`PyTorch: ${torchFailure}`)
      if (protectedDriftForImport) {
        if (protectedDriftUnknown) {
          failureDetails.push(t('standalone.snapshotProtectedDriftUnknown'))
        }
        for (const d of protectedDrift) {
          failureDetails.push(
            t('snapshotRestore.drift', {
              name: d.name,
              live: d.live ?? t('snapshotRestore.absent'),
              target: d.target ?? t('snapshotRestore.absent')
            })
          )
        }
      }
      const failMessage = (headline: string): string =>
        failureDetails.length > 0 ? `${headline}\n\n${failureDetails.join('\n')}` : headline

      const nothingToDo = summary.length === 0
      if (nothingToDo) {
        sendOutput(`\n✓ ${t('standalone.snapshotRestoreNothingToDo')}\n`)
      } else {
        sendOutput(
          `\n${totalFailures > 0 ? '⚠' : '✓'} ${t('standalone.snapshotRestoreComplete')}: ${summary.join('; ')}\n`
        )
      }

      const restoredHead = comfyResult.commit || readGitHead(comfyuiDir)
      const restoreState = snapshots.buildPostRestoreState(
        targetSnapshot,
        comfyResult,
        installation.updateInfoByChannel as Record<string, Record<string, unknown>> | undefined,
        installation.comfyVersion as ComfyVersion | undefined
      )
      if (restoredHead) {
        const resolved = await resolveLocalVersion(comfyuiDir, restoredHead)
        restoreState.comfyVersion = resolved
        const tag = formatComfyVersion(resolved, 'short')
        const channelInfo = restoreState.updateInfoByChannel as Record<
          string,
          Record<string, unknown>
        >
        const ch = targetSnapshot.updateChannel || 'stable'
        channelInfo[ch] = { ...channelInfo[ch], installedTag: tag }
      }
      await update(restoreState)

      const freshInst = (await installations.get(installation.id)) || installation

      if (signal?.aborted) {
        await ensureLiveStateOnTop({ incomplete: true })
        sendOutput('\nCancelled; completed changes stand.\n')
        return { ok: false, cancelled: true, message: MSG_CANCELLED }
      }

      const reachedTarget =
        totalFailures === 0 &&
        !torchNote &&
        repairResult.changed.length === 0 &&
        repairResult.errors.length === 0 &&
        protectedDrift.length === 0 &&
        !protectedDriftUnknown
      const updatedInstallation = {
        ...freshInst,
        ...restoreState
      }

      let adaptedStateRecorded = false
      if (stagedEnvelope && reachedTarget) {
        try {
          await snapshots.importSnapshots(installation.installPath, stagedEnvelope, installation.id)
        } catch (err) {
          console.warn('Committing imported snapshots failed:', err)
          await ensureLiveStateOnTop()
          return {
            ok: false,
            message: t('snapshotRestore.historyFailed', { detail: (err as Error).message })
          }
        }

        if (restoreToken) {
          try {
            await snapshots.releaseStagedSnapshotEnvelope(restoreToken)
          } catch (err) {
            console.warn('Releasing staged snapshot failed:', err)
          }
        }
      } else if (stagedEnvelope && restoreToken && totalFailures === 0) {
        adaptedStateRecorded = true
        try {
          const { filename } = await snapshots.ensureCurrentSnapshotOnTop(
            installation.installPath,
            updatedInstallation
          )
          const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
          if (filename) await update({ lastSnapshot: filename, snapshotCount })
        } catch (err) {
          console.warn('Post-restore snapshot failed:', err)
          return {
            ok: false,
            message: t('snapshotRestore.adaptedFailed', { detail: (err as Error).message })
          }
        }
        try {
          await snapshots.releaseStagedSnapshotEnvelope(restoreToken)
        } catch (err) {
          console.warn('Releasing staged snapshot failed:', err)
        }
      }

      const incompleteLabel = totalFailures > 0 ? t('snapshots.labelRestoreIncomplete') : undefined

      try {
        if (stagedEnvelope) {
          if (!adaptedStateRecorded) {
            const { filename } = await snapshots.ensureCurrentSnapshotOnTop(
              installation.installPath,
              updatedInstallation,
              incompleteLabel
            )
            const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
            if (filename) await update({ lastSnapshot: filename, snapshotCount })
          }
        } else {
          const filename = await snapshots.saveSnapshot(
            installation.installPath,
            updatedInstallation,
            'post-restore',
            incompleteLabel
          )
          const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
          await update({ lastSnapshot: filename, snapshotCount })
        }
      } catch (err) {
        console.warn('Post-restore snapshot failed:', err)
      }

      sendProgress('done', {
        percent: 100,
        status: nothingToDo
          ? t('standalone.snapshotRestoreNothingToDo')
          : t('standalone.snapshotRestoreComplete')
      })
      const adaptations: string[] = []
      if (torchNote) adaptations.push(torchNote)
      if (protectedDriftNote && !protectedDriftForImport) adaptations.push(protectedDriftNote)
      if (repairResult.changed.length > 0)
        adaptations.push(
          t('standalone.snapshotRepairAdjusted', { count: repairResult.changed.length })
        )
      if (repairResult.errors.length > 0)
        adaptations.push(
          t('standalone.snapshotRepairWarnings', { count: repairResult.errors.length })
        )
      return {
        ok: totalFailures === 0,
        navigate: 'detail',
        ...(totalFailures > 0
          ? { message: failMessage(t('snapshotRestore.failedCount', { count: totalFailures })) }
          : adaptations.length > 0
            ? { message: adaptations.join(' ') }
            : {})
      }
    } finally {
      await cleanupTorchStaging()
    }
  }

  if (actionId === 'snapshot-delete') {
    const file = actionData?.file as string | undefined
    if (!file) return { ok: false, message: t('standalone.snapshotNoFile') }
    await snapshots.deleteSnapshot(installation.installPath, file)
    const remaining = await snapshots.listSnapshots(installation.installPath)
    const snapshotCount = remaining.length
    const lastSnapshot = remaining.length > 0 ? remaining[0]!.filename : null
    await update({ snapshotCount, ...(file === installation.lastSnapshot ? { lastSnapshot } : {}) })
    return { ok: true, navigate: 'detail' }
  }

  if (actionId === 'snapshot-view') {
    const file = actionData?.file as string | undefined
    if (!file) return { ok: false, message: t('standalone.snapshotNoFile') }
    const target = await snapshots.loadSnapshot(installation.installPath, file)
    const diff = await snapshots.diffAgainstCurrent(installation.installPath, installation, target)

    const lines: string[] = []

    if (diff.comfyuiChanged && diff.comfyui) {
      lines.push(`${t('standalone.snapshotDiffComfyUI')}`)
      lines.push(`  ${diff.comfyui.from.formattedVersion} → ${diff.comfyui.to.formattedVersion}`)
      lines.push('')
    }

    if (
      diff.nodesAdded.length > 0 ||
      diff.nodesRemoved.length > 0 ||
      diff.nodesChanged.length > 0
    ) {
      lines.push(`${t('standalone.snapshotDiffNodes')}`)
      for (const n of diff.nodesAdded) {
        const ver = n.version || (n.commit ? n.commit.slice(0, 7) : '')
        lines.push(`  + ${n.id}${ver ? ` ${ver}` : ''}`)
      }
      for (const n of diff.nodesRemoved) {
        const ver = n.version || (n.commit ? n.commit.slice(0, 7) : '')
        lines.push(`  − ${n.id}${ver ? ` ${ver}` : ''}`)
      }
      for (const n of diff.nodesChanged) {
        const fromVer = n.from.version || (n.from.commit ? n.from.commit.slice(0, 7) : '?')
        const toVer = n.to.version || (n.to.commit ? n.to.commit.slice(0, 7) : '?')
        const enabledChanged = n.from.enabled !== n.to.enabled
        const versionChanged = fromVer !== toVer
        if (enabledChanged && versionChanged) {
          lines.push(
            `  ~ ${n.id}: ${fromVer} → ${toVer}, ${n.from.enabled ? t('snapshots.enabled') : t('snapshots.disabled')} → ${n.to.enabled ? t('snapshots.enabled') : t('snapshots.disabled')}`
          )
        } else if (enabledChanged) {
          lines.push(
            `  ~ ${n.id}: ${n.from.enabled ? t('snapshots.enabled') : t('snapshots.disabled')} → ${n.to.enabled ? t('snapshots.enabled') : t('snapshots.disabled')}`
          )
        } else {
          lines.push(`  ~ ${n.id}: ${fromVer} → ${toVer}`)
        }
      }
      lines.push('')
    }

    const pipTotal = diff.pipsAdded.length + diff.pipsRemoved.length + diff.pipsChanged.length
    if (pipTotal > 0) {
      lines.push(`${t('standalone.snapshotDiffPackages')} (${pipTotal})`)
      for (const p of diff.pipsAdded) lines.push(`  + ${p.name} ${p.version}`)
      for (const p of diff.pipsRemoved) lines.push(`  − ${p.name} ${p.version}`)
      for (const p of diff.pipsChanged) lines.push(`  ~ ${p.name}: ${p.from} → ${p.to}`)
      lines.push('')
    }

    if (lines.length === 0) {
      lines.push(t('standalone.snapshotDiffNoChanges'))
    }

    return { ok: true, message: lines.join('\n') }
  }

  if (actionId === 'change-pytorch') {
    const stackId = actionData?.stackId as string | undefined
    if (!stackId) return { ok: false, message: t('standalone.pytorchNoStack') }

    const viaPip = installation.adopted === true || parseAnyIndexStackId(stackId) !== null
    sendProgress('steps', {
      steps: [
        {
          phase: 'torch-prepare',
          label: t(viaPip ? 'standalone.pytorchPreparePhasePip' : 'standalone.pytorchPreparePhase')
        },
        { phase: 'torch-swap', label: t('standalone.pytorchSwapPhase') }
      ]
    })

    sendProgress('torch-prepare', { percent: -1, status: t('standalone.pytorchResolving') })
    let entry
    try {
      entry = await resolveTorchStack(installation, stackId)
    } catch (err) {
      return {
        ok: false,
        message: t('standalone.pytorchCatalogError', { message: (err as Error).message })
      }
    }
    if (!entry) return { ok: false, message: t('standalone.pytorchStackUnavailable') }

    const currentTuple = getInstalledTorchTuple(installation)
    if (currentTuple.torch && torchTupleMatches(entry.packages, currentTuple)) {
      return {
        ok: true,
        navigate: 'detail',
        message: t('standalone.pytorchAlreadyInstalled', { version: currentTuple.torch })
      }
    }

    try {
      const entryViaPip = stackAppliesViaPip(entry.source, installation.adopted === true)
      await preflightDiskSpace(
        installation,
        entryViaPip ? null : entry,
        signal,
        entryViaPip ? { pipSource: entry.source } : undefined
      )
    } catch (err) {
      if (err instanceof DiskSpaceError) return { ok: false, message: err.message }
      throw err
    }

    releaseInstallTerminalForFsOp(installation.id)

    try {
      const filename = await snapshots.saveSnapshot(
        installation.installPath,
        installation,
        'pre-update'
      )
      const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
      await update({ lastSnapshot: filename, snapshotCount })
    } catch (err) {
      sendOutput(`Pre-change snapshot failed: ${(err as Error).message}\n`)
    }

    const prepareProgress = (phase: string, data: Record<string, unknown>): void =>
      sendProgress(phase === 'download' || phase === 'extract' ? 'torch-prepare' : phase, data)
    const acquired = await acquireTorchBundle(installation, entry, {
      sendProgress: prepareProgress,
      sendOutput,
      update,
      signal
    })
    if (acquired.failure) return acquired.failure

    const result = await applyTorchStackTransaction(installation, acquired.prepared, {
      sendProgress,
      sendOutput,
      update,
      signal
    })
    if (!result.ok) return { ok: false, message: result.message }

    try {
      const freshInst = (await installations.get(installation.id)) || installation
      const filename = await snapshots.saveSnapshot(
        installation.installPath,
        freshInst,
        'post-update'
      )
      const snapshotCount = await snapshots.getSnapshotCount(installation.installPath)
      await update({ lastSnapshot: filename, snapshotCount })
    } catch (err) {
      console.warn('Post-change snapshot failed:', err)
    }

    sendProgress('done', { percent: 100, status: result.message })
    return { ok: true, navigate: 'detail' }
  }

  if (actionId === 'switch-channel') {
    const targetChannel = actionData?.channel as string | undefined
    if (!targetChannel) return { ok: false, message: t('errors.selectChannel') }
    await update({ updateChannel: targetChannel })
    return { ok: true, navigate: 'detail' }
  }

  if (actionId === 'check-update') {
    const channel = getEffectiveChannel(installation)
    const otherChannels = ['stable', 'latest'].filter((ch) => ch !== channel)
    await Promise.allSettled([
      ...otherChannels.map((ch) =>
        releaseCache.getOrFetch(
          COMFYUI_REPO,
          ch,
          async () => {
            const release = await fetchLatestRelease(ch)
            if (!release) return null
            return releaseCache.buildCacheEntry(release)
          },
          true
        )
      ),
      refreshTorchStackCatalog(installation)
    ])
    const result = await releaseCache.checkForUpdate(COMFYUI_REPO, channel, installation, update)
    void releaseCache
      .enrichCommitsAhead(COMFYUI_REPO, path.join(installation.installPath, 'ComfyUI'))
      .catch(() => {})
    if (result.ok && actionData?.silent !== true) {
      const info = releaseCache.getEffectiveInfo(COMFYUI_REPO, channel, installation)
      if (!releaseCache.isUpdateAvailable(installation, channel, info)) {
        return { ...result, message: t('standalone.upToDateMessage') }
      }
    }
    return result
  }

  if (actionId === 'update-comfyui') {
    return handleUpdateComfyUI(installation, actionData, {
      update,
      sendProgress,
      sendOutput,
      signal
    })
  }

  if (actionId === 'migrate-from') {
    return handleMigrateFrom(installation, actionData, { update, sendProgress, sendOutput, signal })
  }

  return { ok: false, message: t('errors.actionUnavailable', { action: actionId }) }
}

async function handleUpdateComfyUI(
  installation: InstallationRecord,
  actionData: Record<string, unknown> | undefined,
  { update, sendProgress, sendOutput, signal }: ActionTools
): Promise<ActionResult> {
  const installPath = installation.installPath
  const comfyuiDir = path.join(installPath, 'ComfyUI')
  const gitDir = path.join(comfyuiDir, '.git')

  if (!fs.existsSync(gitDir)) {
    return { ok: false, message: t('standalone.updateNoGit') }
  }

  releaseInstallTerminalForFsOp(installation.id)

  if (installation.adopted !== true) {
    const masterPython = getMasterPythonPath(installPath)
    if (!fs.existsSync(masterPython)) {
      return { ok: false, message: t('buildUpdate.missingPython', { path: masterPython }) }
    }
  } else {
    const adoptedPython = installation.adoptedPythonPath as string | undefined
    if (!adoptedPython || !fs.existsSync(adoptedPython)) {
      return {
        ok: false,
        message: t('buildUpdate.missingAdoptedPython', {
          migrate: t('desktop.migrateToStandalone'),
          copy: t('standalone.copyAndUpdate')
        })
      }
    }
  }

  const targetChannel =
    (actionData?.channel as string | undefined) ??
    (installation.updateChannel as string | undefined) ??
    'stable'
  if (targetChannel !== (installation.updateChannel as string | undefined)) {
    await update({ updateChannel: targetChannel })
  }
  const channel = targetChannel as 'stable' | 'latest'

  const rawTargetTag = typeof actionData?.targetTag === 'string' ? actionData.targetTag : undefined
  const targetTag = rawTargetTag && /^v\d+\.\d+\.\d+$/.test(rawTargetTag) ? rawTargetTag : undefined

  sendProgress('steps', {
    steps: [
      { phase: 'prepare', label: t('standalone.updatePrepare') },
      { phase: 'run', label: t('standalone.updateRun') },
      { phase: 'deps', label: t('standalone.updateDeps') }
    ]
  })

  sendProgress('prepare', { percent: -1, status: t('standalone.updatePrepareSnapshot') })
  sendProgress('run', { percent: -1, status: t('standalone.updateFetching') })

  const result = await runComfyUIUpdate({
    installPath,
    installation,
    channel,
    ...(targetTag ? { targetTag } : {}),
    update,
    sendProgress,
    sendOutput,
    signal,
    dryRunConflictCheck: true,
    saveRollback: true,
    preUpdateSnapshot: true
  })

  if (!result.ok) {
    return { ok: false, message: result.message }
  }

  try {
    const freshInst = result.installation as unknown as Record<string, unknown>
    await releaseCache.checkForUpdate(COMFYUI_REPO, channel, freshInst, async (data) => {
      await update(data)
    })
  } catch {}

  sendProgress('done', { percent: 100, status: 'Complete' })
  return { ok: true, navigate: 'detail' }
}

async function handleMigrateFrom(
  installation: InstallationRecord,
  actionData: Record<string, unknown> | undefined,
  { sendProgress, sendOutput }: ActionTools
): Promise<ActionResult> {
  const sourceId = actionData?.sourceInstallationId as string | undefined
  if (!sourceId) return { ok: false, message: t('buildUpdate.selectSource') }

  const wantNodes = actionData?.customNodes === true
  const wantAllUserData = actionData?.allUserData === true
  const wantWorkflows = !wantAllUserData && actionData?.workflows === true
  const wantSettings = !wantAllUserData && actionData?.userSettings === true
  const wantModels = actionData?.models === true
  const wantInput = actionData?.input === true
  const wantOutput = actionData?.output === true

  const srcInst = await installations.get(sourceId)
  if (!srcInst) return { ok: false, message: t('buildUpdate.sourceGone') }

  const srcComfyUI = findComfyUIDir(srcInst.installPath)
  const dstComfyUI = path.join(installation.installPath, 'ComfyUI')

  if (!srcComfyUI) {
    return { ok: false, message: t('migrate.noComfyUIDir') }
  }

  const useSharedInput = (installation.useSharedInput as boolean | undefined) !== false
  const useSharedOutput = (installation.useSharedOutput as boolean | undefined) !== false
  const perInstallInput = installation.inputDir as string | undefined
  const perInstallOutput = installation.outputDir as string | undefined

  const srcModels = path.join(srcComfyUI, 'models')
  const sharedDirs =
    (settings.get('modelsDirs') as string[] | undefined) || settings.defaults.modelsDirs
  const { primaryDir } = resolveLauncherModelDirs(installation, sharedDirs)
  const dstModels = primaryDir ?? path.join(dstComfyUI, 'models')
  const srcInput = path.join(srcComfyUI, 'input')
  const dstInput = useSharedInput
    ? (settings.get('inputDir') as string | undefined) || settings.defaults.inputDir
    : perInstallInput || path.join(dstComfyUI, 'input')
  const srcOutput = path.join(srcComfyUI, 'output')
  const dstOutput = useSharedOutput
    ? (settings.get('outputDir') as string | undefined) || settings.defaults.outputDir
    : perInstallOutput || path.join(dstComfyUI, 'output')

  const srcCustomNodes = path.join(srcComfyUI, 'custom_nodes')
  const dstCustomNodes = path.join(dstComfyUI, 'custom_nodes')
  const srcWorkflows = path.join(srcComfyUI, 'user', 'default', 'workflows')
  const dstWorkflows = path.join(dstComfyUI, 'user', 'default', 'workflows')
  const srcUserDir = path.join(srcComfyUI, 'user')

  const steps: Array<{ phase: string; label: string }> = [
    { phase: 'migrate', label: t('migrate.filePhase') }
  ]
  if (wantNodes) steps.push({ phase: 'deps', label: t('migrate.depsPhase') })
  sendProgress('steps', { steps })

  sendProgress('migrate', { percent: 0, status: t('migrate.scanning') })

  const srcNodes = wantNodes ? listCustomNodes(srcCustomNodes) : []
  const hasAllUserData = wantAllUserData && fs.existsSync(srcUserDir)
  const hasWorkflows = wantWorkflows && fs.existsSync(srcWorkflows)
  const hasModels = wantModels && fs.existsSync(srcModels)
  const hasInput = wantInput && fs.existsSync(srcInput)
  const hasOutput = wantOutput && fs.existsSync(srcOutput)

  const settingsFiles: Array<{ profile: string; src: string; dst: string }> = []
  if (wantSettings && fs.existsSync(srcUserDir)) {
    try {
      for (const d of fs.readdirSync(srcUserDir, { withFileTypes: true })) {
        if (d.isDirectory() && !d.name.startsWith('_')) {
          const src = path.join(srcUserDir, d.name, 'comfy.settings.json')
          if (fs.existsSync(src)) {
            settingsFiles.push({
              profile: d.name,
              src,
              dst: path.join(dstComfyUI, 'user', d.name, 'comfy.settings.json')
            })
          }
        }
      }
    } catch {}
  }

  const total =
    srcNodes.length +
    (hasAllUserData ? 1 : 0) +
    (hasWorkflows ? 1 : 0) +
    (settingsFiles.length > 0 ? 1 : 0) +
    (hasModels ? 1 : 0) +
    (hasInput ? 1 : 0) +
    (hasOutput ? 1 : 0)

  if (total === 0) {
    sendProgress('migrate', { percent: 100, status: t('migrate.nothingToMigrate') })
    if (wantNodes) sendProgress('deps', { percent: 100, status: t('migrate.noDeps') })
    sendProgress('done', { percent: 100, status: 'Complete' })
    return { ok: true, navigate: 'detail' }
  }

  let migrated = 0
  const migratedNodes: Array<{ name: string; dir: string; hasRequirements: boolean }> = []
  const backedUp: string[] = []
  const summary: string[] = []

  if (srcNodes.length > 0) {
    fs.mkdirSync(dstCustomNodes, { recursive: true })
    for (const node of srcNodes) {
      const dstNodeDir = path.join(dstCustomNodes, node.name)
      if (fs.existsSync(dstNodeDir)) {
        const bak = backupDir(dstNodeDir)
        if (bak) backedUp.push(node.name)
      }
      await copyDirWithProgress(node.dir, dstNodeDir, (copied, fileTotal) => {
        const sub = fileTotal > 0 ? copied / fileTotal : 1
        const percent = Math.round(((migrated + sub) / total) * 100)
        sendProgress('migrate', {
          percent,
          status: t('migrate.copyingNode', { name: node.name, current: migrated + 1, total })
        })
      })
      migratedNodes.push(node)
      migrated++
    }
    summary.push(t('migrate.summaryNodes', { count: migratedNodes.length }))
    if (backedUp.length > 0) summary.push(t('migrate.summaryBackedUp', { count: backedUp.length }))
  }

  if (hasAllUserData) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.mergingUserData')
    })
    const dstUserDir = path.join(dstComfyUI, 'user')
    const result = await mergeDirFlat(srcUserDir, dstUserDir, (copied, skipped, fileTotal) => {
      const sub = fileTotal > 0 ? (copied + skipped) / fileTotal : 1
      const percent = Math.round(((migrated + sub) / total) * 100)
      sendProgress('migrate', { percent, status: t('migrate.mergingUserData') })
    })
    migrated++
    summary.push(t('migrate.summaryUserData', { copied: result.copied, skipped: result.skipped }))
  }

  if (hasWorkflows) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.mergingWorkflows')
    })
    const result = await mergeDirFlat(srcWorkflows, dstWorkflows, (copied, skipped, fileTotal) => {
      const sub = fileTotal > 0 ? (copied + skipped) / fileTotal : 1
      const percent = Math.round(((migrated + sub) / total) * 100)
      sendProgress('migrate', { percent, status: t('migrate.mergingWorkflows') })
    })
    migrated++
    summary.push(t('migrate.summaryWorkflows', { copied: result.copied, skipped: result.skipped }))
  }

  if (settingsFiles.length > 0) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.copyingSettings')
    })
    let copied = 0
    for (const sf of settingsFiles) {
      await fs.promises.mkdir(path.dirname(sf.dst), { recursive: true })
      await fs.promises.copyFile(sf.src, sf.dst)
      copied++
    }
    migrated++
    summary.push(t('migrate.summarySettings', { count: copied }))
  }

  if (hasModels) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.mergingModels')
    })
    const result = await mergeDirFlat(srcModels, dstModels, (copied, skipped, fileTotal) => {
      const sub = fileTotal > 0 ? (copied + skipped) / fileTotal : 1
      const percent = Math.round(((migrated + sub) / total) * 100)
      sendProgress('migrate', { percent, status: t('migrate.mergingModels') })
    })
    migrated++
    summary.push(t('migrate.summaryModels', { copied: result.copied, skipped: result.skipped }))
  }

  if (hasInput) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.mergingInput')
    })
    const result = await mergeDirFlat(srcInput, dstInput, (copied, skipped, fileTotal) => {
      const sub = fileTotal > 0 ? (copied + skipped) / fileTotal : 1
      const percent = Math.round(((migrated + sub) / total) * 100)
      sendProgress('migrate', { percent, status: t('migrate.mergingInput') })
    })
    migrated++
    summary.push(t('migrate.summaryInput', { copied: result.copied, skipped: result.skipped }))
  }

  if (hasOutput) {
    sendProgress('migrate', {
      percent: Math.round((migrated / total) * 100),
      status: t('migrate.mergingOutput')
    })
    const result = await mergeDirFlat(srcOutput, dstOutput, (copied, skipped, fileTotal) => {
      const sub = fileTotal > 0 ? (copied + skipped) / fileTotal : 1
      const percent = Math.round(((migrated + sub) / total) * 100)
      sendProgress('migrate', { percent, status: t('migrate.mergingOutput') })
    })
    migrated++
    summary.push(t('migrate.summaryOutput', { copied: result.copied, skipped: result.skipped }))
  }

  sendProgress('migrate', { percent: 100, status: t('common.done') })

  if (wantNodes) {
    sendProgress('deps', { percent: 0, status: t('migrate.checkingDeps') })

    const nodesWithReqs = migratedNodes.filter((n) => n.hasRequirements)
    if (nodesWithReqs.length === 0) {
      sendProgress('deps', { percent: 100, status: t('migrate.noDeps') })
    } else {
      const uvPath = getActiveUvPath(installation)
      const activePython = getActivePythonPath(installation)

      if (!fs.existsSync(uvPath) || !activePython) {
        sendOutput(t('migrate.noUvOrPython') + '\n')
        sendProgress('deps', { percent: 100, status: t('migrate.depsSkipped') })
      } else {
        const migrateMirror = settings.get('pypiMirror')
        let depsInstalled = 0

        for (const node of nodesWithReqs) {
          const nodReqPath = path.join(dstCustomNodes, node.name, 'requirements.txt')
          sendProgress('deps', {
            percent: Math.round((depsInstalled / nodesWithReqs.length) * 100),
            status: t('migrate.installingNodeDeps', { name: node.name })
          })

          try {
            const procResult = await installFilteredRequirementsDetailed(
              nodReqPath,
              uvPath,
              activePython,
              installation.installPath,
              `.migrate-reqs-${node.name}.txt`,
              sendOutput,
              undefined,
              {
                pypiMirror: migrateMirror,
                useChineseMirrors: settings.get('useChineseMirrors') === true
              }
            )
            if (procResult.code !== 0) {
              sendOutput(
                `\n${withOutputTail(`⚠ ${node.name}: dependency install exited with code ${procResult.code}`, procResult.output)}\n`
              )
            }
          } catch (err) {
            sendOutput(`⚠ ${node.name}: ${(err as Error).message}\n`)
          }

          depsInstalled++
        }

        sendProgress('deps', { percent: 100, status: t('migrate.depsComplete') })
        summary.push(t('migrate.summaryDeps', { count: nodesWithReqs.length }))
      }
    }
  }

  {
    const dstComfyUIDir = path.join(installation.installPath, 'ComfyUI')
    const mgrReqPath = path.join(dstComfyUIDir, 'manager_requirements.txt')
    if (fs.existsSync(mgrReqPath)) {
      const uvPath = getActiveUvPath(installation)
      const activePython = getActivePythonPath(installation)

      if (fs.existsSync(uvPath) && activePython) {
        sendOutput('\nInstalling manager requirements…\n')
        const procResult = await installFilteredRequirementsDetailed(
          mgrReqPath,
          uvPath,
          activePython,
          installation.installPath,
          '.migrate-mgr-reqs.txt',
          sendOutput,
          undefined,
          settings.getMirrorConfig()
        )
        if (procResult.code !== 0) {
          sendOutput(
            `\n${withOutputTail(`⚠ manager requirements install exited with code ${procResult.code}`, procResult.output)}\n`
          )
        }
      }
    }
  }

  sendProgress('done', { percent: 100, status: 'Complete' })
  sendOutput(`\n✓ ${t('migrate.complete')}: ${summary.join(', ')}\n`)

  return { ok: true, navigate: 'detail' }
}
