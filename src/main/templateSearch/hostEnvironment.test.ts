import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  cookies: [] as { name: string; value: string; expirationDate?: number }[],
  signedIn: false
}))

vi.mock('../lib/huggingFaceSession', () => ({
  huggingFaceSession: () => ({
    cookies: {
      get: vi.fn(async () => mockState.cookies)
    }
  })
}))

vi.mock('../cloud/tokenStore', () => ({
  getAuthStatus: () => ({ signedIn: mockState.signedIn })
}))

vi.mock('../lib/agentClientContext', () => ({
  hardwareWithin: vi.fn(async () => null)
}))

import {
  APPLE_SILICON_UNIFIED_MEMORY_RATIO,
  buildHardwareProfile,
  computeRequiredRamGb,
  computeSpeedTier,
  effectiveMemoryBudgets,
  evaluateHardwareFit,
  isCloudSignedIn,
  isHuggingFaceAuthenticated
} from './hostEnvironment'

beforeEach(() => {
  mockState.cookies = []
  mockState.signedIn = false
})

describe('hostEnvironment hardware & auth context', () => {
  it('computes Apple Silicon unified memory at 0.75 * unified_ram_gb', () => {
    expect(APPLE_SILICON_UNIFIED_MEMORY_RATIO).toBe(0.75)
    const mac16 = buildHardwareProfile(null, {
      platform: 'darwin',
      arch: 'arm64',
      systemRamGb: 16
    })
    expect(mac16).toEqual({
      backend: 'mps',
      vram_gb: null,
      ram_gb: 16,
      unified_ram_gb: 16,
      unified_memory: true
    })
    expect(effectiveMemoryBudgets(mac16)).toEqual({
      effectiveVramGb: 12,
      effectiveRamGb: 16
    })

    expect(
      evaluateHardwareFit({ minVramGb: 10, recVramGb: 12, provenance: 'measured' }, mac16)
    ).toBe('ok')
    expect(
      evaluateHardwareFit({ minVramGb: 10, recVramGb: 16, provenance: 'measured' }, mac16)
    ).toBe('below_rec_vram')
    expect(
      evaluateHardwareFit({ minVramGb: 16, recVramGb: 24, provenance: 'measured' }, mac16)
    ).toBe('below_min_vram')
    expect(
      evaluateHardwareFit(
        { minVramGb: 8, recVramGb: 12, provenance: 'measured', supportedBackends: ['cuda'] },
        mac16
      )
    ).toBe('unsupported_backend')
  })

  it('maps discrete NVIDIA CUDA GPUs and guards Windows 4 GB 32-bit overflow', () => {
    const nvidia = buildHardwareProfile(
      {
        gpu_vendor: 'NVIDIA',
        gpu_model: 'NVIDIA GeForce RTX 4070',
        gpu_vram_mb: 12288,
        gpu_vram_gb: 12
      },
      { platform: 'linux', arch: 'x64', systemRamGb: 32 }
    )
    expect(nvidia).toEqual({
      backend: 'cuda',
      vram_gb: 12,
      ram_gb: 32,
      unified_ram_gb: null,
      unified_memory: false
    })

    const winOverflow = buildHardwareProfile(
      {
        gpu_vendor: 'NVIDIA',
        gpu_model: 'NVIDIA GeForce RTX 4090',
        gpu_vram_mb: 4095,
        gpu_vram_gb: 4
      },
      { platform: 'win32', arch: 'x64', systemRamGb: 64 }
    )
    expect(winOverflow.vram_gb).toBeNull()

    const linuxAmdSmallBar256 = buildHardwareProfile(
      {
        gpu_vendor: 'amd',
        gpu_model: 'AMD Radeon RX 7900 XTX',
        gpu_vram_mb: 256,
        gpu_vram_gb: 0
      },
      { platform: 'linux', arch: 'x64', systemRamGb: 64 }
    )
    expect(linuxAmdSmallBar256.backend).toBe('rocm')
    expect(linuxAmdSmallBar256.vram_gb).toBeNull()

    const linuxAmdSmallBar512 = buildHardwareProfile(
      {
        gpu_vendor: 'amd',
        gpu_model: 'AMD Radeon RX 7800 XT',
        gpu_vram_mb: 512,
        gpu_vram_gb: 1
      },
      { platform: 'linux', arch: 'x64', systemRamGb: 32 }
    )
    expect(linuxAmdSmallBar512.backend).toBe('rocm')
    expect(linuxAmdSmallBar512.vram_gb).toBeNull()
    expect(
      evaluateHardwareFit(
        { minVramGb: 12, recVramGb: 16, provenance: 'measured' },
        linuxAmdSmallBar512
      )
    ).toBe('ok')
  })

  it('reads HuggingFace cookie auth and Cloud sign-in status with zero network requests', async () => {
    expect(await isHuggingFaceAuthenticated(1000)).toBe(false)
    expect(isCloudSignedIn()).toBe(false)

    mockState.cookies = [{ name: 'token', value: 'hf_abc', expirationDate: 900 }]
    expect(await isHuggingFaceAuthenticated(1000)).toBe(false)

    mockState.cookies = [{ name: 'token', value: 'hf_abc', expirationDate: 2000 }]
    mockState.signedIn = true
    expect(await isHuggingFaceAuthenticated(1000)).toBe(true)
    expect(isCloudSignedIn()).toBe(true)
  })

  it('enforces 2-rule minTotalMemGb on discrete GPUs, MPS unified memory, and CPU eff_vram=0', () => {
    const rtx8g16r = buildHardwareProfile(
      {
        gpu_vendor: 'NVIDIA',
        gpu_model: 'NVIDIA GeForce RTX 4060',
        gpu_vram_mb: 8192,
        gpu_vram_gb: 8
      },
      { platform: 'linux', arch: 'x64', systemRamGb: 16 }
    )
    const rtx8g32r = buildHardwareProfile(
      {
        gpu_vendor: 'NVIDIA',
        gpu_model: 'NVIDIA GeForce RTX 4060',
        gpu_vram_mb: 8192,
        gpu_vram_gb: 8
      },
      { platform: 'linux', arch: 'x64', systemRamGb: 32 }
    )
    const spec24 = {
      minVramGb: 8,
      recVramGb: 16,
      minTotalMemGb: 24,
      provenance: 'measured' as const
    }
    expect(evaluateHardwareFit(spec24, rtx8g16r)).toBe('below_min_ram')
    expect(computeRequiredRamGb(spec24, rtx8g16r, 'below_min_ram')).toBe(22)
    expect(evaluateHardwareFit(spec24, rtx8g32r)).toBe('below_rec_vram')

    const mac24 = buildHardwareProfile(null, {
      platform: 'darwin',
      arch: 'arm64',
      systemRamGb: 24
    })
    expect(evaluateHardwareFit(spec24, mac24)).toBe('below_min_ram')
    expect(computeRequiredRamGb(spec24, mac24, 'below_min_ram')).toBe(32)

    const cpuOnly = buildHardwareProfile(
      { gpu_vendor: null, gpus: [{ model: 'VMware SVGA 3D' }] },
      { platform: 'win32', arch: 'x64', systemRamGb: 32 }
    )
    expect(cpuOnly.backend).toBe('cpu')
    expect(effectiveMemoryBudgets(cpuOnly)).toEqual({ effectiveVramGb: 0, effectiveRamGb: 32 })
    expect(evaluateHardwareFit(spec24, cpuOnly)).toBe('below_min_vram')

    expect(
      computeSpeedTier({
        spec: { minVramGb: 6, recVramGb: 12, minTotalMemGb: 16, provenance: 'measured' },
        hardware: rtx8g32r,
        badge: 'ok',
        openSource: true,
        outputModality: 'image',
        itemId: 'image_z_image_turbo',
        title: 'Z-Image Turbo'
      })
    ).toBe('fast')
    expect(
      computeSpeedTier({
        spec: spec24,
        hardware: rtx8g16r,
        badge: 'below_min_ram',
        openSource: true,
        outputModality: 'video',
        itemId: 'video_wan2_2_14b_t2v',
        title: 'Wan 2.2 14B'
      })
    ).toBe('slow')
    expect(
      computeSpeedTier({
        spec: spec24,
        hardware: rtx8g32r,
        badge: 'ok',
        openSource: false,
        outputModality: 'video',
        itemId: 'api_kling_t2v'
      })
    ).toBeNull()
  })
})
