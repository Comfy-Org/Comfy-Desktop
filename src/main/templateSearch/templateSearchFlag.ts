import { app } from 'electron'
import {
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY,
  parseTemplateSearchMode,
  parseTemplateSearchOpenMode,
  parseTemplateSearchShowMoreRelated,
  type TemplateSearchConfig,
  type TemplateSearchMode,
  type TemplateSearchOpenMode,
  type TemplateSearchShowMoreRelated
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { recordExposure, type ExperimentExposureSource } from '../lib/experiments'
import { makeOpsFlag } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

export {
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY
}

export const TEMPLATE_SEARCH_FORCE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE'
export const TEMPLATE_SEARCH_MODE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_MODE'
export const TEMPLATE_SEARCH_OPEN_MODE_ENV = 'COMFY_DESKTOP_TEMPLATE_OPEN_MODE'
export const TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV =
  'COMFY_DESKTOP_TEMPLATE_SEARCH_SHOW_MORE_RELATED'
export const TEMPLATE_SEARCH_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const ENABLED_VARIANTS: ReadonlySet<string> = new Set([
  'on',
  'true',
  'treatment',
  'semantic',
  'semantic_v1'
])

const FALLBACK_CONFIG: TemplateSearchConfig = {
  enabled: false,
  mode: DEFAULT_TEMPLATE_SEARCH_MODE,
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

export function parseTemplateSearchModePayload(payload: unknown): TemplateSearchMode | null {
  if (typeof payload === 'string') {
    const direct = parseTemplateSearchMode(payload)
    if (direct) return direct
  }
  const record = payloadRecordOf(payload)
  if (!record) return null
  return (
    parseTemplateSearchMode(record.mode) ??
    parseTemplateSearchMode(record.search_mode) ??
    parseTemplateSearchMode(record.searchMode)
  )
}

export function parseTemplateSearchConfig(
  value: FeatureFlagValue | undefined,
  payload?: unknown,
  fetchedAt?: number
): TemplateSearchConfig | undefined {
  if (savedTooOld(fetchedAt)) return undefined
  const payloadMode = parseTemplateSearchModePayload(payload)
  const flagEnabled = parseTemplateSearchFlagValue(value, fetchedAt)
  if (flagEnabled === undefined && payloadMode === null) return undefined
  const variantMode = typeof value === 'string' ? parseTemplateSearchMode(value) : null
  const mode: TemplateSearchMode = payloadMode ?? variantMode ?? (flagEnabled ? 'semantic' : 'off')
  return {
    enabled: mode !== 'off',
    mode,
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

function devSearchModeOverride(): TemplateSearchMode | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchMode(process.env[TEMPLATE_SEARCH_MODE_ENV])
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
  const modeOverride = devSearchModeOverride()
  const forced = devForceOverride()
  const openMode = devOpenModeOverride()
  const showMoreRelated = devShowMoreRelatedOverride()
  const mode: TemplateSearchMode =
    modeOverride ?? (forced !== null ? (forced ? 'semantic' : 'off') : base.mode)
  return {
    enabled: mode !== 'off',
    mode,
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

async function rawTemplateSearchConfig(): Promise<{
  config: TemplateSearchConfig
  source: ExperimentExposureSource
}> {
  if (!booted) {
    const saved = flag.saved()
    if (saved !== undefined) return { config: saved, source: 'cache' }
    return { config: await flag.getLive(), source: 'fallback' }
  }
  sessionAnswer ??= flag.getLive()
  return { config: await sessionAnswer, source: 'remote' }
}

export async function getTemplateSearchConfig(): Promise<TemplateSearchConfig> {
  const modeOverride = devSearchModeOverride()
  const forced = devForceOverride()
  const resolvedMode =
    modeOverride ?? (forced !== null ? (forced ? ('semantic' as const) : ('off' as const)) : null)
  const forcedMode = devOpenModeOverride()
  const forcedShowMore = devShowMoreRelatedOverride()
  if (resolvedMode !== null && forcedMode !== null && forcedShowMore !== null) {
    const config: TemplateSearchConfig = {
      enabled: resolvedMode !== 'off',
      mode: resolvedMode,
      templateOpenMode: forcedMode,
      showMoreRelated: forcedShowMore
    }
    recordExposure(TEMPLATE_SEARCH_FLAG_KEY, config.mode, 'fallback')
    return config
  }
  const { config: base, source } = await rawTemplateSearchConfig()
  const resolved = withDevOverrides(base)
  recordExposure(
    TEMPLATE_SEARCH_FLAG_KEY,
    resolved.mode,
    resolvedMode !== null ? 'fallback' : source
  )
  return resolved
}

export function peekTemplateSearchConfig(): TemplateSearchConfig {
  const base = flag.saved() ?? FALLBACK_CONFIG
  return withDevOverrides(base)
}

export async function isTemplateSearchFlagEnabled(): Promise<boolean> {
  const modeOverride = devSearchModeOverride()
  if (modeOverride !== null) return modeOverride === 'semantic'
  const forced = devForceOverride()
  if (forced !== null) return forced
  return (await rawTemplateSearchConfig()).config.mode === 'semantic'
}

export function peekTemplateSearchFlagEnabled(): boolean {
  return peekTemplateSearchConfig().mode === 'semantic'
}

export function _resetTemplateSearchFlagForTest(): void {
  booted = false
  sessionAnswer = undefined
  flag._resetForTest()
}
