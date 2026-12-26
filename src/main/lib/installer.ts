import fs from 'fs'
import path from 'path'
import { formatDownloadDetail, formatTime } from './util'
import { t } from './i18n'
import type { Cache } from './cache'
import { isDownloadComplete } from './download'
import { isSecurePublicDownloadUrl } from './downloadUrlPolicy'
import type { DownloadOptions, DownloadProgress } from './download'
import type { ExtractProgress } from './extract'

export type InstallPhaseName = 'download' | 'extract'
export type InstallPhaseStatus = 'start' | 'end' | 'error'
export interface InstallPhaseInfo {
  durationMs?: number
  error?: unknown
  autoResumeAttempts?: number
  autoResumeBytes?: number
}

export interface InstallerContext {
  sendProgress: (step: string, data: { percent: number; status: string }) => void
  download: (
    url: string,
    dest: string,
    onProgress: ((p: DownloadProgress) => void) | null,
    options?: DownloadOptions
  ) => Promise<string>
  cache: Cache
  extract: (
    archivePath: string,
    dest: string,
    onProgress?: ((p: ExtractProgress) => void) | null,
    options?: { signal?: AbortSignal }
  ) => Promise<void>
  sendOutput?: (text: string) => void
  signal?: AbortSignal
  onPhase?: (phase: InstallPhaseName, status: InstallPhaseStatus, info?: InstallPhaseInfo) => void
}

export function stepLog(
  sendOutput: ((text: string) => void) | undefined,
  phase: string
): (message: string) => void {
  return (message) => sendOutput?.(`[${phase}] ${message}\n`)
}

function sizeNote(bytes: number | undefined): string {
  return bytes && bytes > 0 ? ` (${(bytes / 1048576).toFixed(0)} MB)` : ''
}

async function withInstallPhase<T>(
  onPhase: InstallerContext['onPhase'],
  phase: InstallPhaseName,
  fn: (info: InstallPhaseInfo) => Promise<T>
): Promise<T> {
  const safeOnPhase = (status: InstallPhaseStatus, info?: InstallPhaseInfo): void => {
    try {
      onPhase?.(phase, status, info)
    } catch {}
  }
  safeOnPhase('start')
  const t0 = Date.now()
  const info: InstallPhaseInfo = {}
  try {
    const result = await fn(info)
    safeOnPhase('end', { ...info, durationMs: Date.now() - t0 })
    return result
  } catch (err) {
    safeOnPhase('error', { ...info, durationMs: Date.now() - t0, error: err })
    throw err
  }
}

function archiveOptions(
  ctx: InstallerContext,
  info: InstallPhaseInfo,
  expectedSize: number | undefined,
  percent: () => number
): DownloadOptions {
  let reusedBytes = 0
  return {
    signal: ctx.signal,
    expectedSize,
    validateUrl: isSecurePublicDownloadUrl,
    autoResume: {
      onWaiting: () =>
        ctx.sendProgress('download', { percent: percent(), status: t('installer.reconnecting') }),
      onAttempt: () => {
        info.autoResumeAttempts = (info.autoResumeAttempts ?? 0) + 1
      },
      onResumed: (offset) => {
        info.autoResumeBytes = (info.autoResumeBytes ?? 0) + offset - reusedBytes
        reusedBytes = offset
      }
    }
  }
}

interface DownloadFile {
  url: string
  filename: string
  size: number
}

const _downloadLocks = new Map<string, Promise<void>>()

interface DownloadLockOptions {
  signal?: AbortSignal
  onWait?: () => void
}

async function withDownloadLock<T>(
  cachePath: string,
  opts: DownloadLockOptions,
  fn: () => Promise<T>
): Promise<T> {
  const { signal, onWait } = opts
  let notified = false
  while (_downloadLocks.has(cachePath)) {
    if (signal?.aborted) throw new Error('Download cancelled')
    if (!notified) {
      onWait?.()
      notified = true
    }
    if (signal) {
      let aborted = false
      await new Promise<void>((resolve) => {
        const onAbort = (): void => {
          aborted = true
          resolve()
        }
        signal.addEventListener('abort', onAbort, { once: true })
        _downloadLocks
          .get(cachePath)!
          .catch(() => {})
          .then(() => {
            signal.removeEventListener('abort', onAbort)
            resolve()
          })
      })
      if (aborted) throw new Error('Download cancelled')
    } else {
      try {
        await _downloadLocks.get(cachePath)
      } catch {}
    }
  }
  if (signal?.aborted) throw new Error('Download cancelled')
  let resolve!: () => void
  const lock = new Promise<void>((r) => (resolve = r))
  _downloadLocks.set(cachePath, lock)
  try {
    return await fn()
  } finally {
    _downloadLocks.delete(cachePath)
    resolve()
  }
}

function isCacheValid(cachePath: string, expectedSize?: number): boolean {
  if (!isDownloadComplete(cachePath)) return false
  if (expectedSize && expectedSize > 0) {
    try {
      return fs.statSync(cachePath).size === expectedSize
    } catch {
      return false
    }
  }
  return true
}

export async function downloadAndExtract(
  url: string,
  dest: string,
  cacheKey: string,
  ctx: InstallerContext,
  expectedSize?: number
): Promise<void> {
  const { sendProgress, download, cache, extract, signal, onPhase } = ctx
  const logDownload = stepLog(ctx.sendOutput, 'download')
  const filename = url.split('/').pop()!
  const cacheBase = cache.getCachePath(cacheKey)
  fs.mkdirSync(cacheBase, { recursive: true })
  const cachePath = path.join(cacheBase, filename)

  await withInstallPhase(onPhase, 'download', (info) =>
    withDownloadLock(
      cachePath,
      {
        signal,
        onWait: () => {
          logDownload(`Waiting for another install to finish downloading ${filename}`)
          sendProgress('download', { percent: 0, status: t('installer.waitingForDownload') })
        }
      },
      async () => {
        if (isCacheValid(cachePath, expectedSize)) {
          logDownload(`Using the cached copy of ${filename}${sizeNote(expectedSize)}`)
          sendProgress('download', { percent: 100, status: t('installer.cachedDownload') })
        } else {
          logDownload(`Downloading ${filename}${sizeNote(expectedSize)}`)
          sendProgress('download', { percent: 0, status: t('installer.startingDownload') })
          let percent = 0
          await download(
            url,
            cachePath,
            (p) => {
              percent = p.percent
              sendProgress('download', {
                percent,
                status: t('installer.downloading', { progress: formatDownloadDetail(p) })
              })
            },
            archiveOptions(ctx, info, expectedSize, () => percent)
          )
          cache.evict()
        }
        cache.touch(cacheKey)
      }
    )
  )

  stepLog(ctx.sendOutput, 'extract')(`Extracting ${filename}`)
  sendProgress('extract', {
    percent: 0,
    status: t('installer.extracting', { progress: '' }).trim()
  })
  await withInstallPhase(onPhase, 'extract', () =>
    extract(
      cachePath,
      dest,
      (p) => {
        const elapsed = formatTime(p.elapsedSecs)
        const eta = p.etaSecs >= 0 ? formatTime(p.etaSecs) : '—'
        sendProgress('extract', {
          percent: p.percent,
          status: t('installer.extracting', {
            progress: `${p.percent}%  ·  ${elapsed} elapsed  ·  ${eta} remaining`
          })
        })
      },
      { signal }
    )
  )
}

export async function downloadAndExtractMulti(
  files: DownloadFile[],
  dest: string,
  cacheDir: string,
  ctx: InstallerContext
): Promise<void> {
  const { sendProgress, download, cache, extract, signal, onPhase } = ctx
  const logDownload = stepLog(ctx.sendOutput, 'download')
  const cacheBase = cache.getCachePath(cacheDir)
  fs.mkdirSync(cacheBase, { recursive: true })

  const count = files.length
  const totalBytes = files.reduce((sum, f) => sum + (f.size || 0), 0)
  const totalMB = totalBytes > 0 ? (totalBytes / 1048576).toFixed(0) : null
  let completedBytes = 0
  let allCached = true
  const overallStart = Date.now()

  await withInstallPhase(onPhase, 'download', async (info) => {
    for (let i = 0; i < count; i++) {
      const file = files[i]!
      const fileCachePath = path.join(cacheBase, file.filename)
      const fileLabel = count > 1 ? ` (${i + 1}/${count})` : ''

      await withDownloadLock(
        fileCachePath,
        {
          signal,
          onWait: () => {
            logDownload(`Waiting for another install to finish downloading ${file.filename}`)
            sendProgress('download', { percent: 0, status: t('installer.waitingForDownload') })
          }
        },
        async () => {
          if (isCacheValid(fileCachePath, file.size)) {
            logDownload(`Using the cached copy of ${file.filename}${sizeNote(file.size)}`)
            completedBytes += file.size || 0
            const percent =
              totalBytes > 0
                ? Math.round((completedBytes / totalBytes) * 100)
                : Math.round(((i + 1) / count) * 100)
            sendProgress('download', {
              percent,
              status: `${t('installer.cachedDownload')}${fileLabel}`
            })
          } else {
            logDownload(`Downloading ${file.filename}${sizeNote(file.size)}`)
            allCached = false
            let percent =
              totalBytes > 0
                ? Math.round((completedBytes / totalBytes) * 100)
                : Math.round((i / count) * 100)
            sendProgress('download', {
              percent,
              status: `${t('installer.startingDownload')}${fileLabel}`
            })
            await download(
              file.url,
              fileCachePath,
              (p) => {
                const speed = `${p.speedMBs.toFixed(1)} MB/s`
                const overallElapsed = (Date.now() - overallStart) / 1000
                const elapsed = formatTime(overallElapsed)
                const receivedTotal = completedBytes + p.receivedBytes
                const overallSpeed =
                  overallElapsed > 0 ? receivedTotal / 1048576 / overallElapsed : 0
                const remainingBytes = totalBytes - receivedTotal
                const eta =
                  overallSpeed > 0 && totalBytes > 0
                    ? formatTime(remainingBytes / 1048576 / overallSpeed)
                    : '—'
                const sizeDisplay = totalMB
                  ? `${(receivedTotal / 1048576).toFixed(0)} / ${totalMB} MB`
                  : `${p.receivedMB} / ${p.totalMB} MB`
                percent =
                  totalBytes > 0
                    ? Math.round((receivedTotal / totalBytes) * 100)
                    : Math.round(((i + p.percent / 100) / count) * 100)
                sendProgress('download', {
                  percent,
                  status: t('installer.downloading', {
                    progress: `${fileLabel} ${sizeDisplay}  ·  ${speed}  ·  ${elapsed} elapsed  ·  ${eta} remaining`
                  })
                })
              },
              archiveOptions(ctx, info, file.size || undefined, () => percent)
            )
            completedBytes += file.size || 0
          }
        }
      )
    }
  })

  cache.touch(cacheDir)
  if (!allCached) {
    cache.evict()
  }

  const firstFile = files[0]
  const extractFile =
    files.length === 1
      ? firstFile!.filename
      : ([...files]
          .sort((a, b) => a.filename.localeCompare(b.filename))
          .find((f) => /\.001$/.test(f.filename))?.filename ?? firstFile!.filename)
  const extractPath = path.join(cacheBase, extractFile)

  stepLog(ctx.sendOutput, 'extract')(`Extracting ${extractFile}`)
  sendProgress('extract', {
    percent: 0,
    status: t('installer.extracting', { progress: '' }).trim()
  })
  await withInstallPhase(onPhase, 'extract', () =>
    extract(
      extractPath,
      dest,
      (p) => {
        const elapsed = formatTime(p.elapsedSecs)
        const eta = p.etaSecs >= 0 ? formatTime(p.etaSecs) : '—'
        sendProgress('extract', {
          percent: p.percent,
          status: t('installer.extracting', {
            progress: `${p.percent}%  ·  ${elapsed} elapsed  ·  ${eta} remaining`
          })
        })
      },
      { signal }
    )
  )
}
