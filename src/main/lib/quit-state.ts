export type QuitReason = 'none' | 'user-quit' | 'update-install'

let quitReason: QuitReason = 'none'

export function setQuitReason(reason: QuitReason): void {
  quitReason = reason
}

export function clearQuitReason(): void {
  quitReason = 'none'
}

export function getQuitReason(): QuitReason {
  return quitReason
}

export function isQuitInProgress(): boolean {
  return quitReason !== 'none'
}

export function isUpdateInstallQuit(): boolean {
  return quitReason === 'update-install'
}

const stoppedByQuit = new WeakSet<AbortSignal>()

export function noteStoppedByQuit(signal: AbortSignal): void {
  if (!signal.aborted) stoppedByQuit.add(signal)
}

export function wasStoppedByQuit(signal: AbortSignal): boolean {
  return stoppedByQuit.has(signal)
}

let sessionEnding = false

export function setSessionEnding(): void {
  sessionEnding = true
}

export function isSessionEnding(): boolean {
  return sessionEnding
}

const OS_SHUTDOWN_REQUEST_LASTS_MS = 2 * 60_000
let osShutdownRequestedAt: number | null = null

export function noteOsShutdownRequested(now: number = Date.now()): void {
  osShutdownRequestedAt = now
}

export function isOsShuttingDown(now: number = Date.now()): boolean {
  if (sessionEnding) return true
  return (
    osShutdownRequestedAt !== null && now - osShutdownRequestedAt < OS_SHUTDOWN_REQUEST_LASTS_MS
  )
}
