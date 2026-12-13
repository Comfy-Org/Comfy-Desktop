import { app } from 'electron'
import { TEMPLATE_SEARCH_FLAG_KEY } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { makeOpsFlag } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

export { TEMPLATE_SEARCH_FLAG_KEY }

export const TEMPLATE_SEARCH_FORCE_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE'
export const TEMPLATE_SEARCH_SAVED_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000

const ENABLED_VARIANTS: ReadonlySet<string> = new Set(['on', 'true', 'treatment', 'semantic_v1'])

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

function devForceOverride(): boolean | null {
  if (app?.isPackaged === true) return null
  const raw = process.env[TEMPLATE_SEARCH_FORCE_ENV]?.trim().toLowerCase()
  if (raw === '1' || raw === 'true' || raw === 'on') return true
  if (raw === '0' || raw === 'false' || raw === 'off') return false
  return null
}

const flag = makeOpsFlag<boolean>({
  key: TEMPLATE_SEARCH_FLAG_KEY,
  fallback: false,
  parse: (value, _payload, fetchedAt) => parseTemplateSearchFlagValue(value, fetchedAt),
  logLabel: 'template-search',
  persist: true
})

let booted = false
let sessionAnswer: Promise<boolean> | undefined

export function initTemplateSearchFlag(opts: {
  distinctId: string
  timeoutMs?: number
}): Promise<void> {
  booted = true
  sessionAnswer = undefined
  return flag.init(opts)
}

export async function isTemplateSearchFlagEnabled(): Promise<boolean> {
  const forced = devForceOverride()
  if (forced !== null) return forced
  if (!booted) {
    const saved = flag.saved()
    if (saved !== undefined) return saved
    return flag.getLive()
  }
  sessionAnswer ??= flag.getLive()
  return sessionAnswer
}

export function peekTemplateSearchFlagEnabled(): boolean {
  const forced = devForceOverride()
  if (forced !== null) return forced
  return flag.saved() === true
}

export function _resetTemplateSearchFlagForTest(): void {
  booted = false
  sessionAnswer = undefined
  flag._resetForTest()
}
