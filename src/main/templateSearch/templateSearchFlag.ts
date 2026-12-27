import { app } from 'electron'
import {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  TEMPLATE_SEARCH_FLAG_KEY,
  parseTemplateSearchBadHwFitMode,
  parseTemplateSearchMode,
  parseTemplateSearchPopoverLayout,
  type TemplateSearchBadHwFitMode,
  type TemplateSearchConfig,
  type TemplateSearchMode,
  type TemplateSearchPopoverLayout
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { recordExposure, type ExperimentExposureSource } from '../lib/experiments'
import { makeOpsFlag } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

export {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  TEMPLATE_SEARCH_FLAG_KEY
}

export const TEMPLATE_SEARCH_FORCE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE'
export const TEMPLATE_SEARCH_MODE_ENV = 'COMFY_TEMPLATE_SEARCH_MODE'
export const LEGACY_TEMPLATE_SEARCH_MODE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_MODE'
export const TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV = 'COMFY_TEMPLATE_SEARCH_POPOVER_LAYOUT'
export const TEMPLATE_SEARCH_PROMPT_PREFILL_ENV = 'COMFY_TEMPLATE_SEARCH_PROMPT_PREFILL'
export const TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV = 'COMFY_TEMPLATE_SEARCH_BAD_HW_FIT_MODE'
export const TEMPLATE_SEARCH_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const ENABLED_VARIANTS: ReadonlySet<string> = new Set([
  'on',
  'true',
  'treatment',
  'semantic',
  'semantic_v1',
  'lexical',
  'list_expand',
  'grid_cards',
  'split_preview'
])

const CONTROL_VARIANTS: ReadonlySet<string> = new Set(['off', 'control', 'false', '0'])

const FALLBACK_CONFIG: TemplateSearchConfig = {
  enabled: false,
  enrolled: false,
  mode: DEFAULT_TEMPLATE_SEARCH_MODE,
  popoverLayout: DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  promptPrefillEnabled: false,
  badHwFitMode: DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE
}

interface ResolvedTemplateSearchFlag {
  config: TemplateSearchConfig
  enrolled: boolean
  source: ExperimentExposureSource
}

const FALLBACK_FLAG: ResolvedTemplateSearchFlag = {
  config: FALLBACK_CONFIG,
  enrolled: false,
  source: 'fallback'
}

function savedTooOld(fetchedAt: number | undefined): boolean {
  return fetchedAt !== undefined && Date.now() - fetchedAt > TEMPLATE_SEARCH_SAVED_MAX_AGE_MS
}

function parseEnvBooleanish(value: unknown): boolean | null {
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
  const normalized = value.trim().toLowerCase()
  if (ENABLED_VARIANTS.has(normalized)) return true
  if (CONTROL_VARIANTS.has(normalized)) return false
  return undefined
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
  const raw = Object.prototype.hasOwnProperty.call(record, 'prompt_prefill')
    ? record.prompt_prefill
    : Object.prototype.hasOwnProperty.call(record, 'promptPrefill')
      ? record.promptPrefill
      : undefined
  return typeof raw === 'boolean' ? raw : null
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
  const flagEnabled = parseTemplateSearchFlagValue(value, fetchedAt)
  const variantLayout = parseTemplateSearchPopoverLayout(value)
  const variantMode = typeof value === 'string' ? parseTemplateSearchMode(value) : null
  const payloadLayout = parseTemplateSearchPopoverLayoutPayload(payload)
  const payloadMode = parseTemplateSearchModePayload(payload)
  if (
    flagEnabled === undefined &&
    payloadLayout === null &&
    payloadMode === null &&
    variantLayout === null &&
    variantMode === null
  ) {
    return undefined
  }

  const isControlVariant = typeof value === 'string' && value.trim().toLowerCase() === 'control'
  const explicitKillSwitch =
    payloadMode === 'off' ||
    payloadLayout === 'off' ||
    variantLayout === 'off' ||
    variantMode === 'off'

  let mode: TemplateSearchMode
  let popoverLayout: TemplateSearchPopoverLayout
  if (explicitKillSwitch) {
    mode = 'off'
    popoverLayout = 'off'
  } else if (flagEnabled === false) {
    if (isControlVariant && payloadMode === 'lexical') {
      mode = 'lexical'
      popoverLayout = 'split_preview'
    } else {
      mode = 'off'
      popoverLayout = 'off'
    }
  } else if (payloadMode !== null) {
    mode = payloadMode
    popoverLayout = 'split_preview'
  } else if (variantMode !== null) {
    mode = variantMode
    popoverLayout = 'split_preview'
  } else if (payloadLayout !== null) {
    mode = 'semantic'
    popoverLayout = payloadLayout
  } else if (variantLayout !== null) {
    mode = 'semantic'
    popoverLayout = variantLayout
  } else if (flagEnabled) {
    mode = 'semantic'
    popoverLayout = 'split_preview'
  } else {
    mode = 'off'
    popoverLayout = 'off'
  }

  const enrolled = mode !== 'off' || (isControlVariant && !explicitKillSwitch)
  const promptPrefillEnabled =
    mode === 'off' ? false : parseTemplateSearchPromptPrefillPayload(payload) === true
  const badHwFitMode =
    parseTemplateSearchBadHwFitModePayload(payload) ?? DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE

  return {
    enabled: mode !== 'off',
    enrolled,
    mode,
    popoverLayout,
    promptPrefillEnabled,
    badHwFitMode
  }
}

function devForceOverride(): boolean | null {
  if (app?.isPackaged === true) return null
  return parseEnvBooleanish(process.env[TEMPLATE_SEARCH_FORCE_ENV])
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
  return parseEnvBooleanish(process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV])
}

function devBadHwFitModeOverride(): TemplateSearchBadHwFitMode | null {
  if (app?.isPackaged === true) return null
  return parseTemplateSearchBadHwFitMode(process.env[TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV])
}

function hasAnyDevEnrollmentOverride(): boolean {
  return (
    devPopoverLayoutOverride() !== null ||
    devSearchModeOverride() !== null ||
    devForceOverride() !== null
  )
}

function withDevOverrides(base: TemplateSearchConfig): TemplateSearchConfig {
  const layoutOverride = devPopoverLayoutOverride()
  const modeOverride = devSearchModeOverride()
  const forced = devForceOverride()
  const prefillOverride = devPromptPrefillOverride()
  const badHwOverride = devBadHwFitModeOverride()
  const hasEnrollmentOverride = layoutOverride !== null || modeOverride !== null || forced !== null

  let mode: TemplateSearchMode = base.mode
  let popoverLayout: TemplateSearchPopoverLayout = base.popoverLayout

  if (layoutOverride !== null) {
    if (layoutOverride === 'off') {
      mode = 'off'
      popoverLayout = 'off'
    } else {
      popoverLayout = layoutOverride
      mode = modeOverride ?? (base.mode === 'lexical' ? 'lexical' : 'semantic')
      if (mode === 'off') popoverLayout = 'off'
    }
  } else if (modeOverride !== null) {
    mode = modeOverride
    popoverLayout = mode === 'off' ? 'off' : 'split_preview'
  } else if (forced !== null) {
    mode = forced ? 'semantic' : 'off'
    popoverLayout = mode === 'off' ? 'off' : 'split_preview'
  }

  return {
    enabled: mode !== 'off',
    enrolled: hasEnrollmentOverride ? mode !== 'off' : base.enrolled,
    mode,
    popoverLayout,
    promptPrefillEnabled: mode === 'off' ? false : (prefillOverride ?? base.promptPrefillEnabled),
    badHwFitMode: badHwOverride ?? base.badHwFitMode
  }
}

function exposureVariantOf(config: TemplateSearchConfig): string {
  return config.mode === 'lexical' ? 'lexical' : config.popoverLayout
}

const flag = makeOpsFlag<ResolvedTemplateSearchFlag>({
  key: TEMPLATE_SEARCH_FLAG_KEY,
  fallback: FALLBACK_FLAG,
  parse: (value, payload, fetchedAt, origin) => {
    const config = parseTemplateSearchConfig(value, payload, fetchedAt)
    if (!config) {
      if (origin === 'remote' && value !== undefined) {
        return {
          config: FALLBACK_CONFIG,
          enrolled: false,
          source: 'fallback'
        }
      }
      return undefined
    }
    return {
      config,
      enrolled: config.enrolled,
      source: origin ?? 'remote'
    }
  },
  logLabel: 'template-search',
  persist: true
})

let booted = false
let sessionPromise: Promise<ResolvedTemplateSearchFlag> | undefined
let sessionResolved: ResolvedTemplateSearchFlag | undefined

export function initTemplateSearchFlag(opts: {
  distinctId: string
  timeoutMs?: number
}): Promise<void> {
  booted = true
  sessionPromise = undefined
  sessionResolved = undefined
  return flag.init(opts)
}

async function rawTemplateSearchFlag(): Promise<ResolvedTemplateSearchFlag> {
  if (sessionResolved !== undefined) return sessionResolved
  if (!booted) {
    const saved = flag.saved()
    if (saved !== undefined) {
      return { ...saved, source: 'cache' }
    }
    const live = await flag.getLive()
    return { ...live, source: live.enrolled ? live.source : 'fallback' }
  }
  sessionPromise ??= flag.getLive().then((resolved) => {
    sessionResolved = resolved
    return resolved
  })
  return sessionPromise
}

function currentPeekResolved(): ResolvedTemplateSearchFlag {
  return sessionResolved ?? flag.saved() ?? FALLBACK_FLAG
}

export function hasTemplateSearchDecisionPending(): boolean {
  if (hasAnyDevEnrollmentOverride()) return false
  if (sessionResolved !== undefined) return false
  if (flag.saved() !== undefined) return false
  return booted
}

export async function getTemplateSearchConfig(): Promise<TemplateSearchConfig> {
  const hasOverride = hasAnyDevEnrollmentOverride()
  const resolved = await rawTemplateSearchFlag()
  const config = withDevOverrides(resolved.config)
  if (config.enrolled) {
    recordExposure(
      TEMPLATE_SEARCH_FLAG_KEY,
      exposureVariantOf(config),
      hasOverride ? 'fallback' : resolved.source
    )
  }
  return config
}

export function peekTemplateSearchConfig(): TemplateSearchConfig {
  return withDevOverrides(currentPeekResolved().config)
}

export function peekTemplateSearchEnrolled(): boolean {
  if (hasAnyDevEnrollmentOverride()) return true
  return currentPeekResolved().enrolled
}

export async function isTemplateSearchEnrolled(): Promise<boolean> {
  if (hasAnyDevEnrollmentOverride()) return true
  return (await rawTemplateSearchFlag()).enrolled
}

export async function isTemplateSearchFlagEnabled(): Promise<boolean> {
  const layoutOverride = devPopoverLayoutOverride()
  if (layoutOverride === 'off') return false
  const modeOverride = devSearchModeOverride()
  if (modeOverride !== null) return modeOverride === 'semantic'
  if (layoutOverride !== null) {
    return (await rawTemplateSearchFlag()).config.mode !== 'lexical'
  }
  const forced = devForceOverride()
  if (forced !== null) return forced
  return (await rawTemplateSearchFlag()).config.mode === 'semantic'
}

export function peekTemplateSearchFlagEnabled(): boolean {
  return peekTemplateSearchConfig().mode === 'semantic'
}

export function _resetTemplateSearchFlagForTest(): void {
  booted = false
  sessionPromise = undefined
  sessionResolved = undefined
  flag._resetForTest()
}
