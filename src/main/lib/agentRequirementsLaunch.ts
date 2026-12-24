import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { execFile } from 'child_process'
import type { ChildProcess } from 'child_process'
import * as settings from '../settings'
import * as telemetry from './telemetry'
import {
  PYTORCH_RE,
  VALID_PIP_NAME,
  getPipIndexArgs,
  installFilteredRequirementsDetailed,
  runUvPipDetailed
} from './pip'
import type { UvPipResult } from './pip'
import { getActivePythonPath, getActiveUvPath } from './pythonEnv'
import { findSitePackages } from '../sources/standalone/envPaths'
import type { InstallationRecord } from '../installations'
import { stripAnsi } from './stderrTail'
import {
  clearWheelhouse,
  findLinksArgs,
  indexUrlsFromArgs,
  isStagedPin,
  parseSelectedWheels,
  stageWheels,
  stagedPins
} from './agentWheelhouse'
import type { StageResult } from './agentWheelhouse'
import {
  FRONTEND_PACKAGE,
  agentGoBehindAgent,
  coreFrontendVersion,
  resolveOverride,
  coreFileInstalled,
  installedConstraints,
  isRevertedFor,
  corePinsPlaceholderAgent,
  coreLeavesAgentUnpinned,
  keepableAgent,
  normalizePackageName,
  overrideSignature,
  parseInstalled,
  parseAgentRequirementsOverride,
  pinsOverBareLines,
  placeholderAgentFloor,
  withAgentGoExtra
} from './agentRequirementsOverride'
import type {
  AgentOverrideState,
  InstallReport,
  OverrideDecision,
  OverridePins,
  OverrideRefusal,
  PlaceholderFloor,
  PrefetchReport
} from './agentRequirementsOverride'

const ENABLE_AGENT_ARG = '--enable-agent'

const AGENT_REQUIREMENTS = 'agent_requirements.txt'

const CORE_REQUIREMENTS = 'requirements.txt'

let attempts = 0

function attemptTag(): string {
  return `${process.pid}-${++attempts}`
}

const FORCE_STOP_TIMEOUT_MS = 5_000

const KILL_GRACE_MS = 10_000

function runBounded(cmd: string, args: string[]): Promise<void> {
  return new Promise((resolve) => {
    execFile(cmd, args, { timeout: FORCE_STOP_TIMEOUT_MS, windowsHide: true }, () => resolve())
  })
}

async function forceStopAgentInstall(
  proc: ChildProcess | null,
  installPath: string,
  tempName: string
): Promise<void> {
  await hardStop(proc)
  try {
    await fs.promises.unlink(path.join(installPath, tempName))
  } catch {}
}

async function hardStop(proc: ChildProcess | null): Promise<void> {
  const pid = proc?.pid
  if (!pid) return
  if (process.platform === 'win32') await runBounded('taskkill', ['/F', '/T', '/PID', String(pid)])
  else killGroup(pid)
}

function settledWithin(promise: Promise<unknown>, ms: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<false>((resolve) => (timer = setTimeout(() => resolve(false), ms)))
  return Promise.race([promise.then(() => true), late]).finally(() => clearTimeout(timer))
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL')
  } catch {
    try {
      process.kill(pid, 'SIGKILL')
    } catch {}
  }
}

const UV_RECORD_PREFIX = '.agent-uv-'
const runningOwnUv = new Set<number>()

function recordUv(proc: ChildProcess, installPath: string): void {
  const pid = proc.pid
  if (process.platform === 'win32' || !pid) return
  const record = path.join(installPath, `${UV_RECORD_PREFIX}${pid}.json`)
  runningOwnUv.add(pid)
  try {
    fs.writeFileSync(record, JSON.stringify({ pid, startedAt: Date.now() }))
  } catch {}
  proc.once('close', () => {
    runningOwnUv.delete(pid)
    fs.promises.rm(record, { force: true }).catch(() => {})
  })
}

const RECORD_MAX_AGE_MS = 60 * 60_000
const PS_TIMEOUT_MS = 2_000

function recordedUvIdentity(
  pid: number,
  startedAt: number
): Promise<'match' | 'other' | 'unknown'> {
  return new Promise((resolve) => {
    const options = { timeout: PS_TIMEOUT_MS, env: { ...process.env, LC_ALL: 'C' } }
    execFile('ps', ['-p', String(pid), '-o', 'lstart=,comm='], options, (err, stdout) => {
      const output = String(stdout)
      if (err) return resolve(err.code === 1 && !output.trim() ? 'other' : 'unknown')
      const match = /^\s*(\S+ \S+ +\d+ [\d:]+ \d+) +(.+?)\s*$/.exec(output)
      const started = match ? Date.parse(match[1]!) : NaN
      if (Number.isNaN(started)) return resolve('unknown')
      const same = path.basename(match![2]!) === 'uv' && Math.abs(started - startedAt) < 5_000
      resolve(same ? 'match' : 'other')
    })
  })
}

async function goneWithin(pid: number, ms: number): Promise<boolean> {
  for (const until = Date.now() + ms; Date.now() < until;) {
    try {
      process.kill(pid, 0)
    } catch (err) {
      return (err as NodeJS.ErrnoException).code === 'ESRCH'
    }
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  return false
}

export async function reapOrphanedAgentUv(installPath: string): Promise<void> {
  if (process.platform === 'win32') return
  const names = await fs.promises.readdir(installPath).catch((): string[] => [])
  const reaped = await Promise.all(
    names
      .filter((entry) => entry.startsWith(UV_RECORD_PREFIX))
      .map((name) => reapRecord(path.join(installPath, name)))
  )
  const killed = reaped.filter(Boolean).length
  if (killed === 0) return
  try {
    telemetry.emit(EVENTS.AGENT_REQUIREMENTS.ORPHAN_REAPED, { killed })
  } catch {}
}

async function reapRecord(record: string): Promise<boolean> {
  let keep = false
  let killed = false
  try {
    const { pid, startedAt } = JSON.parse(await fs.promises.readFile(record, 'utf-8'))
    const valid = Number.isInteger(pid) && pid > 1 && Number.isFinite(startedAt)
    if (valid && runningOwnUv.has(pid)) return false
    const fresh = valid && Date.now() - startedAt < RECORD_MAX_AGE_MS
    const identity = fresh ? await recordedUvIdentity(pid, startedAt) : 'other'
    keep = identity === 'unknown'
    if (identity === 'match') {
      killGroup(pid)
      keep = !(await goneWithin(pid, FORCE_STOP_TIMEOUT_MS))
      killed = !keep
    }
  } catch {}
  if (!keep) await fs.promises.rm(record, { force: true }).catch(() => {})
  return killed
}

type InstallOutcome =
  | { kind: 'settled'; result: UvPipResult }
  | { kind: 'failed'; error: unknown }
  | { kind: 'abandoned' }

export interface BoundedResult {
  ok: boolean
  report: InstallReport
  output: string
}

export function uvErrorTail(output: string, installPath: string): string | null {
  let text = uvErrorSection(output)
  if (text === null) return null
  for (const [local, label] of [
    [installPath, '<install>'],
    [os.homedir(), '~']
  ] as const) {
    if (!local) continue
    text = text.split(local).join(label).split(local.replace(/\\/g, '/')).join(label)
  }
  return text.replace(/\bhttps?:\/\/\S+/g, '<url>').slice(0, 500)
}

export interface AgentRequirementsInstall {
  reqPath: string
  uvPath: string
  pythonPath: string
  installPath: string
  label?: string
}

export function planAgentRequirementsInstall(
  installation: InstallationRecord,
  args: readonly string[]
): AgentRequirementsInstall | null {
  if (!args.includes(ENABLE_AGENT_ARG)) return null
  if (typeof installation.installPath !== 'string') return null
  const reqPath = path.join(installation.installPath, 'ComfyUI', AGENT_REQUIREMENTS)
  if (!fs.existsSync(reqPath)) return null
  const uvPath = getActiveUvPath(installation)
  const pythonPath = getActivePythonPath(installation)
  if (!pythonPath || !fs.existsSync(uvPath)) return null
  return { reqPath, uvPath, pythonPath, installPath: installation.installPath }
}

async function runBoundedInstall(
  plan: AgentRequirementsInstall,
  reqPath: string,
  tempName: string,
  timeoutMs: number,
  sendOutput: (text: string) => void,
  signal?: AbortSignal,
  { extraArgs, env, subcommand }: RunOptions = {}
): Promise<BoundedResult> {
  const startedAt = Date.now()
  const result = (
    outcome: InstallReport['outcome'],
    exitCode: number | null,
    output = ''
  ): BoundedResult => ({
    ok: outcome === 'exited' && exitCode === 0,
    output,
    report: {
      outcome,
      exitCode,
      elapsedMs: Date.now() - startedAt,
      budgetMs: timeoutMs,
      errorTail: exitCode === 0 ? null : uvErrorTail(output, plan.installPath)
    }
  })
  const label = plan.label ?? 'agent requirements'
  const uvAbort = new AbortController()
  const onLaunchAbort = (): void => uvAbort.abort()
  let timedOut = false
  let graceTimer: ReturnType<typeof setTimeout> | undefined
  let abandon = (): void => {}
  const abandoned = new Promise<InstallOutcome>((resolve) => {
    abandon = () => resolve({ kind: 'abandoned' })
  })
  uvAbort.signal.addEventListener(
    'abort',
    () => {
      graceTimer = setTimeout(abandon, KILL_GRACE_MS)
    },
    { once: true }
  )
  if (signal?.aborted) uvAbort.abort()
  else signal?.addEventListener('abort', onLaunchAbort, { once: true })
  const deadline = setTimeout(() => {
    timedOut = true
    uvAbort.abort()
  }, timeoutMs)

  let uvProc: ChildProcess | null = null
  const install: Promise<InstallOutcome> = installFilteredRequirementsDetailed(
    reqPath,
    plan.uvPath,
    plan.pythonPath,
    plan.installPath,
    tempName,
    sendOutput,
    uvAbort.signal,
    settings.getMirrorConfig(),
    [...(extraArgs ?? []), ...findLinksArgs(plan.installPath)],
    (proc) => {
      uvProc = proc
      recordUv(proc, plan.installPath)
    },
    env,
    subcommand
  ).then(
    (result) => ({ kind: 'settled', result }),
    (error: unknown) => ({ kind: 'failed', error })
  )

  try {
    const outcome = await Promise.race([install, abandoned])
    if (outcome.kind === 'abandoned')
      await forceStopAgentInstall(uvProc, plan.installPath, tempName)
    if (signal?.aborted) return result('cancelled', null)
    if (outcome.kind === 'abandoned') {
      sendOutput(
        `\n⚠ ${label} install exceeded ${Math.round(timeoutMs / 1000)}s and uv did not stop; hard-stopped it and continuing without it\n`
      )
    } else if (outcome.kind === 'failed') {
      sendOutput(
        `⚠ ${plan.label ?? AGENT_REQUIREMENTS} failed: ${(outcome.error as Error).message}\n`
      )
    } else if (outcome.result.code !== 0) {
      sendOutput(
        timedOut
          ? `\n⚠ ${label} install exceeded ${Math.round(timeoutMs / 1000)}s; continuing without it\n`
          : `\n⚠ ${label} install exited with code ${outcome.result.code}\n`
      )
    }
    if (outcome.kind === 'abandoned') return result('abandoned', null)
    if (outcome.kind === 'failed') {
      return result('spawn_error', null, `error: ${(outcome.error as Error).message}`)
    }
    const { code, output } = outcome.result
    return result(timedOut && code !== 0 ? 'timed_out' : 'exited', code, output)
  } finally {
    clearTimeout(deadline)
    if (graceTimer !== undefined) clearTimeout(graceTimer)
    signal?.removeEventListener('abort', onLaunchAbort)
  }
}

interface RunOptions {
  extraArgs?: string[]
  env?: Record<string, string>
  subcommand?: 'install' | 'compile'
}

const ONLINE_BUDGET_MS = 20_000

const OFFLINE_TIMEOUT_MS = 120_000

const CACHE_CHECK_TIMEOUT_MS = 30_000

const SERIAL_DOWNLOADS = { UV_CONCURRENT_DOWNLOADS: '1' }

const OFFLINE = '--offline'

export interface PrefetchStep {
  text: string
  constraints?: string
}

export interface PrefetchRequest {
  plan: AgentRequirementsInstall
  steps: PrefetchStep[]
  signature: string
  eager?: boolean
}

interface CachedResult extends BoundedResult {
  online: boolean
}

type CachedRun = (
  reqPath: string,
  tempName: string,
  constraints?: { name: string; text: string },
  network?: boolean
) => Promise<CachedResult>

const NO_SOLUTION = /No solution found when resolving/
const DOWNLOAD_FAILED =
  /Failed to (?:download|fetch)|error sending request|Request failed|\btimed out\b|\b(?:re|dis)?connect(?:s|ed|ing|ion|ions)?\b|dns error|certificate|HTTP status/i

function uvErrorSection(output: string): string | null {
  const lines = stripAnsi(output).split(/\r?\n/)
  const start = lines.findIndex((line) => /^error:|^\s*×/.test(line))
  return start === -1 ? null : lines.slice(start).join('\n').trim()
}

function cannotDownload(result: CachedResult): 'no_solution' | 'other' | false {
  if (!result.online || result.report.outcome !== 'exited') return false
  if (NO_SOLUTION.test(stripAnsi(result.output))) return 'no_solution'
  const error = uvErrorSection(result.output)
  return error !== null && !DOWNLOAD_FAILED.test(error) ? 'other' : false
}

const CACHE_PURGE_TIMEOUT_MS = 30_000

const INVALID_WHEEL = /The wheel is invalid/

const WHEEL_FILE = /(?:^|[\s`'"(/\\])([A-Za-z0-9][A-Za-z0-9._]*)-\d[^-\s]*-[^\s:()]+\.whl\b/

export function invalidCachedWheel(output: string): string | null {
  const lines = stripAnsi(output).split(/\r?\n/)
  const at = lines.findIndex((line) => INVALID_WHEEL.test(line))
  if (at === -1) return null
  for (let i = at; i >= 0; i--) {
    const name = lines[i]!.match(WHEEL_FILE)?.[1]
    if (name === undefined) continue
    const pkg = normalizePackageName(name)
    return VALID_PIP_NAME.test(pkg) ? pkg : null
  }
  return null
}

async function purgeCachedPackage(
  plan: AgentRequirementsInstall,
  pkg: string,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  sendOutput(`\nuv's cached copy of ${pkg} is damaged; removing it so it downloads again\n`)
  const deadline = AbortSignal.timeout(CACHE_PURGE_TIMEOUT_MS)
  const cleaned = await runUvPipDetailed(
    plan.uvPath,
    ['cache', 'clean', pkg],
    plan.installPath,
    () => {},
    signal ? AbortSignal.any([signal, deadline]) : deadline
  ).then(
    ({ code }) => code === 0,
    () => false
  )
  telemetry.emit(EVENTS.AGENT_REQUIREMENTS.CACHE_PURGED, { package: pkg, cleaned })
  return cleaned && !signal?.aborted
}

const ENV_REPAIR_TIMEOUT_MS = 60_000

const MAX_ENV_REPAIRS = 8

const BROKEN_INSTALLED =
  /Failed to read metadata (?:from installed package `|for: )([A-Za-z0-9][A-Za-z0-9._-]*)==([A-Za-z0-9][A-Za-z0-9.+!_-]*)/

const INSTALLED_RECORD = /site-packages[\\/][^\s`'"]+\.dist-info[\\/]/

export function brokenInstalledPackage(output: string): { name: string; version: string } | null {
  const error = uvErrorSection(output)
  if (error === null || !INSTALLED_RECORD.test(error)) return null
  const match = error.match(BROKEN_INSTALLED)
  if (!match) return null
  const name = normalizePackageName(match[1]!)
  if (!VALID_PIP_NAME.test(name) || PYTORCH_RE.test(name)) return null
  return { name, version: match[2]! }
}

async function reinstallBrokenPackage(
  plan: AgentRequirementsInstall,
  pkg: { name: string; version: string },
  onlineBudgetMs: number,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<{ ok: boolean; online: boolean; onlineMs: number }> {
  sendOutput(
    `\n${pkg.name} ${pkg.version} in ComfyUI's Python environment is missing its install record; reinstalling that version\n`
  )
  const tag = attemptTag()
  const reqPath = path.join(plan.installPath, `.launch-agent-repair-${tag}-src.txt`)
  const reinstall = (extraArgs: string[], timeoutMs: number): Promise<BoundedResult> =>
    runBoundedInstall(
      { ...plan, label: `${pkg.name} repair` },
      reqPath,
      `.launch-agent-repair-${tag}.txt`,
      timeoutMs,
      () => {},
      signal,
      { extraArgs: [...extraArgs, '--no-deps', '--reinstall-package', pkg.name] }
    )
  let ok = false
  let online = false
  let onlineMs = 0
  try {
    await fs.promises.writeFile(reqPath, `${pkg.name}==${pkg.version}\n`, 'utf-8')
    ok = (await reinstall([OFFLINE], ENV_REPAIR_TIMEOUT_MS)).ok
    if (!ok && onlineBudgetMs > 0 && !signal?.aborted) {
      online = true
      const onlineStartedAt = Date.now()
      ok = (await reinstall([], Math.min(onlineBudgetMs, ENV_REPAIR_TIMEOUT_MS))).ok
      onlineMs = Date.now() - onlineStartedAt
    }
  } catch (err) {
    console.warn(`agent requirements: could not reinstall ${pkg.name}:`, err)
  } finally {
    void fs.promises.unlink(reqPath).catch(() => {})
  }
  telemetry.emit(EVENTS.AGENT_REQUIREMENTS.ENV_REPAIRED, {
    package: pkg.name,
    repaired: ok,
    online
  })
  return { ok, online, onlineMs }
}

export type Deferral = 'agent' | 'update'

export async function installAgentRequirements(
  plan: AgentRequirementsInstall,
  sendOutput: (text: string) => void,
  signal?: AbortSignal,
  override?: unknown,
  overrideState: AgentOverrideState | null = null,
  onDeferred?: (request: PrefetchRequest, deferral: Deferral) => void,
  onCoreFailed?: (report: InstallReport) => void,
  onCacheRescued?: (step: 'core' | 'override') => void
): Promise<OverrideDecision | undefined> {
  sendOutput('\nInstalling agent requirements…\n')
  let onlineLeft = ONLINE_BUDGET_MS
  let purged = false
  const purgeOnce = async (output: string): Promise<boolean> => {
    if (purged || signal?.aborted) return false
    const pkg = invalidCachedWheel(output)
    if (pkg === null) return false
    purged = true
    return purgeCachedPackage(plan, pkg, sendOutput, signal)
  }
  const repairTried = new Set<string>()
  const repairOnce = async (output: string, network: boolean): Promise<boolean> => {
    if (signal?.aborted || repairTried.size >= MAX_ENV_REPAIRS) return false
    const pkg = brokenInstalledPackage(output)
    if (pkg === null || repairTried.has(pkg.name)) return false
    repairTried.add(pkg.name)
    const repaired = await reinstallBrokenPackage(
      plan,
      pkg,
      network ? onlineLeft : 0,
      sendOutput,
      signal
    )
    onlineLeft -= repaired.onlineMs
    return repaired.ok && !signal?.aborted
  }
  const run: CachedRun = async (reqPath, tempName, constraints, network = true) => {
    const withGo = reqPath === plan.reqPath ? await writeCoreWithAgentGo(plan, tempName) : null
    try {
      return await runSource(withGo ?? reqPath, reqPath, tempName, constraints, network)
    } finally {
      if (withGo) await fs.promises.unlink(withGo).catch(() => {})
    }
  }
  const runSource = async (
    source: string,
    reqPath: string,
    tempName: string,
    constraints: { name: string; text: string } | undefined,
    network: boolean
  ): Promise<CachedResult> => {
    const extraArgs = constraints ? ['--constraint', constraints.name] : []
    const cacheHoldsAll = (): Promise<BoundedResult> =>
      checkCache(plan, source, tempName, CACHE_CHECK_TIMEOUT_MS, () => {}, signal, extraArgs)
    const fromCache = (output = sendOutput): Promise<BoundedResult> =>
      runBoundedInstall(plan, source, tempName, OFFLINE_TIMEOUT_MS, output, signal, {
        extraArgs: [OFFLINE, ...extraArgs]
      })
    const fromCacheQuietly = async (): Promise<BoundedResult> => {
      const checked = await cacheHoldsAll()
      return checked.ok ? fromCache(() => {}) : checked
    }
    const first = await fromCacheQuietly()
    let cached = !first.ok && (await purgeOnce(first.output)) ? await fromCacheQuietly() : first
    while (!cached.ok && (await repairOnce(cached.output, network))) {
      cached = await fromCacheQuietly()
    }
    if (cached.ok || signal?.aborted || !network || onlineLeft <= 0) {
      return { ...cached, online: false }
    }
    const startedAt = Date.now()
    const fetched = await fetchForLaunch(
      plan,
      source,
      constraints?.text,
      onlineLeft,
      sendOutput,
      signal
    )
    onlineLeft -= Date.now() - startedAt
    if (fetched.kind === 'failed') {
      const late =
        fetched.stage === 'fetch' && fetched.run.report.outcome === 'timed_out' && !signal?.aborted
      const retried = late && (await cacheHoldsAll()).ok ? await fromCache() : null
      if (retried?.ok) onCacheRescued?.(reqPath === plan.reqPath ? 'core' : 'override')
      return retried?.ok ? { ...retried, online: true } : { ...fetched.run, online: true }
    }
    if (fetched.kind !== 'fetched') {
      const cacheMiss = NO_SOLUTION.test(stripAnsi(cached.output))
      return { ...cached, online: !cacheMiss }
    }
    return { ...(await fromCache()), online: true }
  }
  let overrideStep: PrefetchStep | undefined
  let signature = 'core'
  const prepare = (text: string, constraints: string, pins: OverridePins): void => {
    overrideStep = { text, constraints }
    signature = overrideSignature(pins)
  }
  let deferred = false
  let kept: string | null = null
  let floor: PlaceholderFloor | null = null
  let floorQueued = false
  const defer = async (coreMissing: boolean): Promise<void> => {
    if (deferred || !onDeferred) return
    deferred = true
    const coreText = coreMissing
      ? await fs.promises.readFile(plan.reqPath, 'utf-8').catch(() => null)
      : null
    if (signal?.aborted || (coreMissing && coreText === null)) return
    const steps = [
      ...(coreText === null
        ? []
        : [
            floor && floorQueued && floor.coreText === coreText
              ? { text: withAgentGoExtra(coreText), constraints: floor.agentFloor }
              : { text: withAgentGoExtra(coreText) }
          ]),
      ...(overrideStep ? [overrideStep] : [])
    ]
    const placeholder = corePinsPlaceholderAgent(
      coreText ?? (await fs.promises.readFile(plan.reqPath, 'utf-8').catch(() => ''))
    )
    const deferral: Deferral = coreMissing || (placeholder && !kept) ? 'agent' : 'update'
    sendOutput(
      deferral === 'agent'
        ? 'Downloading the agent in the background; it starts on the next launch\n'
        : "Downloading the agent's newer version in the background; it applies on the next launch\n"
    )
    onDeferred({ plan, steps, signature }, deferral)
  }
  const decision = await tryOverride(
    plan,
    override,
    overrideState,
    run,
    sendOutput,
    signal,
    prepare
  )
  if (signal?.aborted || decision?.decision === 'applied') return decision
  if (decision && !(decision.decision === 'refused' && decision.reason === 'core_first')) {
    kept = await installedWorkingAgent(plan, overrideState, signal)
    if (signal?.aborted) return decision
  }
  if (decision?.decision === 'deferred') await defer(false)
  if (kept !== null && decision) {
    sendOutput(
      `Keeping the installed agent ${kept} instead: ComfyUI's agent requirements pin only a placeholder\n`
    )
    return { ...decision, kept }
  }
  if (decision === undefined) {
    floor = await installedPlaceholderFloor(plan, signal)
    if (signal?.aborted) return decision
  }
  const ran = await runCore(plan, run, floor, sendOutput, signal)
  const core = ran.result
  floorQueued = ran.floor === 'deferred'
  if (signal?.aborted) return decision
  if (core.ok && ran.floor === 'deferred') await defer(true)
  if (!core.ok) {
    if (cannotDownload(core)) onCoreFailed?.(core.report)
    else await defer(true)
    return decision
  }
  if (decision?.decision !== 'refused' || decision.reason !== 'core_first') return decision
  const retried = await tryOverride(plan, override, overrideState, run, sendOutput, signal, prepare)
  if (signal?.aborted) return retried
  if (retried?.decision === 'deferred') await defer(false)
  if (retried?.decision === 'deferred' || retried?.decision === 'reverted') {
    await run(plan.reqPath, `.launch-agent-reqs-${attemptTag()}.txt`, undefined, false)
  }
  return retried
}

async function writeCoreWithAgentGo(
  plan: AgentRequirementsInstall,
  tempName: string
): Promise<string | null> {
  try {
    const coreText = await fs.promises.readFile(plan.reqPath, 'utf-8')
    const withGo = withAgentGoExtra(coreText)
    if (withGo === coreText) return null
    const at = path.join(plan.installPath, tempName.replace(/\.txt$/, '') + '-core.txt')
    await fs.promises.writeFile(at, withGo, 'utf-8')
    return at
  } catch {
    return null
  }
}

async function installedPlaceholderFloor(
  plan: AgentRequirementsInstall,
  signal?: AbortSignal
): Promise<PlaceholderFloor | null> {
  const coreText = await fs.promises.readFile(plan.reqPath, 'utf-8').catch(() => null)
  if (coreText === null || !coreLeavesAgentUnpinned(coreText)) return null
  const listed = await listInstalled(plan, signal)
  return listed === null ? null : placeholderAgentFloor(coreText, listed)
}

type FloorOutcome = 'none' | 'applied' | 'deferred' | 'rejected'

async function runCore(
  plan: AgentRequirementsInstall,
  run: CachedRun,
  floor: PlaceholderFloor | null,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<{ result: CachedResult; floor: FloorOutcome }> {
  const tag = attemptTag()
  const tempName = `.launch-agent-reqs-${tag}.txt`
  const asListed = async (): Promise<CachedResult> => run(plan.reqPath, tempName)
  if (!floor) return { result: await asListed(), floor: 'none' }
  const name = `.launch-agent-reqs-floor-${tag}-constraints.txt`
  const at = path.join(plan.installPath, name)
  let floored: CachedResult
  try {
    await fs.promises.writeFile(at, floor.constraints, { encoding: 'utf-8', flag: 'wx' })
    sendOutput(
      `Replacing the ${floorKind(floor)} ${floor.placeholder} with a released agent: ComfyUI's agent requirements name the agent without a version\n`
    )
    floored = await run(plan.reqPath, tempName, { name, text: floor.constraints })
  } catch {
    if (signal?.aborted) return { result: cancelledRun(), floor: 'none' }
    return { result: await asListed(), floor: 'none' }
  } finally {
    void fs.promises.unlink(at).catch(() => {})
  }
  if (floored.ok) return { result: floored, floor: 'applied' }
  if (signal?.aborted) return { result: floored, floor: 'none' }
  sendOutput(
    `Couldn't install a released agent over ${floor.placeholder}; installing ComfyUI's agent requirements as listed\n`
  )
  return { result: await asListed(), floor: floorFailure(floored) }
}

function floorKind(floor: PlaceholderFloor): string {
  return floor.prerelease ? 'pre-release' : 'placeholder'
}

function floorFailure(floored: CachedResult): FloorOutcome {
  if (floored.report.outcome === 'spawn_error') return 'none'
  return cannotDownload(floored) ? 'rejected' : 'deferred'
}

function cancelledRun(): CachedResult {
  return {
    ok: false,
    online: false,
    output: '',
    report: { outcome: 'cancelled', exitCode: null, elapsedMs: 0, budgetMs: 0, errorTail: null }
  }
}

export async function installedWorkingAgent(
  plan: AgentRequirementsInstall,
  state: AgentOverrideState | null,
  signal?: AbortSignal
): Promise<string | null> {
  const coreText = await fs.promises.readFile(plan.reqPath, 'utf-8').catch(() => null)
  if (coreText === null || !corePinsPlaceholderAgent(coreText)) return null
  const listed = await listInstalled(plan, signal)
  if (listed === null) return null
  try {
    return keepableAgent(coreText, listed, state)
  } catch {
    return null
  }
}

async function checkCache(
  plan: AgentRequirementsInstall,
  reqPath: string,
  tempName: string,
  timeoutMs: number,
  output: (text: string) => void,
  signal: AbortSignal | undefined,
  extraArgs: string[]
): Promise<BoundedResult> {
  const check = await runBoundedInstall(plan, reqPath, tempName, timeoutMs, output, signal, {
    extraArgs: [OFFLINE, '--dry-run', ...extraArgs]
  })
  if (!check.ok || !WOULD_DOWNLOAD.test(check.output)) return check
  const staged = stagedPins(plan.installPath)
  const planned = check.output
    .split(/\r?\n/)
    .flatMap((line) => line.match(DRY_RUN_ADDED)?.[1] ?? [])
  const remote = planned.filter((pin) => !isStagedPin(staged, pin))
  if (remote.length === planned.length) return { ...check, ok: false }
  if (remote.length === 0) return check
  const restName = `${tempName}-unstaged.txt`
  const restPath = path.join(plan.installPath, restName)
  await fs.promises.writeFile(restPath, remote.join('\n') + '\n', 'utf-8')
  try {
    const rest = await runBoundedInstall(
      plan,
      restPath,
      `${tempName}-unstaged-filtered.txt`,
      timeoutMs,
      () => {},
      signal,
      {
        extraArgs: [
          OFFLINE,
          '--dry-run',
          ...(extraArgs.includes('--no-deps') ? [] : ['--no-deps']),
          ...extraArgs
        ]
      }
    )
    return { ...check, ok: rest.ok && !WOULD_DOWNLOAD.test(rest.output) }
  } finally {
    await fs.promises.unlink(restPath).catch(() => {})
  }
}

async function tryOverride(
  plan: AgentRequirementsInstall,
  raw: unknown,
  state: AgentOverrideState | null,
  run: CachedRun,
  sendOutput: (text: string) => void,
  signal: AbortSignal | undefined,
  prepare: (text: string, constraints: string, pins: OverridePins) => void
): Promise<OverrideDecision | undefined> {
  const parsed = parseAgentRequirementsOverride(raw)
  if (parsed.kind === 'none') return undefined
  if (parsed.kind === 'refused') return refuse(sendOutput, parsed.reason)
  if (isRevertedFor(state, parsed.pins)) {
    const coreText = await fs.promises.readFile(plan.reqPath, 'utf-8').catch(() => '')
    return previouslyFailed(sendOutput, coreText, parsed.pins)
  }
  const ready = await prepareOverride(plan, parsed.pins, state, signal)
  if (ready.kind === 'refused') return refuse(sendOutput, ready.reason, ready.pins)
  if (ready.kind === 'reverted') return previouslyFailed(sendOutput, ready.coreText, ready.pins)
  const { coreText, text, constraints, listed, pins } = ready
  const frontendDropped = parsed.pins.has(FRONTEND_PACKAGE) && !pins.has(FRONTEND_PACKAGE)
  prepare(text, constraints, pins)
  const tag = attemptTag()
  const constraintsName = `.launch-agent-reqs-override-${tag}-constraints.txt`
  const overridePath = path.join(plan.installPath, `.launch-agent-reqs-override-${tag}-src.txt`)
  const constraintsPath = path.join(plan.installPath, constraintsName)
  try {
    if (!coreFileInstalled(coreText, listed)) return refuse(sendOutput, 'core_first', pins)
    if (frontendDropped) {
      sendOutput(
        `The override's ${FRONTEND_PACKAGE} is not newer than ComfyUI's; keeping ComfyUI's\n`
      )
    }
    await fs.promises.writeFile(overridePath, text, 'utf-8')
    await fs.promises.writeFile(constraintsPath, constraints, 'utf-8')
    sendOutput(`Applying agent version override ${overrideSignature(pins)}\n`)
    const installed = await run(overridePath, `.launch-agent-reqs-override-${tag}.txt`, {
      name: constraintsName,
      text: constraints
    })
    if (signal?.aborted) return { decision: 'reverted', reason: 'install_failed', pins }
    if (!installed.ok) {
      const cause = cannotDownload(installed)
      if (!cause) return deferOverride(sendOutput, pins, installed.report)
      return revertOnInstall(sendOutput, pins, installed.report, cause === 'no_solution')
    }
  } catch {
    return revertOnInstall(sendOutput, pins)
  } finally {
    void fs.promises.unlink(overridePath).catch(() => {})
    void fs.promises.unlink(constraintsPath).catch(() => {})
  }
  const behind = agentGoBehindAgent(pins, coreText, listed)
  if (behind)
    sendOutput(
      `⚠ comfy-agent-go ${behind.go} is older than ${behind.name} ${behind.agent}; the agent will run its bundled agent, not the Go one\n`
    )
  return { decision: 'applied', pins, ...(frontendDropped && { reason: 'frontend_not_newer' }) }
}

function previouslyFailed(
  sendOutput: (text: string) => void,
  coreText: string,
  pins: OverridePins
): OverrideDecision {
  const stuck = pinsOverBareLines(coreText, pins)
  sendOutput(
    `agent version override ${overrideSignature(pins)} failed before; ` +
      (stuck.size
        ? `ComfyUI's requirements don't pin ${[...stuck.keys()].join(', ')}, so they can't take ${overrideSignature(stuck)} back if it went in\n`
        : "using ComfyUI's versions\n")
  )
  return {
    decision: 'reverted',
    reason: 'previously_failed',
    pins,
    ...(stuck.size ? { staysInstalled: stuck } : {})
  }
}

const LIST_TIMEOUT_MS = 30_000

async function listInstalled(
  plan: AgentRequirementsInstall,
  signal: AbortSignal | undefined,
  untilExit = false
): Promise<string | null> {
  if (signal?.aborted) return null
  const stop = new AbortController()
  const onStop = (): void => stop.abort()
  const timer = setTimeout(onStop, LIST_TIMEOUT_MS)
  signal?.addEventListener('abort', onStop, { once: true })
  const stopped = new Promise<null>((resolve) =>
    stop.signal.addEventListener('abort', () => resolve(null), { once: true })
  )
  try {
    let proc: ChildProcess | null = null
    const listed = runUvPipDetailed(
      plan.uvPath,
      ['pip', 'list', '--format', 'json', '--python', plan.pythonPath],
      plan.installPath,
      () => {},
      stop.signal,
      (spawned) => (proc = spawned)
    ).then((result) => (result.code === 0 ? result.output : null))
    const first = await Promise.race([listed, stopped])
    if (!untilExit || !stop.signal.aborted) return first
    if (!(await settledWithin(listed, KILL_GRACE_MS))) {
      await hardStop(proc)
      await settledWithin(listed, FORCE_STOP_TIMEOUT_MS)
    }
    return null
  } finally {
    clearTimeout(timer)
    signal?.removeEventListener('abort', onStop)
  }
}

function refuse(
  sendOutput: (text: string) => void,
  reason: OverrideRefusal,
  pins?: OverridePins
): OverrideDecision {
  sendOutput(`agent version override refused (${reason}); using ComfyUI's versions\n`)
  return { decision: 'refused', reason, ...(pins ? { pins } : {}) }
}

type PreparedOverride =
  | { kind: 'refused'; reason: OverrideRefusal; pins: OverridePins }
  | { kind: 'reverted'; coreText: string; pins: OverridePins }
  | {
      kind: 'ready'
      coreText: string
      text: string
      constraints: string
      listed: string
      pins: OverridePins
    }

async function prepareOverride(
  plan: AgentRequirementsInstall,
  pins: OverridePins,
  state: AgentOverrideState | null,
  signal: AbortSignal | undefined,
  untilExit = false
): Promise<PreparedOverride> {
  let coreText: string
  try {
    coreText = await fs.promises.readFile(plan.reqPath, 'utf-8')
  } catch {
    return { kind: 'refused', reason: 'check_failed', pins }
  }
  const mainText = await fs.promises
    .readFile(path.join(path.dirname(plan.reqPath), CORE_REQUIREMENTS), 'utf-8')
    .catch(() => '')
  const resolved = resolveOverride(coreText, pins, mainText)
  if (resolved.kind === 'refused') return { ...resolved, pins }
  if (isRevertedFor(state, resolved.pins))
    return { kind: 'reverted', coreText, pins: resolved.pins }
  const listed = await listInstalled(plan, signal, untilExit)
  const constraints = listed === null ? null : installedConstraints(listed, resolved.pins, coreText)
  if (listed === null || constraints === null) {
    return { kind: 'refused', reason: 'check_failed', pins: resolved.pins }
  }
  return { ...resolved, kind: 'ready', coreText, constraints, listed }
}

export async function prepareAgentPrefetch(
  plan: AgentRequirementsInstall,
  raw: unknown,
  state: AgentOverrideState | null
): Promise<PrefetchRequest | null> {
  const key = plan.installPath
  if (quit.signal.aborted || held.has(key)) return null
  const stop = new AbortController()
  const onQuit = (): void => stop.abort()
  quit.signal.addEventListener('abort', onQuit, { once: true })
  const done = preparePrefetch(plan, raw, state, stop.signal)
  preparing.set(key, { stop, done })
  try {
    const request = await done
    return stop.signal.aborted ? null : request
  } finally {
    quit.signal.removeEventListener('abort', onQuit)
    preparing.delete(key)
  }
}

async function preparePrefetch(
  plan: AgentRequirementsInstall,
  raw: unknown,
  state: AgentOverrideState | null,
  signal: AbortSignal
): Promise<PrefetchRequest | null> {
  try {
    const parsed = parseAgentRequirementsOverride(raw)
    if (parsed.kind === 'pins' && !isRevertedFor(state, parsed.pins)) {
      const ready = await prepareOverride(plan, parsed.pins, state, signal, true)
      if (ready.kind === 'ready') {
        const { coreText, text, constraints, listed } = ready
        const core = coreFileInstalled(coreText, listed)
          ? []
          : [{ text: withAgentGoExtra(coreText) }]
        return {
          plan,
          steps: [...core, { text, constraints }],
          signature: overrideSignature(ready.pins),
          eager: true
        }
      }
    }
    const text = await fs.promises.readFile(plan.reqPath, 'utf-8')
    return { plan, steps: [{ text: withAgentGoExtra(text) }], signature: 'core', eager: true }
  } catch {
    return null
  }
}

function deferOverride(
  sendOutput: (text: string) => void,
  pins: OverridePins,
  install: InstallReport
): OverrideDecision {
  sendOutput(
    `agent version override ${overrideSignature(pins)} is not downloaded yet; using ComfyUI's versions\n`
  )
  return { decision: 'deferred', reason: 'not_cached', pins, install }
}

function revertOnInstall(
  sendOutput: (text: string) => void,
  pins: OverridePins,
  install?: InstallReport,
  noSolution = false
): OverrideDecision {
  sendOutput(
    `agent version override ${overrideSignature(pins)} ${noSolution ? 'found no solution' : 'did not install'}; using ComfyUI's versions\n`
  )
  const reason = noSolution ? 'resolve_failed' : 'install_failed'
  return { decision: 'reverted', reason, pins, ...(install ? { install } : {}) }
}

const FRONTEND_RESTORE_TIMEOUT_MS = 60_000

const FRONTEND_BACKUP_PREFIX = '.launch-frontend-backup-'
const FRONTEND_MODULE = FRONTEND_PACKAGE.replace(/-/g, '_')
const isFrontendDistInfo = (entry: string): boolean =>
  entry.startsWith(`${FRONTEND_MODULE}-`) && entry.endsWith('.dist-info')
const restoringInstalls = new Map<string, Promise<boolean>>()

export function restoreCoreFrontend(
  installation: InstallationRecord,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  const running = restoringInstalls.get(installation.installPath)
  if (running) {
    sendOutput(`\nWaiting for another launch to finish putting ${FRONTEND_PACKAGE} back…\n`)
    return running
  }
  const restore = restoreFrontendOnce(installation, sendOutput, signal).finally(() =>
    restoringInstalls.delete(installation.installPath)
  )
  restoringInstalls.set(installation.installPath, restore)
  return restore
}

async function restoreFrontendOnce(
  installation: InstallationRecord,
  sendOutput: (text: string) => void,
  signal?: AbortSignal
): Promise<boolean> {
  const uvPath = getActiveUvPath(installation)
  const pythonPath = getActivePythonPath(installation)
  if (!pythonPath || !fs.existsSync(uvPath)) return true
  const comfyDir = path.join(installation.installPath, 'ComfyUI')
  const mainText = await fs.promises
    .readFile(path.join(comfyDir, CORE_REQUIREMENTS), 'utf-8')
    .catch(() => '')
  const version = coreFrontendVersion(mainText)
  if (version === null) return true
  const tag = attemptTag()
  const reqPath = path.join(installation.installPath, `.launch-frontend-restore-${tag}-src.txt`)
  const backupDir = path.join(installation.installPath, `${FRONTEND_BACKUP_PREFIX}${tag}`)
  try {
    await removeScratch(installation.installPath, (name) => name.startsWith(FRONTEND_BACKUP_PREFIX))
    const savedFrom = await backUpFrontend(pythonPath, backupDir)
    await fs.promises.writeFile(reqPath, `${FRONTEND_PACKAGE}==${version}\n`, 'utf-8')
    sendOutput(`\nPutting ComfyUI's ${FRONTEND_PACKAGE}==${version} back…\n`)
    const restored = await runBoundedInstall(
      {
        reqPath,
        uvPath,
        pythonPath,
        installPath: installation.installPath,
        label: 'frontend restore'
      },
      reqPath,
      `.launch-frontend-restore-${tag}.txt`,
      FRONTEND_RESTORE_TIMEOUT_MS,
      sendOutput,
      signal,
      { extraArgs: ['--no-deps'] }
    )
    if (!restored.ok && savedFrom !== null) {
      sendOutput(`Putting back any ${FRONTEND_PACKAGE} files the failed restore removed\n`)
      await putBackMissingFiles(backupDir, savedFrom)
    }
    return restored.ok
  } catch (err) {
    console.warn('frontend restore: kept the installed frontend:', err)
    return false
  } finally {
    void fs.promises.unlink(reqPath).catch(() => {})
    void fs.promises.rm(backupDir, { recursive: true, force: true }).catch(() => {})
  }
}

async function backUpFrontend(pythonPath: string, backupDir: string): Promise<string | null> {
  const sitePackages = findSitePackages(path.dirname(path.dirname(pythonPath)))
  if (sitePackages === null) return null
  const listed = await fs.promises.readdir(sitePackages).catch((err: NodeJS.ErrnoException) => {
    if (err.code === 'ENOENT') return []
    throw err
  })
  const entries = listed.filter((entry) => entry === FRONTEND_MODULE || isFrontendDistInfo(entry))
  if (entries.length === 0) return null
  for (const entry of entries) {
    await fs.promises.cp(path.join(sitePackages, entry), path.join(backupDir, entry), {
      recursive: true
    })
  }
  return sitePackages
}

async function putBackMissingFiles(backupDir: string, sitePackages: string): Promise<void> {
  for (const entry of await fs.promises.readdir(backupDir)) {
    await fs.promises
      .cp(path.join(backupDir, entry), path.join(sitePackages, entry), {
        recursive: true,
        force: false
      })
      .catch((err: unknown) => console.warn(`frontend restore: could not put back ${entry}:`, err))
  }
}

const PREFETCH_TIMEOUT_MS = 30 * 60_000

const PREFETCH_PREFIX = '.agent-prefetch-'

interface RunningPrefetch {
  stop: AbortController
  done: Promise<void>
  signature: string
}

const prefetches = new Map<string, RunningPrefetch>()
const preparing = new Map<string, { stop: AbortController; done: Promise<unknown> }>()
const held = new Map<string, number>()
let quit = new AbortController()

export function prefetchAgentRequirements(
  request: PrefetchRequest,
  onDone: (report: PrefetchReport | null) => void
): boolean {
  const key = request.plan.installPath
  if (quit.signal.aborted || held.has(key)) return false
  const running = prefetches.get(key)
  if (running) {
    if (running.signature !== request.signature) onDone(null)
    return false
  }
  const entry: RunningPrefetch = {
    stop: new AbortController(),
    done: Promise.resolve(),
    signature: request.signature
  }
  entry.done = runPrefetch(request, entry.stop.signal)
    .then(onDone, () => onDone(null))
    .finally(() => prefetches.delete(key))
  prefetches.set(key, entry)
  return true
}

export function stopAgentPrefetches(): void {
  quit.abort()
  for (const { stop } of prefetches.values()) stop.abort()
}

export function agentPrefetchesStopped(): boolean {
  return quit.signal.aborted
}

export async function holdAgentPrefetch(installPath: string): Promise<() => void> {
  held.set(installPath, (held.get(installPath) ?? 0) + 1)
  const preparation = preparing.get(installPath)
  preparation?.stop.abort()
  const running = prefetches.get(installPath)
  running?.stop.abort()
  await Promise.all([preparation?.done, running?.done])
  await reapOrphanedAgentUv(installPath)
  let released = false
  return () => {
    if (released) return
    released = true
    const count = (held.get(installPath) ?? 1) - 1
    if (count > 0) held.set(installPath, count)
    else held.delete(installPath)
  }
}

const UV_DOWNLOADING_LINE = /^\s*Downloading\s/
const UV_DOWNLOADED_LINE = /^\s*Downloaded\s/
const UV_DOWNLOADING_SIZE = /^\s*Downloading\s+\S+\s+\(([\d.]+)\s*(B|KiB|MiB|GiB)\)/
const BYTES_PER_UNIT: Record<string, number> = { B: 1, KiB: 1024, MiB: 1024 ** 2, GiB: 1024 ** 3 }
const DRY_RUN_ADDED = /^ \+ (\S+==\S+)$/
const COMPILED_PIN = /^([A-Za-z0-9][\w.-]*)==(\S+)$/
const WOULD_DOWNLOAD = /^Would download /m

function downloadingBytes(output: string): number {
  let bytes = 0
  for (const line of output.split(/\r?\n/)) {
    const match = line.match(UV_DOWNLOADING_SIZE)
    if (match) bytes += Number(match[1]) * BYTES_PER_UNIT[match[2]!]!
  }
  return Math.round(bytes)
}

async function runPrefetch(
  request: PrefetchRequest,
  signal: AbortSignal
): Promise<PrefetchReport | null> {
  const { plan } = request
  const startedAt = Date.now()
  let uvVersion: string | null = null
  let wheelsStaged = 0
  let wheelsNotStaged = 0
  const fetches: BoundedResult[] = []
  const lines = (pattern: RegExp): number =>
    fetches.flatMap((run) => run.output.split(/\r?\n/)).filter((line) => pattern.test(line)).length
  const done = (outcome: PrefetchReport['outcome'], run?: BoundedResult): PrefetchReport => ({
    outcome,
    exitCode: run?.report.exitCode ?? null,
    elapsedMs: Date.now() - startedAt,
    downloadsStarted: lines(UV_DOWNLOADING_LINE),
    downloadsFinished: lines(UV_DOWNLOADED_LINE),
    downloadedBytes: fetches.reduce((sum, run) => sum + downloadingBytes(run.output), 0),
    fetchMs: fetches.reduce((sum, run) => sum + run.report.elapsedMs, 0),
    errorTail: run?.report.errorTail ?? null,
    uvVersion,
    wheelsStaged,
    wheelsNotStaged
  })
  try {
    uvVersion = await readUvVersion(plan, signal)
    await removePrefetchFiles(plan.installPath)
    let cachedSteps = 0
    let declined = false
    let pinned = 0
    for (const [index, step] of request.steps.entries()) {
      const left = (): number => Math.max(0, PREFETCH_TIMEOUT_MS - (Date.now() - startedAt))
      const fetched = await fetchStep(plan, step, `${PREFETCH_PREFIX}${attemptTag()}-${index}`, {
        eager: request.eager === true,
        signal,
        left,
        mode: 'prefetch',
        onPins: (count) => {
          pinned += count
        },
        onStaged: ({ staged, failed }) => {
          wheelsStaged += staged.length
          wheelsNotStaged += failed.length
        }
      })
      if (fetched.kind === 'unlisted') return done(signal.aborted ? 'cancelled' : 'list_failed')
      if (fetched.kind === 'cached') cachedSteps++
      if (fetched.kind === 'declined') declined = true
      if (fetched.kind === 'fetched') fetches.push(fetched.run)
      if (fetched.kind === 'failed') {
        if (fetched.stage === 'fetch') fetches.push(fetched.run)
        const { outcome } = fetched.run.report
        const exited = FAILED_OUTCOME[fetched.stage]
        return done(outcome === 'exited' ? exited : outcome, fetched.run)
      }
    }
    if (pinned === 0) await clearWheelhouse(plan.installPath)
    if (cachedSteps === request.steps.length) return null
    const nothing = declined ? 'not_served' : 'nothing_missing'
    return done(fetches.length ? 'completed' : nothing, fetches.at(-1))
  } catch {
    return done('spawn_error')
  } finally {
    await removePrefetchFiles(plan.installPath)
  }
}

interface Resolved {
  run: BoundedResult
  pins: string[]
  notServed?: boolean
}

const FAILED_OUTCOME = {
  resolve: 'resolve_failed',
  fetch: 'download_failed',
  unreachable: 'unreachable'
} as const

type StepResult =
  | { kind: 'cached' | 'nothing' | 'unlisted' | 'declined' }
  | { kind: 'fetched'; run: BoundedResult }
  | { kind: 'failed'; stage: keyof typeof FAILED_OUTCOME; run: BoundedResult }

async function fetchStep(
  plan: AgentRequirementsInstall,
  step: PrefetchStep,
  tag: string,
  {
    eager,
    signal,
    left,
    mode,
    output = () => {},
    onPins,
    onStaged
  }: {
    eager: boolean
    signal: AbortSignal
    left: () => number
    mode: 'launch' | 'prefetch'
    output?: (text: string) => void
    onPins?: (count: number) => void
    onStaged?: (result: StageResult) => void
  }
): Promise<StepResult> {
  const srcPath = path.join(plan.installPath, `${tag}-src.txt`)
  const pinsPath = path.join(plan.installPath, `${tag}-pins.txt`)
  const constraintsName = `${tag}-constraints.txt`
  await fs.promises.writeFile(srcPath, step.text, 'utf-8')
  const constraintArgs: string[] = []
  if (step.constraints !== undefined) {
    await fs.promises.writeFile(
      path.join(plan.installPath, constraintsName),
      mode === 'prefetch' ? step.constraints.replace(/^.*==\S*\+.*$\n?/gm, '') : step.constraints,
      'utf-8'
    )
    constraintArgs.push('--constraint', constraintsName)
  }
  const dryRun = async (): Promise<Resolved> => {
    const run = await runBoundedInstall(
      plan,
      srcPath,
      `${tag}-src-filtered.txt`,
      left(),
      output,
      signal,
      { extraArgs: ['--dry-run', ...constraintArgs] }
    )
    return {
      run,
      pins: run.output.split(/\r?\n/).flatMap((line) => line.match(DRY_RUN_ADDED)?.[1] ?? [])
    }
  }
  const compile = async (): Promise<Resolved | null> => {
    const parsed = parseInstalled((await listInstalled(plan, signal, true)) ?? '')
    if (parsed === null) return null
    const listed = parsed.filter((p) => VALID_PIP_NAME.test(p.name) && PIP_VERSION.test(p.version))
    const installed = new Map(listed.map((p) => [normalizePackageName(p.name), p.version]))
    const compiledName = `${tag}-compiled.txt`
    const compiledPath = path.join(plan.installPath, compiledName)
    const freeze = listed.map(({ name, version }) => `${name}==${version}\n`).join('')
    await fs.promises.writeFile(compiledPath, freeze, 'utf-8')
    const run = await runBoundedInstall(
      plan,
      srcPath,
      `${tag}-src-filtered.txt`,
      left(),
      output,
      signal,
      {
        extraArgs: ['-o', compiledName, '--no-header', '--no-annotate', ...constraintArgs],
        subcommand: 'compile'
      }
    )
    const compiled = run.ok ? await fs.promises.readFile(compiledPath, 'utf-8') : ''
    const pins = compiled.split(/\r?\n/).flatMap((line) => {
      const pin = line.trim().match(COMPILED_PIN)
      return pin && installed.get(pin[1]!) !== pin[2] ? [{ name: pin[1]!, line: pin[0] }] : []
    })
    const unserved = new Set<string>()
    for (const { name } of pins.filter(({ name }) => installed.has(name))) {
      const probePath = path.join(plan.installPath, `${tag}-installed.txt`)
      await fs.promises.writeFile(probePath, `${name}==${installed.get(name)}\n`, 'utf-8')
      const served = await runBoundedInstall(
        plan,
        probePath,
        `${tag}-installed-filtered.txt`,
        left(),
        output,
        signal,
        { extraArgs: ['--no-deps', '--no-header', '--no-annotate'], subcommand: 'compile' }
      )
      if (served.ok) continue
      if (!NO_SOLUTION.test(stripAnsi(served.output))) return { run: served, pins: [] }
      unserved.add(name)
    }
    const kept = pins.filter(({ name }) => !unserved.has(name)).map(({ line }) => line)
    if (unserved.size && kept.length === 0) return { run, pins: [], notServed: true }
    return { run, pins: kept }
  }
  const resolution = await (mode === 'launch' ? dryRun() : compile())
  if (resolution === null) return { kind: 'unlisted' }
  const { run: resolved, pins, notServed } = resolution
  if (notServed) return { kind: 'declined' }
  if (!resolved.ok) {
    const error = uvErrorSection(resolved.output) ?? ''
    const unreachable = eager && !NO_SOLUTION.test(error) && DOWNLOAD_FAILED.test(error)
    return { kind: 'failed', stage: unreachable ? 'unreachable' : 'resolve', run: resolved }
  }
  onPins?.(pins.length)
  if (pins.length === 0) return { kind: eager ? 'cached' : 'nothing' }
  await fs.promises.writeFile(pinsPath, pins.join('\n') + '\n', 'utf-8')
  if (eager) {
    const check = await checkCache(
      plan,
      pinsPath,
      `${tag}-pins-filtered.txt`,
      left(),
      output,
      signal,
      ['--no-deps', '--target', tag]
    )
    if (check.ok) return { kind: 'cached' }
  }
  if (mode === 'prefetch') {
    const staged = await stageForPrefetch(plan, pinsPath, tag, left, signal)
    if (staged) onStaged?.(staged)
  }
  const fetched = await runBoundedInstall(
    plan,
    pinsPath,
    `${tag}-pins-filtered.txt`,
    left(),
    output,
    signal,
    {
      extraArgs: ['--no-deps', '--target', tag],
      ...(mode === 'prefetch' ? { env: SERIAL_DOWNLOADS } : {})
    }
  )
  return fetched.ok
    ? { kind: 'fetched', run: fetched }
    : { kind: 'failed', stage: 'fetch', run: fetched }
}

const PIP_VERSION = /^[A-Za-z0-9][A-Za-z0-9.+!_-]*$/

const STAGE_PLAN_TIMEOUT_MS = 2 * 60_000

const UV_RESERVE_MS = 3 * 60_000

async function stageForPrefetch(
  plan: AgentRequirementsInstall,
  pinsPath: string,
  tag: string,
  left: () => number,
  signal: AbortSignal
): Promise<StageResult | null> {
  try {
    const budget = left() - UV_RESERVE_MS
    if (budget <= 0 || signal.aborted) return null
    const planned = await runBoundedInstall(
      plan,
      pinsPath,
      `${tag}-pins-plan.txt`,
      Math.min(budget, STAGE_PLAN_TIMEOUT_MS),
      () => {},
      signal,
      { extraArgs: ['--no-deps', '--dry-run', '-v', '--target', tag] }
    )
    if (!planned.ok) return null
    const wheels = parseSelectedWheels(stripAnsi(planned.output))
    if (wheels.length === 0) return null
    const { pypiMirror, useChineseMirrors } = settings.getMirrorConfig()
    const indexUrls = indexUrlsFromArgs(getPipIndexArgs(pypiMirror, useChineseMirrors))
    return await stageWheels(plan.installPath, wheels, indexUrls, {
      signal,
      deadline: Date.now() + Math.max(0, left() - UV_RESERVE_MS)
    })
  } catch (err) {
    console.warn('agent requirements: could not stage agent wheels:', err)
    return null
  }
}

async function fetchForLaunch(
  plan: AgentRequirementsInstall,
  reqPath: string,
  constraints: string | undefined,
  budgetMs: number,
  output: (text: string) => void,
  signal: AbortSignal | undefined
): Promise<StepResult> {
  const prefix = '.launch-agent-fetch-'
  const tag = `${prefix}${attemptTag()}`
  const staleBefore = Date.now() - 60 * 60_000
  void removeScratch(
    plan.installPath,
    async (name, at) =>
      name.startsWith(prefix) &&
      (await fs.promises.lstat(at).catch(() => ({ mtimeMs: Infinity }))).mtimeMs < staleBefore
  )
  const stop = new AbortController()
  const onAbort = (): void => stop.abort()
  signal?.addEventListener('abort', onAbort, { once: true })
  const deadline = Date.now() + budgetMs
  try {
    const text = await fs.promises.readFile(reqPath, 'utf-8')
    return await fetchStep(plan, { text, constraints }, tag, {
      eager: false,
      signal: stop.signal,
      left: () => Math.max(0, deadline - Date.now()),
      mode: 'launch',
      output
    })
  } catch {
    return { kind: 'nothing' }
  } finally {
    signal?.removeEventListener('abort', onAbort)
    await removeScratch(plan.installPath, (name) => name === tag || name.startsWith(`${tag}-`))
  }
}

async function removeScratch(
  installPath: string,
  owns: (name: string, at: string) => boolean | Promise<boolean>
): Promise<void> {
  const names = await fs.promises.readdir(installPath).catch((): string[] => [])
  await Promise.allSettled(
    names.map(async (name) => {
      const at = path.join(installPath, name)
      if (await owns(name, at)) await fs.promises.rm(at, { recursive: true, force: true })
    })
  )
}

function removePrefetchFiles(installPath: string): Promise<void> {
  return removeScratch(installPath, (name) => name.startsWith(PREFETCH_PREFIX))
}

async function readUvVersion(
  plan: AgentRequirementsInstall,
  signal: AbortSignal
): Promise<string | null> {
  const { code, output } = await runUvPipDetailed(
    plan.uvPath,
    ['--version'],
    plan.installPath,
    () => {},
    signal
  )
  return code === 0 ? (output.match(/^uv (\S+)/m)?.[1] ?? null) : null
}

export function _resetAgentPrefetchesForTest(): void {
  quit = new AbortController()
  held.clear()
  prefetches.clear()
}
