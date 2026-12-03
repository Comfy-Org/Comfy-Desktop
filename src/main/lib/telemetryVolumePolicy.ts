import { createHash } from 'node:crypto'

export const TELEMETRY_SAMPLE_RATE_PROPERTY = 'telemetry_sample_rate'

export const DROPPED_EVENTS: ReadonlySet<string> = new Set([
  'billing.capability_read.succeeded',
  'app:named_values_shadow_diff_mismatch',
  'app:named_values_shadow_diff_summary',
  'app:agent_graph_projection'
])

const ASSETS_SEEDER_SAMPLE_RATE = 0.025
const AGENT_STARTUP_SAMPLE_RATE = 0.1

export const SAMPLED_EVENT_RATES: ReadonlyMap<string, number> = new Map([
  ['comfy.desktop.comfyui.assets.seeder.scan_started', ASSETS_SEEDER_SAMPLE_RATE],
  ['comfy.desktop.comfyui.assets.seeder.scan_completed', ASSETS_SEEDER_SAMPLE_RATE],
  ['comfy.desktop.comfyui.assets.seeder.scan_cancelled', ASSETS_SEEDER_SAMPLE_RATE],
  ['comfy.desktop.comfyui.assets.seeder.marked_missing', ASSETS_SEEDER_SAMPLE_RATE],
  ['comfy.desktop.comfyui.agent.startup_step', AGENT_STARTUP_SAMPLE_RATE]
])

const SAMPLE_BUCKET_SALT = 'comfy.desktop.telemetry.sample.v1:'

export function installationSampleBucket(installationId: string): number {
  const digest = createHash('sha256')
    .update(SAMPLE_BUCKET_SALT + installationId)
    .digest()
  return digest.readUInt32BE(0) / 0x1_0000_0000
}

export type TelemetryVolumeDecision = { send: false } | { send: true; sampleRate: number | null }

export function decideTelemetryVolume(
  event: string,
  installationId: string | null
): TelemetryVolumeDecision {
  if (DROPPED_EVENTS.has(event)) return { send: false }
  const rate = SAMPLED_EVENT_RATES.get(event)
  if (rate === undefined) return { send: true, sampleRate: null }
  if (!installationId) return { send: false }
  if (installationSampleBucket(installationId) >= rate) return { send: false }
  return { send: true, sampleRate: rate }
}
