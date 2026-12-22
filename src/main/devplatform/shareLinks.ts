import { runPool } from '../sources/standalone/templateDownloadCore'

const CHECK_CONCURRENCY = 8
const CHECK_TIMEOUT_MS = 5000
const GONE_STATUSES = [404, 410]

function hidesMissingRepo(sourceUri: string, { status, headers }: Response): boolean {
  return (
    status === 401 &&
    new URL(sourceUri).hostname === 'huggingface.co' &&
    headers.get('x-error-code') !== 'GatedRepo'
  )
}

async function isGone(sourceUri: string, signal: AbortSignal): Promise<boolean> {
  try {
    const response = await fetch(sourceUri, {
      method: 'HEAD',
      credentials: 'omit',
      signal: AbortSignal.any([signal, AbortSignal.timeout(CHECK_TIMEOUT_MS)])
    })
    return GONE_STATUSES.includes(response.status) || hidesMissingRepo(sourceUri, response)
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
