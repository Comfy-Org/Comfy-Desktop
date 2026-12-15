import { app } from 'electron'
import {
  DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY,
  parseTemplateSearchOpenMode,
  parseTemplateSearchShowMoreRelated,
  type TemplateSearchConfig,
  type TemplateSearchOpenMode,
  type TemplateSearchShowMoreRelated
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { makeOpsFlag } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

export {
  DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY
}

export const TEMPLATE_SEARCH_FORCE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE'
export const TEMPLATE_SEARCH_OPEN_MODE_ENV = 'COMFY_DESKTOP_TEMPLATE_OPEN_MODE'
export const TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV =
  'COMFY_DESKTOP_TEMPLATE_SEARCH_SHOW_MORE_RELATED'
export const TEMPLATE_SEARCH_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const ENABLED_VARIANTS: ReadonlySet<string> = new Set(['on', 'true', 'treatment', 'semantic_v1'])

const FALLBACK_CONFIG: TemplateSearchConfig = {
  enabled: false,
  templateOpenMode: DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  showMoreRelated: DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED
}

function savedTooOld(fetchedAt: number | undefined): boolean {
  return fetchedAt !== undefined && Date.now() - fetchedAt > TEMPLATE_SEARCH_SAVED_MAX_AGE_MS
}

export function parseTemplateSearchFlagValue(
  value: FeatureFlagValue | undefined,
  fetchedAt?: number
): boolean | undefined {
  if (savedTooOld(fetchedAt) || value === undefined) return undefined
  if (typeof value === 'boolean') return value
  return ENABLED_VARIANTS.has(value.trim().toLowerCase())
}

function payloadRecordOf(payload: unknown): Record<string, unknown> | null {
  let candidate: unknown = payload
  if (typeof candidate === 'string') {
    const trimmed = candidate.trim()
    if (!trimmed) return null
    try {
      candidate = JSON.parse(trimmed)
    } catch {
      return null
    }
  }
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null
  }
  return candidate as Record<string, unknown>
}

export function parseTemplateSearchFlagPayload(payload: unknown): TemplateSearchOpenMode {
  if (typeof payload === 'string') {
    const direct = parseTemplateSearchOpenMode(payload)
    if (direct) return direct
  }
  const record = payloadRecordOf(payload)
  if (!record) return DEFAULT_TEMPLATE_SEARCH_OPEN_MODE
  return (
    parseTemplateSearchOpenMode(record.template_open_mode) ??
    parseTemplateSearchOpenMode(record.open_mode) ??
    parseTemplateSearchOpenMode(record.templateOpenMode) ??
    DEFAULT_TEMPLATE_SEARCH_OPEN_MODE
  )
}

export function parseTemplateSearchShowMoreRelatedPayload(
  payload: unknown
): TemplateSearchShowMoreRelated {
  const record = payloadRecordOf(payload)
  if (!record) return DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED
  return (
    parseTemplateSearchShowMoreRelated(record.show_more_related) ??
    parseTemplateSearchShowMoreRelated(record.showMoreRelated) ??
    DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED
  )
}

export function parseTemplateSearchConfig(
  value: FeatureFlagValue | undefined,
  payload?: unknown,
  fetchedAt?: number
): TemplateSearchConfig | undefined {
  const enabled = parseTemplateSearchFlagValue(value, fetchedAt)
  if (enabled === undefined) return undefined
  return {
    enabled,
    templateOpenMode: parseTemplateSearchFlagPayload(payload),
    showMoreRelated: parseTemplateSearchShowMoreRelatedPayload(payload)
  }
}

function devForceOverride(): boolean | null {
  if (app?.isPackaged === true) return null
  const raw = process.env[TEMPLATE_SEARCH_FORCE_ENV]?.trim().toLowerCase()
  if (raw === '1' || raw === 'true' || raw === 'on') return true
  if (raw === '0' || raw === 'false' || raw === 'off') return false
  return null
}

function devOpenModeOverride(): TemplateSearchOpenMode | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchOpenMode(process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV])
}

function devShowMoreRelatedOverride(): TemplateSearchShowMoreRelated | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchShowMoreRelated(process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV])
}

function withDevOverrides(base: TemplateSearchConfig): TemplateSearchConfig {
  const forced = devForceOverride()
  const openMode = devOpenModeOverride()
  const showMoreRelated = devShowMoreRelatedOverride()
  return {
    enabled: forced !== null ? forced : base.enabled,
    templateOpenMode: openMode ?? base.templateOpenMode,
    showMoreRelated: showMoreRelated ?? base.showMoreRelated
  }
}

const flag = makeOpsFlag<TemplateSearchConfig>({
  key: TEMPLATE_SEARCH_FLAG_KEY,
  fallback: FALLBACK_CONFIG,
  parse: (value, payload, fetchedAt) => parseTemplateSearchConfig(value, payload, fetchedAt),
  logLabel: 'template-search',
  persist: true
})

let booted = false
let sessionAnswer: Promise<TemplateSearchConfig> | undefined

export function initTemplateSearchFlag(opts: {
  distinctId: string
  timeoutMs?: number
}): Promise<void> {
  booted = true
  sessionAnswer = undefined
  return flag.init(opts)
}

async function rawTemplateSearchConfig(): Promise<TemplateSearchConfig> {
  if (!booted) {
    const saved = flag.saved()
    if (saved !== undefined) return saved
    return flag.getLive()
  }
  sessionAnswer ??= flag.getLive()
  return sessionAnswer
}

export async function getTemplateSearchConfig(): Promise<TemplateSearchConfig> {
  const forced = devForceOverride()
  const forcedMode = devOpenModeOverride()
  const forcedShowMore = devShowMoreRelatedOverride()
  if (forced !== null && forcedMode !== null && forcedShowMore !== null) {
    return {
      enabled: forced,
      templateOpenMode: forcedMode,
      showMoreRelated: forcedShowMore
    }
  }
  const base = await rawTemplateSearchConfig()
  return withDevOverrides(base)
}

export function peekTemplateSearchConfig(): TemplateSearchConfig {
  const base = flag.saved() ?? FALLBACK_CONFIG
  return withDevOverrides(base)
}

export async function isTemplateSearchFlagEnabled(): Promise<boolean> {
  const forced = devForceOverride()
  if (forced !== null) return forced
  return (await rawTemplateSearchConfig()).enabled
}

export function peekTemplateSearchFlagEnabled(): boolean {
  const forced = devForceOverride()
  if (forced !== null) return forced
  return flag.saved()?.enabled === true
}

export function _resetTemplateSearchFlagForTest(): void {
  booted = false
  sessionAnswer = undefined
  flag._resetForTest()
}
