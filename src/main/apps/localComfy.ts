import type { IpcMainInvokeEvent, WebContents } from 'electron'

import type {
  ComfyDesktopLocalAnswer,
  ComfyDesktopLocalComfy,
  ComfyDesktopLocalDownload,
  ComfyDesktopLocalEvent
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { getEntryByInstallationId } from '../host/registry'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import { startManagedModelJob } from '../lib/comfyDownloadManager'
import type { ModelJobHandle } from '../lib/comfyDownloadManager'
import { isSecurePublicDownloadUrl } from '../lib/downloadUrlPolicy'
import { probeQueue } from '../lib/comfyProcessRecord'
import type { QueueAnswer } from '../lib/comfyProcessRecord'
import { recordCrash } from '../lib/crashBuffer'
import * as i18n from '../lib/i18n'
import { handleLaunch } from '../lib/ipc/sessionActions/launch'
import type { ActionResult } from '../lib/ipc/sessionActions/types'
import {
  _broadcastToRenderer,
  _hasActiveLaunch,
  _runningSessions,
  keepsComfyRunningWhenWindowCloses,
  sessionLifecycleEvents,
  sourceMap,
  stopRunning
} from '../lib/ipc/shared'
import { COMFY_BOOT_TIMEOUT_MS } from '../lib/process'
import { appsPageAdmits, liveAppsPages } from './appsPages'
import {
  _resetForTest as _resetLocalAppEventsForTest,
  buildsWithRuns,
  failRunsOn,
  finishHeardRun,
  isFollowing,
  lostRun,
  noteRunMessage,
  onRunLost,
  runAccepted,
  runEndFromHistory,
  runsOn,
  settleRun,
  setupStarted,
  unstartedRunsOn
} from './localAppEvents'
import type { LostRunReason, RunEnd, SetupStep } from './localAppEvents'
import {
  chooseInstallingBuild,
  chooseLocalBuild,
  installingLocalBuilds,
  isStillInstalling,
  modelTargetOf,
  pickedBuild,
  runningPortOf,
  usableLocalBuilds,
  usableLocalBuildsInAnyWorkspace,
  wantedVersion
} from './localBuild'
import type { LocalBuild, LocalChoice } from './localBuild'
import {
  outputFileKey,
  outputFilesOf,
  queueViewOf,
  readLocalCall,
  UPLOAD_SUBFOLDER
} from './localCalls'
import type { LocalCall } from './localCalls'
import { readModelRequest, readRunKey } from './localModelRequest'
import type { ModelRequest } from './localModelRequest'
import { createLocalRelay } from './localRelay'
import type { LocalRelay } from './localRelay'
import type { PageTestGroup } from './pageTest'

export const LOCAL_EVENT_CHANNEL = 'apps-local:event'
export const LOCAL_IDLE_STOP_MS = 10 * 60_000

const CALL_TIMEOUT_MS = 60_000
const FILE_TIMEOUT_MS = 5 * 60_000
const MAX_ANSWER_BYTES = 512 * 1024 * 1024
const MAX_RUNS_REMEMBERED = 200
const MAX_FILES_REMEMBERED = 2_000
const RELAY_READY_MS = 5_000
const OTHER_LAUNCH_POLL_MS = 500
const INSTALL_POLL_MS = 1_000
const INSTALL_WAIT_MS = 60 * 60_000
const DOWNLOAD_EVENT_GAP_MS = 250
const SETTLE_RETRY_MS = 2_000
const SETTLE_RETRIES = 3
const REFUSED = 403
const JSON_TYPE = 'application/json'
const RUN_UPDATES: ReadonlySet<string> = new Set([
  'execution_start',
  'executing',
  'progress',
  'progress_state',
  'execution_success',
  'execution_error',
  'execution_interrupted'
])

interface Target {
  id: string
  name: string
}

interface ChosenBuild extends LocalBuild {
  installing: boolean
}

interface PageDownload {
  url: string
  run: string | null
  document: number | null
  job: ModelJobHandle | null
  givenUp: boolean
  giveUp: () => void
  whenGivenUp: Promise<void>
}

interface ForApp {
  appId: string | null
  pageTest: PageTestGroup | null
}

let idleTimer: ReturnType<typeof setTimeout> | null = null
let watchingSessions = false
let downloadsUnderWay = 0
const targetByPage = new WeakMap<WebContents, Target>()
const downloadsByPage = new WeakMap<WebContents, PageDownload[]>()
const pageSends = new WeakMap<WebContents, ComfyDesktopLocalEvent[]>()
const relayByBuild = new Map<string, LocalRelay>()
const startedHere = new Set<string>()
const keptRunning = new Set<string>()
const launches = new Map<string, Promise<ActionResult>>()
const installWaits = new Map<string, Promise<void>>()
const ownRuns = new Map<string, string>()
const ownFiles = new Map<string, Set<string>>()
const queueChecks = new Map<string, { again: boolean }>()
const settleRetries = new Set<ReturnType<typeof setTimeout>>()

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function rememberBounded<T>(map: Map<string, T>, key: string, value: T, limit: number): void {
  map.delete(key)
  map.set(key, value)
  for (const oldest of map.keys()) {
    if (map.size <= limit) break
    map.delete(oldest)
  }
}

async function sendIfAdmitted(page: WebContents, batch: ComfyDesktopLocalEvent[]): Promise<void> {
  if (page.isDestroyed() || !(await appsPageAdmits(page)) || page.isDestroyed()) return
  for (const event of batch) page.send(LOCAL_EVENT_CHANNEL, event)
}

async function drainPage(page: WebContents, pending: ComfyDesktopLocalEvent[]): Promise<void> {
  while (pending.length > 0) {
    await sendIfAdmitted(page, pending.splice(0)).catch(() => {})
  }
  pageSends.delete(page)
}

function sendToPage(page: WebContents, event: ComfyDesktopLocalEvent): void {
  const pending = pageSends.get(page)
  if (pending) {
    pending.push(event)
    return
  }
  const fresh = [event]
  pageSends.set(page, fresh)
  void drainPage(page, fresh)
}

function sendToPages(event: ComfyDesktopLocalEvent): void {
  for (const page of liveAppsPages()) sendToPage(page, event)
}

function relayRunUpdate(message: unknown): void {
  noteRunMessage(message)
  if (!isRecord(message) || typeof message['type'] !== 'string') return
  if (!RUN_UPDATES.has(message['type']) || !isRecord(message['data'])) return
  const promptId = message['data']['prompt_id']
  if (typeof promptId !== 'string' || !ownRuns.has(promptId)) return
  sendToPages({ type: message['type'], data: message['data'] })
}

function isQueueChange(message: unknown): boolean {
  if (!isRecord(message) || message['type'] !== 'status') return false
  return isRecord(message['data']) && !('sid' in message['data'])
}

function hearFrom(buildId: string): (message: unknown) => void {
  return (message) => {
    relayRunUpdate(message)
    if (isQueueChange(message)) checkClearedRuns(buildId)
  }
}

function relayFor(installationId: string, port: number): LocalRelay {
  const relay =
    relayByBuild.get(installationId) ??
    createLocalRelay(hearFrom(installationId), undefined, () => checkUnheardRuns(installationId))
  relayByBuild.set(installationId, relay)
  relay.follow(port)
  return relay
}

function stopFollowingStoppedBuilds(crashedId?: string): void {
  for (const id of startedHere) {
    if (runningPortOf(id) !== null) continue
    startedHere.delete(id)
    keptRunning.delete(id)
  }
  for (const [id, relay] of relayByBuild) {
    if (runningPortOf(id) !== null) continue
    relay.stop()
    relayByBuild.delete(id)
  }
  for (const id of buildsWithRuns()) {
    if (runningPortOf(id) !== null) continue
    failRunsOn(id, id === crashedId ? 'comfyui_crashed' : 'comfyui_stopped')
  }
}

function loseRunsOnRestart(buildId: string): void {
  failRunsOn(buildId, 'comfyui_stopped')
}

function tellPagesOfLostRun(promptId: string, reason: LostRunReason): void {
  sendToPages({ type: 'run_failed', data: { prompt_id: promptId, reason } })
}

function watchSessions(): void {
  if (watchingSessions) return
  watchingSessions = true
  sessionLifecycleEvents.on('changed', stopFollowingStoppedBuilds)
  sessionLifecycleEvents.on('restarting', loseRunsOnRestart)
  onRunLost(tellPagesOfLostRun)
}

function isEmpty(queue: QueueAnswer): boolean {
  return queue !== null && queue !== 'not_queue' && queue.running + queue.pending === 0
}

async function idleState(installationId: string): Promise<'gone' | 'busy' | 'replaced' | 'idle'> {
  const port = runningPortOf(installationId)
  if (port === null || !isRunningForAppsOnly(installationId)) return 'gone'
  const session = _runningSessions.get(installationId)
  const queue = await probeQueue(port)
  if (!isRunningForAppsOnly(installationId)) return 'gone'
  if (_runningSessions.get(installationId) !== session) return 'replaced'
  return isEmpty(queue) ? 'idle' : 'busy'
}

function idleStoppable(): string[] {
  return [...startedHere].filter((id) => !keptRunning.has(id))
}

async function stopIdleBuilds(): Promise<void> {
  idleTimer = null
  if (downloadsUnderWay > 0) return noteUse()
  for (const id of idleStoppable()) {
    const state = await idleState(id)
    if (state === 'busy' || state === 'replaced') continue
    startedHere.delete(id)
    if (state === 'idle') await stopRunning(id)
  }
  if (startedHere.size > 0) noteUse()
}

function noteUse(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer =
    idleStoppable().length > 0 ? setTimeout(() => void stopIdleBuilds(), LOCAL_IDLE_STOP_MS) : null
}

async function whyNoBuild(choice: Exclude<LocalChoice, { kind: 'build' }>): Promise<string> {
  if (choice.kind === 'too-old') return i18n.t('apps.local.tooOld', { version: choice.wanted })
  const elsewhere = (await usableLocalBuildsInAnyWorkspace()).length > 0
  return i18n.t(elsewhere ? 'apps.local.noBuildsInWorkspace' : 'apps.local.noBuilds')
}

function stateOf(build: ChosenBuild): ComfyDesktopLocalComfy['state'] {
  if (build.installing) return 'installing'
  return build.port === null ? 'stopped' : 'running'
}

function describe(build: ChosenBuild): ComfyDesktopLocalComfy {
  return {
    state: stateOf(build),
    own: true,
    name: build.name,
    ...(build.version ? { version: build.version } : {}),
    ...(build.port === null ? {} : { clientId: relayFor(build.id, build.port).clientId })
  }
}

function rememberTarget(page: WebContents, build: LocalBuild, installing: boolean): ChosenBuild {
  targetByPage.set(page, { id: build.id, name: build.name })
  return { ...build, installing }
}

async function chooseTarget(page: WebContents, want: unknown): Promise<ChosenBuild | string> {
  const wanted = wantedVersion(want)
  const picked = pickedBuild(want)
  const choice = chooseLocalBuild(await usableLocalBuilds(), wanted, picked)
  if (choice.kind === 'build') return rememberTarget(page, choice.build, false)
  const installing = chooseInstallingBuild(await installingLocalBuilds(), wanted)
  if (installing) return rememberTarget(page, installing, true)
  const recheck = chooseLocalBuild(await usableLocalBuilds(), wanted, picked)
  if (recheck.kind === 'build') return rememberTarget(page, recheck.build, false)
  return whyNoBuild(recheck)
}

export function pageBuildId(page: WebContents): string | null {
  return targetByPage.get(page)?.id ?? null
}

export async function localState(
  page: WebContents,
  want: unknown
): Promise<ComfyDesktopLocalComfy> {
  const build = await chooseTarget(page, want)
  if (typeof build === 'string') return { state: 'unsupported', error: build }
  watchSessions()
  return describe(build)
}

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function otherLaunchSettled(installationId: string): Promise<void> {
  const giveUpAt = Date.now() + COMFY_BOOT_TIMEOUT_MS
  while (_hasActiveLaunch(installationId) && Date.now() < giveUpAt) {
    await pause(OTHER_LAUNCH_POLL_MS)
  }
}

async function installSettled(installationId: string): Promise<void> {
  const giveUpAt = Date.now() + INSTALL_WAIT_MS
  while ((await isStillInstalling(installationId)) && Date.now() < giveUpAt) {
    await pause(INSTALL_POLL_MS)
  }
}

async function endInstallStep(installationId: string, step: SetupStep): Promise<void> {
  if (await isStillInstalling(installationId)) return step.failed('install_timed_out')
  const status = (await installations.get(installationId))?.status
  if (status === 'installed') return step.finished()
  if (status === 'failed') return step.failed('install_failed')
  step.cancelled()
}

function waitForInstall(
  installationId: string,
  appId: string | null,
  pageTest: PageTestGroup | null
): Promise<void> {
  const waiting = installWaits.get(installationId)
  if (waiting) return waiting
  const step = setupStarted('install', appId, pageTest)
  const wait = installSettled(installationId)
    .then(() => endInstallStep(installationId, step).catch(() => {}))
    .finally(() => installWaits.delete(installationId))
  installWaits.set(installationId, wait)
  return wait
}

async function waitForOtherLaunch(installationId: string): Promise<ActionResult> {
  await otherLaunchSettled(installationId)
  return { ok: runningPortOf(installationId) !== null }
}

const QUIET_SENDER = { isDestroyed: () => false, send: () => {} } as unknown as WebContents
const QUIET_EVENT = { sender: QUIET_SENDER } as unknown as IpcMainInvokeEvent

export function launchQuietly(
  inst: InstallationRecord,
  actionData?: Record<string, unknown>
): Promise<ActionResult> {
  return handleLaunch({ event: QUIET_EVENT, installationId: inst.id, inst, actionData })
}

function endStartStep(step: SetupStep | null, result: ActionResult): void {
  if (result.ok) step?.finished()
  else if (result.cancelled) step?.cancelled()
  else step?.failed(result.portConflict ? 'port_conflict' : 'start_failed')
}

async function launchWithoutWindow(
  installationId: string,
  keepRunning: boolean,
  forApp?: ForApp
): Promise<ActionResult> {
  if (_hasActiveLaunch(installationId)) return waitForOtherLaunch(installationId)
  const inst = await installations.get(installationId)
  if (!inst) return { ok: false }
  const step = forApp ? setupStarted('start', forApp.appId, forApp.pageTest) : null
  let result: ActionResult
  try {
    result = await launchQuietly(inst, {
      launchModeOverride: 'console',
      autoPortOnConflict: true
    })
  } catch (err) {
    step?.failed('start_failed')
    throw err
  }
  endStartStep(step, result)
  if (result.ok) trackAppLaunch(installationId, keepRunning)
  return result
}

function trackAppLaunch(id: string, keepRunning: boolean): void {
  startedHere.add(id)
  if (keepRunning) keptRunning.add(id)
  else keptRunning.delete(id)
}

export type RelaunchUpdatedBuild = (updated: InstallationRecord) => Promise<boolean>

export function captureRelaunchForUpdate(id: string, mode: string): RelaunchUpdatedBuild {
  const appStarted = startedHere.has(id)
  const keepRunning = keptRunning.has(id)
  const windowClosed = runsWithItsWindowClosed(id)
  const launchMode = getEntryByInstallationId(id) ? 'window' : windowClosed ? 'console' : mode
  return async (updated: InstallationRecord): Promise<boolean> => {
    const result = await launchQuietly(updated, {
      launchModeOverride: launchMode,
      autoPortOnConflict: appStarted
    })
    if (!result.ok) return false
    if (appStarted) {
      trackAppLaunch(id, keepRunning)
      noteUse()
    }
    const session = _runningSessions.get(id)
    if (session && windowClosed) session.hadWindow = true
    return true
  }
}

export function isRunningForAppsOnly(installationId: string): boolean {
  return (
    startedHere.has(installationId) &&
    runningPortOf(installationId) !== null &&
    !getEntryByInstallationId(installationId)
  )
}

export function runsWithItsWindowClosed(installationId: string): boolean {
  if (!keepsComfyRunningWhenWindowCloses()) return false
  const session = _runningSessions.get(installationId)
  return (
    (session?.mode === 'window' || session?.hadWindow === true) &&
    runningPortOf(installationId) !== null &&
    !getEntryByInstallationId(installationId)
  )
}

export async function opensInDesktopWindow(installationId: string): Promise<boolean> {
  await launches.get(installationId)
  return isRunningForAppsOnly(installationId) || runsWithItsWindowClosed(installationId)
}

export function hasBuildsRunningForAppsOnly(): boolean {
  return [...startedHere].some(isRunningForAppsOnly)
}

async function stopIfIdle(installationId: string): Promise<void> {
  if ((await idleState(installationId)) !== 'idle') return
  startedHere.delete(installationId)
  await stopRunning(installationId)
}

export async function stopBuildsRunningForAppsOnly(): Promise<void> {
  keptRunning.clear()
  await Promise.all([...startedHere].filter(isRunningForAppsOnly).map(stopIfIdle))
  noteUse()
}

export async function stopEveryBuildRunningForAppsOnly(): Promise<void> {
  const ids = [...startedHere].filter(isRunningForAppsOnly)
  for (const id of ids) startedHere.delete(id)
  noteUse()
  await Promise.all(ids.map((id) => stopRunning(id)))
}

export function launchOnce(
  installationId: string,
  keepRunning = false,
  forApp?: ForApp
): Promise<ActionResult> {
  const pending = launches.get(installationId)
  if (pending) return pending
  const launch = launchWithoutWindow(installationId, keepRunning, forApp)
    .catch((err: unknown): ActionResult => ({ ok: false, message: (err as Error)?.message }))
    .finally(() => launches.delete(installationId))
  launches.set(installationId, launch)
  return launch
}

function isLocalSource(inst: InstallationRecord): boolean {
  return sourceMap[inst.sourceId]?.category === 'local'
}

export async function startWithDesktop(inst: InstallationRecord): Promise<boolean> {
  if (!isLocalSource(inst)) return false
  watchSessions()
  const result = await launchOnce(inst.id, true)
  if (result.ok) return runningPortOf(inst.id) !== null
  if (result.cancelled) return false
  const failure = {
    installationId: inst.id,
    installationName: inst.name,
    message: result.message || i18n.t('apps.local.couldNotStart', { name: inst.name }),
    startFailed: true
  }
  recordCrash(failure)
  _broadcastToRenderer('instance-crashed', failure)
  return false
}

async function chooseInstalledTarget(
  page: WebContents,
  want: unknown,
  appId: string | null,
  pageTest: PageTestGroup | null
): Promise<ChosenBuild | string> {
  const build = await chooseTarget(page, want)
  if (typeof build === 'string' || !build.installing) return build
  await waitForInstall(build.id, appId, pageTest)
  const installed = await chooseTarget(page, want)
  if (typeof installed !== 'string' && !installed.installing) {
    sendToPage(page, { type: 'setup', data: { state: 'done' } })
  }
  return installed
}

export async function startLocal(
  page: WebContents,
  want: unknown,
  appId: string | null = null,
  pageTest: PageTestGroup | null = null
): Promise<ComfyDesktopLocalComfy> {
  const build = await chooseInstalledTarget(page, want, appId, pageTest)
  if (typeof build === 'string') return { state: 'unsupported', error: build }
  if (build.installing) {
    return { ...describe(build), error: i18n.t('apps.local.stillInstalling', { name: build.name }) }
  }
  watchSessions()
  const launched =
    build.port === null ? await launchOnce(build.id, false, { appId, pageTest }) : null
  const port = runningPortOf(build.id)
  if (port === null) {
    return {
      ...describe({ ...build, port: null }),
      error: launched?.message || i18n.t('apps.local.couldNotStart', { name: build.name })
    }
  }
  await relayFor(build.id, port).whenOpen(RELAY_READY_MS)
  noteUse()
  return describe({ ...build, port })
}

function jsonAnswer(status: number, value: unknown): ComfyDesktopLocalAnswer {
  return { status, contentType: JSON_TYPE, body: new TextEncoder().encode(JSON.stringify(value)) }
}

function refusal(): ComfyDesktopLocalAnswer {
  return jsonAnswer(REFUSED, { error: i18n.t('apps.local.notForwarded') })
}

async function readCapped(response: Response): Promise<Uint8Array> {
  if (Number(response.headers.get('content-length') ?? 0) > MAX_ANSWER_BYTES) {
    throw new Error('The answer is too large to hand to the page.')
  }
  if (!response.body) return new Uint8Array(0)
  const chunks: Uint8Array[] = []
  let size = 0
  for await (const chunk of response.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.byteLength
    if (size > MAX_ANSWER_BYTES) throw new Error('The answer is too large to hand to the page.')
    chunks.push(chunk)
  }
  const body = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }
  return body
}

interface Forwarded {
  method?: 'POST'
  json?: unknown
  form?: FormData
  timeoutMs?: number
}

async function forward(
  port: number,
  path: string,
  { method, json, form, timeoutMs = CALL_TIMEOUT_MS }: Forwarded = {}
): Promise<ComfyDesktopLocalAnswer> {
  const response = await fetch(`http://127.0.0.1:${port}${path}`, {
    method: method ?? 'GET',
    redirect: 'error',
    signal: AbortSignal.timeout(timeoutMs),
    ...(json === undefined
      ? {}
      : { headers: { 'Content-Type': JSON_TYPE }, body: JSON.stringify(json) }),
    ...(form ? { body: form } : {})
  })
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? 'application/octet-stream',
    body: await readCapped(response)
  }
}

function parsed(answer: ComfyDesktopLocalAnswer): unknown {
  if (answer.status !== 200) return null
  try {
    return JSON.parse(new TextDecoder().decode(answer.body))
  } catch {
    return null
  }
}

function uploadForm(call: Extract<LocalCall, { kind: 'upload' }>): FormData {
  const form = new FormData()
  form.append('image', new Blob([call.bytes as BlobPart]), call.fileName)
  form.append('type', 'input')
  form.append('subfolder', UPLOAD_SUBFOLDER)
  return form
}

async function sendRun(
  buildId: string,
  port: number,
  relay: LocalRelay,
  call: Extract<LocalCall, { kind: 'prompt' }>,
  appId: string | null,
  pageTest: PageTestGroup | null
): Promise<ComfyDesktopLocalAnswer> {
  await relay.whenOpen(RELAY_READY_MS)
  const submittedAt = Date.now()
  const answer = await forward(port, '/prompt', {
    method: 'POST',
    json: { prompt: call.prompt, client_id: relay.clientId, extra_data: call.extraData }
  })
  const started = parsed(answer)
  if (isRecord(started) && typeof started['prompt_id'] === 'string') {
    rememberBounded(ownRuns, started['prompt_id'], buildId, MAX_RUNS_REMEMBERED)
    const queueNumber = typeof started['number'] === 'number' ? started['number'] : undefined
    const tag = call.extraData['comfy_app']
    const continues = isRecord(tag) && tag['continues'] === true
    runAccepted(started['prompt_id'], buildId, appId, submittedAt, queueNumber, pageTest, continues)
  }
  return answer
}

function settleLater(
  port: number,
  promptIds: readonly string[],
  missing: Omit<RunEnd, 'at'>,
  tries: number
): void {
  const unheard = promptIds.filter(isFollowing)
  if (unheard.length === 0 || tries >= SETTLE_RETRIES) return
  const retry = setTimeout(() => {
    settleRetries.delete(retry)
    settleUnheardRuns(port, unheard, missing, tries + 1).catch(() => {})
  }, SETTLE_RETRY_MS)
  settleRetries.add(retry)
}

async function settleUnheardRuns(
  port: number,
  promptIds: readonly string[],
  missing: Omit<RunEnd, 'at'>,
  tries = 0
): Promise<void> {
  const following = promptIds.filter(isFollowing)
  if (following.length === 0) return
  const queue = await forward(port, '/queue').then(parsed, () => null)
  if (!isRecord(queue)) {
    for (const promptId of following) finishHeardRun(promptId)
    return settleLater(port, following, missing, tries)
  }
  const { running, pending } = queueViewOf(queue, () => true)
  const queued = new Set([...running, ...pending].map((run) => run.id))
  const unread: string[] = []
  for (const promptId of following) {
    if (queued.has(promptId) || !isFollowing(promptId)) continue
    const history = await forward(port, `/history/${promptId}`).then(parsed, () => null)
    if (!isRecord(history)) {
      finishHeardRun(promptId)
      unread.push(promptId)
      continue
    }
    settleRun(promptId, runEndFromHistory(history[promptId]), { ...missing, at: Date.now() })
  }
  settleLater(port, unread, missing, tries)
}

function checkUnheardRuns(buildId: string): void {
  const promptIds = runsOn(buildId)
  if (promptIds.length === 0) return
  const port = runningPortOf(buildId)
  if (port === null) return failRunsOn(buildId, 'unknown')
  settleUnheardRuns(port, promptIds, lostRun('unknown')).catch(() => {})
}

function checkClearedRuns(buildId: string): void {
  const underWay = queueChecks.get(buildId)
  if (underWay) {
    underWay.again = true
    return
  }
  const promptIds = unstartedRunsOn(buildId)
  const port = runningPortOf(buildId)
  if (promptIds.length === 0 || port === null) return
  const check = { again: false }
  queueChecks.set(buildId, check)
  settleUnheardRuns(port, promptIds, { outcome: 'cancelled' })
    .catch(() => {})
    .then(() => {
      queueChecks.delete(buildId)
      if (check.again) checkClearedRuns(buildId)
    })
}

async function leaveQueue(
  port: number,
  call: Extract<LocalCall, { kind: 'leave-queue' }>
): Promise<ComfyDesktopLocalAnswer> {
  const answer = await forward(port, '/queue', { method: 'POST', json: { delete: call.promptIds } })
  if (answer.status === 200) {
    settleUnheardRuns(port, call.promptIds, { outcome: 'cancelled' }).catch(() => {})
  }
  return answer
}

async function readRun(
  buildId: string,
  port: number,
  promptId: string
): Promise<ComfyDesktopLocalAnswer> {
  const answer = await forward(port, `/history/${promptId}`)
  const history = parsed(answer)
  for (const file of outputFilesOf(isRecord(history) ? history[promptId] : null)) {
    const key = outputFileKey(file)
    const builds = ownFiles.get(key) ?? new Set<string>()
    rememberBounded(ownFiles, key, builds.add(buildId), MAX_FILES_REMEMBERED)
  }
  return answer
}

function isOwnFile(call: Extract<LocalCall, { kind: 'view' }>, buildId: string): boolean {
  const fromNamedRun = call.promptId === undefined || ownRuns.get(call.promptId) === buildId
  return fromNamedRun && ownFiles.get(outputFileKey(call.file))?.has(buildId) === true
}

async function answerCall(
  buildId: string,
  port: number,
  relay: LocalRelay,
  call: LocalCall,
  appId: string | null,
  pageTest: PageTestGroup | null
): Promise<ComfyDesktopLocalAnswer> {
  switch (call.kind) {
    case 'queue':
      return jsonAnswer(
        200,
        queueViewOf(parsed(await forward(port, '/queue')), (id) => ownRuns.has(id))
      )
    case 'object-info':
      return forward(port, `/object_info/${encodeURIComponent(call.node)}`)
    case 'upload':
      return forward(port, '/upload/image', { method: 'POST', form: uploadForm(call) })
    case 'prompt':
      return sendRun(buildId, port, relay, call, appId, pageTest)
    case 'history':
      return ownRuns.has(call.promptId) ? readRun(buildId, port, call.promptId) : refusal()
    case 'view':
      return isOwnFile(call, buildId)
        ? forward(port, `/view?${new URLSearchParams({ ...call.file })}`, {
            timeoutMs: FILE_TIMEOUT_MS
          })
        : refusal()
    case 'leave-queue':
      return call.promptIds.every((id) => ownRuns.get(id) === buildId)
        ? leaveQueue(port, call)
        : refusal()
    case 'interrupt':
      return ownRuns.has(call.promptId)
        ? forward(port, '/interrupt', { method: 'POST', json: { prompt_id: call.promptId } })
        : refusal()
  }
}

function viewBuildOf(
  call: Extract<LocalCall, { kind: 'view' }>,
  targetId: string | undefined
): string | undefined {
  if (call.promptId !== undefined) return ownRuns.get(call.promptId)
  const builds = [...(ownFiles.get(outputFileKey(call.file)) ?? [])]
  if (targetId !== undefined && builds.includes(targetId)) return targetId
  return builds.length === 1 ? builds[0] : targetId
}

function runBuildOf(call: LocalCall, targetId: string | undefined): string | undefined {
  switch (call.kind) {
    case 'history':
    case 'interrupt':
      return ownRuns.get(call.promptId)
    case 'view':
      return viewBuildOf(call, targetId)
    case 'leave-queue':
      return ownRuns.get(call.promptIds[0] ?? '')
    default:
      return undefined
  }
}

export async function localFetch(
  page: WebContents,
  raw: unknown,
  appId: string | null = null,
  pageTest: PageTestGroup | null = null
): Promise<ComfyDesktopLocalAnswer> {
  const call = readLocalCall(raw)
  if (!call) return refusal()
  const targetId = targetByPage.get(page)?.id
  const buildId = runBuildOf(call, targetId) ?? targetId
  const port = buildId ? runningPortOf(buildId) : null
  if (!buildId || port === null) throw new Error(i18n.t('apps.local.notRunning'))
  noteUse()
  return answerCall(buildId, port, relayFor(buildId, port), call, appId, pageTest)
}

function downloadProgress(name: string): (done: number, total: number) => void {
  let lastSentAt = 0
  return (done, total) => {
    const now = Date.now()
    if (now - lastSentAt < DOWNLOAD_EVENT_GAP_MS && done < total) return
    lastSentAt = now
    sendToPages({ type: 'download', data: { name, done, total } })
  }
}

function trackDownload(
  page: WebContents,
  url: string,
  run: string | null,
  document: number | null
): PageDownload {
  let giveUp = (): void => {}
  const whenGivenUp = new Promise<void>((resolve) => (giveUp = resolve))
  const download: PageDownload = {
    url,
    run,
    document,
    job: null,
    givenUp: false,
    whenGivenUp,
    giveUp: () => {
      download.givenUp = true
      download.job?.release('pause')
      giveUp()
    }
  }
  downloadsByPage.set(page, [...(downloadsByPage.get(page) ?? []), download])
  return download
}

function untrackDownload(page: WebContents, download: PageDownload): void {
  const left = (downloadsByPage.get(page) ?? []).filter((other) => other !== download)
  if (left.length > 0) downloadsByPage.set(page, left)
  else downloadsByPage.delete(page)
}

async function downloadInto(
  installationId: string,
  model: ModelRequest,
  appId: string | null,
  download: PageDownload
): Promise<ComfyDesktopLocalDownload> {
  const starting = startManagedModelJob({
    url: model.url,
    filename: model.name,
    directory: model.folder,
    installationId,
    source: 'app',
    appId,
    validateUrl: isSecurePublicDownloadUrl,
    onProgress: downloadProgress(model.name)
  })
  const job = await Promise.race([starting, download.whenGivenUp.then(() => null)])
  if (!job || download.givenUp) {
    starting.then(
      (late) => late.release('pause'),
      () => {}
    )
    return { state: 'cancelled' }
  }
  download.job = job
  try {
    const outcome = await Promise.race([
      job.completion,
      download.whenGivenUp.then(() => ({ status: 'cancelled' as const }))
    ])
    if (download.givenUp || outcome.status === 'cancelled') return { state: 'cancelled' }
    if (outcome.status === 'completed') return { state: 'done' }
    return { state: 'failed', error: outcome.error }
  } finally {
    job.release()
  }
}

async function readyForModels(
  installationId: string,
  appId: string | null,
  pageTest: PageTestGroup | null
): Promise<boolean> {
  const target = await modelTargetOf(installationId)
  if (!target?.installing || !target.modelsInsideBuild) return target !== null
  await waitForInstall(installationId, appId, pageTest)
  const after = await modelTargetOf(installationId)
  return after !== null && !after.installing
}

export async function localDownload(
  page: WebContents,
  raw: unknown,
  appId: string | null = null,
  pageTest: PageTestGroup | null = null,
  document: number | null = null
): Promise<ComfyDesktopLocalDownload> {
  const model = readModelRequest(raw)
  if (!model) return { state: 'failed', error: i18n.t('apps.local.modelRefused') }
  const target = targetByPage.get(page)
  if (!target) return { state: 'failed', error: i18n.t('apps.local.noBuilds') }
  const download = trackDownload(page, model.url, readRunKey(raw), document)
  try {
    const ready = await Promise.race([
      readyForModels(target.id, appId, pageTest),
      download.whenGivenUp.then(() => null)
    ])
    if (ready === null || download.givenUp) return { state: 'cancelled' }
    if (!ready) return { state: 'failed', error: i18n.t('apps.local.noBuilds') }
    downloadsUnderWay += 1
    try {
      return await downloadInto(target.id, model, appId, download)
    } finally {
      downloadsUnderWay -= 1
      noteUse()
    }
  } finally {
    untrackDownload(page, download)
  }
}

export function cancelLocalDownload(
  page: WebContents,
  raw: unknown,
  document: number | null = null
): boolean {
  const model = readModelRequest(raw)
  const run = readRunKey(raw)
  if (!model || !run) return false
  const asked = (downloadsByPage.get(page) ?? []).filter(
    (download) =>
      !download.givenUp &&
      download.url === model.url &&
      download.run === run &&
      download.document === document
  )
  for (const download of asked) download.giveUp()
  return asked.length > 0
}

export function _resetForTest(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = null
  downloadsUnderWay = 0
  for (const relay of relayByBuild.values()) relay.stop()
  relayByBuild.clear()
  if (watchingSessions) {
    sessionLifecycleEvents.off('changed', stopFollowingStoppedBuilds)
    sessionLifecycleEvents.off('restarting', loseRunsOnRestart)
  }
  watchingSessions = false
  startedHere.clear()
  keptRunning.clear()
  launches.clear()
  installWaits.clear()
  queueChecks.clear()
  for (const retry of settleRetries) clearTimeout(retry)
  settleRetries.clear()
  _resetLocalAppEventsForTest()
  ownRuns.clear()
  ownFiles.clear()
}
