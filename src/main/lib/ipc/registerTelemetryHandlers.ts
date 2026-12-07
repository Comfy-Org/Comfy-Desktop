import { ipcMain, type IpcMainEvent, type WebContents, type WebFrameMain } from 'electron'
import { findEntryByComfySender } from '../../host/registry'
import * as mainTelemetry from '../telemetry'
import {
  getFlagAsync as getExperimentFlagAsync,
  recordExposure,
  type ExperimentExposureSource
} from '../experiments'
import { normalizeExceptionContext } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'
import {
  ORIGIN_ROLE_KEY,
  withTelemetryOrigin
} from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'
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

function firebaseAuthReporterFrame(event: IpcMainEvent): WebFrameMain | null {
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
const MAX_TELEMETRY_STRING_LENGTH = 2048
const MAX_TELEMETRY_JSON_STRING_LENGTH = 768 * 1024
const LARGE_JSON_TELEMETRY_KEYS: ReadonlySet<string> = new Set([
  'installs_json',
  'gpus_json',
  'installations_json',
  'latest_snapshot_json',
  'snapshot_diffs_json'
])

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
    if (count++ >= MAX_TELEMETRY_KEYS) break
    const raw = source[key]
    if (isTelemetryValue(raw)) {
      const limit =
        allowLargeJsonStrings && LARGE_JSON_TELEMETRY_KEYS.has(key)
          ? MAX_TELEMETRY_JSON_STRING_LENGTH
          : MAX_TELEMETRY_STRING_LENGTH
      out[key] = clampTelemetryValue(raw, limit)
    } else if (allowArrays) {
      const array = asTelemetryValueArray(raw)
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
  sender: WebContents | undefined
): mainTelemetry.TelemetryContext {
  delete properties['client']
  const comfyEntry = sender ? findEntryByComfySender(sender) : null
  const attributed = comfyEntry
    ? withTelemetryOrigin(properties, 'hosted_frontend')
    : withTelemetryOrigin(properties, 'desktop_renderer', properties[ORIGIN_ROLE_KEY])
  const deployment = mainTelemetry.asDeployment(comfyEntry?.sourceCategory)
  if (deployment !== null) return { ...attributed, deployment }
  if (mainTelemetry.asDeployment(attributed['deployment']) === null) {
    delete attributed['deployment']
  }
  return attributed
}

export function registerTelemetryHandlers(): void {
  ipcMain.on('telemetry:capture', (event, payload: CapturePayload) => {
    const eventName = asString(payload?.event)
    if (!eventName) return
    mainTelemetry.emit(eventName, withPlatformAxes(asProps(payload.properties), event?.sender))
  })

  ipcMain.on('telemetry:captureException', (event, payload: CaptureExceptionPayload) => {
    const message = asString(payload?.message) ?? 'Unknown renderer error'
    const stackStr = asString(payload?.stack)
    const err = new Error(message)
    if (stackStr) err.stack = stackStr
    const properties = withPlatformAxes(asExceptionProps(payload?.properties), event?.sender)
    mainTelemetry.captureExceptionAndForward(err, properties)
  })

  ipcMain.on('telemetry:registerProperties', (_event, properties: unknown) => {
    const props = asPersonProps(properties)
    if (Object.keys(props).length === 0) return
    mainTelemetry.registerPersonProperties(props)
  })

  ipcMain.on('telemetry:firebaseAuthState', (event, payload: unknown) => {
    const frame = firebaseAuthReporterFrame(event)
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
