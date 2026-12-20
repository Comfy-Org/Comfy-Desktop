import { app } from 'electron'
import {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY,
  parseTemplateSearchBadHwFitMode,
  parseTemplateSearchMode,
  parseTemplateSearchPopoverLayout,
  parseTemplateSearchShowMoreRelated,
  type TemplateSearchBadHwFitMode,
  type TemplateSearchConfig,
  type TemplateSearchMode,
  type TemplateSearchPopoverLayout,
  type TemplateSearchShowMoreRelated
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import {
  getFlag,
  getFlagPayload,
  recordExposure,
  type ExperimentExposureSource
} from '../lib/experiments'
import { makeOpsFlag } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

export {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY
}

export const TEMPLATE_SEARCH_FORCE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE'
export const TEMPLATE_SEARCH_MODE_ENV = 'COMFY_TEMPLATE_SEARCH_MODE'
export const LEGACY_TEMPLATE_SEARCH_MODE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_MODE'
export const TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV = 'COMFY_TEMPLATE_SEARCH_POPOVER_LAYOUT'
export const TEMPLATE_SEARCH_PROMPT_PREFILL_ENV = 'COMFY_TEMPLATE_SEARCH_PROMPT_PREFILL'
export const TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV = 'COMFY_TEMPLATE_SEARCH_BAD_HW_FIT_MODE'
export const TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV =
  'COMFY_DESKTOP_TEMPLATE_SEARCH_SHOW_MORE_RELATED'
export const TEMPLATE_SEARCH_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const ENABLED_VARIANTS: ReadonlySet<string> = new Set([
  'on',
  'true',
  'treatment',
  'semantic',
  'semantic_v1',
  'list_expand',
  'grid_cards',
  'split_preview'
])

const FALLBACK_CONFIG: TemplateSearchConfig = {
  enabled: false,
  mode: DEFAULT_TEMPLATE_SEARCH_MODE,
  popoverLayout: DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  promptPrefillEnabled: false,
  badHwFitMode: DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  showMoreRelated: DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED
}

interface ResolvedTemplateSearchFlag {
  config: TemplateSearchConfig
  enrolled: boolean
}

const FALLBACK_FLAG: ResolvedTemplateSearchFlag = {
  config: FALLBACK_CONFIG,
  enrolled: false
}

function savedTooOld(fetchedAt: number | undefined): boolean {
  return fetchedAt !== undefined && Date.now() - fetchedAt > TEMPLATE_SEARCH_SAVED_MAX_AGE_MS
}

function parseBooleanish(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value
  if (typeof value !== 'string') return null
  const normalized = value.trim().toLowerCase()
  if (normalized === '1' || normalized === 'true' || normalized === 'on') return true
  if (normalized === '0' || normalized === 'false' || normalized === 'off') return false
  return null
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

export function parseTemplateSearchPopoverLayoutPayload(
  payload: unknown
): TemplateSearchPopoverLayout | null {
  if (typeof payload === 'string') {
    const direct = parseTemplateSearchPopoverLayout(payload)
    if (direct) return direct
  }
  const record = payloadRecordOf(payload)
  if (!record) return null
  return (
    parseTemplateSearchPopoverLayout(record.popover_layout) ??
    parseTemplateSearchPopoverLayout(record.popoverLayout)
  )
}

export function parseTemplateSearchPromptPrefillPayload(payload: unknown): boolean | null {
  const record = payloadRecordOf(payload)
  if (!record) return null
  const raw = record.prompt_prefill ?? record.promptPrefill
  return parseBooleanish(raw)
}

export function parseTemplateSearchBadHwFitModePayload(
  payload: unknown
): TemplateSearchBadHwFitMode | null {
  const record = payloadRecordOf(payload)
  if (!record) return null
  return (
    parseTemplateSearchBadHwFitMode(record.bad_hw_fit_mode) ??
    parseTemplateSearchBadHwFitMode(record.badHwFitMode)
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
  fetchedAt?: number,
  promptPrefillFlagValue?: FeatureFlagValue | undefined
): TemplateSearchConfig | undefined {
  if (savedTooOld(fetchedAt)) return undefined
  const payloadLayout = parseTemplateSearchPopoverLayoutPayload(payload)
  const payloadMode = parseTemplateSearchModePayload(payload)
  const flagEnabled = parseTemplateSearchFlagValue(value, fetchedAt)
  const variantLayout = parseTemplateSearchPopoverLayout(value)
  const variantMode = typeof value === 'string' ? parseTemplateSearchMode(value) : null
  if (
    flagEnabled === undefined &&
    payloadLayout === null &&
    payloadMode === null &&
    variantLayout === null &&
    variantMode === null
  ) {
    return undefined
  }

  let mode: TemplateSearchMode
  let popoverLayout: TemplateSearchPopoverLayout
  if (payloadLayout !== null) {
    if (payloadLayout === 'off') {
      mode = 'off'
      popoverLayout = 'off'
    } else {
      popoverLayout = payloadLayout
      mode = payloadMode === 'lexical' ? 'lexical' : 'semantic'
    }
  } else if (variantLayout !== null) {
    if (variantLayout === 'off') {
      mode = payloadMode ?? 'off'
      popoverLayout = mode === 'off' ? 'off' : 'list_expand'
    } else {
      popoverLayout = variantLayout
      mode = payloadMode === 'lexical' ? 'lexical' : 'semantic'
    }
  } else if (payloadMode !== null) {
    mode = payloadMode
    popoverLayout = mode === 'off' ? 'off' : 'list_expand'
  } else if (variantMode !== null) {
    mode = variantMode
    popoverLayout = mode === 'off' ? 'off' : 'list_expand'
  } else if (flagEnabled) {
    mode = 'semantic'
    popoverLayout = 'list_expand'
  } else {
    mode = 'off'
    popoverLayout = 'off'
  }

  const payloadPrefill = parseTemplateSearchPromptPrefillPayload(payload)
  const standalonePrefill = parseBooleanish(promptPrefillFlagValue)
  const promptPrefillEnabled = payloadPrefill ?? standalonePrefill ?? false
  const badHwFitMode =
    parseTemplateSearchBadHwFitModePayload(payload) ?? DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE

  return {
    enabled: mode !== 'off',
    mode,
    popoverLayout,
    promptPrefillEnabled,
    badHwFitMode,
    showMoreRelated: parseTemplateSearchShowMoreRelatedPayload(payload)
  }
}

function devForceOverride(): boolean | null {
  if (app?.isPackaged === true) return null
  return parseBooleanish(process.env[TEMPLATE_SEARCH_FORCE_ENV])
}

function devSearchModeOverride(): TemplateSearchMode | null {
  if (app?.isPackaged === true) return null
  return (
    parseTemplateSearchMode(process.env[TEMPLATE_SEARCH_MODE_ENV]) ??
    parseTemplateSearchMode(process.env[LEGACY_TEMPLATE_SEARCH_MODE_ENV])
  )
}

function devPopoverLayoutOverride(): TemplateSearchPopoverLayout | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchPopoverLayout(process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV])
}

function devPromptPrefillOverride(): boolean | null {
  if (app?.isPackaged === true) return null
  return parseBooleanish(process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV])
}

function devBadHwFitModeOverride(): TemplateSearchBadHwFitMode | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchBadHwFitMode(process.env[TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV])
}

function devShowMoreRelatedOverride(): TemplateSearchShowMoreRelated | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchShowMoreRelated(process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV])
}

function hasAnyDevEnrollmentOverride(): boolean {
  return (
    devPopoverLayoutOverride() !== null ||
    devSearchModeOverride() !== null ||
    devForceOverride() !== null
  )
}

function withStandalonePrefillFallback(base: TemplateSearchConfig): TemplateSearchConfig {
  if (base.promptPrefillEnabled) return base
  const standalone = parseBooleanish(getFlag(TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY))
  if (standalone === true) return { ...base, promptPrefillEnabled: true }
  return base
}

function withDevOverrides(base: TemplateSearchConfig): TemplateSearchConfig {
  const layoutOverride = devPopoverLayoutOverride()
  const modeOverride = devSearchModeOverride()
  const forced = devForceOverride()
  const prefillOverride = devPromptPrefillOverride()
  const badHwOverride = devBadHwFitModeOverride()
  const showMoreRelated = devShowMoreRelatedOverride()

  let mode: TemplateSearchMode = base.mode
  let popoverLayout: TemplateSearchPopoverLayout = base.popoverLayout

  if (layoutOverride !== null) {
    if (layoutOverride === 'off') {
      mode = 'off'
      popoverLayout = 'off'
    } else {
      popoverLayout = layoutOverride
      mode = modeOverride === 'lexical' ? 'lexical' : 'semantic'
    }
  } else if (modeOverride !== null) {
    mode = modeOverride
    popoverLayout =
      mode === 'off' ? 'off' : base.popoverLayout === 'off' ? 'list_expand' : base.popoverLayout
  } else if (forced !== null) {
    mode = forced ? 'semantic' : 'off'
    popoverLayout =
      mode === 'off' ? 'off' : base.popoverLayout === 'off' ? 'list_expand' : base.popoverLayout
  }

  return {
    enabled: mode !== 'off',
    mode,
    popoverLayout,
    promptPrefillEnabled: prefillOverride ?? base.promptPrefillEnabled,
    badHwFitMode: badHwOverride ?? base.badHwFitMode,
    showMoreRelated: showMoreRelated ?? base.showMoreRelated
  }
}

function exposureVariantOf(config: TemplateSearchConfig): string {
  return config.mode === 'lexical' ? 'lexical' : config.popoverLayout
}

const flag = makeOpsFlag<ResolvedTemplateSearchFlag>({
  key: TEMPLATE_SEARCH_FLAG_KEY,
  fallback: FALLBACK_FLAG,
  parse: (value, payload, fetchedAt) => {
    const effectivePayload =
      payload !== undefined && payload !== null ? payload : getFlagPayload(TEMPLATE_SEARCH_FLAG_KEY)
    const config = parseTemplateSearchConfig(
      value,
      effectivePayload,
      fetchedAt,
      getFlag(TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY)
    )
    return config ? { config, enrolled: true } : undefined
  },
  logLabel: 'template-search',
  persist: true
})

let booted = false
let sessionAnswer: Promise<ResolvedTemplateSearchFlag> | undefined

export function initTemplateSearchFlag(opts: {
  distinctId: string
  timeoutMs?: number
}): Promise<void> {
  booted = true
  sessionAnswer = undefined
  return flag.init(opts)
}

async function rawTemplateSearchFlag(): Promise<{
  resolved: ResolvedTemplateSearchFlag
  source: ExperimentExposureSource
}> {
  if (!booted) {
    const saved = flag.saved()
    if (saved !== undefined) return { resolved: saved, source: 'cache' }
    return { resolved: await flag.getLive(), source: 'fallback' }
  }
  sessionAnswer ??= flag.getLive()
  return { resolved: await sessionAnswer, source: 'remote' }
}

export async function getTemplateSearchConfig(): Promise<TemplateSearchConfig> {
  const hasOverride = hasAnyDevEnrollmentOverride()
  const { resolved, source } = await rawTemplateSearchFlag()
  const config = withDevOverrides(withStandalonePrefillFallback(resolved.config))
  recordExposure(
    TEMPLATE_SEARCH_FLAG_KEY,
    exposureVariantOf(config),
    hasOverride ? 'fallback' : source
  )
  return config
}

export function peekTemplateSearchConfig(): TemplateSearchConfig {
  const base = flag.saved()?.config ?? FALLBACK_CONFIG
  return withDevOverrides(withStandalonePrefillFallback(base))
}

export function peekTemplateSearchEnrolled(): boolean {
  if (hasAnyDevEnrollmentOverride()) return true
  return flag.saved()?.enrolled === true
}

export async function isTemplateSearchEnrolled(): Promise<boolean> {
  if (hasAnyDevEnrollmentOverride()) return true
  return (await rawTemplateSearchFlag()).resolved.enrolled
}

export async function isTemplateSearchFlagEnabled(): Promise<boolean> {
  const layoutOverride = devPopoverLayoutOverride()
  if (layoutOverride !== null) {
    if (layoutOverride === 'off') return false
    return devSearchModeOverride() !== 'lexical'
  }
  const modeOverride = devSearchModeOverride()
  if (modeOverride !== null) return modeOverride === 'semantic'
  const forced = devForceOverride()
  if (forced !== null) return forced
  return (await rawTemplateSearchFlag()).resolved.config.mode === 'semantic'
}

export function peekTemplateSearchFlagEnabled(): boolean {
  return peekTemplateSearchConfig().mode === 'semantic'
}

export function _resetTemplateSearchFlagForTest(): void {
  booted = false
  sessionAnswer = undefined
  flag._resetForTest()
}
