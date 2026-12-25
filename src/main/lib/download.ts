import { net } from 'electron'
import fs from 'fs'
import path from 'path'
import { setTimeout as wait } from 'node:timers/promises'
import * as settings from '../settings'
import { r2MirrorUrl } from './r2Mirror'
import {
  isPermittedDownloadUrl,
  isPermittedRedirect,
  type DownloadUrlCheck
} from './downloadUrlPolicy'

export interface DownloadProgress {
  percent: number
  receivedBytes: number
  receivedMB: string
  totalMB: string
  speedMBs: number
  elapsedSecs: number
  etaSecs: number
}

export interface DownloadMeta {
  url: string
  expectedSize: number
  etag?: string
  lastModified?: string
}

export interface DownloadOptions {
  signal?: AbortSignal
  expectedSize?: number
  idleTimeoutMs?: number
  validateUrl?: DownloadUrlCheck
  autoResume?: {
    onWaiting: () => void
    onAttempt: () => void
    onResumed: (offset: number) => void
  }
  _skipMirror?: boolean
  _maxRedirects?: number
}

export const META_SUFFIX = '.dl-meta'

const DEFAULT_IDLE_TIMEOUT_MS = 60_000
const RESUME_DELAYS = [2_000, 10_000, 30_000]
const INTERRUPTIONS = new Set([
  'ECONNRESET',
  'net::ERR_CONNECTION_RESET',
  'net::ERR_CONNECTION_CLOSED',
  'net::ERR_HTTP2_PROTOCOL_ERROR',
  'net::ERR_CONTENT_LENGTH_MISMATCH'
])

class DownloadStalled extends Error {}

interface PartialDownload {
  offset: number
  etag: string
  total: number
}

export function downloadMetaPath(filePath: string): string {
  return filePath + META_SUFFIX
}

export function isDownloadComplete(filePath: string): boolean {
  return fs.existsSync(filePath) && !fs.existsSync(downloadMetaPath(filePath))
}

function readMeta(metaPath: string): DownloadMeta | null {
  try {
    return JSON.parse(fs.readFileSync(metaPath, 'utf-8')) as DownloadMeta
  } catch {
    return null
  }
}

function readPartial(
  url: string,
  dest: string,
  expectedSize?: number,
  meta = readMeta(downloadMetaPath(dest))
): PartialDownload | undefined {
  if (
    meta?.url !== url ||
    typeof meta.etag !== 'string' ||
    !/^"[\x21\x23-\x7e]*"$/.test(meta.etag) ||
    !Number.isSafeInteger(meta.expectedSize) ||
    (expectedSize && expectedSize !== meta.expectedSize)
  )
    return
  const file = fs.statSync(dest, { throwIfNoEntry: false })
  if (file?.isFile() && file.size > 0 && file.size < meta.expectedSize) {
    return { offset: file.size, etag: meta.etag, total: meta.expectedSize }
  }
}

function discardPartial(dest: string): void {
  try {
    fs.rmSync(dest, { force: true })
    fs.rmSync(downloadMetaPath(dest), { force: true })
  } catch {}
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value[0] : value
}

function archiveEtag(headers: Electron.IncomingMessage['headers']): string | undefined {
  for (const name of ['etag', 'content-range', 'content-length', 'content-encoding']) {
    const value = headers[name]
    if (Array.isArray(value) && value.length !== 1) return
  }
  const encoding = headerString(headers['content-encoding'])
  if (encoding && encoding !== 'identity') return
  const length = headerString(headers['content-length'])
  if (length !== undefined && !/^\d+$/.test(length)) return
  return headerString(headers['etag'])
}

function isInterrupted(err: unknown): boolean {
  return err instanceof DownloadStalled || (err instanceof Error && INTERRUPTIONS.has(err.message))
}

export async function download(
  url: string,
  destPath: string,
  onProgress: ((progress: DownloadProgress) => void) | null,
  options?: DownloadOptions | number
): Promise<string> {
  const opts: DownloadOptions =
    typeof options === 'number' ? { _maxRedirects: options } : (options ?? {})
  let retry: PartialDownload | undefined
  for (let attempt = 0; ; attempt++) {
    try {
      return await downloadOnce(url, destPath, onProgress, opts, retry)
    } catch (err) {
      const delay = RESUME_DELAYS[attempt]
      if (!opts.autoResume || delay === undefined || opts.signal?.aborted || !isInterrupted(err)) {
        throw err
      }
      retry = readPartial(url, destPath, opts.expectedSize)
      if (!retry) throw err
      opts.autoResume.onWaiting()
      try {
        await wait(delay, undefined, { signal: opts.signal })
      } catch {
        throw new Error('Download cancelled')
      }
    }
  }
}

function downloadOnce(
  url: string,
  destPath: string,
  onProgress: ((progress: DownloadProgress) => void) | null,
  opts: DownloadOptions,
  retry?: PartialDownload
): Promise<string> {
  const {
    signal,
    expectedSize,
    autoResume,
    idleTimeoutMs = DEFAULT_IDLE_TIMEOUT_MS,
    validateUrl = isPermittedDownloadUrl,
    _maxRedirects = 5,
    _skipMirror = false
  } = opts

  if (!validateUrl(url)) {
    return Promise.reject(new Error(`Download URL is not allowed: ${url}`))
  }

  const mirrorEnabled = !_skipMirror && settings.get('useChineseMirrors') === true
  const mirror = mirrorEnabled ? r2MirrorUrl(url) : undefined
  const tryMirror = async (primaryErr: Error): Promise<string> => {
    if (!mirror || mirror === url) throw primaryErr
    discardPartial(destPath)
    try {
      return await download(mirror, destPath, onProgress, {
        ...opts,
        _skipMirror: true
      })
    } catch (err) {
      if (autoResume && signal?.aborted) throw err
      throw primaryErr
    }
  }

  const metaPath = downloadMetaPath(destPath)

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error('Download cancelled'))
      return
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true })

    let resumeFrom = 0
    const existingMeta = readMeta(metaPath)
    const partial = autoResume && readPartial(url, destPath, expectedSize, existingMeta)
    if (autoResume) {
      if (
        retry &&
        (partial?.offset !== retry.offset ||
          partial.etag !== retry.etag ||
          partial.total !== retry.total)
      ) {
        discardPartial(destPath)
        reject(new Error('Download failed: partial file changed before resuming'))
        return
      }
      resumeFrom = partial?.offset ?? 0
      if (!partial && fs.existsSync(metaPath)) discardPartial(destPath)
    } else if (existingMeta && fs.existsSync(destPath)) {
      if (existingMeta.url === url) {
        try {
          resumeFrom = fs.statSync(destPath).size
        } catch {
          resumeFrom = 0
        }
      }
      if (resumeFrom === 0) {
        discardPartial(destPath)
      } else if (existingMeta.expectedSize > 0 && resumeFrom >= existingMeta.expectedSize) {
        try {
          fs.unlinkSync(metaPath)
        } catch {}
        resolve(destPath)
        return
      }
    } else if (fs.existsSync(metaPath)) {
      try {
        fs.unlinkSync(metaPath)
      } catch {}
    }

    const request = net.request({ url, redirect: 'manual' })
    request.setHeader('User-Agent', 'ComfyUI-Desktop-2')
    if (resumeFrom > 0 && existingMeta?.etag) {
      request.setHeader('Range', `bytes=${resumeFrom}-`)
      request.setHeader('If-Range', existingMeta.etag)
    }

    let stopped = false
    let fileStream: fs.WriteStream | null = null
    let idleTimer: ReturnType<typeof setTimeout>
    const cleanup = (): void => {
      stopped = true
      clearTimeout(idleTimer)
      signal?.removeEventListener('abort', onAbort)
    }
    const fail = (err: Error, allowMirror = false): void => {
      if (stopped) return
      cleanup()
      request.abort()
      if (fileStream) {
        fileStream.close(() => reject(err))
      } else if (allowMirror && resumeFrom === 0 && !_skipMirror) {
        resolve(tryMirror(err))
      } else {
        reject(err)
      }
    }
    const onStall = (): void => {
      fail(
        new DownloadStalled(`Download stalled: no data for ${Math.round(idleTimeoutMs / 1000)}s`)
      )
    }
    const armIdleTimer = (): void => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(onStall, idleTimeoutMs)
    }
    const onAbort = (): void => fail(new Error('Download cancelled'))
    signal?.addEventListener('abort', onAbort, { once: true })

    let redirectsLeft = _maxRedirects
    let currentUrl = url
    request.on('redirect', (_status, _method, redirectUrl) => {
      if (stopped) return
      const refuse = (message: string): void => fail(new Error(message))
      if (redirectsLeft <= 0) {
        refuse('Download failed: too many redirects')
        return
      }
      redirectsLeft--
      if (!redirectUrl) {
        refuse('Download failed: empty redirect location')
        return
      }
      if (!isPermittedRedirect(currentUrl, redirectUrl, validateUrl)) {
        refuse('Download failed: redirected to a URL that is not allowed')
        return
      }
      currentUrl = redirectUrl
      request.followRedirect()
    })

    request.on('response', (response) => {
      response.on('error', (err: Error) => fail(err))
      if (stopped) return
      const isResumed = response.statusCode === 206 && resumeFrom > 0
      const contentLength = headerString(response.headers['content-length'])
      const etag = autoResume
        ? archiveEtag(response.headers)
        : headerString(response.headers['etag'])
      if (partial && isResumed) {
        const { offset, total } = partial
        try {
          if (
            etag !== partial.etag ||
            headerString(response.headers['content-range']) !==
              `bytes ${offset}-${total - 1}/${total}` ||
            contentLength !== String(total - offset) ||
            fs.statSync(destPath).size !== offset
          ) {
            discardPartial(destPath)
            fail(new Error('Download failed: invalid response to resume request'))
            return
          }
        } catch (err) {
          fail(err as Error)
          return
        }
        if (retry) autoResume?.onResumed(offset)
      }
      if (retry && response.statusCode === 200) {
        discardPartial(destPath)
        fail(new Error('Download failed: server did not resume the archive'))
        return
      }
      if (!isResumed && response.statusCode !== 200) {
        if (partial && response.statusCode === 416) discardPartial(destPath)
        fail(new Error(`Download failed: HTTP ${response.statusCode}`), true)
        return
      }

      const baseBytes = isResumed ? resumeFrom : 0
      if (!isResumed && resumeFrom > 0) discardPartial(destPath)
      const chunkTotalBytes = parseInt(contentLength ?? '0', 10)
      const totalBytes = baseBytes + chunkTotalBytes

      const sizeFromHeaders = chunkTotalBytes > 0 ? totalBytes : 0
      const effectiveSize = expectedSize || sizeFromHeaders

      if (expectedSize && sizeFromHeaders > 0 && expectedSize !== sizeFromHeaders) {
        fail(
          new Error(
            `Download size mismatch: expected ${expectedSize} bytes but server reported ${sizeFromHeaders}`
          )
        )
        return
      }

      const lastModified = headerString(response.headers['last-modified'])
      try {
        fs.writeFileSync(
          metaPath,
          JSON.stringify({ url, expectedSize: effectiveSize, etag, lastModified })
        )
      } catch (err) {
        if (autoResume) {
          fail(err as Error)
          return
        }
      }

      let receivedBytes = baseBytes
      const startTime = Date.now()

      fileStream = fs.createWriteStream(destPath, isResumed ? { flags: 'a' } : undefined)
      fileStream.on('error', (err: Error) => {
        cleanup()
        request.abort()
        discardPartial(destPath)
        reject(err)
      })

      response.on('data', (chunk: Buffer) => {
        if (stopped) return
        armIdleTimer()
        receivedBytes += chunk.length
        fileStream!.write(chunk)
        if (onProgress) {
          const elapsedSecs = (Date.now() - startTime) / 1000
          const newBytes = receivedBytes - baseBytes
          const speedMBs = elapsedSecs > 0 ? newBytes / 1048576 / elapsedSecs : 0
          const effectiveTotal = effectiveSize || totalBytes
          const percent =
            effectiveTotal > 0 ? Math.round((receivedBytes / effectiveTotal) * 100) : 0
          const remainingBytes = effectiveTotal - receivedBytes
          const etaSecs =
            speedMBs > 0 && effectiveTotal > 0 ? remainingBytes / 1048576 / speedMBs : -1
          onProgress({
            percent,
            receivedBytes,
            receivedMB: (receivedBytes / 1048576).toFixed(1),
            totalMB: effectiveTotal > 0 ? (effectiveTotal / 1048576).toFixed(1) : '?',
            speedMBs,
            elapsedSecs,
            etaSecs
          })
        }
      })

      response.on('end', () => {
        if (stopped) return
        cleanup()
        fileStream!.close(() => {
          if (fileStream!.errored) return
          if (signal?.aborted) {
            reject(new Error('Download cancelled'))
            return
          }
          try {
            if (effectiveSize > 0) {
              const actualSize = fs.statSync(destPath).size
              if (actualSize !== effectiveSize) {
                throw new Error(
                  `Download incomplete: expected ${effectiveSize} bytes but got ${actualSize}`
                )
              }
            }
          } catch (err) {
            discardPartial(destPath)
            reject(err)
            return
          }
          try {
            fs.unlinkSync(metaPath)
          } catch {}
          resolve(destPath)
        })
      })
    })

    request.on('error', (err: Error) => fail(err, true))
    armIdleTimer()
    if (retry) autoResume?.onAttempt()
    request.end()
  })
}
