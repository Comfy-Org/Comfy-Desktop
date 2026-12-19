import {
  isPlatformEvent,
  shellUiEventName
} from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { handleBridge, onBridge } from './comfyBridge'
import {
  app,
  ipcMain,
  type IpcMainEvent,
  type IpcMainInvokeEvent,
  type WebContents,
  type WebFrameMain
} from 'electron'
import { withTelemetryOrigin } from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'
import {
  findEntryByComfySender,
  findEntryByTitleBarSender,
  isPanelSender
} from '../../host/registry'
import * as mainTelemetry from '../telemetry'
import {
  getFlagAsync as getExperimentFlagAsync,
  recordExposure,
  type ExperimentExposureSource
} from '../experiments'
import { normalizeExceptionContext } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'
import { isBenignBrowserErrorMessage } from '@comfyorg/desktop-host-contract/src/shared/benignBrowserErrors'
import { reportFirebaseAuthState } from '../firebaseAuthIdentity'
import type { ComfyDesktop2FirebaseAuthState } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { normalizePostHogUserId } from '../opaqueIdentifier'

interface CapturePayload {
  event?: unknown
  properties?: unknown
}

interface CaptureExceptionPayload {
  message?: unknown
  stack?: unknown
  properties?: unknown
}

function asString(value: unknown): string | null {
  return typeof value === 'string' && value.length > 0 ? value : null
}

function senderMainFrame(event: Pick<IpcMainEvent, 'sender' | 'senderFrame'>): WebFrameMain | null {
  const frame = event.senderFrame
  const mainFrame = event.sender.mainFrame
  if (!frame || frame.processId !== mainFrame.processId || frame.routingId !== mainFrame.routingId)
    return null
  return frame
}

function asFirebaseAuthState(value: unknown): ComfyDesktop2FirebaseAuthState | null {
  if (!value || typeof value !== 'object') return null
  const source = value as Record<string, unknown>
  if (source.status === 'pending' || source.status === 'signed_out') {
    return { status: source.status }
  }
  if (source.status !== 'signed_in') return null
  const userId = normalizePostHogUserId(source.userId)
  if (!userId) return null
  return { status: 'signed_in', userId }
}

function isTelemetryValue(v: unknown): v is mainTelemetry.TelemetryValue {
  return (
    v === null ||
    v === undefined ||
    typeof v === 'boolean' ||
    typeof v === 'number' ||
    typeof v === 'string'
  )
}

const MAX_TELEMETRY_KEYS = 128
const MAX_TELEMETRY_ARRAY_ITEMS = 128
const MAX_TELEMETRY_RECORD_ARRAY_ITEMS = 24
const MAX_TELEMETRY_RECORD_KEYS = 32
const MAX_TELEMETRY_STRING_LENGTH = 2048
const MAX_TELEMETRY_JSON_STRING_LENGTH = 768 * 1024
const LARGE_JSON_TELEMETRY_KEYS: ReadonlySet<string> = new Set([
  'installs_json',
  'gpus_json',
  'installations_json',
  'latest_snapshot_json',
  'snapshot_diffs_json'
])
const SHALLOW_RECORD_ARRAY_KEYS: ReadonlySet<string> = new Set(['shown_items'])
const FORBIDDEN_RECORD_KEYS: ReadonlySet<string> = new Set([
  '__proto__',
  'constructor',
  'prototype'
])

function isSafeScalarTelemetryValue(v: unknown): v is mainTelemetry.TelemetryValue {
  if (v === null || typeof v === 'boolean' || typeof v === 'string') return true
  return typeof v === 'number' && Number.isFinite(v)
}

function clampTelemetryValue(
  v: mainTelemetry.TelemetryValue,
  limit: number = MAX_TELEMETRY_STRING_LENGTH
): mainTelemetry.TelemetryValue {
  return typeof v === 'string' ? v.slice(0, limit) : v
}

function asTelemetryValueArray(v: unknown): mainTelemetry.TelemetryValue[] | null {
  if (!Array.isArray(v)) return null
  const out: mainTelemetry.TelemetryValue[] = []
  for (let i = 0; i < v.length && i < MAX_TELEMETRY_ARRAY_ITEMS; i++) {
    const raw = v[i]
    if (!isTelemetryValue(raw)) return null
    out.push(clampTelemetryValue(raw))
  }
  return out
}

function asShallowTelemetryRecord(v: unknown): mainTelemetry.TelemetryRecord | null {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null
  const proto = Object.getPrototypeOf(v)
  if (proto !== Object.prototype && proto !== null) return null
  const source = v as Record<string, unknown>
  const out: mainTelemetry.TelemetryRecord = {}
  let count = 0
  for (const key of Object.keys(source)) {
    if (FORBIDDEN_RECORD_KEYS.has(key)) return null
    if (count++ >= MAX_TELEMETRY_RECORD_KEYS) break
    const raw = source[key]
    if (raw === undefined) continue
    if (!isSafeScalarTelemetryValue(raw)) return null
    out[key] = clampTelemetryValue(raw)
  }
  return out
}

function asShallowTelemetryRecordArray(v: unknown): mainTelemetry.TelemetryRecord[] | null {
  if (!Array.isArray(v)) return null
  const out: mainTelemetry.TelemetryRecord[] = []
  for (let i = 0; i < v.length && i < MAX_TELEMETRY_RECORD_ARRAY_ITEMS; i++) {
    const record = asShallowTelemetryRecord(v[i])
    if (!record) return null
    out.push(record)
  }
  return out
}

function asTelemetryObject(
  value: unknown,
  allowArrays: true,
  allowLargeJsonStrings: boolean
): mainTelemetry.TelemetryContext
function asTelemetryObject(
  value: unknown,
  allowArrays: false,
  allowLargeJsonStrings: boolean
): Record<string, mainTelemetry.TelemetryValue>
function asTelemetryObject(
  value: unknown,
  allowArrays: boolean,
  allowLargeJsonStrings: boolean
): mainTelemetry.TelemetryContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const source = value as Record<string, unknown>
  const out: mainTelemetry.TelemetryContext = {}
  let count = 0
  for (const key in source) {
    if (!Object.prototype.hasOwnProperty.call(source, key)) continue
    if (FORBIDDEN_RECORD_KEYS.has(key)) continue
    if (count++ >= MAX_TELEMETRY_KEYS) break
    const raw = source[key]
    if (isTelemetryValue(raw)) {
      const limit =
        allowLargeJsonStrings && LARGE_JSON_TELEMETRY_KEYS.has(key)
          ? MAX_TELEMETRY_JSON_STRING_LENGTH
          : MAX_TELEMETRY_STRING_LENGTH
      out[key] = clampTelemetryValue(raw, limit)
    } else if (allowArrays) {
      const array = SHALLOW_RECORD_ARRAY_KEYS.has(key)
        ? (asShallowTelemetryRecordArray(raw) ?? asTelemetryValueArray(raw))
        : asTelemetryValueArray(raw)
      if (array) out[key] = array
    }
  }
  return out
}

function asProps(value: unknown): mainTelemetry.TelemetryContext {
  return asTelemetryObject(value, true, true)
}

function asExceptionProps(value: unknown): mainTelemetry.TelemetryContext {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  return normalizeExceptionContext(
    value as Record<string, unknown>
  ) as mainTelemetry.TelemetryContext
}

function asPersonProps(value: unknown): Record<string, mainTelemetry.TelemetryValue> {
  return asTelemetryObject(value, false, false)
}

function withPlatformAxes(
  properties: mainTelemetry.TelemetryContext,
  sender: WebContents
): mainTelemetry.TelemetryContext {
  delete properties['client']
  const comfyEntry = findEntryByComfySender(sender)
  const deployment = mainTelemetry.asDeployment(comfyEntry?.sourceCategory)
  if (deployment !== null) properties['deployment'] = deployment
  else if (mainTelemetry.asDeployment(properties['deployment']) === null)
    delete properties['deployment']

  if (comfyEntry) return withTelemetryOrigin(properties, 'hosted_frontend')
  if (isPanelSender(sender)) return withTelemetryOrigin(properties, 'desktop_renderer', 'panel')
  if (findEntryByTitleBarSender(sender))
    return withTelemetryOrigin(properties, 'desktop_renderer', 'title-bar')
  return withTelemetryOrigin(properties, 'unknown')
}

const RUN_IMAGE_OUTCOMES = new Set([
  'visible',
  'cache_only',
  'freshness_unknown',
  'submission_failed',
  'execution_failed',
  'cancelled',
  'timed_out',
  'queue_status_unknown'
])
const RUN_IMAGE_DEADLINE_MS = 120_000

function isLocalRunImageOutputEnabled(event: IpcMainInvokeEvent): boolean {
  try {
    if (mainTelemetry.getConsentState() !== 'granted' || !senderMainFrame(event)) return false
    const entry = findEntryByComfySender(event.sender)
    return entry?.sourceCategory === 'local' && Boolean(entry.installationId)
  } catch {
    return false
  }
}

function forwardRunImageOutput(event: IpcMainEvent, payload: unknown): void {
  if (mainTelemetry.getConsentState() !== 'granted' || !senderMainFrame(event)) return
  if (!payload || typeof payload !== 'object' || !('name' in payload) || !('properties' in payload))
    return
  const { name, properties } = payload
  if (
    name !== 'app:workflow_run_image_output_started' &&
    name !== 'app:workflow_run_image_output_resolved'
  )
    return
  if (!properties || typeof properties !== 'object') return
  const {
    started_at_unix_ms: start,
    duration_ms: duration,
    outcome
  } = properties as Record<string, unknown>
  const now = Date.now()
  if (
    typeof start !== 'number' ||
    !Number.isFinite(start) ||
    start < now - 300_000 ||
    start > now + 1_000
  )
    return
  if (
    typeof duration !== 'number' ||
    !Number.isFinite(duration) ||
    duration < 0 ||
    duration > RUN_IMAGE_DEADLINE_MS
  )
    return
  if (name === 'app:workflow_run_image_output_started') {
    if (duration !== 1 || outcome !== undefined) return
  } else if (
    typeof outcome !== 'string' ||
    !RUN_IMAGE_OUTCOMES.has(outcome) ||
    ((outcome === 'timed_out' || outcome === 'queue_status_unknown') &&
      duration !== RUN_IMAGE_DEADLINE_MS)
  )
    return

  const entry = findEntryByComfySender(event.sender)
  if (
    !entry?.installationId ||
    (entry.sourceCategory !== 'local' && entry.sourceCategory !== 'cloud')
  )
    return
  mainTelemetry.relayRunImageOutput(entry.titleBarView.webContents, name, {
    telemetry_origin: 'hosted_frontend',
    surface: 'vue_graph',
    output_kind: 'persisted_image',
    workspace_target: 'desktop',
    product_version: app.getVersion(),
    execution_mode: entry.sourceCategory,
    started_at_unix_ms: start,
    duration_ms: duration,
    ...(outcome === undefined ? {} : { outcome })
  })
}

export function registerTelemetryHandlers(): void {
  onBridge('telemetry:runImageOutput', forwardRunImageOutput)
  handleBridge('telemetry:localRunImageOutputEnabled', false, isLocalRunImageOutputEnabled)
  onBridge('telemetry:capture', (event, payload: CapturePayload) => {
    const name = asString(payload?.event)
    if (!name) return
    const eventName = shellUiEventName(name)
    if (eventName.startsWith('comfy.platform.') && !isPlatformEvent(eventName)) return
    mainTelemetry.emit(eventName, withPlatformAxes(asProps(payload.properties), event.sender))
  })

  onBridge('telemetry:captureException', (event, payload: CaptureExceptionPayload) => {
    const message = asString(payload?.message) ?? 'Unknown renderer error'
    if (isBenignBrowserErrorMessage(message)) return
    const stackStr = asString(payload?.stack)
    const err = new Error(message)
    if (stackStr) err.stack = stackStr
    const properties = withPlatformAxes(asExceptionProps(payload?.properties), event.sender)
    mainTelemetry.captureExceptionAndForward(err, properties)
  })

  ipcMain.on('telemetry:relayReady', (event) => {
    if (event?.sender) mainTelemetry.markTelemetryRelayTargetReady(event.sender)
  })

  ipcMain.on('telemetry:registerProperties', (_event, properties: unknown) => {
    const props = asPersonProps(properties)
    if (Object.keys(props).length === 0) return
    mainTelemetry.registerPersonProperties(props)
  })

  onBridge('telemetry:firebaseAuthState', (event, payload: unknown) => {
    const frame = senderMainFrame(event)
    if (!frame) return
    const state = asFirebaseAuthState(payload)
    if (!state) return
    reportFirebaseAuthState(
      event.sender,
      { processId: frame.processId, routingId: frame.routingId },
      state
    )
  })

  ipcMain.handle('telemetry:getExperimentFlag', async (_event, key: unknown) => {
    const flagKey = asString(key)
    if (!flagKey) return null
    const value = await getExperimentFlagAsync(flagKey)
    return value === undefined ? null : value
  })

  ipcMain.on('telemetry:recordExposure', (_event, payload: unknown) => {
    if (!payload || typeof payload !== 'object') return
    const p = payload as Record<string, unknown>
    const experimentKey = asString(p.experimentKey)
    const variant = asString(p.variant)
    const sourceStr = asString(p.source)
    if (!experimentKey || !variant) return
    const source: ExperimentExposureSource =
      sourceStr === 'remote' ? 'remote' : sourceStr === 'fallback' ? 'fallback' : 'cache'
    recordExposure(experimentKey, variant, source)
  })
}
