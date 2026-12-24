import {
  EVENTS,
  TELEMETRY_DIAGNOSTIC_PREFIX
} from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { randomUUID } from 'node:crypto'
import { app } from 'electron'
import { PostHog } from 'posthog-node'
import {
  parseProactiveGreetingAttribution,
  proactiveGreetingExposureKey,
  proactiveGreetingProperties,
  PROACTIVE_GREETING_FLAG
} from './proactiveGreetingTelemetry'
import { AsyncLocalStorage } from 'node:async_hooks'
import { setDatadogConsent, setDatadogUser } from './datadog'

export type FeatureFlagValue = string | boolean

export type OpsFlagFetchResult =
  { kind: 'value'; value: FeatureFlagValue; payload: unknown } | { kind: 'unreachable' }
import {
  DEFAULT_POSTHOG_API_KEY,
  DEFAULT_POSTHOG_HOST,
  isPostHogFlagDisabled as isFlagDisabled,
  isPostHogFlagEnabled as isFlagEnabled
} from '@comfyorg/desktop-host-contract/src/shared/posthogConfig'
import { isDatadogMirroredEvent } from '@comfyorg/desktop-host-contract/src/shared/datadogMirroredEvents'
import {
  TELEMETRY_ORIGIN_KEY,
  telemetryAttributionOf,
  withDefaultTelemetryOrigin
} from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'
import { bucketError as sharedBucketError } from '@comfyorg/desktop-host-contract/src/shared/errorBucket'
import {
  buildErrorFields,
  ERROR_MESSAGE_MAX,
  ERROR_STACK_MAX
} from '@comfyorg/desktop-host-contract/src/shared/errorEvent'
import {
  normalizeExceptionContext,
  scrubAll
} from '@comfyorg/desktop-host-contract/src/shared/piiScrub'
import {
  clearPersistedUnmergeableAnonymousEpoch,
  hasPersistedUnmergeableAnonymousEpoch,
  persistUnmergeableAnonymousEpoch,
  rotatePersistedAnonymousDistinctId
} from './anonymousIdentity'
import { normalizePostHogUserId } from './opaqueIdentifier'
import { withFileUrlFrames } from './stackFrameFileUrls'
import { decideTelemetryVolume, TELEMETRY_SAMPLE_RATE_PROPERTY } from './telemetryVolumePolicy'
import type { CloudUserTier } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { SmartAppControlState } from './smartAppControl'
import { recordIpcInvocation } from './e2eOverrides'
import {
  clearPendingIdentityMerges,
  type PendingIdentityProperties,
  readPendingIdentityMerges,
  reservePendingIdentityMerge
} from './pendingIdentityMerge'

export type TelemetryValue = boolean | number | string | null | undefined
export type TelemetryRecord = Record<string, TelemetryValue>
export type TelemetryContext = Record<
  string,
  TelemetryValue | TelemetryValue[] | TelemetryRecord | TelemetryRecord[]
>

type RelayChannel = 'telemetry-action-from-main' | 'dd-error'

interface RelayMessage {
  channel: RelayChannel
  data: unknown
}

export const RELAY_BUFFER_CAP = 200
export const RELAY_READY_FALLBACK_MS = 2_000
const RELAY_DROPPED_EVENT = EVENTS.TELEMETRY.RELAY_DROPPED

const _telemetryRelayTargets = new Set<Electron.WebContents>()
const _readyTelemetryRelayTargets = new Set<Electron.WebContents>()
const _relayReadyFallbackTimers = new Map<Electron.WebContents, ReturnType<typeof setTimeout>>()
const targetedRelayBuffers = new Map<Electron.WebContents, RelayMessage[]>()
let _relayBuffer: RelayMessage[] = []
let _relayDroppedCount = 0
let _reportingRelayDrops = false

function cancelRelayReadyFallback(wc: Electron.WebContents): void {
  const timer = _relayReadyFallbackTimers.get(wc)
  if (timer === undefined) return
  clearTimeout(timer)
  _relayReadyFallbackTimers.delete(wc)
}

function armRelayReadyFallback(wc: Electron.WebContents): void {
  if (!_telemetryRelayTargets.has(wc) || _readyTelemetryRelayTargets.has(wc)) return
  cancelRelayReadyFallback(wc)
  _relayReadyFallbackTimers.set(
    wc,
    setTimeout(() => {
      _relayReadyFallbackTimers.delete(wc)
      markTelemetryRelayTargetReady(wc)
    }, RELAY_READY_FALLBACK_MS)
  )
}

function withdrawRelayReadiness(wc: Electron.WebContents): void {
  cancelRelayReadyFallback(wc)
  _readyTelemetryRelayTargets.delete(wc)
}

function removeRelayTarget(wc: Electron.WebContents): void {
  withdrawRelayReadiness(wc)
  _telemetryRelayTargets.delete(wc)
  targetedRelayBuffers.delete(wc)
}

export function registerTelemetryRelayTarget(wc: Electron.WebContents): void {
  _telemetryRelayTargets.add(wc)
  wc.once('destroyed', () => removeRelayTarget(wc))
  wc.on('did-start-loading', () => withdrawRelayReadiness(wc))
  wc.on('render-process-gone', () => withdrawRelayReadiness(wc))
  wc.on('did-finish-load', () => armRelayReadyFallback(wc))
}

export function unregisterTelemetryRelayTarget(wc: Electron.WebContents): void {
  removeRelayTarget(wc)
}

export function markTelemetryRelayTargetReady(wc: Electron.WebContents): boolean {
  if (!_telemetryRelayTargets.has(wc) || wc.isDestroyed()) return false
  cancelRelayReadyFallback(wc)
  _readyTelemetryRelayTargets.add(wc)
  flushTargetedRelayBuffer(wc)
  flushRelayBuffer()
  return true
}

export function _resetTelemetryRelayTargets(): void {
  for (const timer of _relayReadyFallbackTimers.values()) clearTimeout(timer)
  _relayReadyFallbackTimers.clear()
  _telemetryRelayTargets.clear()
  _readyTelemetryRelayTargets.clear()
  _relayBuffer = []
  targetedRelayBuffers.clear()
  _relayDroppedCount = 0
  _reportingRelayDrops = false
}

export function _relayBufferLength(): number {
  return _relayBuffer.length
}

function activeRelayTarget(): Electron.WebContents | null {
  for (const wc of _readyTelemetryRelayTargets) {
    if (!wc.isDestroyed()) return wc
  }
  return null
}

function bufferRelayMessage(message: RelayMessage, buffer = _relayBuffer): void {
  buffer.push(message)
  if (buffer.length > RELAY_BUFFER_CAP) {
    buffer.shift()
    _relayDroppedCount++
  }
}

function sendRelayMessage(message: RelayMessage, target = activeRelayTarget()): boolean {
  if (!target || target.isDestroyed()) return false
  try {
    target.send(message.channel, message.data)
    return true
  } catch {
    return false
  }
}

function relayToDatadog(message: RelayMessage): void {
  bufferRelayMessage(message)
  flushRelayBuffer()
}

export function relayRunImageOutput(
  target: Electron.WebContents,
  event: string,
  context: TelemetryContext
): void {
  if (
    getConsentState() !== 'granted' ||
    !_telemetryRelayTargets.has(target) ||
    target.isDestroyed()
  )
    return
  const buffer = targetedRelayBuffers.get(target) ?? []
  targetedRelayBuffers.set(target, buffer)
  bufferRelayMessage(
    {
      channel: 'telemetry-action-from-main',
      data: { event, context, mainAlreadyCaptured: true }
    },
    buffer
  )
  flushTargetedRelayBuffer(target)
}

function flushTargetedRelayBuffer(target: Electron.WebContents): void {
  if (!_readyTelemetryRelayTargets.has(target)) return
  const buffer = targetedRelayBuffers.get(target)
  if (!buffer) return
  if (getConsentState() === 'granted' && !drainRelayBuffer(buffer, target)) return
  targetedRelayBuffers.delete(target)
  reportRelayDrops()
}

function drainRelayBuffer(buffer = _relayBuffer, target?: Electron.WebContents): boolean {
  while (buffer.length > 0) {
    if (!sendRelayMessage(buffer[0]!, target)) return false
    buffer.shift()
  }
  return true
}

function flushRelayBuffer(): void {
  if (drainRelayBuffer()) reportRelayDrops()
}

function reportRelayDrops(): void {
  if (_relayDroppedCount === 0 || _reportingRelayDrops) return
  _reportingRelayDrops = true
  try {
    const dropped = _relayDroppedCount
    if (
      _emitWarning(RELAY_DROPPED_EVENT, { dropped_count: dropped, buffer_cap: RELAY_BUFFER_CAP })
    ) {
      _relayDroppedCount -= dropped
    }
  } finally {
    _reportingRelayDrops = false
  }
}

function discardRelayBuffer(): void {
  _relayBuffer = []
  targetedRelayBuffers.clear()
  _relayDroppedCount = 0
}

export function _resetForTest(): void {
  proactiveGreetingExposures.clear()
  proactiveGreetingAdmissionObservers.clear()
  observedProactiveGreetingActor = null
  observedProactiveGreetingConsentRevision = null
  consentRevision = 0
  client = null
  distinctId = null
  anonymousDistinctId = null
  nextAnonymousDistinctId = null
  boundUserId = null
  firebaseConsensusPending = false
  installationIdProperty = null
  consentState = 'undecided'
  flagEvaluationStaff = false
  flagEvaluationUserTier = null
  flagEvaluationSacState = null
  flagEvaluationAppVersion = null
  flagEvaluationBetaFeatures = null
  pendingSessionStart = null
  pendingStartupEvents = []
  pendingFirstLaunch = null
  pendingPersonSet = null
  pendingPersonSetOnce = null
  pendingUserBinding = null
  quarantinedWrites = []
  defaultEventProperties = {}
  initialized = false
  suppressEmit = false
  quitDrainState = 'idle'
  pendingIdentityMergeFlush = null
  pendingIdentityMergeFileDirty = true
  queuedPendingIdentityMergeIds.clear()
  pendingLoginAttribution = null
  surveyClient = null
  surveyClientConfig = null
  surveySendQueue = Promise.resolve()
}

export function _telemetryRelayTargetCount(): number {
  return _telemetryRelayTargets.size
}

interface PostHogConfig {
  apiKey: string
  host: string
  enabled: boolean
}

function readPostHogConfig(isPackaged: boolean): PostHogConfig {
  const nonBlank = (...values: Array<string | undefined>): string | undefined =>
    values.map((value) => value?.trim()).find((value) => Boolean(value))
  const apiKey =
    (isPackaged
      ? nonBlank(process.env['COMFY_DESKTOP_POSTHOG_API_KEY'])
      : nonBlank(process.env['COMFY_DESKTOP_POSTHOG_API_KEY'], process.env['POSTHOG_API_KEY'])) ??
    DEFAULT_POSTHOG_API_KEY
  const host =
    (isPackaged
      ? nonBlank(process.env['COMFY_DESKTOP_POSTHOG_HOST'])
      : nonBlank(process.env['COMFY_DESKTOP_POSTHOG_HOST'], process.env['POSTHOG_HOST'])) ??
    DEFAULT_POSTHOG_HOST
  const packagedHostIsSafe = (() => {
    if (!isPackaged || !process.env['COMFY_DESKTOP_POSTHOG_HOST']?.trim()) return true
    try {
      const url = new URL(host)
      return url.protocol === 'https:' && !url.username && !url.password
    } catch {
      return false
    }
  })()
  if (!packagedHostIsSafe) {
    console.warn('Rejecting unsafe COMFY_DESKTOP_POSTHOG_HOST; PostHog is disabled')
  }
  if (
    isPackaged &&
    (process.env['POSTHOG_API_KEY']?.trim() || process.env['POSTHOG_HOST']?.trim())
  ) {
    console.warn(
      'Packaged Comfy Desktop ignores generic POSTHOG_API_KEY/POSTHOG_HOST; use COMFY_DESKTOP_POSTHOG_* overrides'
    )
  }
  if (isPackaged && isFlagDisabled(process.env['POSTHOG_ENABLED'])) {
    console.warn('Packaged Comfy Desktop was disabled by the inherited POSTHOG_ENABLED opt-out')
  }
  const enabled =
    !isFlagDisabled(process.env['COMFY_DESKTOP_POSTHOG_ENABLED']) &&
    !isFlagDisabled(process.env['POSTHOG_ENABLED']) &&
    packagedHostIsSafe &&
    apiKey.length > 0
  return { apiKey, host, enabled }
}

let client: PostHog | null = null
let surveyClient: PostHog | null = null
let surveyClientConfig: Pick<PostHogConfig, 'apiKey' | 'host'> | null = null
let surveySendQueue: Promise<unknown> = Promise.resolve()
let distinctId: string | null = null
let bootstrapTimeMs: number = Date.now()
let initialized = false
let suppressEmit = false

let firebaseConsensusPending = false

export function isFirebaseConsensusPending(): boolean {
  return firebaseConsensusPending
}

function canEmit(): boolean {
  return !suppressEmit && client !== null
}

let defaultEventProperties: Record<string, TelemetryValue> = {}

export const DEFAULT_EVENT_PROPERTY_NAMES: ReadonlySet<string> = new Set([
  'app_version',
  'app_channel',
  'app_env',
  'env',
  'is_packaged',
  'platform',
  'arch',
  'client',
  'installation_id',
  'sac_state',
  TELEMETRY_ORIGIN_KEY
])

export type Deployment = 'local' | 'cloud' | 'remote'

export function asDeployment(value: unknown): Deployment | null {
  return value === 'local' || value === 'cloud' || value === 'remote' ? value : null
}

export function deriveAppChannel(appVersion: string): string {
  if (!appVersion) return 'unknown'
  const v = appVersion.toLowerCase()
  if (v.includes('-beta')) return 'beta'
  if (v.includes('-canary')) return 'canary'
  if (v.includes('-alpha')) return 'alpha'
  if (/[a-z]/.test(v.split('+')[0]?.split('-').slice(1).join('-') || '')) return 'unknown'
  return 'stable'
}

export type ConsentState = 'granted' | 'denied' | 'undecided'

let consentState: ConsentState = 'undecided'

let flagEvaluationStaff = false

let flagEvaluationUserTier: Exclude<CloudUserTier, 'unknown'> | null = null

let flagEvaluationSacState: SmartAppControlState | null = null

let flagEvaluationAppVersion: string | null = null

let flagEvaluationBetaFeatures: boolean | null = null

export function setFlagEvaluationBetaFeatures(enabled: boolean): void {
  flagEvaluationBetaFeatures = enabled
}

export function setFlagEvaluationStaff(isStaff: boolean): void {
  flagEvaluationStaff = isStaff
}

export function sendsStaffProperty(isStaff: boolean): boolean {
  return consentState === 'granted' && isStaff
}

export function setFlagEvaluationUserTier(tier: CloudUserTier): void {
  flagEvaluationUserTier = tier === 'unknown' ? null : tier
}

export function setSmartAppControlState(state: SmartAppControlState): void {
  flagEvaluationSacState = state
  defaultEventProperties = { ...defaultEventProperties, sac_state: state }
}

function opsFlagPersonProperties(): Record<string, string> {
  const properties: Record<string, string> = {}
  if (flagEvaluationAppVersion) properties['app_version'] = flagEvaluationAppVersion
  properties['platform'] = process.platform
  if (flagEvaluationSacState) properties['sac_state'] = flagEvaluationSacState
  if (flagEvaluationBetaFeatures !== null) {
    properties['beta_features'] = flagEvaluationBetaFeatures ? 'on' : 'off'
  }
  if (sendsStaffProperty(flagEvaluationStaff)) properties['comfy_staff'] = 'true'
  if (consentState === 'granted' && flagEvaluationUserTier) {
    properties['user_tier'] = flagEvaluationUserTier
  }
  return properties
}

const PRE_CONSENT_ALLOWED_EVENTS: ReadonlySet<string> = new Set([EVENTS.FIRST_USE.CONSENT_DECISION])

function isAllowedToFire(event: string): boolean {
  if (PRE_CONSENT_ALLOWED_EVENTS.has(event)) return true
  if (consentState === 'granted') return true
  return false
}

const RATE_LIMIT_COUNT = 60
const RATE_LIMIT_WINDOW_MS = 60_000
const SESSION_EVENT_CAP = 5_000
export const EXCEPTION_REPEAT_CAP = 5
const _rateLimitStamps: Map<string, number[]> = new Map()
const _rateLimitWarned: Set<string> = new Set()
const _exceptionRepeatCounts: Map<string, number> = new Map()
const _exceptionRepeatCapWarned: Set<string> = new Set()
let _eventsCapturedThisProcess = 0
let _sessionCapWarned = false

function _bypassRateLimit(event: string): boolean {
  return event.endsWith('.error') || event.startsWith(TELEMETRY_DIAGNOSTIC_PREFIX)
}

function postHogProperties(context: TelemetryContext, verifiedActor?: string): TelemetryContext {
  const appEnv = defaultEventProperties.app_env
  const properties = {
    ...defaultEventProperties,
    ...context,
    client: 'desktop',
    env: defaultEventProperties.env,
    app_env: appEnv
  }
  if (verifiedActor || boundUserId) return properties
  return { ...properties, $process_person_profile: false }
}

function _emitWarning(event: string, warning: TelemetryContext): boolean {
  if (!canEmit() || !distinctId || !isAllowedToFire(event) || firebaseWritesQuarantined())
    return false
  const properties = withDefaultTelemetryOrigin(warning, 'desktop_main')
  try {
    client!.capture({
      distinctId,
      event,
      properties: postHogProperties(properties)
    })
    forwardToRenderer(event, properties)
    return true
  } catch {
    return false
  }
}

function _checkRateLimit(event: string): boolean {
  if (_eventsCapturedThisProcess >= SESSION_EVENT_CAP) {
    if (!_sessionCapWarned) {
      _sessionCapWarned = true
      _emitWarning(EVENTS.TELEMETRY.SESSION_CAP_HIT, {
        cap: SESSION_EVENT_CAP,
        last_event: event
      })
    }
    return false
  }
  if (_bypassRateLimit(event)) return true
  const now = Date.now()
  let stamps = _rateLimitStamps.get(event)
  if (!stamps) {
    stamps = []
    _rateLimitStamps.set(event, stamps)
  }
  while (stamps.length > 0 && stamps[0]! < now - RATE_LIMIT_WINDOW_MS) {
    stamps.shift()
  }
  if (stamps.length >= RATE_LIMIT_COUNT) {
    if (!_rateLimitWarned.has(event)) {
      _rateLimitWarned.add(event)
      _emitWarning(EVENTS.TELEMETRY.RATE_LIMITED, {
        event_name: event,
        limit: RATE_LIMIT_COUNT,
        window_ms: RATE_LIMIT_WINDOW_MS
      })
    }
    return false
  }
  return true
}

function _recordCapturedEvent(event: string): void {
  _eventsCapturedThisProcess++
  if (_bypassRateLimit(event)) return
  const stamps = _rateLimitStamps.get(event) ?? []
  if (!_rateLimitStamps.has(event)) _rateLimitStamps.set(event, stamps)
  stamps.push(Date.now())
}

export function _test_resetVolumeGuards(): void {
  _rateLimitStamps.clear()
  _rateLimitWarned.clear()
  _exceptionRepeatCounts.clear()
  _exceptionRepeatCapWarned.clear()
  _eventsCapturedThisProcess = 0
  _sessionCapWarned = false
}

export function setConsentState(state: ConsentState): void {
  const previous = consentState
  if (state !== previous) ++consentRevision
  consentState = state
  setDatadogConsent(state === 'granted', installationIdProperty)
  if (state !== 'granted') {
    void client?.flush().catch(() => {})
    if (state === 'denied') discardDeferredTelemetry()
    else targetedRelayBuffers.clear()
    publishProactiveGreetingAdmission()
    return
  }
  if (previous !== 'granted') {
    tryFlushDeferred()
  }
  publishProactiveGreetingAdmission()
}

export function getConsentState(): ConsentState {
  return consentState
}

export function setConsent(enabled: boolean): void {
  setConsentState(enabled ? 'granted' : 'denied')
}

export function isInitialized(): boolean {
  return initialized && client !== null
}

export interface InitOptions {
  appVersion: string
  appEnv: string
  deploymentEnv?: 'prod' | 'staging' | 'test' | undefined
  isPackaged: boolean
  sessionStartProps?: Record<string, TelemetryValue>
}

export function initTelemetry(opts: InitOptions): void {
  if (initialized) return
  initialized = true
  bootstrapTimeMs = Date.now()
  flagEvaluationAppVersion = opts.appVersion

  defaultEventProperties = {
    app_version: opts.appVersion,
    app_channel: deriveAppChannel(opts.appVersion),
    app_env: opts.appEnv,
    env: opts.deploymentEnv,
    is_packaged: opts.isPackaged,
    platform: process.platform,
    arch: process.arch
  }

  const e2ePort =
    !opts.isPackaged && process.env['E2E'] === '1' ? Number(process.env['E2E_POSTHOG_PORT']) : 0
  const captureLocally = Number.isInteger(e2ePort) && e2ePort > 0 && e2ePort <= 65_535
  const cfg = captureLocally
    ? { apiKey: 'phc_desktop_e2e', host: `http://127.0.0.1:${e2ePort}`, enabled: true }
    : readPostHogConfig(opts.isPackaged)
  suppressEmit = !opts.isPackaged && !captureLocally
  if (!cfg.enabled) return

  try {
    client = new PostHog(cfg.apiKey, {
      host: cfg.host,
      flushAt: 20,
      flushInterval: 10_000,
      featureFlagsRequestTimeoutMs: 10_000,
      disableGeoip: false
    })
    surveyClientConfig = { apiKey: cfg.apiKey, host: cfg.host }
    client.on('flush', acknowledgeDeliveredIdentityMerges)
    client.on('error', () => {
      queuedPendingIdentityMergeIds.clear()
      pendingIdentityMergeFileDirty = true
    })
  } catch {
    client = null
  }

  pendingSessionStart = {
    ...opts.sessionStartProps,
    launch_id: launchId,
    app_env: opts.appEnv,
    app_version: opts.appVersion,
    is_packaged: opts.isPackaged
  }
}

export const launchId = randomUUID()

let pendingSessionStart: Record<string, TelemetryValue> | null = null
let pendingStartupEvents: { event: string; properties: TelemetryContext }[] = []

export function stageStartupEvent(event: string, properties: TelemetryContext = {}): void {
  if (consentState === 'denied') return
  pendingStartupEvents.push({ event, properties })
  tryFlushDeferred()
}

let pendingFirstLaunch: TelemetryContext | null = null
let pendingPersonSet: Record<string, TelemetryValue> | null = null
let pendingPersonSetOnce: Record<string, TelemetryValue> | null = null

interface PendingUserBinding {
  userId: string
  emitLoginEvent: boolean
  properties: Record<string, TelemetryValue>
}

let pendingUserBinding: PendingUserBinding | null = null

const FIREBASE_LOGIN_ATTRIBUTION_EVENT = EVENTS.IDENTITY.LOGIN_ATTRIBUTED

let pendingLoginAttribution: { userId: string; context: TelemetryContext } | null = null

export function stageLoginAttribution(userId: string, context: TelemetryContext): void {
  if (consentState === 'denied') return
  pendingLoginAttribution = { userId, context }
}

function emitStagedLoginAttribution(confirmedUserId: string): void {
  if (!pendingLoginAttribution) return
  const { userId, context } = pendingLoginAttribution
  pendingLoginAttribution = null
  if (userId === confirmedUserId) capture(FIREBASE_LOGIN_ATTRIBUTION_EVENT, context)
}

interface QuarantinedWrite {
  kind: 'event' | 'exception'
  event?: string
  error?: unknown
  properties: TelemetryContext
  forward: boolean
  timestamp: Date
}

let quarantinedWrites: QuarantinedWrite[] = []
const QUARANTINED_WRITES_CAP = 200

function firebaseWritesQuarantined(): boolean {
  return firebaseConsensusPending && boundUserId !== null
}

function queueQuarantinedWrite(write: QuarantinedWrite): boolean {
  if (quarantinedWrites.length >= QUARANTINED_WRITES_CAP) return false
  quarantinedWrites.push(write)
  return true
}

function flushQuarantinedWrites(): void {
  if (quarantinedWrites.length === 0) return
  const writes = quarantinedWrites
  quarantinedWrites = []
  if (!canEmit() || !distinctId) return
  for (const write of writes) {
    if (write.kind === 'exception') {
      if (consentState === 'granted') deliverException(write.error, write.properties, write.forward)
    } else if (write.event && isAllowedToFire(write.event)) {
      deliverEvent(write.event, write.properties, write.forward, write.timestamp)
    }
  }
}

let anonymousDistinctId: string | null = null
let nextAnonymousDistinctId: string | null = null
let boundUserId: string | null = null
let installationIdProperty: string | null = null
let pendingIdentityMergeFlush: Promise<void> | null = null
let pendingIdentityMergeFileDirty = true
const queuedPendingIdentityMergeIds = new Set<string>()

function discardDeferredTelemetry(): void {
  discardRelayBuffer()
  pendingStartupEvents = []
  pendingSessionStart = null
  pendingFirstLaunch = null
  pendingPersonSet = null
  pendingPersonSetOnce = null
  pendingUserBinding = null
  pendingLoginAttribution = null
  quarantinedWrites = []
}

function acknowledgeDeliveredIdentityMerges(messages: unknown): void {
  if (!Array.isArray(messages)) return
  const delivered = new Set<string>()
  const pending = readPendingIdentityMerges()
  for (const message of messages) {
    if (!message || typeof message !== 'object') continue
    const candidate = message as {
      event?: unknown
      distinct_id?: unknown
      properties?: { $anon_distinct_id?: unknown }
    }
    if (candidate.event !== '$identify' || typeof candidate.distinct_id !== 'string') continue
    const anonymousId = candidate.properties?.$anon_distinct_id
    if (typeof anonymousId !== 'string') continue
    for (const merge of pending) {
      if (merge.userId === candidate.distinct_id && merge.anonymousId === anonymousId) {
        delivered.add(merge.id)
      }
    }
  }
  if (delivered.size > 0 && clearPendingIdentityMerges(delivered)) {
    for (const id of delivered) queuedPendingIdentityMergeIds.delete(id)
  }
}

function flushPendingIdentityMerges(): Promise<void> {
  if (pendingIdentityMergeFlush) return pendingIdentityMergeFlush
  if (!canEmit() || consentState !== 'granted') return Promise.resolve()
  if (!pendingIdentityMergeFileDirty) return Promise.resolve()

  const pending = readPendingIdentityMerges()
  if (pending.length === 0 && queuedPendingIdentityMergeIds.size === 0) {
    pendingIdentityMergeFileDirty = false
    return Promise.resolve()
  }
  const pendingIds = new Set(pending.map((merge) => merge.id))
  for (const id of queuedPendingIdentityMergeIds) {
    if (!pendingIds.has(id)) queuedPendingIdentityMergeIds.delete(id)
  }
  let admittedAny = false
  for (const merge of pending) {
    if (!queuedPendingIdentityMergeIds.has(merge.id)) {
      try {
        client!.identify({
          distinctId: merge.userId,
          properties: {
            $set: merge.personSet,
            ...(merge.personSetOnce ? { $set_once: merge.personSetOnce } : {}),
            $anon_distinct_id: merge.anonymousId
          }
        })
        queuedPendingIdentityMergeIds.add(merge.id)
        admittedAny = true
      } catch {
        continue
      }
    }
  }
  pendingIdentityMergeFileDirty = pending.some(
    (merge) => !queuedPendingIdentityMergeIds.has(merge.id)
  )
  if (!admittedAny && queuedPendingIdentityMergeIds.size === 0) return Promise.resolve()

  const activeClient = client!
  pendingIdentityMergeFlush = activeClient
    .flush()
    .catch(() => {})
    .finally(() => {
      pendingIdentityMergeFlush = null
    })
  return pendingIdentityMergeFlush
}

function tryFlushDeferred(): void {
  if (!canEmit() || !distinctId) return
  if (consentState !== 'granted') return
  if (firebaseWritesQuarantined()) return
  if (boundUserId && (pendingPersonSet || pendingPersonSetOnce)) {
    if (capturePersonProperties(pendingPersonSet, pendingPersonSetOnce)) {
      pendingPersonSet = null
      pendingPersonSetOnce = null
    }
  }
  if (pendingSessionStart && captureEvent(EVENTS.SESSION.STARTED, pendingSessionStart, true)) {
    pendingSessionStart = null
  }
  if (pendingStartupEvents.length > 0) {
    const staged = pendingStartupEvents
    pendingStartupEvents = staged.filter(
      ({ event, properties }) => !captureEvent(event, properties, true)
    )
  }
  if (pendingFirstLaunch && capture(EVENTS.APP.FIRST_LAUNCH, pendingFirstLaunch)) {
    pendingFirstLaunch = null
  }
  if (pendingUserBinding && !firebaseConsensusPending) {
    const { userId, emitLoginEvent, properties } = pendingUserBinding
    pendingUserBinding = null
    applyFirebaseUserBinding(userId, emitLoginEvent, properties)
  }
  void flushPendingIdentityMerges()
}

export function bindAnonymousId(
  anonymousId: string,
  installationId: string,
  properties: Record<string, TelemetryValue> = {}
): void {
  distinctId = anonymousId
  anonymousDistinctId = anonymousId
  nextAnonymousDistinctId = null
  boundUserId = null
  installationIdProperty = installationId
  setDatadogUser(installationId)
  defaultEventProperties = { ...defaultEventProperties, installation_id: installationId }
  if (consentState !== 'denied' && Object.keys(properties).length > 0) {
    pendingPersonSet = {
      ...(pendingPersonSet || {}),
      installation_id: installationId,
      ...properties
    }
  }
  if (canEmit()) tryFlushDeferred()
  publishProactiveGreetingAdmission()
}

function persistablePersonProperties(properties: TelemetryContext): PendingIdentityProperties {
  const persistable: PendingIdentityProperties = {}
  for (const [key, value] of Object.entries(properties)) {
    if (
      value === null ||
      typeof value === 'boolean' ||
      typeof value === 'number' ||
      typeof value === 'string'
    ) {
      persistable[key] = value
    }
  }
  return persistable
}

function queuePendingUserBinding(
  userId: string,
  emitLoginEvent: boolean,
  properties: Record<string, TelemetryValue>
): void {
  const existing = pendingUserBinding?.userId === userId ? pendingUserBinding : null
  pendingUserBinding = {
    userId,
    emitLoginEvent: emitLoginEvent || existing?.emitLoginEvent === true,
    properties: { ...(existing?.properties ?? {}), ...properties }
  }
}

function endFirebaseWriteQuarantine(disposition: 'replay' | 'discard'): void {
  firebaseConsensusPending = false
  if (disposition === 'replay') flushQuarantinedWrites()
  else quarantinedWrites = []
}

function settlePendingPersonBuffersForDetach(): void {
  if (canEmit() && consentState === 'granted' && (pendingPersonSet || pendingPersonSetOnce)) {
    capturePersonProperties(pendingPersonSet, pendingPersonSetOnce)
  }
  pendingPersonSet = null
  pendingPersonSetOnce = null
}

function applyFirebaseUserBinding(
  userId: string,
  emitLoginEvent: boolean,
  properties: Record<string, TelemetryValue> = {}
): void {
  updateFirebaseUserBinding(userId, emitLoginEvent, properties)
  publishProactiveGreetingAdmission()
}

function updateFirebaseUserBinding(
  userId: string,
  emitLoginEvent: boolean,
  properties: Record<string, TelemetryValue>
): void {
  const normalizedUserId = normalizePostHogUserId(userId)
  endFirebaseWriteQuarantine(
    normalizedUserId !== null && normalizedUserId === boundUserId ? 'replay' : 'discard'
  )
  if (!normalizedUserId) return
  if (consentState === 'denied') {
    if (boundUserId && boundUserId !== normalizedUserId) detachFromBoundUser()
    return
  }

  if (!canEmit() || !anonymousDistinctId || !installationIdProperty) {
    queuePendingUserBinding(normalizedUserId, emitLoginEvent, properties)
    return
  }
  if (boundUserId === normalizedUserId) {
    if (Object.keys(properties).length > 0) registerPersonProperties(properties)
    if (emitLoginEvent) capture('app:user_logged_in', { user_id: normalizedUserId })
    emitStagedLoginAttribution(normalizedUserId)
    tryFlushDeferred()
    return
  }
  if (boundUserId) settlePendingPersonBuffersForDetach()
  if (consentState !== 'granted') {
    if (boundUserId) {
      detachFromBoundUser()
      if (!anonymousDistinctId) return
    }
    queuePendingUserBinding(normalizedUserId, emitLoginEvent, properties)
    return
  }

  if (boundUserId) {
    detachFromBoundUser()
    if (!anonymousDistinctId) return
  }

  const personSet = scrubProperties({
    ...(pendingPersonSet || {}),
    ...properties,
    installation_id: installationIdProperty,
    is_authenticated: true
  })
  const personSetOnce = pendingPersonSetOnce
    ? scrubProperties(pendingPersonSetOnce as TelemetryContext)
    : null
  const anonymousId = anonymousDistinctId
  const pendingMerge = reservePendingIdentityMerge({
    anonymousId,
    userId: normalizedUserId,
    installationId: installationIdProperty,
    personSet: persistablePersonProperties(personSet),
    ...(personSetOnce ? { personSetOnce: persistablePersonProperties(personSetOnce) } : {})
  })
  if (!pendingMerge) {
    queuePendingUserBinding(normalizedUserId, emitLoginEvent, properties)
    return
  }
  pendingIdentityMergeFileDirty = true
  const reservedNextAnonymousId = pendingMerge.nextAnonymousId

  distinctId = normalizedUserId
  try {
    client!.identify({
      distinctId: normalizedUserId,
      properties: {
        $set: personSet,
        ...(personSetOnce ? { $set_once: personSetOnce } : {}),
        $anon_distinct_id: anonymousId
      }
    })
    queuedPendingIdentityMergeIds.add(pendingMerge.id)
  } catch {
    anonymousDistinctId = reservedNextAnonymousId
    nextAnonymousDistinctId = null
    distinctId = reservedNextAnonymousId
    queuePendingUserBinding(normalizedUserId, emitLoginEvent, properties)
    return
  }
  boundUserId = normalizedUserId
  nextAnonymousDistinctId = reservedNextAnonymousId
  pendingPersonSet = null
  pendingPersonSetOnce = null
  pendingUserBinding = null
  if (emitLoginEvent) {
    capture('app:user_logged_in', { user_id: normalizedUserId })
  }
  emitStagedLoginAttribution(normalizedUserId)
  tryFlushDeferred()
}

export function applyFirebaseUserConsensus(userId: string): void {
  applyFirebaseUserBinding(userId, false)
}

export function bindUserId(userId: string, properties: Record<string, TelemetryValue> = {}): void {
  applyFirebaseUserBinding(userId, true, properties)
}

export function applyFirebasePendingConsensus(): void {
  firebaseConsensusPending = true
  publishProactiveGreetingAdmission()
}

export function releaseFirebasePendingConsensus(): void {
  endFirebaseWriteQuarantine('replay')
  tryFlushDeferred()
  publishProactiveGreetingAdmission()
}

function detachFromBoundUser(): void {
  endFirebaseWriteQuarantine('discard')
  pendingUserBinding = null
  if (!boundUserId) return
  settlePendingPersonBuffersForDetach()
  if (canEmit() && consentState === 'granted') {
    capturePersonProperties({ is_authenticated: false }, null)
  }
  const safeAnonymousId = nextAnonymousDistinctId ?? rotatePersistedAnonymousDistinctId()
  boundUserId = null
  nextAnonymousDistinctId = null
  if (!safeAnonymousId) {
    distinctId = null
    anonymousDistinctId = null
    return
  }
  anonymousDistinctId = safeAnonymousId
  distinctId = safeAnonymousId
}

export function applyFirebaseAnonymousConsensus(): void {
  pendingLoginAttribution = null
  detachFromBoundUser()
  publishProactiveGreetingAdmission()
}

export function discardUnmergeableAnonymousEpoch(): boolean {
  applyFirebaseAnonymousConsensus()
  const cleanAnonymousId = rotatePersistedAnonymousDistinctId()
  if (!cleanAnonymousId) return false
  anonymousDistinctId = cleanAnonymousId
  distinctId = cleanAnonymousId
  nextAnonymousDistinctId = null
  return clearPersistedUnmergeableAnonymousEpoch()
}

export function hasUnmergeableAnonymousEpoch(): boolean {
  return hasPersistedUnmergeableAnonymousEpoch()
}

export function markAnonymousEpochUnmergeable(): boolean {
  return persistUnmergeableAnonymousEpoch()
}

const MAX_SCRUB_DEPTH = 4

function scrubNestedValue(value: unknown, depth: number): unknown {
  if (typeof value === 'string') return scrubAll(value)
  if (depth >= MAX_SCRUB_DEPTH || !value || typeof value !== 'object') return value
  if (Array.isArray(value)) {
    let changed = false
    const cleaned = value.map((entry) => {
      const next = scrubNestedValue(entry, depth + 1)
      if (next !== entry) changed = true
      return next
    })
    return changed ? cleaned : value
  }
  const proto = Object.getPrototypeOf(value)
  if (proto !== Object.prototype && proto !== null) return value
  const record = value as Record<string, unknown>
  let mutated: Record<string, unknown> | null = null
  for (const key of Object.keys(record)) {
    const entry = record[key]
    const next = scrubNestedValue(entry, depth + 1)
    if (next === entry) continue
    if (!mutated) mutated = { ...record }
    mutated[key] = next
  }
  return mutated ?? value
}

function scrubProperties(properties: TelemetryContext): TelemetryContext {
  return scrubNestedValue(properties, 0) as TelemetryContext
}

function capturePersonProperties(
  set: Record<string, TelemetryValue> | null,
  setOnce: Record<string, TelemetryValue> | null
): boolean {
  if (!canEmit() || !distinctId || !boundUserId) return false
  if (consentState !== 'granted') return false
  if ((!set || Object.keys(set).length === 0) && (!setOnce || Object.keys(setOnce).length === 0)) {
    return true
  }
  const properties: TelemetryContext = {}
  if (set && Object.keys(set).length > 0) {
    ;(properties as Record<string, unknown>).$set = scrubProperties(set as TelemetryContext)
  }
  if (setOnce && Object.keys(setOnce).length > 0) {
    ;(properties as Record<string, unknown>).$set_once = scrubProperties(
      setOnce as TelemetryContext
    )
  }
  return capture(EVENTS.PERSON.SET, properties)
}

const proactiveGreetingExposures = new Set<string>()
const proactiveGreetingAdmissionObservers = new Set<() => void>()
let observedProactiveGreetingActor: string | null = null
let observedProactiveGreetingConsentRevision: number | null = null
let consentRevision = 0

export function getProactiveGreetingConsentRevision(): number | null {
  return canEmit() && consentState === 'granted' ? consentRevision : null
}

export function getProactiveGreetingActor(): string | null {
  if (
    getProactiveGreetingConsentRevision() === null ||
    boundUserId !== distinctId ||
    firebaseWritesQuarantined()
  )
    return null
  return boundUserId
}

export function canEnrollProactiveGreeting(userId: string): boolean {
  return getProactiveGreetingActor() === userId
}

export function observeProactiveGreetingAdmissionChanged(observer: () => void): () => void {
  proactiveGreetingAdmissionObservers.add(observer)
  return () => proactiveGreetingAdmissionObservers.delete(observer)
}

function publishProactiveGreetingAdmission(): void {
  const actor = getProactiveGreetingActor()
  const revision = getProactiveGreetingConsentRevision()
  if (
    actor === observedProactiveGreetingActor &&
    revision === observedProactiveGreetingConsentRevision
  )
    return
  observedProactiveGreetingActor = actor
  observedProactiveGreetingConsentRevision = revision
  for (const observer of proactiveGreetingAdmissionObservers) observer()
}

export function canCaptureVerifiedProactiveGreeting(userId: string): boolean {
  return (
    getProactiveGreetingConsentRevision() !== null &&
    !firebaseConsensusPending &&
    (boundUserId === null || boundUserId === userId)
  )
}

export function enrollProactiveGreeting(
  properties: TelemetryContext,
  verifiedActor?: string
): boolean {
  const event = '$experiment_exposure'
  const attribution = parseProactiveGreetingAttribution(event, properties)
  if (!attribution) return false
  const allowed = verifiedActor
    ? attribution.userId === verifiedActor && canCaptureVerifiedProactiveGreeting(verifiedActor)
    : canEnrollProactiveGreeting(attribution.userId)
  if (!allowed) return false
  if (proactiveGreetingExposures.has(proactiveGreetingExposureKey(attribution))) return true
  return captureEvent(event, properties, false, verifiedActor)
}

export function captureVerifiedProactiveGreeting(
  event: string,
  properties: TelemetryContext,
  verifiedActor: string
): boolean {
  return captureEvent(event, properties, false, verifiedActor)
}

export function capture(event: string, properties: TelemetryContext = {}): boolean {
  return captureEvent(event, properties, false)
}

function captureEvent(
  event: string,
  context: TelemetryContext,
  forward: boolean,
  verifiedActor?: string
): boolean {
  recordIpcInvocation(`telemetry:${event}`, context)
  if (!canEmit() || !(verifiedActor ?? distinctId)) return false
  if (!isAllowedToFire(event)) return false
  const attribution = parseProactiveGreetingAttribution(event, context)
  if (
    attribution === null ||
    (attribution && attribution.userId !== (verifiedActor ?? boundUserId))
  )
    return false
  if (verifiedActor && (!attribution || !canCaptureVerifiedProactiveGreeting(verifiedActor)))
    return false
  const volume = decideTelemetryVolume(event, installationIdProperty)
  if (!volume.send) return false
  const attributed = withDefaultTelemetryOrigin(context, 'desktop_main')
  const properties =
    volume.sampleRate === null
      ? attributed
      : { ...attributed, [TELEMETRY_SAMPLE_RATE_PROPERTY]: volume.sampleRate }
  if (!_checkRateLimit(event)) return false
  if (firebaseWritesQuarantined()) {
    if (
      !queueQuarantinedWrite({ kind: 'event', event, properties, forward, timestamp: new Date() })
    )
      return false
    _recordCapturedEvent(event)
    return true
  }
  if (!deliverEvent(event, properties, forward, null, verifiedActor)) return false
  _recordCapturedEvent(event)
  return true
}

function deliverEvent(
  event: string,
  properties: TelemetryContext,
  forward: boolean,
  timestamp: Date | null,
  verifiedActor?: string
): boolean {
  try {
    const attribution = parseProactiveGreetingAttribution(event, properties)
    if (
      attribution === null ||
      (attribution && attribution.userId !== (verifiedActor ?? boundUserId))
    )
      return false
    const exposureKey =
      attribution && event === '$experiment_exposure'
        ? proactiveGreetingExposureKey(attribution)
        : null
    if (exposureKey && proactiveGreetingExposures.has(exposureKey)) return false
    const merged = postHogProperties(properties, verifiedActor)
    client!.capture({
      distinctId: (verifiedActor ?? distinctId)!,
      event,
      ...(attribution ? { groups: { user_workspace: attribution.groupKey } } : {}),
      properties: {
        ...scrubProperties(merged),
        ...(attribution ? proactiveGreetingProperties(attribution) : {}),
        ...(exposureKey
          ? {
              $feature_flag: PROACTIVE_GREETING_FLAG,
              $feature_flag_response: attribution!.variant
            }
          : {})
      },
      ...(timestamp ? { timestamp } : {})
    })
    if (exposureKey) proactiveGreetingExposures.add(exposureKey)
    if (forward) forwardToRenderer(event, properties)
    return true
  } catch {
    return false
  }
}

const SURVEY_SENT_EVENT = 'survey sent'

function getSurveyClient(): PostHog | null {
  if (surveyClient) return surveyClient
  if (!surveyClientConfig) return null
  try {
    surveyClient = new PostHog(surveyClientConfig.apiKey, {
      host: surveyClientConfig.host,
      disableGeoip: false
    })
  } catch {
    return null
  }
  return surveyClient
}

async function deliverSurveyResponse(
  surveyDistinctId: string,
  properties: TelemetryContext
): Promise<boolean> {
  const sender = getSurveyClient()
  if (!sender) return false
  let failed = false
  const stopWatchingErrors = sender.on('error', () => {
    failed = true
  })
  try {
    await sender.captureImmediate({
      distinctId: surveyDistinctId,
      event: SURVEY_SENT_EVENT,
      properties
    })
  } catch {
    failed = true
  } finally {
    stopWatchingErrors()
  }
  return !failed
}

async function shutdownSurveyClient(): Promise<void> {
  const sender = surveyClient
  surveyClient = null
  surveyClientConfig = null
  if (sender) await sender.shutdown()
}

export async function sendSurveyResponse(properties: TelemetryContext): Promise<boolean> {
  recordIpcInvocation(`telemetry:${SURVEY_SENT_EVENT}`, properties)
  const surveyDistinctId = distinctId
  if (!canEmit() || !surveyDistinctId) return false
  if (!_checkRateLimit(SURVEY_SENT_EVENT)) return false
  if (firebaseWritesQuarantined()) return false
  const merged = postHogProperties(properties)
  const scrubbed = scrubProperties(merged)
  _recordCapturedEvent(SURVEY_SENT_EVENT)
  const send = surveySendQueue.then(() =>
    firebaseWritesQuarantined() || distinctId !== surveyDistinctId
      ? false
      : deliverSurveyResponse(surveyDistinctId, scrubbed)
  )
  surveySendQueue = send
  return send
}

export function captureFirstLaunch(properties: TelemetryContext = {}): void {
  if (consentState === 'denied') return
  if (
    !canEmit() ||
    !distinctId ||
    consentState !== 'granted' ||
    !capture(EVENTS.APP.FIRST_LAUNCH, properties)
  ) {
    pendingFirstLaunch = { ...(pendingFirstLaunch || {}), ...properties }
  }
}

export function registerPersonProperties(properties: Record<string, TelemetryValue>): void {
  if (!canEmit() || consentState === 'denied') return
  if (consentState !== 'granted' || !distinctId || !boundUserId || firebaseWritesQuarantined()) {
    pendingPersonSet = { ...(pendingPersonSet || {}), ...properties }
    return
  }
  capturePersonProperties(properties, null)
}

export function registerPersonPropertiesOnce(properties: Record<string, TelemetryValue>): void {
  if (!canEmit() || consentState === 'denied') return
  if (consentState !== 'granted' || !distinctId || !boundUserId || firebaseWritesQuarantined()) {
    pendingPersonSetOnce = { ...properties, ...(pendingPersonSetOnce || {}) }
    return
  }
  capturePersonProperties(null, properties)
}

export type InstallMethod = 'express' | 'manual' | 'adopt' | 'migrate'

export function captureInstallCompleted(opts: {
  installationId: string
  method: InstallMethod
  express: boolean
}): void {
  emit(EVENTS.INSTALL.COMPLETED, {
    installation_id: opts.installationId,
    method: opts.method,
    express: opts.express
  })
  registerPersonPropertiesOnce({ first_local_install_completed_at: new Date().toISOString() })
}

export function captureException(error: unknown, properties: TelemetryContext = {}): boolean {
  return captureExceptionWrite(error, properties, false)
}

export function captureExceptionAndForward(
  error: unknown,
  properties: TelemetryContext = {}
): boolean {
  return captureExceptionWrite(error, properties, true)
}

function captureExceptionWrite(
  error: unknown,
  context: TelemetryContext,
  forward: boolean
): boolean {
  const properties = withDefaultTelemetryOrigin(context, 'desktop_main')
  if (!canEmit() || !distinctId) return false
  if (consentState !== 'granted') return false
  if (!_checkRateLimit(EVENTS.EXCEPTION.ERROR)) return false
  const repeatKey = exceptionRepeatKey(error)
  if (!_checkExceptionRepeatCap(repeatKey, properties)) return false
  if (firebaseWritesQuarantined()) {
    if (
      !queueQuarantinedWrite({
        kind: 'exception',
        error,
        properties,
        forward,
        timestamp: new Date()
      })
    )
      return false
    _recordCapturedException(repeatKey)
    return true
  }
  if (!deliverException(error, properties, forward)) return false
  _recordCapturedException(repeatKey)
  return true
}

function exceptionRepeatKey(error: unknown): string {
  const source = error instanceof Error ? error : new Error(String(error))
  const name = scrubAll(source.name || 'Error').slice(0, 128)
  const message = scrubAll(source.message || source.name).slice(0, ERROR_MESSAGE_MAX)
  return `${name}: ${message}`
}

function _checkExceptionRepeatCap(key: string, properties: TelemetryContext): boolean {
  if ((_exceptionRepeatCounts.get(key) ?? 0) < EXCEPTION_REPEAT_CAP) return true
  if (!_exceptionRepeatCapWarned.has(key)) {
    _exceptionRepeatCapWarned.add(key)
    _emitWarning(EVENTS.TELEMETRY.EXCEPTION_REPEATS_CAPPED, {
      cap: EXCEPTION_REPEAT_CAP,
      source: typeof properties['source'] === 'string' ? properties['source'] : null
    })
  }
  return false
}

function _recordCapturedException(key: string): void {
  _recordCapturedEvent(EVENTS.EXCEPTION.ERROR)
  _exceptionRepeatCounts.set(key, (_exceptionRepeatCounts.get(key) ?? 0) + 1)
}

function isPostHogExceptionCaptureEnabled(): boolean {
  return isFlagEnabled(process.env['COMFY_DESKTOP_POSTHOG_EXCEPTIONS'])
}

function deliverException(error: unknown, properties: TelemetryContext, forward: boolean): boolean {
  try {
    const source = error instanceof Error ? error : new Error(String(error))
    const safeError = new Error(scrubAll(source.message || source.name).slice(0, ERROR_MESSAGE_MAX))
    safeError.name = scrubAll(source.name || 'Error').slice(0, 128)
    if (source.stack) safeError.stack = scrubAll(source.stack).slice(0, ERROR_STACK_MAX)
    const safeErrorRecord = safeError as Error & Record<string, unknown>
    for (const [key, value] of Object.entries(source).slice(0, 32)) {
      if (typeof value === 'string' && !['message', 'name', 'stack'].includes(key)) {
        safeErrorRecord[scrubAll(key).slice(0, 128)] = scrubAll(value).slice(0, ERROR_MESSAGE_MAX)
      }
    }
    if (isPostHogExceptionCaptureEnabled()) {
      const {
        client: surface,
        env,
        app_env,
        $process_person_profile,
        telemetry_origin,
        origin_role,
        ...context
      } = postHogProperties(properties)
      const reserved = normalizeExceptionContext({
        client: surface,
        env,
        app_env,
        $process_person_profile,
        telemetry_origin,
        origin_role
      })
      const maxKeys = 64 - Object.keys(reserved).length
      client!.captureException(safeError, distinctId!, {
        ...normalizeExceptionContext(context, { maxKeys }),
        ...reserved
      })
    }
    if (forward) forwardExceptionToRenderer(properties, safeError)
    return true
  } catch {
    return false
  }
}

export interface FeatureFlagsAndPayloads {
  flags: Record<string, FeatureFlagValue>
  payloads: Record<string, unknown>
}

function normalizeFlagValues(raw: unknown): Record<string, FeatureFlagValue> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, FeatureFlagValue> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (typeof value === 'string' || typeof value === 'boolean') out[key] = value
  }
  return out
}

function normalizeFlagPayloads(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {}
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value !== undefined) out[key] = value
  }
  return out
}

export async function loadFeatureFlagsAndPayloadsImmediate(
  distinctId: string,
  personProperties: Record<string, string>,
  timeoutMs: number
): Promise<FeatureFlagsAndPayloads> {
  const empty: FeatureFlagsAndPayloads = { flags: {}, payloads: {} }
  if (!client) return empty
  if (consentState !== 'granted') return empty
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    const fetchPromise: Promise<FeatureFlagsAndPayloads> =
      typeof client.getAllFlagsAndPayloads === 'function'
        ? client.getAllFlagsAndPayloads(distinctId, { personProperties }).then((res) => ({
            flags: normalizeFlagValues(res?.featureFlags),
            payloads: normalizeFlagPayloads(res?.featureFlagPayloads)
          }))
        : client
            .getAllFlags(distinctId, { personProperties })
            .then((flags) => ({ flags: normalizeFlagValues(flags), payloads: {} }))
    const timeoutPromise = new Promise<FeatureFlagsAndPayloads>((resolve) => {
      timer = setTimeout(() => resolve(empty), timeoutMs)
    })
    return await Promise.race([fetchPromise, timeoutPromise])
  } catch {
    return empty
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

export async function loadFeatureFlagsImmediate(
  distinctId: string,
  personProperties: Record<string, string>,
  timeoutMs: number
): Promise<Record<string, FeatureFlagValue>> {
  const { flags } = await loadFeatureFlagsAndPayloadsImmediate(
    distinctId,
    personProperties,
    timeoutMs
  )
  return flags
}

type PostHogFeatureFlagResult = NonNullable<Awaited<ReturnType<PostHog['getFeatureFlagResult']>>>

function toOpsFlagValue(
  result: PostHogFeatureFlagResult
): Extract<OpsFlagFetchResult, { kind: 'value' }> {
  return {
    kind: 'value',
    value: result.enabled ? (result.variant ?? true) : false,
    payload: result.payload
  }
}

type LateOpsFlagOutcome = 'value' | 'no_result' | 'rejected'

const OPS_FLAG_LATE_RESULT_EVENT = EVENTS.OPS_FLAG.LATE_RESULT

interface AbandonedOpsFlagFetch {
  key: string
  startedAt: number
  flagPromise: ReturnType<PostHog['getFeatureFlagResult']>
  onLateResult?: (result: Extract<OpsFlagFetchResult, { kind: 'value' }>) => void
}

function observeAbandonedOpsFlagFetch(abandoned: AbandonedOpsFlagFetch): void {
  const report = (outcome: LateOpsFlagOutcome, extra: TelemetryContext = {}): void => {
    try {
      capture(OPS_FLAG_LATE_RESULT_EVENT, {
        flag_key: abandoned.key,
        outcome,
        duration_ms: Date.now() - abandoned.startedAt,
        ...extra
      })
    } catch {}
  }

  void abandoned.flagPromise
    .then(
      (late) => {
        if (!late) {
          report('no_result')
          return
        }
        report('value')
        try {
          abandoned.onLateResult?.(toOpsFlagValue(late))
        } catch {}
      },
      (err: unknown) => report('rejected', { error_bucket: sharedBucketError(err) })
    )
    .catch(() => {})
}

const OPS_FLAG_DEADLINE: unique symbol = Symbol('ops-flag-deadline')

export async function getOpsFlagResult(
  key: string,
  distinctId: string,
  timeoutMs: number,
  onLateResult?: (result: Extract<OpsFlagFetchResult, { kind: 'value' }>) => void
): Promise<OpsFlagFetchResult> {
  if (!client) return { kind: 'unreachable' }
  let timer: ReturnType<typeof setTimeout> | undefined
  const startedAt = Date.now()
  try {
    const flagPromise = client.getFeatureFlagResult(key, distinctId, {
      sendFeatureFlagEvents: false,
      personProperties: opsFlagPersonProperties()
    })
    const timeoutPromise = new Promise<typeof OPS_FLAG_DEADLINE>((resolve) => {
      timer = setTimeout(() => resolve(OPS_FLAG_DEADLINE), timeoutMs)
    })
    const result = await Promise.race([flagPromise, timeoutPromise])
    if (result === OPS_FLAG_DEADLINE) {
      observeAbandonedOpsFlagFetch({ key, startedAt, flagPromise, onLateResult })
      return { kind: 'unreachable' }
    }
    if (!result) return { kind: 'unreachable' }
    return toOpsFlagValue(result)
  } catch {
    return { kind: 'unreachable' }
  } finally {
    if (timer !== undefined) clearTimeout(timer)
  }
}

interface TrackedStepScope {
  failedStage?: string
  failureContext?: TelemetryContext
}

const trackedStepScope = new AsyncLocalStorage<TrackedStepScope>()

export async function trackedStep<T>(
  step: string,
  context: TelemetryContext,
  fn: () => Promise<T>,
  options: { emitError?: boolean; canonicalError?: boolean } = {}
): Promise<T> {
  capture(`${step}.start`, context)
  const t0 = Date.now()
  const canonicalScope: TrackedStepScope | undefined = options.canonicalError ? {} : undefined
  try {
    const result = options.canonicalError
      ? await trackedStepScope.run(canonicalScope!, fn)
      : await fn()
    capture(`${step}.end`, { ...context, duration_ms: Date.now() - t0 })
    return result
  } catch (err) {
    const scope = canonicalScope ?? trackedStepScope.getStore()
    if (scope && !options.canonicalError && !scope.failedStage) {
      scope.failedStage = step
      scope.failureContext = context
    }
    const shouldEmitError =
      options.emitError === true ||
      (options.emitError !== false && (!scope || options.canonicalError))
    if (shouldEmitError) {
      emit(`${step}.error`, {
        ...context,
        ...(scope?.failureContext || {}),
        ...(scope?.failedStage ? { failed_stage: scope.failedStage } : {}),
        duration_ms: Date.now() - t0,
        ...buildErrorFields(err)
      })
    }
    throw err
  }
}

export const bucketError = sharedBucketError

export function forwardToRenderer(event: string, context: TelemetryContext = {}): void {
  if (!isAllowedToFire(event)) return
  if (!isDatadogMirroredEvent(event)) return
  relayToDatadog({
    channel: 'telemetry-action-from-main',
    data: { event, context, mainAlreadyCaptured: true }
  })
}

const FORWARDED_TOKEN_KEYS = [
  'code',
  'outcome',
  'credential_rail',
  'failure_code',
  'mismatch_kind',
  'slot_divergence',
  'surface',
  'upload_failure_cause',
  'widget_cause'
] as const
const FORWARDED_TOKEN = /^[a-z0-9_]{1,64}$/
const FORWARDED_VERSION_KEYS = ['frontend_version'] as const
const FORWARDED_VERSION = /^[0-9A-Za-z.+-]{1,64}$/
const FORWARDED_MIME_TYPE_KEYS = ['file_type'] as const
const FORWARDED_MIME_TYPE = /^[a-z0-9][a-z0-9.+-]{0,63}\/[a-z0-9][a-z0-9.+-]{0,63}$/
const FORWARDED_BYTE_COUNT_KEYS = ['file_size_bytes'] as const

function isForwardedByteCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= -1
}

export function forwardExceptionToRenderer(context: TelemetryContext = {}, error?: Error): void {
  const allowedKeys = [
    'origin',
    'source',
    'forwarded_source',
    'level',
    'reason',
    'exitCode',
    'exit_code',
    'type',
    'error_type'
  ]
  const safeContext: TelemetryContext = { ...telemetryAttributionOf(context) }
  for (const key of allowedKeys) {
    const value = context[key]
    if (!Array.isArray(value)) safeContext[key] = value
  }
  for (const key of FORWARDED_TOKEN_KEYS) {
    const value = context[key]
    if (typeof value === 'string' && FORWARDED_TOKEN.test(value)) safeContext[key] = value
  }
  for (const key of FORWARDED_VERSION_KEYS) {
    const value = context[key]
    if (typeof value === 'string' && FORWARDED_VERSION.test(value)) safeContext[key] = value
  }
  for (const key of FORWARDED_MIME_TYPE_KEYS) {
    const value = context[key]
    if (typeof value === 'string' && FORWARDED_MIME_TYPE.test(value)) safeContext[key] = value
  }
  for (const key of FORWARDED_BYTE_COUNT_KEYS) {
    const value = context[key]
    if (isForwardedByteCount(value)) safeContext[key] = value
  }
  const payload = {
    source: String(
      safeContext['source'] ?? safeContext['forwarded_source'] ?? 'captured-exception'
    ),
    message: error?.message || 'Desktop application exception',
    ...(error?.stack ? { stack: withFileUrlFrames(error.stack) } : {}),
    context: safeContext,
    skipPostHog: true
  }
  relayToDatadog({ channel: 'dd-error', data: payload })
}

export function emit(event: string, context: TelemetryContext = {}): void {
  captureEvent(event, context, true)
}

export async function shutdown(reason: string): Promise<void> {
  if (!client) return
  const uptimeMs = Date.now() - bootstrapTimeMs
  try {
    if (firebaseConsensusPending) releaseFirebasePendingConsensus()
    if (pendingLoginAttribution) {
      const { userId, context } = pendingLoginAttribution
      pendingLoginAttribution = null
      if (boundUserId === null || userId === boundUserId) {
        capture(FIREBASE_LOGIN_ATTRIBUTION_EVENT, context)
      }
    }
    capture(EVENTS.SESSION.ENDED, {
      reason,
      uptime_ms: uptimeMs,
      uptime_seconds: Math.round(uptimeMs / 1000)
    })
  } catch {}
  try {
    await flushPendingIdentityMerges()
    await Promise.all([client.shutdown(), shutdownSurveyClient()])
  } catch {
  } finally {
    client = null
    initialized = false
    publishProactiveGreetingAdmission()
  }
}

let beforeQuitHooked = false
let quitDrainState: 'idle' | 'draining' | 'finished' = 'idle'

const SHUTDOWN_DRAIN_TIMEOUT_MS = 1500

export function installAppHooks(): void {
  if (beforeQuitHooked) return
  beforeQuitHooked = true

  app.on('before-quit', (event) => {
    if (quitDrainState === 'draining') {
      event.preventDefault()
      return
    }
    if (event.defaultPrevented || quitDrainState === 'finished' || !client) return

    quitDrainState = 'draining'
    event.preventDefault()
    const drainPromise = shutdown('quit').catch(() => {})
    let timeout: ReturnType<typeof setTimeout> | undefined
    const timeoutPromise = new Promise<void>((resolve) => {
      timeout = setTimeout(resolve, SHUTDOWN_DRAIN_TIMEOUT_MS)
    })
    void Promise.race([drainPromise, timeoutPromise]).finally(() => {
      clearTimeout(timeout)
      quitDrainState = 'finished'
      app.quit()
    })
  })
}
