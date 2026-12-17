import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { withTelemetryOrigin } from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'
import * as mainTelemetry from '../lib/telemetry'
import type { TelemetryContext } from '../lib/telemetry'
import { pageTestPropertiesOf } from './pageTest'
import type { PageTestGroup } from './pageTest'
import { isPartnerRefusal } from './partnerRefusal'

export const RUN_FINISHED_EVENT = EVENTS.APPS.RUN_FINISHED
export const SETUP_EVENT = EVENTS.APPS.SETUP
const COMFYUI_EXITED = 'comfyui_exited'
const BLOCKED_BRANCH = 'ExecutionBlocked'

const MAX_RUNS = 200
const MAX_EARLY_RUNS = 50
const MAX_CONTINUED_RUNS = 50
const CLASS_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/
const DOTTED_NAME = /^[A-Za-z_][A-Za-z0-9_.]{0,255}$/
const RUN_ENDS: Readonly<Record<string, RunOutcome>> = {
  execution_success: 'success',
  execution_error: 'failed',
  execution_interrupted: 'cancelled'
}

export type RunOutcome = 'success' | 'failed' | 'cancelled' | 'refused'
export type SetupStage = 'install' | 'start'
export type LostRunReason = 'comfyui_crashed' | 'comfyui_stopped' | 'unknown'

export interface RunEnd {
  outcome: RunOutcome
  errorClass?: string
  lost?: LostRunReason
  at: number
  startedAt?: number
}

type RunEnding = Pick<RunEnd, 'outcome' | 'errorClass'>

interface Run {
  buildId: string
  appId: string | null
  pageTest: PageTestGroup | null
  continues: boolean
  submittedAt: number
  queueNumber?: number
  startedAt?: number
  heardEnd?: RunEnd
  pageEnd?: RunOutcome
}

type RunLabels = Pick<Run, 'appId' | 'pageTest'>

interface EarlyRun {
  startedAt?: number
  end?: RunEnd
}

const runs = new Map<string, Run>()
const earlyRuns = new Map<string, EarlyRun>()
const continuedRuns = new Map<string, RunLabels>()
const runWatchers = new Set<() => void>()
let runLost: (promptId: string, reason: LostRunReason) => void = () => {}

function runsChanged(): void {
  for (const watcher of runWatchers) watcher()
}

export function onRunsChanged(watcher: () => void): () => void {
  runWatchers.add(watcher)
  return () => runWatchers.delete(watcher)
}

export function onRunLost(watcher: (promptId: string, reason: LostRunReason) => void): void {
  runLost = watcher
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function keepNewest<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  map.delete(key)
  map.set(key, value)
  for (const oldest of map.keys()) {
    if (map.size <= limit) break
    map.delete(oldest)
  }
}

function wholeSeconds(ms: number): number {
  return Math.max(0, Math.round(ms / 1000))
}

function appIdOf(appId: string | null, pageTest: PageTestGroup | null): TelemetryContext {
  return appId ? { app_id: appId, ...pageTestPropertiesOf(pageTest) } : {}
}

export function errorClassOf(exceptionType: unknown): string | undefined {
  if (typeof exceptionType !== 'string' || !DOTTED_NAME.test(exceptionType)) return undefined
  const name = exceptionType.split('.').pop() ?? ''
  if (!CLASS_NAME.test(name)) return undefined
  return name
    .replace(/([A-Z]+)([A-Z][a-z])/g, '$1_$2')
    .replace(/([a-z0-9])([A-Z])/g, '$1_$2')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '')
    .toLowerCase()
}

function errorEndingOf(data: Record<string, unknown>): RunEnding {
  const errorClass = errorClassOf(data['exception_type'])
  return {
    outcome: isPartnerRefusal(data['exception_message']) ? 'refused' : 'failed',
    ...(errorClass ? { errorClass } : {})
  }
}

function timeOf(data: Record<string, unknown>, now: number): number {
  const at = data['timestamp']
  return typeof at === 'number' && Number.isFinite(at) && at > 0 ? at : now
}

function timesOf(run: Run, end: RunEnd): TelemetryContext {
  const startedAt = run.startedAt ?? end.startedAt
  if (startedAt === undefined) return {}
  return {
    run_seconds: wholeSeconds(end.at - startedAt),
    queue_seconds: wholeSeconds(startedAt - run.submittedAt)
  }
}

function captureRunFinished(properties: TelemetryContext): boolean {
  try {
    return mainTelemetry.capture(RUN_FINISHED_EVENT, properties)
  } catch {
    return false
  }
}

function sendPageEnd(run: RunLabels, outcome: RunOutcome): boolean {
  const properties: TelemetryContext = {
    ...appIdOf(run.appId, run.pageTest),
    where: 'local',
    outcome
  }
  return captureRunFinished(withTelemetryOrigin(properties, 'app_page'))
}

function sendRunFinished(promptId: string, run: Run, end: RunEnd): void {
  if (run.continues && end.outcome === 'success') {
    if (run.pageEnd) sendPageEnd(run, run.pageEnd)
    else keepNewest(continuedRuns, promptId, run, MAX_CONTINUED_RUNS)
    return
  }
  captureRunFinished({
    ...appIdOf(run.appId, run.pageTest),
    where: 'local',
    outcome: end.outcome,
    ...timesOf(run, end),
    ...(end.errorClass ? { error_class: end.errorClass } : {})
  })
}

export function pageEndedRun(promptId: string, appId: string, outcome: RunOutcome): boolean {
  const run = runs.get(promptId)
  if (run?.continues && run.appId === appId && !run.pageEnd) {
    run.pageEnd = outcome
    return true
  }
  const continued = continuedRuns.get(promptId)
  if (continued?.appId !== appId) return false
  continuedRuns.delete(promptId)
  return sendPageEnd(continued, outcome)
}

export function finishRun(promptId: string, end: RunEnd): void {
  const run = runs.get(promptId)
  if (!run) return
  runs.delete(promptId)
  sendRunFinished(promptId, run, end)
  if (end.lost) runLost(promptId, end.lost)
  runsChanged()
}

export function finishHeardRun(promptId: string): void {
  const heardEnd = runs.get(promptId)?.heardEnd
  if (heardEnd) finishRun(promptId, heardEnd)
}

export function settleRun(promptId: string, fromHistory: RunEnd | null, missing: RunEnd): void {
  finishRun(promptId, fromHistory ?? runs.get(promptId)?.heardEnd ?? missing)
}

export function runAccepted(
  promptId: string,
  buildId: string,
  appId: string | null,
  submittedAt: number,
  queueNumber?: number,
  pageTest: PageTestGroup | null = null,
  continues = false
): void {
  if (runs.has(promptId)) return
  const early = earlyRuns.get(promptId)
  earlyRuns.delete(promptId)
  const run: Run = {
    buildId,
    appId,
    pageTest,
    continues,
    submittedAt,
    queueNumber,
    startedAt: early?.startedAt
  }
  keepNewest(runs, promptId, run, MAX_RUNS)
  if (early?.end) finishRun(promptId, early.end)
  else runsChanged()
}

function noteEarly(promptId: string, change: EarlyRun): void {
  keepNewest(earlyRuns, promptId, { ...earlyRuns.get(promptId), ...change }, MAX_EARLY_RUNS)
}

function isBlockedBranch(type: unknown, data: Record<string, unknown>): boolean {
  return type === 'execution_error' && data['exception_type'] === BLOCKED_BRANCH
}

function isBlockedNotice(message: unknown): boolean {
  return Array.isArray(message) && isRecord(message[1]) && isBlockedBranch(message[0], message[1])
}

export function noteRunMessage(message: unknown, now = Date.now()): void {
  if (!isRecord(message) || typeof message['type'] !== 'string') return
  const data = message['data']
  if (!isRecord(data) || typeof data['prompt_id'] !== 'string') return
  const promptId = data['prompt_id']
  const type = message['type']
  const at = timeOf(data, now)
  const run = runs.get(promptId)
  if (type === 'execution_start') {
    if (!run) noteEarly(promptId, { startedAt: at })
    else if (run.startedAt === undefined) {
      run.startedAt = at
      runsChanged()
    }
    return
  }
  const outcome = RUN_ENDS[type]
  if (!outcome || isBlockedBranch(type, data)) return
  const end: RunEnd = { ...(type === 'execution_error' ? errorEndingOf(data) : { outcome }), at }
  if (!run) noteEarly(promptId, { end })
  else if (run.startedAt === undefined) run.heardEnd ??= end
  else finishRun(promptId, end)
}

function messageTime(messages: unknown[], type: string): number | undefined {
  for (const message of messages) {
    if (!Array.isArray(message) || message[0] !== type || !isRecord(message[1])) continue
    const at = message[1]['timestamp']
    if (typeof at === 'number' && Number.isFinite(at) && at > 0) return at
  }
  return undefined
}

function messageOf(messages: unknown[], type: string): Record<string, unknown> | undefined {
  const found = messages.find((message) => Array.isArray(message) && message[0] === type)
  return Array.isArray(found) && isRecord(found[1]) ? found[1] : undefined
}

export function runEndFromHistory(entry: unknown, now = Date.now()): RunEnd | null {
  if (!isRecord(entry) || !isRecord(entry['status'])) return null
  const status = entry['status']
  const notices: unknown[] = Array.isArray(status['messages']) ? status['messages'] : []
  const messages = notices.filter((message) => !isBlockedNotice(message))
  const startedAt = messageTime(messages, 'execution_start')
  const timed = (ending: RunEnding, type: string): RunEnd => ({
    ...ending,
    at: messageTime(messages, type) ?? now,
    ...(startedAt === undefined ? {} : { startedAt })
  })
  if (messageOf(messages, 'execution_interrupted')) {
    return timed({ outcome: 'cancelled' }, 'execution_interrupted')
  }
  const error = messageOf(messages, 'execution_error')
  if (error) return timed(errorEndingOf(error), 'execution_error')
  if (status['status_str'] === 'success') return timed({ outcome: 'success' }, 'execution_success')
  return status['status_str'] === 'error' ? timed({ outcome: 'failed' }, 'execution_error') : null
}

export function runsOn(buildId: string): string[] {
  return [...runs].filter(([, run]) => run.buildId === buildId).map(([promptId]) => promptId)
}

export function unstartedRunsOn(buildId: string): string[] {
  return runsOn(buildId).filter((promptId) => runs.get(promptId)?.startedAt === undefined)
}

export function busyAppOn(buildId: string, askingAppId: string | null = null): string | null {
  const onBuild = [...runs.values()].filter(
    (run): run is Run & { appId: string } => run.buildId === buildId && run.appId !== null
  )
  const working = onBuild.find((run) => run.startedAt !== undefined)
  if (working) return working.appId === askingAppId ? null : working.appId
  const queue = inQueueOrder(onBuild)
  const asking = queue.findIndex((run) => run.appId === askingAppId)
  const [firstInQueue] = asking === -1 ? queue : queue.slice(0, asking)
  return firstInQueue?.appId ?? null
}

function inQueueOrder<T extends Run>(queued: T[]): T[] {
  const numbered = queued.every((run) => run.queueNumber !== undefined)
  const place = (run: T): number => (numbered ? (run.queueNumber ?? 0) : run.submittedAt)
  return [...queued].sort((a, b) => place(a) - place(b))
}

export function isFollowing(promptId: string): boolean {
  return runs.has(promptId)
}

export function buildsWithRuns(): string[] {
  return [...new Set([...runs.values()].map((run) => run.buildId))]
}

export function lostRun(reason: LostRunReason): Omit<RunEnd, 'at'> {
  return { outcome: 'failed', errorClass: COMFYUI_EXITED, lost: reason }
}

export function failRunsOn(buildId: string, reason: LostRunReason, now = Date.now()): void {
  for (const promptId of runsOn(buildId)) {
    settleRun(promptId, null, { ...lostRun(reason), at: now })
  }
}

export interface SetupStep {
  finished(): void
  failed(errorClass: string): void
  cancelled(): void
}

function sendSetup(stage: SetupStage, labels: TelemetryContext, extra: TelemetryContext): void {
  try {
    mainTelemetry.capture(SETUP_EVENT, { ...labels, stage, ...extra })
  } catch {}
}

export function setupStarted(
  stage: SetupStage,
  appId: string | null,
  pageTest: PageTestGroup | null = null
): SetupStep {
  const startedAt = Date.now()
  const labels = appIdOf(appId, pageTest)
  let ended = false
  sendSetup(stage, labels, { outcome: 'started' })
  const end = (extra: TelemetryContext | null): void => {
    if (ended) return
    ended = true
    if (!extra) return
    sendSetup(stage, labels, { ...extra, seconds: wholeSeconds(Date.now() - startedAt) })
  }
  return {
    finished: () => end({ outcome: 'finished' }),
    failed: (errorClass) => end({ outcome: 'failed', error_class: errorClass }),
    cancelled: () => end(null)
  }
}

export function _resetForTest(): void {
  runWatchers.clear()
  runLost = () => {}
  runs.clear()
  earlyRuns.clear()
  continuedRuns.clear()
}
