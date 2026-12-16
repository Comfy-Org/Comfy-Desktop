let setup: Promise<void> | null = null
let settled = false

export function trackGitBackendSetup(work: Promise<void>): void {
  settled = false
  const tracked = work.then(
    () => undefined,
    () => undefined
  )
  setup = tracked
  void tracked.then(() => {
    if (setup === tracked) settled = true
  })
}

export async function awaitGitBackendSetup(
  maxWaitMs: number,
  signal?: AbortSignal
): Promise<'ready' | 'timed_out' | 'aborted'> {
  if (setup === null || settled) return 'ready'
  if (signal?.aborted) return 'aborted'
  let timer: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined
  const stopped = new Promise<'timed_out' | 'aborted'>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), Math.max(0, maxWaitMs))
    onAbort = () => resolve('aborted')
    signal?.addEventListener('abort', onAbort, { once: true })
  })
  try {
    return await Promise.race([setup.then(() => 'ready' as const), stopped])
  } finally {
    clearTimeout(timer)
    if (onAbort) signal?.removeEventListener('abort', onAbort)
  }
}

export function _resetGitBackendSetupForTest(): void {
  setup = null
  settled = false
}
