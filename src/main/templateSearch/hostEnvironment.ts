import os from 'os'
import type {
  CatalogWorkflowHardware,
  TemplateSearchHardwareBadge,
  TemplateSearchSpeedTier
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { getAuthStatus } from '../cloud/tokenStore'
import { hardwareWithin } from '../lib/agentClientContext'
import { isVirtualGpu, isVirtualMachineGpu, normalizeLinuxDiscreteVramMb } from '../lib/gpu'
import { huggingFaceSession } from '../lib/huggingFaceSession'

export const APPLE_SILICON_UNIFIED_MEMORY_RATIO = 0.75

export const INCOMPATIBLE_HARDWARE_BADGES: ReadonlySet<TemplateSearchHardwareBadge> = new Set([
  'below_min_vram',
  'below_min_ram',
  'unsupported_backend'
])

const HARDWARE_PROBE_WAIT_MS = 1500
const WINDOWS_32_BIT_FIELD_MB = 4096
const HUGGING_FACE_COOKIE_URL = 'https://huggingface.co'
const HF_AUTH_COOKIE_NAMES: ReadonlySet<string> = new Set(['token', 'hf-chat', 'logged_in'])

export interface SidecarHardwareWire {
  backend: string | null
  vram_gb: number | null
  ram_gb: number | null
  unified_ram_gb: number | null
  unified_memory: boolean
  comfyui_version?: string | null
}

export interface SearchHostEnvironment {
  hfAuthenticated: boolean
  cloudSignedIn: boolean
  hardware: SidecarHardwareWire
}

function roundGb(value: number): number {
  return Math.round(value * 100) / 100
}

function totalSystemRamGb(): number {
  const bytes = os.totalmem()
  return bytes > 0 ? roundGb(bytes / 1024 ** 3) : 0
}

function fillsWindows32BitField(mb: number): boolean {
  return mb >= WINDOWS_32_BIT_FIELD_MB - 1 && mb < WINDOWS_32_BIT_FIELD_MB
}

interface ProbedSystemHardware {
  gpu_vendor?: unknown
  gpu_model?: unknown
  gpu_vram_mb?: unknown
  gpu_vram_gb?: unknown
  gpus?: unknown
}

function backendFromVendor(
  vendor: unknown,
  platform: NodeJS.Platform,
  arch: string,
  noGpu: boolean
): string | null {
  if (platform === 'darwin' && arch === 'arm64') return 'mps'
  if (noGpu) return 'cpu'
  const norm = typeof vendor === 'string' ? vendor.trim().toLowerCase() : ''
  if (norm.includes('nvidia')) return 'cuda'
  if (norm.includes('apple') || norm === 'mps') return 'mps'
  if (norm.includes('amd') || norm.includes('advanced micro devices')) {
    return platform === 'win32' ? 'directml' : 'rocm'
  }
  if (norm.includes('intel')) return 'xpu'
  return null
}

export function buildHardwareProfile(
  probed: ProbedSystemHardware | null | undefined,
  options?: {
    platform?: NodeJS.Platform
    arch?: string
    systemRamGb?: number
  }
): SidecarHardwareWire {
  const platform = options?.platform ?? process.platform
  const arch = options?.arch ?? process.arch
  const ramGb = options?.systemRamGb ?? totalSystemRamGb()

  if (platform === 'darwin' && arch === 'arm64') {
    return {
      backend: 'mps',
      vram_gb: null,
      ram_gb: ramGb > 0 ? ramGb : null,
      unified_ram_gb: ramGb > 0 ? ramGb : null,
      unified_memory: true
    }
  }

  const gpus = Array.isArray(probed?.gpus) ? probed.gpus : []
  const noGpu =
    probed?.gpu_vendor === null &&
    gpus.length > 0 &&
    gpus.every((gpu) => {
      const model = gpu && typeof gpu === 'object' ? (gpu as { model?: unknown }).model : undefined
      return typeof model === 'string' && isVirtualMachineGpu(model)
    })

  const model = typeof probed?.gpu_model === 'string' ? probed.gpu_model : null
  const mb = typeof probed?.gpu_vram_mb === 'number' ? probed.gpu_vram_mb : null
  const gb = typeof probed?.gpu_vram_gb === 'number' ? probed.gpu_vram_gb : null
  const backend = backendFromVendor(probed?.gpu_vendor, platform, arch, noGpu)

  let vramGb: number | null = null
  if (model && !isVirtualGpu(model) && ((mb !== null && mb > 0) || (gb !== null && gb > 0))) {
    const winOverflow = platform === 'win32' && mb !== null && fillsWindows32BitField(mb)
    const linuxNonNvidiaBar =
      platform === 'linux' &&
      normalizeLinuxDiscreteVramMb(
        mb !== null && mb > 0 ? mb : gb !== null && gb > 0 ? gb * 1024 : null,
        backend === 'cuda'
      ) === null
    if (!winOverflow && !linuxNonNvidiaBar && gb !== null && gb > 0) {
      vramGb = roundGb(gb)
    } else if (!winOverflow && !linuxNonNvidiaBar && mb !== null && mb > 0) {
      vramGb = roundGb(mb / 1024)
    }
  }

  return {
    backend,
    vram_gb: vramGb,
    ram_gb: ramGb > 0 ? ramGb : null,
    unified_ram_gb: null,
    unified_memory: false
  }
}

const FAST_WORKFLOW_RE =
  /(?:^|[^a-z0-9])(?:turbo|distill(?:ed)?|flash|klein|schnell|int8|fp4|nvfp4|ltx2[._]?5|fasth3|birefnet|rmbg|seedvr2_3b)(?:$|[^a-z0-9])/i
const SLOW_VIDEO_RE = /(?:^|[^a-z0-9])(?:14b|wan2[._]?2_14b)(?:$|[^a-z0-9])/i
const OS_RAM_HEADROOM_GB = 6
const STAGING_RAM_FLOOR_GB = 12

export function activationVramFloorGb(residentGb: number): number {
  if (residentGb <= 0) return 0
  if (residentGb >= 24) return 8
  if (residentGb >= 8) return 6
  return 4
}

function isUnifiedMemoryHardware(hardware: SidecarHardwareWire): boolean {
  const backend = hardware.backend?.trim().toLowerCase() ?? ''
  return (
    hardware.unified_memory ||
    backend === 'mps' ||
    (hardware.unified_ram_gb !== null && hardware.vram_gb === null)
  )
}

function hasHardwareConstraints(hardware: SidecarHardwareWire | null | undefined): boolean {
  if (!hardware) return false
  return (
    hardware.vram_gb !== null ||
    hardware.ram_gb !== null ||
    hardware.unified_ram_gb !== null ||
    Boolean(hardware.backend?.trim())
  )
}

export function effectiveMemoryBudgets(
  hardware: SidecarHardwareWire,
  mpsRatio = APPLE_SILICON_UNIFIED_MEMORY_RATIO
): { effectiveVramGb: number | null; effectiveRamGb: number | null } {
  const unified = isUnifiedMemoryHardware(hardware)
  if (unified) {
    const ratio = Math.min(1, Math.max(0.05, mpsRatio))
    const pool = hardware.unified_ram_gb ?? hardware.ram_gb
    if (pool !== null && pool > 0) {
      return {
        effectiveVramGb: Math.round(pool * ratio * 10_000) / 10_000,
        effectiveRamGb: pool
      }
    }
    return {
      effectiveVramGb: hardware.vram_gb,
      effectiveRamGb: hardware.ram_gb
    }
  }
  const effRam = hardware.ram_gb ?? hardware.unified_ram_gb
  const backend = hardware.backend?.trim().toLowerCase() ?? ''
  if (hardware.vram_gb === null && (backend === '' || backend === 'cpu')) {
    return {
      effectiveVramGb: 0,
      effectiveRamGb: effRam
    }
  }
  return {
    effectiveVramGb: hardware.vram_gb,
    effectiveRamGb: effRam
  }
}

export function bucketVramGb(hardware: SidecarHardwareWire | null | undefined): string {
  if (!hardware) return 'unknown'
  if (isUnifiedMemoryHardware(hardware)) return 'mps'
  const { effectiveVramGb } = effectiveMemoryBudgets(hardware)
  if (effectiveVramGb === null || !Number.isFinite(effectiveVramGb)) return 'unknown'
  if (effectiveVramGb <= 0) return '0'
  if (effectiveVramGb < 6) return '4'
  if (effectiveVramGb < 8) return '6'
  if (effectiveVramGb < 12) return '8'
  if (effectiveVramGb < 16) return '12'
  if (effectiveVramGb < 24) return '16'
  return '24+'
}

export function bucketRamGb(hardware: SidecarHardwareWire | null | undefined): string {
  if (!hardware) return 'unknown'
  const { effectiveRamGb } = effectiveMemoryBudgets(hardware)
  if (effectiveRamGb === null || !Number.isFinite(effectiveRamGb) || effectiveRamGb <= 0) {
    return 'unknown'
  }
  if (effectiveRamGb <= 10) return '8'
  if (effectiveRamGb <= 20) return '16'
  if (effectiveRamGb <= 48) return '32'
  return '64+'
}

export function evaluateHardwareFit(
  spec: CatalogWorkflowHardware | null | undefined,
  hardware: SidecarHardwareWire | null | undefined
): TemplateSearchHardwareBadge {
  if (!spec || !hardware || !hasHardwareConstraints(hardware)) return 'ok'
  const backend = hardware.backend?.trim().toLowerCase() ?? ''
  if (
    backend &&
    spec.supportedBackends &&
    spec.supportedBackends.length > 0 &&
    !spec.supportedBackends.includes(backend)
  ) {
    return 'unsupported_backend'
  }
  const residentGb = spec.residentGb ?? 0
  if (residentGb <= 0) return 'ok'
  const unified = isUnifiedMemoryHardware(hardware)
  const { effectiveVramGb, effectiveRamGb } = effectiveMemoryBudgets(hardware)
  if (unified) {
    if (effectiveVramGb !== null && effectiveVramGb < residentGb) {
      return 'below_min_ram'
    }
    return 'ok'
  }
  if (effectiveVramGb !== null && effectiveVramGb <= 0) {
    return 'below_min_vram'
  }
  if (spec.vramBound === true) {
    if (effectiveVramGb !== null && effectiveVramGb < residentGb) {
      return 'below_min_vram'
    }
  } else {
    const actFloor = activationVramFloorGb(residentGb)
    if (effectiveVramGb !== null && effectiveVramGb < actFloor) {
      return 'below_min_vram'
    }
  }
  if (
    effectiveRamGb !== null &&
    residentGb >= STAGING_RAM_FLOOR_GB &&
    effectiveRamGb < STAGING_RAM_FLOOR_GB
  ) {
    return 'below_min_ram'
  }
  if (
    effectiveVramGb !== null &&
    effectiveRamGb !== null &&
    effectiveVramGb + Math.max(0, effectiveRamGb - OS_RAM_HEADROOM_GB) < residentGb
  ) {
    return 'below_min_ram'
  }
  if (effectiveVramGb !== null && residentGb > effectiveVramGb) {
    return 'below_rec_vram'
  }
  return 'ok'
}

export function computeSpeedTier(params: {
  spec: CatalogWorkflowHardware | null | undefined
  hardware: SidecarHardwareWire | null | undefined
  badge: TemplateSearchHardwareBadge
  openSource: boolean
  outputModality?: string | null
  itemId: string
  title?: string
}): TemplateSearchSpeedTier | null {
  if (!params.openSource || !hasHardwareConstraints(params.hardware)) return null
  if (INCOMPATIBLE_HARDWARE_BADGES.has(params.badge)) {
    return 'slow'
  }
  const ident = `${params.itemId} ${params.title ?? ''}`
  const isFastName = FAST_WORKFLOW_RE.test(ident)
  const modality = params.outputModality?.trim().toLowerCase() ?? ''
  if (modality === 'video' && SLOW_VIDEO_RE.test(ident) && !isFastName) {
    return 'slow'
  }
  const residentGb = params.spec?.residentGb ?? 0
  if (isFastName || (residentGb > 0 && residentGb <= 18 && modality !== 'video')) {
    return 'fast'
  }
  return 'normal'
}

export async function isHuggingFaceAuthenticated(nowSeconds = Date.now() / 1000): Promise<boolean> {
  try {
    const cookies = await huggingFaceSession().cookies.get({ url: HUGGING_FACE_COOKIE_URL })
    return cookies.some((cookie) => {
      if (!HF_AUTH_COOKIE_NAMES.has(cookie.name) || !cookie.value) return false
      if (cookie.name === 'logged_in' && cookie.value === 'false') return false
      if (typeof cookie.expirationDate === 'number' && cookie.expirationDate <= nowSeconds) {
        return false
      }
      return true
    })
  } catch {
    return false
  }
}

export function isCloudSignedIn(): boolean {
  try {
    return getAuthStatus().signedIn === true
  } catch {
    return false
  }
}

export async function readSearchHostEnvironment(): Promise<SearchHostEnvironment> {
  const [hfAuthenticated, probed] = await Promise.all([
    isHuggingFaceAuthenticated(),
    hardwareWithin(HARDWARE_PROBE_WAIT_MS)
  ])
  return {
    hfAuthenticated,
    cloudSignedIn: isCloudSignedIn(),
    hardware: buildHardwareProfile(probed as ProbedSystemHardware | null | undefined)
  }
}
