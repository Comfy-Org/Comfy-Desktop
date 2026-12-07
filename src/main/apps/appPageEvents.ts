import { APP_ID_PATTERN } from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import { withTelemetryOrigin } from '@comfyorg/desktop-host-contract/src/shared/telemetryOrigin'
import * as mainTelemetry from '../lib/telemetry'
import type { TelemetryContext } from '../lib/telemetry'
import { pageTestPropertiesOf } from './pageTest'
import type { PageTestGroup } from './pageTest'
import { pageEndedRun, RUN_FINISHED_EVENT } from './localAppEvents'
import type { RunOutcome } from './localAppEvents'

export const APP_PAGE_EVENT_PREFIX = 'comfy.desktop.apps.'
export const MAX_PAGE_EVENT_PROPERTIES = 16
export const PAGE_EVENTS_PER_MINUTE = 60
export const PAGE_EVENTS_PER_SESSION = 1_000
export const PAGE_RUN_FINISHED_PER_MINUTE = 20
const MINUTE_MS = 60_000

const EVENT_NAME = /^[a-z][a-z0-9_]{0,47}$/
const PROPERTY_NAME = /^[a-z][a-z0-9_]{0,31}$/
const SLUG = /^[a-z0-9][a-z0-9._-]{0,63}$/

export const DESKTOP_APP_EVENTS: ReadonlySet<string> = new Set([
  'app_opened',
  'app_page_failed',
  'run_finished',
  'setup'
])
export const UNLIMITED_EVENT_NAMES: ReadonlySet<string> = new Set(['error'])
const RUN_OUTCOMES: ReadonlySet<string> = new Set<RunOutcome>([
  'success',
  'failed',
  'cancelled',
  'refused'
])
const DESKTOP_PROPERTIES: ReadonlySet<string> = new Set([
  'app',
  'app_id',
  'page_test_key',
  'page_test_variant'
])

type PropertyValue = boolean | number | string

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function propertyValue(value: unknown): PropertyValue | undefined {
  if (typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : undefined
  if (typeof value === 'string') return SLUG.test(value) ? value : undefined
  return undefined
}

function isPageProperty(key: string): boolean {
  return (
    PROPERTY_NAME.test(key) &&
    !DESKTOP_PROPERTIES.has(key) &&
    !mainTelemetry.DEFAULT_EVENT_PROPERTY_NAMES.has(key)
  )
}

function pagePropertiesOf(props: unknown): TelemetryContext {
  const properties: TelemetryContext = {}
  let kept = 0
  for (const [key, raw] of Object.entries(isPlainRecord(props) ? props : {})) {
    if (kept === MAX_PAGE_EVENT_PROPERTIES) break
    if (!isPageProperty(key)) continue
    const value = propertyValue(raw)
    if (value === undefined) continue
    properties[key] = value
    kept++
  }
  return properties
}

function isRunOutcome(value: unknown): value is RunOutcome {
  return typeof value === 'string' && RUN_OUTCOMES.has(value)
}

function cloudRunFinishedOf(props: unknown): TelemetryContext | null {
  if (!isPlainRecord(props) || props['where'] !== 'cloud') return null
  const outcome = props['outcome']
  return isRunOutcome(outcome) ? { where: 'cloud', outcome } : null
}

function endLocalRequest(props: Record<string, unknown>, appId: string | null): boolean {
  if (appId === null || !APP_ID_PATTERN.test(appId)) return false
  const { outcome, prompt_id: promptId } = props
  return (
    isRunOutcome(outcome) && typeof promptId === 'string' && pageEndedRun(promptId, appId, outcome)
  )
}

function pageEventPropertiesOf(name: string, props: unknown): TelemetryContext | null {
  if (name === 'run_finished') return cloudRunFinishedOf(props)
  return DESKTOP_APP_EVENTS.has(name) ? null : pagePropertiesOf(props)
}

export interface CheckedPageEvent {
  event: string
  properties: TelemetryContext
}

export function checkAppPageEvent(
  name: unknown,
  props: unknown,
  appId: string | null,
  pageTest: PageTestGroup | null = null
): CheckedPageEvent | null {
  if (typeof name !== 'string' || !EVENT_NAME.test(name) || UNLIMITED_EVENT_NAMES.has(name)) {
    return null
  }
  if (appId === null || !APP_ID_PATTERN.test(appId)) return null
  const properties = pageEventPropertiesOf(name, props)
  if (!properties) return null
  properties['app_id'] = appId
  Object.assign(properties, pageTestPropertiesOf(pageTest))
  return { event: `${APP_PAGE_EVENT_PREFIX}${name}`, properties }
}

const sentThisMinute = new Map<string, number[]>()
let sentThisSession = 0

function recentFor(key: string, now: number): number[] {
  const recent = (sentThisMinute.get(key) ?? []).filter((at) => at > now - MINUTE_MS)
  sentThisMinute.set(key, recent)
  return recent
}

function isUnderPageLimits(appId: string, event: string, now: number): boolean {
  return (
    sentThisSession < PAGE_EVENTS_PER_SESSION &&
    recentFor(appId, now).length < PAGE_EVENTS_PER_MINUTE &&
    (event !== RUN_FINISHED_EVENT || recentFor(event, now).length < PAGE_RUN_FINISHED_PER_MINUTE)
  )
}

function countSent(appId: string, event: string, now: number): void {
  recentFor(appId, now).push(now)
  if (event === RUN_FINISHED_EVENT) recentFor(event, now).push(now)
  sentThisSession++
}

export function _resetPageEventLimitsForTest(): void {
  sentThisMinute.clear()
  sentThisSession = 0
}

export function trackAppPageEvent(
  name: unknown,
  props: unknown,
  appId: string | null,
  pageTest: PageTestGroup | null = null
): boolean {
  try {
    const now = Date.now()
    if (name === 'run_finished' && isPlainRecord(props) && props['where'] === 'local') {
      if (appId === null || !isUnderPageLimits(appId, RUN_FINISHED_EVENT, now)) return false
      if (!endLocalRequest(props, appId)) return false
      countSent(appId, RUN_FINISHED_EVENT, now)
      return true
    }
    const checked = checkAppPageEvent(name, props, appId, pageTest)
    if (!checked || appId === null || !isUnderPageLimits(appId, checked.event, now)) return false
    const sent = mainTelemetry.capture(
      checked.event,
      withTelemetryOrigin(checked.properties, 'app_page')
    )
    if (sent) countSent(appId, checked.event, now)
    return sent
  } catch {
    return false
  }
}
