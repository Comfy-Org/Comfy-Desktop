import { net } from 'electron'
import path from 'path'
import fs from 'fs'
import { cacheDir } from './paths'
import { r2MirrorUrl } from './r2Mirror'
import { isPermittedDownloadUrl, isPermittedRedirect, isSameOrigin } from './downloadUrlPolicy'
import { writeFileSafe } from './safe-file'

interface CacheEntry {
  etag: string
  data: unknown
}

const MAX_CACHE_SIZE = 100
const MAX_REDIRECTS = 5
const CACHE_FILE = path.join(cacheDir(), 'fetch-cache.json')

const _cache: Map<string, CacheEntry> = new Map()
let _loaded = false

function _ensureLoaded(): void {
  if (_loaded) return
  _loaded = true
  try {
    const raw: unknown = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'))
    if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      for (const [url, entry] of Object.entries(raw as Record<string, unknown>)) {
        if (
          entry &&
          typeof entry === 'object' &&
          'etag' in entry &&
          typeof (entry as CacheEntry).etag === 'string' &&
          'data' in entry
        ) {
          _cache.set(url, entry as CacheEntry)
        }
      }
    }
  } catch {}
}

function _persist(): void {
  try {
    const obj: Record<string, CacheEntry> = {}
    for (const [url, entry] of _cache) {
      obj[url] = entry
    }
    writeFileSafe(CACHE_FILE, JSON.stringify(obj))
  } catch {}
}

function _cacheSet(url: string, entry: CacheEntry): void {
  _cache.delete(url)
  _cache.set(url, entry)
  if (_cache.size > MAX_CACHE_SIZE) {
    const oldest = _cache.keys().next().value
    if (oldest !== undefined) {
      _cache.delete(oldest)
    }
  }
  _persist()
}

function _headerString(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined
  return Array.isArray(value) ? value[0] : value
}

function githubTokenFor(url: string): string | undefined {
  const token = process.env.GITHUB_TOKEN
  if (!token) return undefined
  try {
    return new URL(url).hostname === 'api.github.com' ? token : undefined
  } catch {
    return undefined
  }
}

interface FetchOptions {
  refresh?: boolean
  remember?: boolean
  signal?: AbortSignal
  matchBadRequest?: (body: unknown) => boolean
}

interface HopState extends Pick<FetchOptions, 'signal' | 'matchBadRequest'> {
  redirectsLeft: number
  allowCredentials: boolean
}

function cancelledError(): Error {
  return new Error('Cancelled')
}

function fetchJSONOnce(
  url: string,
  cached: CacheEntry | undefined,
  cacheKey: string | undefined,
  hop: HopState = { redirectsLeft: MAX_REDIRECTS, allowCredentials: true }
): Promise<unknown> {
  return new Promise((settleResolve, settleReject) => {
    const signal = hop.signal
    if (signal?.aborted) {
      settleReject(cancelledError())
      return
    }
    if (!isPermittedDownloadUrl(url)) {
      settleReject(new Error('Request URL is not allowed'))
      return
    }
    const request = net.request({ url, cache: 'no-cache', redirect: 'manual' })
    const onAbort = (): void => {
      request.abort()
      settleReject(cancelledError())
    }
    signal?.addEventListener('abort', onAbort, { once: true })
    const resolve = (value: unknown): void => {
      signal?.removeEventListener('abort', onAbort)
      settleResolve(value)
    }
    const reject = (err: unknown): void => {
      signal?.removeEventListener('abort', onAbort)
      settleReject(err)
    }
    request.setHeader('User-Agent', 'ComfyUI-Desktop-2')

    const ghToken = hop.allowCredentials ? githubTokenFor(url) : undefined
    if (ghToken) request.setHeader('Authorization', `token ${ghToken}`)

    if (cached?.etag) {
      request.setHeader('If-None-Match', cached.etag)
    }

    let redirectsLeft = hop.redirectsLeft
    let currentUrl = url
    request.on('redirect', (_status, _method, redirectUrl) => {
      const refusal =
        redirectsLeft-- <= 0
          ? 'Request failed: too many redirects'
          : !isPermittedRedirect(currentUrl, redirectUrl, isPermittedDownloadUrl)
            ? 'Request redirected to a URL that is not allowed'
            : null
      if (refusal) {
        request.abort()
        reject(new Error(refusal))
        return
      }
      if (ghToken && !isSameOrigin(currentUrl, redirectUrl)) {
        request.abort()
        signal?.removeEventListener('abort', onAbort)
        fetchJSONOnce(redirectUrl, cached, cacheKey, {
          ...hop,
          redirectsLeft,
          allowCredentials: false
        }).then(settleResolve, settleReject)
        return
      }
      currentUrl = redirectUrl
      request.followRedirect()
    })

    let data = ''
    request.on('response', (response) => {
      response.on('error', reject)
      response.on('data', (chunk) => (data += chunk.toString()))
      response.on('end', () => {
        if (response.statusCode === 304 && cached) {
          resolve(structuredClone(cached.data))
          return
        }
        if (response.statusCode !== 200) {
          const retryAfter = _headerString(response.headers['retry-after'])
          let msg = `HTTP ${response.statusCode}`
          if (response.statusCode === 403 || response.statusCode === 429) {
            const resetHeader = _headerString(response.headers['x-ratelimit-reset'])
            let resetSecs: number | undefined
            if (resetHeader) {
              resetSecs = Math.max(0, Math.ceil(Number(resetHeader) - Date.now() / 1000))
            } else if (retryAfter) {
              resetSecs = Math.max(0, Math.ceil(Number(retryAfter)))
            }
            if (resetSecs != null) {
              const mins = Math.ceil(resetSecs / 60)
              msg += ` (rate limited — resets in ${mins} minute${mins !== 1 ? 's' : ''})`
            } else {
              msg += ' (rate limited)'
            }
          }
          const error = Object.assign(new Error(msg), { status: response.statusCode, retryAfter })
          if (response.statusCode === 400 && hop.matchBadRequest) {
            try {
              if (hop.matchBadRequest(JSON.parse(data))) {
                Object.assign(error, { matchedBadRequest: true })
              }
            } catch {}
          }
          reject(error)
          return
        }
        let parsed: unknown
        try {
          parsed = JSON.parse(data)
        } catch {
          reject(new Error(`Invalid JSON response from ${url}`))
          return
        }
        if (cacheKey) {
          const etag = _headerString(response.headers['etag'])
          if (etag) {
            _cacheSet(cacheKey, { etag, data: parsed })
          }
        }
        resolve(parsed)
      })
    })
    request.on('error', (err) => reject(err))
    request.end()
  })
}

export function forgetCachedResponses(matches: (url: string) => boolean): void {
  _ensureLoaded()
  const forgotten = [..._cache.keys()].filter(matches)
  for (const url of forgotten) _cache.delete(url)
  if (forgotten.length > 0) _persist()
}

export function _resetCacheForTest(): void {
  _cache.clear()
  _loaded = false
}

export async function fetchJSON(url: string, opts?: FetchOptions): Promise<unknown> {
  _ensureLoaded()
  const cached = opts?.refresh ? undefined : _cache.get(url)
  const signal = opts?.signal
  const firstHop = (): HopState => ({
    redirectsLeft: MAX_REDIRECTS,
    allowCredentials: true,
    matchBadRequest: opts?.matchBadRequest,
    signal
  })

  try {
    return await fetchJSONOnce(url, cached, opts?.remember === false ? undefined : url, firstHop())
  } catch (primaryErr) {
    if (signal?.aborted) throw primaryErr
    const mirror = r2MirrorUrl(url)
    if (mirror && mirror !== url) {
      try {
        return await fetchJSONOnce(mirror, undefined, undefined, firstHop())
      } catch {
        if (signal?.aborted) throw cancelledError()
      }
    }
    if (cached) return structuredClone(cached.data)
    throw primaryErr
  }
}
