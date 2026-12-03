import { t } from '../lib/i18n'
import type { RunGateState } from '../lib/comfyRunGateScript'

interface GateDownload {
  files: string[]
  receivedBytes: number
  totalBytes: number
}

const downloadsByBuild = new Map<string, Map<string, GateDownload>>()
const failedByBuild = new Map<string, Set<string>>()

export function noteGateDownload(
  build: string,
  taskId: string,
  download: GateDownload
): RunGateState {
  const downloads = downloadsByBuild.get(build) ?? new Map<string, GateDownload>()
  downloadsByBuild.set(build, downloads)
  downloads.set(taskId, download)
  const failed = failedByBuild.get(build)
  for (const name of download.files) failed?.delete(name)
  return runGateState(build)
}

export function endGateDownload(
  build: string,
  taskId: string,
  downloaded: boolean
): RunGateState | null {
  const downloads = downloadsByBuild.get(build)
  const ended = downloads?.get(taskId)
  if (!downloads || !ended) return null
  downloads.delete(taskId)
  if (downloads.size === 0) downloadsByBuild.delete(build)
  if (!downloaded) {
    const failed = failedByBuild.get(build) ?? new Set<string>()
    failedByBuild.set(build, failed)
    for (const name of ended.files) failed.add(name)
  }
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
    text: {
      waiting: t('runWhenReady.waiting'),
      waitingDetail: t('runWhenReady.waitingDetail', { percent }),
      cancel: t('runWhenReady.cancel'),
      ready: t('runWhenReady.ready'),
      readyDetail: t('runWhenReady.readyDetail'),
      failed: t('runWhenReady.failed'),
      failedDetail: t('runWhenReady.failedDetail')
    }
  }
}

export function _resetRunGatesForTest(): void {
  downloadsByBuild.clear()
  failedByBuild.clear()
}
