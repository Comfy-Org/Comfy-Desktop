import { setTimeout as delay } from 'node:timers/promises'
import { ComfyBuilderApiError } from '../comfybuilder/errors'
import { refusedLimit } from './shareRoom'

const FIRST_RETRY_MS = 2000
const LAST_RETRY_MS = 15_000
const BUSY_RETRIES = 3
const LONGEST_AWAKE_ROUND_MS = 60_000
const PATIENCE_MS = 60 * 60 * 1000

const NEVER_SENT = new Set([
  'EADDRNOTAVAIL',
  'EAI_AGAIN',
  'ECONNREFUSED',
  'EHOSTUNREACH',
  'ENETDOWN',
  'ENETUNREACH',
  'ENOTFOUND',
  'UND_ERR_CONNECT_TIMEOUT'
])

export type KeepTrying = <T>(attempt: () => Promise<T>) => Promise<T>

function withoutToken(error: ComfyBuilderApiError): boolean {
  return error.kind === 'unauthorized' && error.status === undefined
}

export function connectionLost(error: unknown): boolean {
  return error instanceof ComfyBuilderApiError && (error.kind === 'network' || withoutToken(error))
}

export function neverSent(error: unknown): boolean {
  if (!(error instanceof ComfyBuilderApiError) || !connectionLost(error)) return false
  if (withoutToken(error)) return true
  const failure = error.cause instanceof Error ? error.cause.cause : undefined
  return failure instanceof Error && 'code' in failure && NEVER_SENT.has(String(failure.code))
}

export function serverBusy(error: unknown): boolean {
  return (
    error instanceof ComfyBuilderApiError &&
    error.kind === 'server' &&
    error.status !== undefined &&
    !refusedLimit(error) &&
    (error.status === 429 || error.status >= 500)
  )
}

function retryDelay(retry: number): number {
  return Math.min(FIRST_RETRY_MS * 2 ** retry, LAST_RETRY_MS)
}

export function shareConnection(
  signal: AbortSignal,
  signedIn: () => boolean,
  waiting: (lost: boolean) => void
) {
  let left = PATIENCE_MS
  let roundStart = Date.now()

  async function pause(ms: number) {
    await delay(ms, undefined, { signal })
    const now = Date.now()
    left -= Math.min(Math.max(now - roundStart, 0), LONGEST_AWAKE_ROUND_MS)
    roundStart = now
    if (left > 0) return
    waiting(false)
    throw new Error('The share took too long.')
  }

  async function untilAnswered<T>(
    attempt: () => Promise<T>,
    lost: (error: unknown) => boolean = connectionLost,
    busy: (error: unknown) => boolean = serverBusy
  ): Promise<T> {
    let refusals = 0
    for (let retry = 0; ; retry += 1) {
      try {
        const answer = await attempt()
        waiting(false)
        return answer
      } catch (error) {
        signal.throwIfAborted()
        const offline = lost(error) && signedIn()
        waiting(offline)
        if (!offline && (!busy(error) || refusals >= BUSY_RETRIES)) throw error
        refusals = offline ? 0 : refusals + 1
        await pause(retryDelay(retry))
        if (signedIn()) continue
        waiting(false)
        throw error
      }
    }
  }

  return { pause, untilAnswered }
}

export type ShareConnection = ReturnType<typeof shareConnection>
