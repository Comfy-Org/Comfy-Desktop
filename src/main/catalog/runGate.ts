import { t } from '../lib/i18n'
import type { RunGateState } from '../lib/comfyRunGateScript'

interface GateDownload {
  files: string[]
  receivedBytes: number
  totalBytes: number
}

const downloadsByBuild = new Map<string, Map<string, GateDownload>>()
const failedByBuild = new Map<string, Set<string>>()
const cancelledByBuild = new Map<string, Set<string>>()

export type GateOutcome = 'downloaded' | 'failed' | 'cancelled'

function forget(build: string, files: string[]): void {
  for (const name of files) {
    failedByBuild.get(build)?.delete(name)
    cancelledByBuild.get(build)?.delete(name)
  }
}

function remember(byBuild: Map<string, Set<string>>, build: string, files: string[]): void {
  const names = byBuild.get(build) ?? new Set<string>()
  byBuild.set(build, names)
  for (const name of files) names.add(name)
}

export function noteGateDownload(
  build: string,
  taskId: string,
  download: GateDownload
): RunGateState {
  const downloads = downloadsByBuild.get(build) ?? new Map<string, GateDownload>()
  downloadsByBuild.set(build, downloads)
  downloads.set(taskId, download)
  forget(build, download.files)
  return runGateState(build)
}

export function endGateDownload(
  build: string,
  taskId: string,
  outcome: GateOutcome
): RunGateState | null {
  const downloads = downloadsByBuild.get(build)
  const ended = downloads?.get(taskId)
  if (!downloads || !ended) return null
  downloads.delete(taskId)
  if (downloads.size === 0) downloadsByBuild.delete(build)
  forget(build, ended.files)
  if (outcome === 'failed') remember(failedByBuild, build, ended.files)
  if (outcome === 'cancelled') remember(cancelledByBuild, build, ended.files)
  return runGateState(build)
}

export function hasRunGate(build: string): boolean {
  return downloadsByBuild.has(build)
}

export function runGateState(build: string): RunGateState {
  const downloads = [...(downloadsByBuild.get(build)?.values() ?? [])]
  const receivedBytes = downloads.reduce((sum, { receivedBytes }) => sum + receivedBytes, 0)
  const totalBytes = downloads.reduce((sum, { totalBytes }) => sum + totalBytes, 0)
  const percent = totalBytes > 0 ? Math.min(99, Math.floor((receivedBytes / totalBytes) * 100)) : 0
  return {
    downloading: [...new Set(downloads.flatMap(({ files }) => files))],
    failed: [...(failedByBuild.get(build) ?? [])],
    cancelled: [...(cancelledByBuild.get(build) ?? [])],
    text: {
      waiting: t('runWhenReady.waiting'),
      waitingDetail: t('runWhenReady.waitingDetail', { percent }),
      cancel: t('runWhenReady.cancel'),
      ready: t('runWhenReady.ready'),
      readyDetail: t('runWhenReady.readyDetail'),
      failed: t('runWhenReady.failed'),
      failedDetail: t('runWhenReady.failedDetail'),
      cancelled: t('runWhenReady.cancelled'),
      cancelledDetail: t('runWhenReady.cancelledDetail')
    }
  }
}

export function _resetRunGatesForTest(): void {
  downloadsByBuild.clear()
  failedByBuild.clear()
  cancelledByBuild.clear()
}
