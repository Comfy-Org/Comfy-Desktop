import { runPool } from '../sources/standalone/templateDownloadCore'

const CHECK_CONCURRENCY = 8
const CHECK_TIMEOUT_MS = 5000
const GONE_STATUSES = [404, 410]
const MAX_REDIRECTS = 3

function hidesMissingRepo({ hostname }: URL, { status, headers }: Response): boolean {
  return (
    status === 401 && hostname === 'huggingface.co' && headers.get('x-error-code') !== 'GatedRepo'
  )
}

function sameSiteRedirect(from: URL, { status, headers }: Response): URL | null {
  const location = status >= 300 && status < 400 ? headers.get('location') : null
  const next = location ? new URL(location, from) : null
  return next?.origin === from.origin ? next : null
}

async function isGone(sourceUri: string, signal: AbortSignal): Promise<boolean> {
  try {
    const stop = AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)])
    let url: URL | null = new URL(sourceUri)
    if (url.protocol !== 'https:') return false
    for (let hop = 0; url && hop <= MAX_REDIRECTS; hop++) {
      const response = await fetch(url.href, {
        method: 'HEAD',
        credentials: 'omit',
        redirect: 'manual',
        signal: stop
      })
      if (GONE_STATUSES.includes(response.status) || hidesMissingRepo(url, response)) return true
      url = sameSiteRedirect(url, response)
    }
    return false
  } catch {
    signal.throwIfAborted()
    return false
  }
}

export function liveMatches(signal: AbortSignal) {
  const gone = new Map<string, boolean>()
  return async <T extends { sourceUri: string }>(matches: T[]): Promise<T[]> => {
    const unchecked = [...new Set(matches.map((match) => match.sourceUri))].filter(
      (sourceUri) => !gone.has(sourceUri)
    )
    await runPool(
      unchecked,
      CHECK_CONCURRENCY,
      async (sourceUri) => {
        gone.set(sourceUri, await isGone(sourceUri, signal))
      },
      signal
    )
    signal.throwIfAborted()
    return matches.filter((match) => !gone.get(match.sourceUri))
  }
}
