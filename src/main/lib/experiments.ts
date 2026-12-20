import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { configDir } from './paths'
import * as mainTelemetry from './telemetry'
import type { FeatureFlagValue } from './telemetry'

const DEFAULT_TIMEOUT_MS = 10_000

export type ExperimentExposureSource = 'cache' | 'remote' | 'fallback' | 'shard'

function cacheFilePath(): string {
  return path.join(configDir(), 'experiment-flags.json')
}

let cached: Record<string, FeatureFlagValue> | null = null
let cachedPayloads: Record<string, unknown> | null = null
let initPromise: Promise<void> | null = null
const exposedThisSession = new Set<string>()

function isFeatureFlagValue(v: unknown): v is FeatureFlagValue {
  return typeof v === 'string' || typeof v === 'boolean'
}

function isPlainRecord(v: unknown): v is Record<string, unknown> {
  return Boolean(v) && typeof v === 'object' && !Array.isArray(v)
}

function sanitizeFlags(raw: Record<string, unknown>): Record<string, FeatureFlagValue> {
  const sanitised: Record<string, FeatureFlagValue> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (isFeatureFlagValue(value)) sanitised[key] = value
  }
  return sanitised
}

function sanitizePayloads(raw: unknown): Record<string, unknown> {
  if (!isPlainRecord(raw)) return {}
  const sanitised: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(raw)) {
    if (value !== undefined) sanitised[key] = value
  }
  return sanitised
}

function readCacheSync(): {
  flags: Record<string, FeatureFlagValue>
  payloads: Record<string, unknown>
} | null {
  try {
    const raw = fs.readFileSync(cacheFilePath(), 'utf-8')
    const parsed: unknown = JSON.parse(raw)
    if (!isPlainRecord(parsed)) return null
    if (isPlainRecord(parsed.flags)) {
      return {
        flags: sanitizeFlags(parsed.flags),
        payloads: sanitizePayloads(parsed.payloads)
      }
    }
    return {
      flags: sanitizeFlags(parsed),
      payloads: {}
    }
  } catch {}
  return null
}

function writeCache(
  flags: Record<string, FeatureFlagValue>,
  payloads: Record<string, unknown>
): void {
  const target = cacheFilePath()
  const tmpPath = `${target}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  try {
    fs.mkdirSync(path.dirname(target), { recursive: true })
    const body = Object.keys(payloads).length > 0 ? { flags, payloads } : flags
    fs.writeFileSync(tmpPath, JSON.stringify(body))
    fs.renameSync(tmpPath, target)
  } catch (err) {
    try {
      fs.unlinkSync(tmpPath)
    } catch {}
    console.warn('[experiments] Failed to persist flag cache:', (err as Error).message)
  }
}

function backfillSessionCache(
  flags: Record<string, FeatureFlagValue>,
  payloads: Record<string, unknown>
): void {
  if (!cached) cached = {}
  for (const [key, value] of Object.entries(flags)) {
    if (!(key in cached)) cached[key] = value
  }
  if (!cachedPayloads) cachedPayloads = {}
  for (const [key, value] of Object.entries(payloads)) {
    if (!(key in cachedPayloads)) cachedPayloads[key] = value
  }
}

export function initExperiments(opts: {
  distinctId: string
  personProperties: Record<string, string>
  timeoutMs?: number
}): Promise<void> {
  if (initPromise) return initPromise
  const restored = readCacheSync()
  cached = restored?.flags ?? {}
  cachedPayloads = restored?.payloads ?? {}
  initPromise = mainTelemetry
    .loadFeatureFlagsAndPayloadsImmediate(
      opts.distinctId,
      opts.personProperties,
      opts.timeoutMs ?? DEFAULT_TIMEOUT_MS
    )
    .then(({ flags, payloads }) => {
      if (Object.keys(flags).length === 0 && Object.keys(payloads).length === 0) return
      writeCache(flags, payloads)
      backfillSessionCache(flags, payloads)
    })
    .catch(() => {})
  return initPromise
}

export function getFlag(key: string): FeatureFlagValue | undefined {
  return cached?.[key]
}

export async function getFlagAsync(key: string): Promise<FeatureFlagValue | undefined> {
  if (initPromise) {
    try {
      await initPromise
    } catch {}
  }
  return cached?.[key]
}

export function getFlagPayload(key: string): unknown {
  return cachedPayloads?.[key]
}

export async function getFlagPayloadAsync(key: string): Promise<unknown> {
  if (initPromise) {
    try {
      await initPromise
    } catch {}
  }
  return cachedPayloads?.[key]
}

export function recordExposure(
  experimentKey: string,
  variant: string,
  source: ExperimentExposureSource
): void {
  const dedupKey = `${experimentKey}:${variant}`
  if (exposedThisSession.has(dedupKey)) return
  const sent = mainTelemetry.capture(EVENTS.EXPERIMENT.EXPOSED, {
    experiment_key: experimentKey,
    variant,
    source
  })
  if (sent) exposedThisSession.add(dedupKey)
}

export function _resetForTest(): void {
  cached = null
  cachedPayloads = null
  initPromise = null
  exposedThisSession.clear()
}
