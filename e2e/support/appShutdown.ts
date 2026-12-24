import { spawnSync, type ChildProcess } from 'node:child_process'
import process from 'node:process'

export const GRACEFUL_CLOSE_DEADLINE_MS = 10_000
export const FORCED_EXIT_DEADLINE_MS = 10_000
const EXIT_POLL_MS = 100
export const EXIT_SETTLE_MS = 2_000
export const MIN_PROCESS_QUERY_MS = 500
export const LATE_RECOVERY_MS = 2_000
const WINDOWS_POWERSHELL_QUERY_MS = 5_000

export interface ShutdownTarget {
  launcher: ChildProcess | undefined
  appPid: number | undefined
  appStartTime?: string | undefined
  profileDir?: string | undefined
  closeGracefully: () => Promise<void>
  connectionClosed: () => boolean
}

export interface ShutdownOptions {
  gracefulCloseMs?: number
  forcedExitMs?: number
  forceKill?: (pids: number[], timeoutMs: number) => void
  log?: (line: string) => void
  readStartTime?: (pid: number, timeoutMs: number) => string | undefined
}

export interface ShutdownHandle {
  shutdown: () => Promise<void>
  trackHelpers: () => void
}

interface ListedProcess {
  parentPid: number
  startTime: string
  command: string
}

export class ProcessLookupError extends Error {}

const isZombieState = (state: string): boolean => state.startsWith('Z')

const msUntil = (stopBy: number): number => Math.max(1, stopBy - Date.now())

export function startTimeQueryMs(
  platform: NodeJS.Platform,
  shutdownStopBy: number,
  recoveryStopBy: number,
  now: number
): number {
  const floorMs = platform === 'win32' ? WINDOWS_POWERSHELL_QUERY_MS : MIN_PROCESS_QUERY_MS
  return Math.min(
    Math.max(floorMs, Math.max(1, shutdownStopBy - now)),
    Math.max(1, recoveryStopBy - now)
  )
}

function isUnreapedZombie(pid: number, timeoutMs: number): boolean {
  const result = spawnSync('ps', ['-o', 'stat=', '-p', String(pid)], {
    encoding: 'utf8',
    timeout: timeoutMs
  })
  if (result.error || result.status === null) {
    throw new ProcessLookupError(`[e2e-harness] could not read the state of process ${pid}`)
  }
  const state = result.stdout.trim()
  if (state === '') return true
  return isZombieState(state)
}

function isPidAliveWithin(pid: number, timeoutMs: number): boolean {
  try {
    process.kill(pid, 0)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'EPERM') return false
  }
  if (process.platform === 'win32') return true
  return !isUnreapedZombie(pid, timeoutMs)
}

export const isPidAlive = (pid: number): boolean => isPidAliveWithin(pid, FORCED_EXIT_DEADLINE_MS)

export function killProcessTrees(pids: number[], timeoutMs = FORCED_EXIT_DEADLINE_MS): void {
  const stopBy = Date.now() + timeoutMs
  for (const pid of pids) {
    if (process.platform === 'win32' && Date.now() < stopBy) {
      spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
        stdio: 'ignore',
        timeout: msUntil(stopBy),
        windowsHide: true
      })
      continue
    }
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

export function listProcesses(timeoutMs = FORCED_EXIT_DEADLINE_MS): Map<number, ListedProcess> {
  const listing = spawnSync('ps', ['-A', '-ww', '-o', 'pid=,ppid=,stat=,lstart=,command='], {
    encoding: 'utf8',
    timeout: timeoutMs
  })
  if (listing.status !== 0) {
    throw new ProcessLookupError('[e2e-harness] could not list processes with ps')
  }
  const processes = new Map<number, ListedProcess>()
  for (const line of listing.stdout.split('\n')) {
    const match = /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(\S+\s+\S+\s+\S+\s+\S+\s+\S+)\s+(.*)$/.exec(line)
    if (!match || isZombieState(match[3]!)) continue
    processes.set(Number(match[1]), {
      parentPid: Number(match[2]),
      startTime: match[4]!,
      command: match[5]!
    })
  }
  return processes
}

export function processStartTime(
  pid: number,
  timeoutMs = FORCED_EXIT_DEADLINE_MS
): string | undefined {
  if (process.platform !== 'win32') return listProcesses(timeoutMs).get(pid)?.startTime
  const result = spawnSync(
    'powershell',
    [
      '-NoProfile',
      '-NonInteractive',
      '-Command',
      `$p = Get-Process -Id ${pid} -ErrorAction SilentlyContinue; if ($p) { $p.StartTime.ToFileTimeUtc() }`
    ],
    { encoding: 'utf8', timeout: timeoutMs, windowsHide: true }
  )
  if (result.status !== 0) {
    const reason = result.error?.message ?? result.stderr.trim()
    throw new ProcessLookupError(
      `[e2e-harness] could not read the start time of process ${pid} (status ${result.status}): ${reason}`
    )
  }
  return result.stdout.trim() || undefined
}

export function descendantsOf(
  roots: number[],
  processes: Map<number, ListedProcess> = listProcesses()
): Map<number, string> {
  const childrenByParent = new Map<number, number[]>()
  for (const [pid, { parentPid }] of processes) {
    childrenByParent.set(parentPid, [...(childrenByParent.get(parentPid) ?? []), pid])
  }
  const found = new Map<number, string>()
  const pending = [...roots]
  while (pending.length > 0) {
    for (const child of childrenByParent.get(pending.pop()!) ?? []) {
      if (found.has(child) || roots.includes(child)) continue
      found.set(child, processes.get(child)!.startTime)
      pending.push(child)
    }
  }
  return found
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function closeWithin(closeGracefully: () => Promise<void>, ms: number): Promise<boolean> {
  let deadline: ReturnType<typeof setTimeout> | undefined
  const outcome = await Promise.race([
    closeGracefully()
      .catch(() => {})
      .then(() => 'closed' as const),
    new Promise<'gave-up'>((resolve) => {
      deadline = setTimeout(() => resolve('gave-up'), ms)
    })
  ])
  clearTimeout(deadline)
  return outcome === 'closed'
}

export function createShutdown(
  target: ShutdownTarget,
  options: ShutdownOptions = {}
): ShutdownHandle {
  const gracefulCloseMs = options.gracefulCloseMs ?? GRACEFUL_CLOSE_DEADLINE_MS
  const forcedExitMs = options.forcedExitMs ?? FORCED_EXIT_DEADLINE_MS
  const shutdownMs = gracefulCloseMs + EXIT_SETTLE_MS + forcedExitMs
  const forceKill = options.forceKill ?? killProcessTrees
  const log = options.log ?? ((line: string) => console.log(line))
  const readStartTime = options.readStartTime ?? processStartTime
  const helpersAreTracked = process.platform !== 'win32'

  const launcher = target.launcher
  const launcherAlive = (): boolean =>
    !!launcher && launcher.exitCode === null && launcher.signalCode === null
  let appPid =
    target.appStartTime !== undefined && target.appPid !== launcher?.pid ? target.appPid : undefined
  const helpers = new Map<number, string>()
  let shutdownStopBy: number | undefined
  let recoveryStopBy: number | undefined
  let lastKnownAlive: number[] = []
  let lastKnownHelpers: number[] = []

  const queryTimeoutMs = (): number =>
    shutdownStopBy === undefined || recoveryStopBy === undefined
      ? FORCED_EXIT_DEADLINE_MS
      : Math.min(Math.max(MIN_PROCESS_QUERY_MS, msUntil(shutdownStopBy)), msUntil(recoveryStopBy))

  const readStartTimeMs = (): number =>
    shutdownStopBy === undefined || recoveryStopBy === undefined
      ? FORCED_EXIT_DEADLINE_MS
      : startTimeQueryMs(process.platform, shutdownStopBy, recoveryStopBy, Date.now())

  const helpersListedIn = (processes: Map<number, ListedProcess>): number[] =>
    [...helpers]
      .filter(([pid, startTime]) => processes.get(pid)?.startTime === startTime)
      .map(([pid]) => pid)

  const launcherPids = (): number[] =>
    launcherAlive() && launcher?.pid !== undefined ? [launcher.pid] : []

  const rootPids = (): number[] => {
    const pids = launcherPids()
    if (appPid !== undefined && isPidAliveWithin(appPid, queryTimeoutMs())) pids.push(appPid)
    return pids
  }

  const isOwnedAppIn = (processes: Map<number, ListedProcess>): boolean =>
    appPid !== undefined && processes.get(appPid)?.startTime === target.appStartTime

  const trackHelpers = (): void => {
    if (!helpersAreTracked) return
    const processes = listProcesses(queryTimeoutMs())
    const roots = [...launcherPids(), ...(isOwnedAppIn(processes) ? [appPid!] : [])]
    for (const [pid, startTime] of descendantsOf(roots, processes)) helpers.set(pid, startTime)
    if (target.profileDir) {
      for (const [pid, listed] of processes) {
        if (roots.includes(pid) || pid === process.pid) continue
        if (listed.command.includes(target.profileDir)) helpers.set(pid, listed.startTime)
      }
    }
    lastKnownHelpers = helpersListedIn(processes)
  }

  const shutdownDeadlinePassed = (): boolean =>
    shutdownStopBy !== undefined && Date.now() >= shutdownStopBy

  const lateRecoveryPassed = (): boolean =>
    recoveryStopBy !== undefined && Date.now() >= recoveryStopBy

  const liveHelpers = (): number[] => {
    if (!helpersAreTracked || helpers.size === 0) return []
    if (lateRecoveryPassed()) return lastKnownHelpers
    lastKnownHelpers = helpersListedIn(listProcesses(queryTimeoutMs()))
    return lastKnownHelpers
  }

  const livePids = (): number[] => {
    lastKnownAlive = [...rootPids(), ...liveHelpers()]
    return lastKnownAlive
  }

  const phaseEnd = (stopBy: number, phaseMs: number): number =>
    Math.min(Date.now() + phaseMs, stopBy)

  const readRunningAppStartTime = (pid: number): string => {
    const startTime = readStartTime(pid, readStartTimeMs())
    if (startTime !== undefined) return startTime
    throw new ProcessLookupError(
      `[e2e-harness] process ${pid} is running but its start time could not be read`
    )
  }

  const forgetAppIfItsPidWasReused = async (stopBy: number): Promise<void> => {
    if (target.appStartTime === undefined) return
    const retryUntil = phaseEnd(stopBy, EXIT_SETTLE_MS)
    const pid = appPid
    while (pid !== undefined && isPidAliveWithin(pid, queryTimeoutMs())) {
      try {
        if (readRunningAppStartTime(pid) !== target.appStartTime) appPid = undefined
        return
      } catch (error) {
        if (!(error instanceof ProcessLookupError)) throw error
        if (!isPidAliveWithin(pid, queryTimeoutMs())) return
        if (Date.now() >= retryUntil) throw error
      }
      await wait(EXIT_POLL_MS)
    }
  }

  const pollLivePids = (lateAfter: number): number[] => {
    try {
      return livePids()
    } catch (error) {
      if (
        error instanceof ProcessLookupError &&
        (Date.now() >= lateAfter || shutdownDeadlinePassed())
      ) {
        return lastKnownAlive
      }
      throw error
    }
  }

  const survivorsAt = async (until: number, lateAfter = until): Promise<number[]> => {
    while (Date.now() < until) {
      if (pollLivePids(lateAfter).length === 0) return lastKnownAlive
      await wait(Math.min(EXIT_POLL_MS, until - Date.now()))
    }
    return lastKnownAlive
  }

  const survivorsIncludingNewHelpersAt = async (
    until: number,
    lateAfter = until
  ): Promise<number[]> => {
    const alive = await survivorsAt(until, lateAfter)
    if (alive.length > 0 || Date.now() >= lateAfter) return alive
    trackHelpers()
    return livePids()
  }

  const killLauncherAndFailUnverified = (): never => {
    if (launcherAlive() && launcher?.pid !== undefined) forceKill([launcher.pid], 0)
    throw new Error(
      `[e2e-harness] ran out of recovery time before it could verify processes ${lastKnownAlive.join(', ') || 'none'}, so it did not signal them`
    )
  }

  const stopLauncherThroughItsHandle = async (stopBy: number): Promise<void> => {
    if (!launcherAlive() || launcher?.pid === undefined) return
    forceKill([launcher.pid], Math.max(0, stopBy - Date.now()))
    while (launcherAlive() && Date.now() < stopBy) {
      await wait(Math.min(EXIT_POLL_MS, msUntil(stopBy)))
    }
  }

  const runOrFailClosed = async (stopBy: number): Promise<void> => {
    try {
      await run(stopBy)
    } catch (error) {
      if (error instanceof ProcessLookupError && lateRecoveryPassed()) {
        killLauncherAndFailUnverified()
      }
      if (error instanceof ProcessLookupError) {
        await stopLauncherThroughItsHandle(stopBy + LATE_RECOVERY_MS)
      }
      throw error
    }
  }

  const discoverBeforeClosing = async (stopBy: number): Promise<ProcessLookupError | undefined> => {
    try {
      await forgetAppIfItsPidWasReused(stopBy)
      trackHelpers()
      return undefined
    } catch (error) {
      if (error instanceof ProcessLookupError) return error
      throw error
    }
  }

  const mayStillRun = (): boolean => {
    try {
      return livePids().length > 0
    } catch (error) {
      if (error instanceof ProcessLookupError) return true
      throw error
    }
  }

  const run = async (stopBy: number): Promise<void> => {
    shutdownStopBy = stopBy
    recoveryStopBy = stopBy + LATE_RECOVERY_MS
    lastKnownAlive = []
    lastKnownHelpers = []
    const discoveryFailure = await discoverBeforeClosing(stopBy)
    let quitOnItsOwn = true
    if (!target.connectionClosed() && (discoveryFailure !== undefined || mayStillRun())) {
      const closeMs = Math.min(gracefulCloseMs, msUntil(stopBy))
      quitOnItsOwn = await closeWithin(target.closeGracefully, closeMs)
      if (!quitOnItsOwn) {
        log(`[e2e-harness] app did not quit within ${closeMs}ms, killing it`)
      }
    }
    if (discoveryFailure !== undefined) throw discoveryFailure
    if (quitOnItsOwn) {
      const settled = await survivorsIncludingNewHelpersAt(phaseEnd(stopBy, EXIT_SETTLE_MS))
      if (settled.length === 0) return
    }
    if (lateRecoveryPassed()) killLauncherAndFailUnverified()
    await forgetAppIfItsPidWasReused(stopBy)
    trackHelpers()
    const doomed = livePids()
    if (lateRecoveryPassed()) killLauncherAndFailUnverified()
    const killedAt = Date.now()
    const forcedBy = phaseEnd(stopBy, forcedExitMs)
    forceKill(doomed, forcedBy - Date.now())
    const confirmBy = Math.min(
      Math.max(forcedBy, Date.now() + MIN_PROCESS_QUERY_MS),
      stopBy + LATE_RECOVERY_MS
    )
    const survivors = await survivorsIncludingNewHelpersAt(confirmBy, forcedBy)
    if (survivors.length === 0) return
    throw new Error(
      `[e2e-harness] app processes ${survivors.join(', ')} still running ${Date.now() - killedAt}ms after a forced kill`
    )
  }

  let running: Promise<void> | undefined
  return {
    shutdown: () => (running ??= runOrFailClosed(Date.now() + shutdownMs)),
    trackHelpers
  }
}
