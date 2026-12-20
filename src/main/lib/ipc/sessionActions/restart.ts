import {
  _clearLaunchingFailed,
  _getLaunchingInstallationIds,
  _hasActiveLaunch,
  _isStopping,
  _markLaunching,
  _onStop,
  _operationAborts,
  _runningSessions,
  MSG_CANCELLED,
  stopRunning
} from '../shared'
import { handleLaunch, isLocalSource } from './launch'
import type { ActionContext, ActionResult } from './types'

const MSG_BUSY = 'Another operation is already running for this installation.'

function isBusy(installationId: string): boolean {
  return (
    _hasActiveLaunch(installationId) ||
    _operationAborts.has(installationId) ||
    _isStopping(installationId)
  )
}

function isLeftMarkedLaunching(installationId: string): boolean {
  return (
    _getLaunchingInstallationIds().includes(installationId) &&
    !_runningSessions.has(installationId) &&
    !_hasActiveLaunch(installationId)
  )
}

export async function handleRestart(ctx: ActionContext): Promise<ActionResult> {
  const { installationId, inst } = ctx
  if (isBusy(installationId)) return { ok: false, message: MSG_BUSY }
  _markLaunching(installationId, inst.name, { restartsLocalBuild: isLocalSource(inst.sourceId) })
  const abort = new AbortController()
  _operationAborts.set(installationId, abort)
  try {
    await stopRunning(installationId, _onStop ?? undefined)
    _onStop?.({ installationId })
  } catch (err) {
    _clearLaunchingFailed(installationId)
    return { ok: false, message: err instanceof Error ? err.message : String(err) }
  } finally {
    if (_operationAborts.get(installationId) === abort) _operationAborts.delete(installationId)
  }
  if (abort.signal.aborted) {
    _clearLaunchingFailed(installationId)
    return { ok: false, cancelled: true, message: MSG_CANCELLED }
  }
  try {
    return await handleLaunch(ctx)
  } finally {
    if (isLeftMarkedLaunching(installationId)) _clearLaunchingFailed(installationId)
  }
}
