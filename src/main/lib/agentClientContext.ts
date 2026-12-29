import type { GpuTier } from '@comfyorg/desktop-host-contract/src/shared/gpuTier'
import { isVirtualGpu } from './gpu'
import { deriveAppChannel } from './telemetry'

export const AGENT_CLIENT_ENV_VARS = [
  'AGENT_CLIENT_CONTEXT',
  'AGENT_CLIENT_CHANNEL',
  'AGENT_CLIENT_GPU_TIER'
] as const

export const AGENT_TELEMETRY_ENV_VARS = [
  'AGENT_TELEMETRY',
  'AGENT_TELEMETRY_CONTENT',
  'AGENT_TELEMETRY_FAILURE_TEXT',
  'AGENT_TELEMETRY_ENDPOINT',
  'AGENT_TELEMETRY_CONSENT_FILE'
] as const

export interface AgentClientContext {
  channel: string
  gpuTier?: GpuTier
}

const MAX_GPU_TIER_WAIT_MS = 2000

type ProbedHardware = Record<string, unknown> | null | undefined
type HardwareProbe = () => Promise<ProbedHardware>
let hardwareProbe: HardwareProbe | null = null

export function setHardwareProbe(probe: HardwareProbe | null): void {
  hardwareProbe = probe
}

export async function hardwareWithin(waitMs: number): Promise<ProbedHardware> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<undefined>((resolve) => {
    timer = setTimeout(() => resolve(undefined), waitMs)
  })
  try {
    if (!hardwareProbe) return undefined
    return await Promise.race([hardwareProbe(), timedOut])
  } catch {
    return undefined
  } finally {
    clearTimeout(timer)
  }
}

export async function launchContext(
  telemetryGranted: boolean,
  appVersion: string
): Promise<{ agent: AgentClientContext; systemGpuModel?: string } | undefined> {
  if (!telemetryGranted) return undefined
  const hardware = await hardwareWithin(MAX_GPU_TIER_WAIT_MS)
  const tier = hardware?.['gpu_tier']
  const model = hardware?.['gpu_model']
  const agent: AgentClientContext = { channel: deriveAppChannel(appVersion) }
  if (typeof tier === 'string' && tier) agent.gpuTier = tier as GpuTier
  if (typeof model !== 'string' || !model || isVirtualGpu(model)) return { agent }
  return { agent, systemGpuModel: model }
}
