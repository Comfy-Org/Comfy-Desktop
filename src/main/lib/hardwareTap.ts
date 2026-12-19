import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import * as telemetry from './telemetry'
import type { SessionKind } from '@comfyorg/desktop-host-contract/src/shared/performanceTestSession'
import { createModelUsageSummary } from './modelUsageSummary'
import { createStreamLineBuffer, stripAnsi, stripLogLevelPrefix } from './stderrTail'
import type {
  AcceleratorInfo,
  AcceleratorSnapshot
} from '@comfyorg/desktop-host-contract/src/types/ipc'

export type {
  AcceleratorInfo,
  AcceleratorSnapshot
} from '@comfyorg/desktop-host-contract/src/types/ipc'

const DEVICE_LINE = /^Device:\s*(.+)$/
const VRAM_LINE = /^Total VRAM\s+(\d+)\s*MB,\s*total RAM\s+(\d+)\s*MB/i
const PYTORCH_LINE = /^pytorch version:\s*(.+)$/i
const XFORMERS_LINE = /^xformers version:\s*(.+)$/i
const CUDA_DEVICE_LINE = /^Set cuda device to:\s*(\d+)/i
const DIRECTML_LINE = /^Using directml with device:\s*(.+)$/i
const ASSET_SCAN_ERROR_LINE =
  /^Asset scan error: phase=(reference_stat|discovery_stat|enrichment_stat|hashing) error_type=(permission_denied|os_error)$/

const MODEL_USAGE_FLUSH_INTERVAL_MS = 60 * 60_000

export function parseDeviceLine(line: string): AcceleratorInfo | null {
  const m = line.match(DEVICE_LINE)
  if (!m || !m[1]) return null
  let rest = m[1].trim()
  if (/^CUDA\s+/i.test(rest)) rest = rest.replace(/^CUDA\s+/i, '')
  const tok = rest.match(/^([A-Za-z][A-Za-z0-9]*)(?::(\d+))?/)
  if (!tok || !tok[1]) return null
  const deviceType = tok[1].toLowerCase()
  const deviceIndex = tok[2] != null ? Number(tok[2]) : null
  const remainder = rest.slice(tok[0].length).trim().replace(/^:\s*/, '')
  let deviceName: string | null = remainder || null
  let backend: string | null = null
  const sep = remainder.lastIndexOf(' : ')
  if (sep >= 0) {
    deviceName = remainder.slice(0, sep).trim() || null
    backend = remainder.slice(sep + 3).trim() || null
  }
  return { deviceType, deviceIndex, deviceName, backend }
}

export function parseVramLine(line: string): { vramMb: number; ramMb: number } | null {
  const m = line.match(VRAM_LINE)
  if (!m || !m[1] || !m[2]) return null
  return { vramMb: Number(m[1]), ramMb: Number(m[2]) }
}

function parseTail(line: string, re: RegExp): string | null {
  const m = line.match(re)
  return m && m[1] ? m[1].trim() : null
}

const MAX_DEVICES = 16
const GPU_MODEL = /^[\p{L}\p{N} ._+(),[\]®™-]{1,128}$/u

function primaryDeviceProperties(info: AcceleratorSnapshot) {
  return {
    device_type: info.deviceType,
    device_index: info.deviceIndex,
    gpu_model: info.deviceName,
    device_count: info.devices.length,
    vram_mb: info.vramMb,
    vram_gb: info.vramMb != null ? Math.round(info.vramMb / 1024) : null
  }
}

export function createHardwareTap(opts: {
  installationId: string
  systemGpuModel?: string
  variant?: string | null
  release?: string | null
  coreBetaFlags?: readonly string[]
  coreCommit?: string | null
  coreVersionLabel?: string | null
  sessionKind?: SessionKind
}): {
  ingest: (chunk: string, source: 'stdout' | 'stderr') => void
  beginBoot: () => void
  getAcceleratorInfo: () => AcceleratorSnapshot | null
  getFailureGpuContext: () => telemetry.TelemetryContext
  flushSummary: () => void
} {
  const baseContext = {
    installation_id: opts.installationId,
    variant: opts.variant ?? null,
    release: opts.release ?? null,
    core_beta_flags: [...(opts.coreBetaFlags ?? [])],
    core_commit: opts.coreCommit ?? null,
    core_version_label: opts.coreVersionLabel ?? null,
    session_kind: opts.sessionKind ?? 'normal'
  }
  const systemGpu =
    opts.systemGpuModel && GPU_MODEL.test(opts.systemGpuModel)
      ? { system_gpu_model: opts.systemGpuModel }
      : {}

  let acceleratorEmitted = false
  let vramMb: number | null = null
  let ramMb: number | null = null
  let pytorchVersion: string | null = null
  let xformersVersion: string | null = null
  let cudaDeviceSet: number | null = null
  let directmlDeviceName: string | null = null
  const devices: AcceleratorInfo[] = []
  const emittedAssetScanErrors = new Set<string>()
  const modelUsage = createModelUsageSummary()
  let modelUsageFlushTimer: ReturnType<typeof setInterval> | null = null

  function emitModelUsage(): void {
    const properties = modelUsage.drainProperties()
    if (!properties) return
    telemetry.emit(EVENTS.COMFYUI.MODEL_USAGE_SUMMARY, {
      ...baseContext,
      model_summary_interval_seconds: MODEL_USAGE_FLUSH_INTERVAL_MS / 1000,
      ...properties
    })
  }

  function ensureModelUsageFlushTimer(): void {
    if (modelUsageFlushTimer) return
    modelUsageFlushTimer = setInterval(emitModelUsage, MODEL_USAGE_FLUSH_INTERVAL_MS)
    modelUsageFlushTimer.unref?.()
  }

  function emitAccelerator(): void {
    if (acceleratorEmitted) return
    const info = getAcceleratorInfo()
    if (!info) return
    acceleratorEmitted = true
    const primary = primaryDeviceProperties(info)
    telemetry.emit(EVENTS.COMFYUI.ACCELERATOR_DETECTED, {
      ...baseContext,
      ...primary,
      backend: info.backend,
      device_types: info.devices.map((d) => d.deviceType),
      device_indices: info.devices.map((d) => d.deviceIndex),
      gpu_models: info.devices.map((d) => d.deviceName),
      device_backends: info.devices.map((d) => d.backend),
      ram_mb: ramMb,
      pytorch_version: pytorchVersion,
      xformers_version: xformersVersion,
      cuda_device_set: cudaDeviceSet
    })
    if (info.deviceName && info.deviceType !== 'cpu') {
      telemetry.registerPersonProperties({
        comfyui_gpu_model: info.deviceName,
        comfyui_gpu_vram_gb: primary.vram_gb,
        comfyui_device_type: info.deviceType,
        comfyui_gpu_count: info.devices.length
      })
    }
  }

  function getAcceleratorInfo(): AcceleratorSnapshot | null {
    if (devices.length === 0) return null
    const primary = devices[0]!
    const primaryName =
      primary.deviceName ??
      (primary.deviceType !== 'cpu' && primary.deviceType !== 'mps' ? directmlDeviceName : null)
    return {
      ...primary,
      deviceName: primaryName,
      devices: devices.map((device, index) => ({
        ...device,
        deviceName: index === 0 ? primaryName : device.deviceName
      })),
      vramMb,
      ramMb,
      pytorchVersion,
      xformersVersion,
      cudaDeviceSet
    }
  }

  function getFailureGpuContext(): telemetry.TelemetryContext {
    const info = getAcceleratorInfo()
    if (!info || info.deviceType.length > 32) return systemGpu
    if (info.deviceType === 'cpu') return { device_type: 'cpu' }
    const primary = primaryDeviceProperties(info)
    if (info.deviceName && GPU_MODEL.test(info.deviceName)) return primary
    return { ...primary, gpu_model: null, ...systemGpu }
  }

  function handleLine(line: string): void {
    const trimmed = stripLogLevelPrefix(stripAnsi(line).trim())
    if (trimmed.length === 0) return

    const scanError = trimmed.match(ASSET_SCAN_ERROR_LINE)
    if (scanError) {
      const scanPhase = scanError[1]!
      const errorType = scanError[2]!
      const key = `${scanPhase}:${errorType}`
      if (!emittedAssetScanErrors.has(key)) {
        emittedAssetScanErrors.add(key)
        telemetry.emit(EVENTS.COMFYUI.ASSET_SCAN_ERROR, {
          ...baseContext,
          scan_phase: scanPhase,
          error_type: errorType
        })
      }
      return
    }

    if (!acceleratorEmitted) {
      const vram = parseVramLine(trimmed)
      if (vram) {
        vramMb = vram.vramMb
        ramMb = vram.ramMb
        return
      }
      const pytorch = parseTail(trimmed, PYTORCH_LINE)
      if (pytorch) {
        pytorchVersion = pytorch
        return
      }
      const xformers = parseTail(trimmed, XFORMERS_LINE)
      if (xformers) {
        xformersVersion = xformers
        return
      }
      const cudaDevice = parseTail(trimmed, CUDA_DEVICE_LINE)
      if (cudaDevice) {
        cudaDeviceSet = Number(cudaDevice)
        return
      }
      const directml = parseTail(trimmed, DIRECTML_LINE)
      if (directml) {
        directmlDeviceName = directml
        return
      }
      const device = parseDeviceLine(trimmed)
      if (device) {
        if (devices.length < MAX_DEVICES) devices.push(device)
        return
      }
      if (devices.length > 0) emitAccelerator()
    }

    if (modelUsage.recordLine(trimmed)) ensureModelUsageFlushTimer()
  }

  const lineBuffer = createStreamLineBuffer()

  return {
    ingest(chunk: string, source: 'stdout' | 'stderr'): void {
      for (const line of lineBuffer.append(source, chunk)) {
        try {
          handleLine(line)
        } catch {}
      }
    },
    beginBoot(): void {
      acceleratorEmitted = false
      vramMb = null
      ramMb = null
      pytorchVersion = null
      xformersVersion = null
      cudaDeviceSet = null
      directmlDeviceName = null
      devices.length = 0
      emittedAssetScanErrors.clear()
      lineBuffer.reset()
    },
    getAcceleratorInfo,
    getFailureGpuContext,
    flushSummary(): void {
      for (const source of ['stdout', 'stderr'] as const) {
        try {
          const pending = lineBuffer.takePending(source)
          if (pending.trim()) handleLine(pending)
        } catch {}
      }
      if (modelUsageFlushTimer) {
        clearInterval(modelUsageFlushTimer)
        modelUsageFlushTimer = null
      }
      try {
        emitAccelerator()
      } catch {}
      try {
        emitModelUsage()
      } catch {}
    }
  }
}
