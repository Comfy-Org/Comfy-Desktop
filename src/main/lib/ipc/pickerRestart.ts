import { _hasActiveLaunch, _runningSessions, cancelLaunching, stopRunning } from './shared'

export async function prepareRestartFromPicker(installationId: string): Promise<boolean> {
  const cancelled = await cancelLaunching(installationId)
  const restartActionStopsIt =
    _runningSessions.has(installationId) && !_hasActiveLaunch(installationId)
  if (!restartActionStopsIt) await stopRunning(installationId)
  return cancelled
}
