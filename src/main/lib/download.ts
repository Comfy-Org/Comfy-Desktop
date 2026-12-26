import { net } from 'electron'
import fs from 'fs'
import path from 'path'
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
  _skipMirror?: boolean
  _maxRedirects?: number
}

export const META_SUFFIX = '.dl-meta'

const DEFAULT_IDLE_TIMEOUT_MS = 60_000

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

function writeMeta(metaPath: string, meta: DownloadMeta): void {
  try {
    fs.writeFileSync(metaPath, JSON.stringify(meta))
  } catch {}
}

function headerString(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value[0] : value
}

function cancellationError(): Error {
  return new Error('Download cancelled')
}

export function download(
  url: string,
  destPath: string,
  onProgress: ((progress: DownloadProgress) => void) | null,
  options?: DownloadOptions | number
): Promise<string> {
  const opts: DownloadOptions =
    typeof options === 'number' ? { _maxRedirects: options } : (options ?? {})
  const {
    signal,
    expectedSize,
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
    try {
      fs.unlinkSync(destPath)
    } catch {}
    try {
      fs.unlinkSync(downloadMetaPath(destPath))
    } catch {}
    try {
      return await download(mirror, destPath, onProgress, {
        signal,
        expectedSize,
        idleTimeoutMs,
        validateUrl,
        _maxRedirects,
        _skipMirror: true
      })
    } catch {
      throw signal?.aborted ? cancellationError() : primaryErr
    }
  }

  const metaPath = downloadMetaPath(destPath)

  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(cancellationError())
      return
    }

    fs.mkdirSync(path.dirname(destPath), { recursive: true })

    let resumeFrom = 0
    const existingMeta = readMeta(metaPath)
    if (existingMeta && fs.existsSync(destPath)) {
      if (existingMeta.url === url) {
        try {
          resumeFrom = fs.statSync(destPath).size
        } catch {
          resumeFrom = 0
        }
      }
      if (resumeFrom === 0) {
        try {
          fs.unlinkSync(destPath)
        } catch {}
        try {
          fs.unlinkSync(metaPath)
        } catch {}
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

    let active = true
    let settled = false
    let fileStream: fs.WriteStream | null = null
    const safeResolve = (v: string): void => {
      if (!settled) {
        settled = true
        resolve(v)
      }
    }
    const safeReject = (e: Error): void => {
      if (!settled) {
        settled = true
        reject(e)
      }
    }

    let idleTimer: ReturnType<typeof setTimeout> | null = null
    const clearIdleTimer = (): void => {
      if (idleTimer) clearTimeout(idleTimer)
      idleTimer = null
    }
    const armIdleTimer = (): void => {
      clearIdleTimer()
      idleTimer = setTimeout(onStall, idleTimeoutMs)
    }

    const cleanup = (): void => {
      active = false
      clearIdleTimer()
      signal?.removeEventListener('abort', onAbort)
    }

    const closeOutput = (done: () => void): void => {
      const finish = (): void => {
        if (settled) return
        if (signal?.aborted) safeReject(cancellationError())
        else done()
      }
      if (fileStream) fileStream.close(finish)
      else finish()
    }

    const stop = (err: Error): void => {
      cleanup()
      request.abort()
      closeOutput(() => safeReject(err))
    }
    const onStall = (): void =>
      stop(new Error(`Download stalled: no data for ${Math.round(idleTimeoutMs / 1000)}s`))
    const onAbort = (): void => stop(cancellationError())
    signal?.addEventListener('abort', onAbort, { once: true })

    const failRequest = (err: Error): void => {
      if (!active) return
      cleanup()
      closeOutput(() => {
        if (resumeFrom === 0 && !_skipMirror) {
          tryMirror(err).then(safeResolve, safeReject)
        } else {
          safeReject(err)
        }
      })
    }

    let redirectsLeft = _maxRedirects
    let currentUrl = url
    request.on('redirect', (_status, _method, redirectUrl) => {
      const refuse = (message: string): void => {
        cleanup()
        request.abort()
        safeReject(new Error(message))
      }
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

    request.on('response', (rawResponse) => {
      if (!active) return
      const response = rawResponse as Electron.IncomingMessage &
        Pick<NodeJS.ReadableStream, 'pause' | 'resume'>
      const isResumed = response.statusCode === 206 && resumeFrom > 0
      if (!isResumed && response.statusCode !== 200) {
        failRequest(new Error(`Download failed: HTTP ${response.statusCode}`))
        return
      }

      let baseBytes = 0
      if (isResumed) {
        baseBytes = resumeFrom
      } else if (resumeFrom > 0) {
        try {
          fs.unlinkSync(destPath)
        } catch {}
      }

      const rawContentLength = response.headers['content-length']
      const contentLength = Array.isArray(rawContentLength) ? rawContentLength[0] : rawContentLength
      const chunkTotalBytes = parseInt(contentLength ?? '0', 10)
      const totalBytes = isResumed ? baseBytes + chunkTotalBytes : chunkTotalBytes

      const sizeFromHeaders = chunkTotalBytes > 0 ? totalBytes : 0
      const effectiveSize = expectedSize || sizeFromHeaders

      if (expectedSize && sizeFromHeaders > 0 && expectedSize !== sizeFromHeaders) {
        cleanup()
        safeReject(
          new Error(
            `Download size mismatch: expected ${expectedSize} bytes but server reported ${sizeFromHeaders}`
          )
        )
        return
      }

      const etag = headerString(response.headers['etag'])
      const lastModified = headerString(response.headers['last-modified'])
      writeMeta(metaPath, { url, expectedSize: effectiveSize, etag, lastModified })

      let receivedBytes = baseBytes
      const startTime = Date.now()

      const output = fs.createWriteStream(destPath, isResumed ? { flags: 'a' } : undefined)
      fileStream = output
      output.on('error', (err: Error) => {
        if (active) {
          cleanup()
          request.abort()
        }
        try {
          fs.unlinkSync(destPath)
        } catch {}
        try {
          fs.unlinkSync(metaPath)
        } catch {}
        safeReject(err)
      })

      response.on('data', (chunk: Buffer) => {
        if (!active) return
        receivedBytes += chunk.length
        if (output.write(chunk)) {
          armIdleTimer()
        } else {
          clearIdleTimer()
          response.pause()
          output.once('drain', () => {
            if (!active) return
            armIdleTimer()
            response.resume()
          })
        }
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
        if (!active) return
        cleanup()
        output.end()
        output.on('close', () => {
          if (settled) return
          if (effectiveSize > 0) {
            try {
              const actualSize = fs.statSync(destPath).size
              if (actualSize !== effectiveSize) {
                try {
                  fs.unlinkSync(destPath)
                } catch {}
                try {
                  fs.unlinkSync(metaPath)
                } catch {}
                safeReject(
                  new Error(
                    `Download incomplete: expected ${effectiveSize} bytes but got ${actualSize}`
                  )
                )
                return
              }
            } catch (err) {
              try {
                fs.unlinkSync(destPath)
              } catch {}
              try {
                fs.unlinkSync(metaPath)
              } catch {}
              safeReject(err as Error)
              return
            }
          }

          try {
            fs.unlinkSync(metaPath)
          } catch {}
          safeResolve(destPath)
        })
      })

      response.on('error', (err: Error) => {
        if (!active) return
        cleanup()
        closeOutput(() => safeReject(err))
      })
    })

    request.on('error', failRequest)
    armIdleTimer()
    request.end()
  })
}
