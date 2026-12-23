import os from 'os'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

const mockState = vi.hoisted(() => ({
  cookies: [] as { name: string; value: string; expirationDate?: number }[],
  signedIn: false,
  probedHardware: null as Record<string, unknown> | null | undefined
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
  hardwareWithin: vi.fn(async () => mockState.probedHardware)
}))

import {
  APPLE_SILICON_UNIFIED_MEMORY_RATIO,
  activationVramFloorGb,
  bucketRamGb,
  bucketVramGb,
  buildHardwareProfile,
  computeSpeedTier,
  effectiveMemoryBudgets,
  evaluateHardwareFit,
  isCloudSignedIn,
  isHuggingFaceAuthenticated,
  readSearchHostEnvironment
} from './hostEnvironment'

beforeEach(() => {
  mockState.cookies = []
  mockState.signedIn = false
  mockState.probedHardware = null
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
    expect(effectiveMemoryBudgets(mac16, 1 / 3)).toEqual({
      effectiveVramGb: 5.3333,
      effectiveRamGb: 16
    })

    expect(evaluateHardwareFit({ residentGb: 12, provenance: 'measured' }, mac16)).toBe('ok')
    expect(evaluateHardwareFit({ residentGb: 16, provenance: 'measured' }, mac16)).toBe(
      'below_min_ram'
    )
    expect(
      evaluateHardwareFit({ residentGb: 16, vramBound: true, provenance: 'measured' }, mac16)
    ).toBe('below_min_ram')
    expect(
      evaluateHardwareFit(
        { residentGb: 8, provenance: 'measured', supportedBackends: ['cuda'] },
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
      evaluateHardwareFit({ residentGb: 12, provenance: 'measured' }, linuxAmdSmallBar512)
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

  it('enforces residentGb, vramBound, global activation/staging floors, unified MPS, and CPU rules', () => {
    expect(activationVramFloorGb(0)).toBe(0)
    expect(activationVramFloorGb(6)).toBe(4)
    expect(activationVramFloorGb(8)).toBe(6)
    expect(activationVramFloorGb(23)).toBe(6)
    expect(activationVramFloorGb(24)).toBe(8)
    expect(activationVramFloorGb(44)).toBe(8)

    const makeNvidia = (vramGb: number, ramGb: number) =>
      buildHardwareProfile(
        {
          gpu_vendor: 'NVIDIA',
          gpu_model: 'NVIDIA GeForce RTX',
          gpu_vram_mb: vramGb * 1024,
          gpu_vram_gb: vramGb
        },
        { platform: 'linux', arch: 'x64', systemRamGb: ramGb }
      )

    const rtx4g64r = makeNvidia(4, 64)
    const rtx8g16r = makeNvidia(8, 16)
    const rtx8g64r = makeNvidia(8, 64)
    const rtx12g8r = makeNvidia(12, 8)
    const rtx12g16r = makeNvidia(12, 16)
    const rtx24g64r = makeNvidia(24, 64)
    const rtx48g64r = makeNvidia(48, 64)

    const h3Spec = { residentGb: 44, provenance: 'measured' as const }
    const h3On8g16r = evaluateHardwareFit(h3Spec, rtx8g16r)
    expect(h3On8g16r).toBe('below_min_ram')
    expect(
      computeSpeedTier({
        spec: h3Spec,
        hardware: rtx8g16r,
        badge: h3On8g16r,
        openSource: true,
        outputModality: 'video',
        itemId: 'video_h3_t2v',
        title: 'H3 Video'
      })
    ).toBe('slow')

    const h3On8g64r = evaluateHardwareFit(h3Spec, rtx8g64r)
    expect(h3On8g64r).toBe('below_rec_vram')
    expect(
      computeSpeedTier({
        spec: h3Spec,
        hardware: rtx8g64r,
        badge: h3On8g64r,
        openSource: true,
        outputModality: 'video',
        itemId: 'video_h3_t2v',
        title: 'H3 Video'
      })
    ).toBe('normal')

    const h3On24g64r = evaluateHardwareFit(h3Spec, rtx24g64r)
    expect(h3On24g64r).toBe('below_rec_vram')
    expect(
      computeSpeedTier({
        spec: h3Spec,
        hardware: rtx24g64r,
        badge: h3On24g64r,
        openSource: true,
        outputModality: 'video',
        itemId: 'video_h3_t2v',
        title: 'H3 Video'
      })
    ).toBe('normal')
    expect(evaluateHardwareFit(h3Spec, rtx48g64r)).toBe('ok')

    const h3On4g64r = evaluateHardwareFit(h3Spec, rtx4g64r)
    expect(h3On4g64r).toBe('below_min_vram')
    expect(
      computeSpeedTier({
        spec: h3Spec,
        hardware: rtx4g64r,
        badge: h3On4g64r,
        openSource: true,
        outputModality: 'video',
        itemId: 'video_h3_t2v',
        title: 'H3 Video'
      })
    ).toBe('slow')

    const ideogram46 = { residentGb: 12, vramBound: true, provenance: 'measured' as const }
    const ideoOn8g64r = evaluateHardwareFit(ideogram46, rtx8g64r)
    expect(ideoOn8g64r).toBe('below_min_vram')
    expect(
      computeSpeedTier({
        spec: ideogram46,
        hardware: rtx8g64r,
        badge: ideoOn8g64r,
        openSource: true,
        outputModality: 'image',
        itemId: 'image_ideogram_46',
        title: 'Ideogram 4.6'
      })
    ).toBe('slow')

    const ideoOn12g16r = evaluateHardwareFit(ideogram46, rtx12g16r)
    expect(ideoOn12g16r).toBe('ok')
    expect(
      computeSpeedTier({
        spec: ideogram46,
        hardware: rtx12g16r,
        badge: ideoOn12g16r,
        openSource: true,
        outputModality: 'image',
        itemId: 'image_ideogram_46',
        title: 'Ideogram 4.6'
      })
    ).toBe('fast')

    const stagingSpec = { residentGb: 14, provenance: 'measured' as const }
    const stagingBadge = evaluateHardwareFit(stagingSpec, rtx12g8r)
    expect(stagingBadge).toBe('below_min_ram')
    expect(
      computeSpeedTier({
        spec: stagingSpec,
        hardware: rtx12g8r,
        badge: stagingBadge,
        openSource: true,
        outputModality: 'image',
        itemId: 'image_staging_test',
        title: 'Staging Test'
      })
    ).toBe('slow')

    const mac24 = buildHardwareProfile(null, {
      platform: 'darwin',
      arch: 'arm64',
      systemRamGb: 24
    })
    expect(evaluateHardwareFit({ residentGb: 18, provenance: 'measured' }, mac24)).toBe('ok')
    expect(evaluateHardwareFit({ residentGb: 24, provenance: 'measured' }, mac24)).toBe(
      'below_min_ram'
    )

    const cpuOnly = buildHardwareProfile(
      { gpu_vendor: null, gpus: [{ model: 'VMware SVGA 3D' }] },
      { platform: 'win32', arch: 'x64', systemRamGb: 32 }
    )
    expect(cpuOnly.backend).toBe('cpu')
    expect(effectiveMemoryBudgets(cpuOnly)).toEqual({ effectiveVramGb: 0, effectiveRamGb: 32 })
    expect(evaluateHardwareFit({ residentGb: 12, provenance: 'measured' }, cpuOnly)).toBe(
      'below_min_vram'
    )

    expect(
      computeSpeedTier({
        spec: { residentGb: 16, provenance: 'measured' },
        hardware: rtx8g64r,
        badge: 'ok',
        openSource: true,
        outputModality: 'image',
        itemId: 'image_z_image_turbo',
        title: 'Z-Image Turbo'
      })
    ).toBe('fast')
    expect(
      computeSpeedTier({
        spec: { residentGb: 24, provenance: 'measured' },
        hardware: rtx24g64r,
        badge: 'ok',
        openSource: true,
        outputModality: 'video',
        itemId: 'video_wan2_2_14b_t2v',
        title: 'Wan 2.2 14B'
      })
    ).toBe('slow')
    expect(
      computeSpeedTier({
        spec: h3Spec,
        hardware: rtx24g64r,
        badge: 'ok',
        openSource: false,
        outputModality: 'video',
        itemId: 'api_kling_t2v'
      })
    ).toBeNull()
  })

  it('buckets coarse VRAM and RAM for v0 telemetry across discrete, MPS, CPU, and unknown hardware', () => {
    const discrete = (vram: number | null, ram: number | null, backend = 'cuda') => ({
      backend,
      vram_gb: vram,
      ram_gb: ram,
      unified_ram_gb: null,
      unified_memory: false
    })
    const mps = (ram: number) => ({
      backend: 'mps',
      vram_gb: null,
      ram_gb: ram,
      unified_ram_gb: ram,
      unified_memory: true
    })

    expect(bucketVramGb(null)).toBe('unknown')
    expect(bucketVramGb(discrete(null, 32, 'rocm'))).toBe('unknown')
    expect(bucketVramGb(mps(16))).toBe('mps')
    expect(bucketVramGb(discrete(null, 32, 'cpu'))).toBe('0')
    expect(bucketVramGb(discrete(0, 32))).toBe('0')
    expect(bucketVramGb(discrete(4, 16))).toBe('4')
    expect(bucketVramGb(discrete(6, 16))).toBe('6')
    expect(bucketVramGb(discrete(8, 16))).toBe('8')
    expect(bucketVramGb(discrete(12, 32))).toBe('12')
    expect(bucketVramGb(discrete(16, 32))).toBe('16')
    expect(bucketVramGb(discrete(24, 64))).toBe('24+')
    expect(bucketVramGb(discrete(48, 64))).toBe('24+')

    expect(bucketRamGb(null)).toBe('unknown')
    expect(bucketRamGb(discrete(8, null))).toBe('unknown')
    expect(bucketRamGb(discrete(8, 8))).toBe('8')
    expect(bucketRamGb(discrete(8, 10))).toBe('8')
    expect(bucketRamGb(discrete(8, 16))).toBe('16')
    expect(bucketRamGb(discrete(8, 20))).toBe('16')
    expect(bucketRamGb(discrete(8, 32))).toBe('32')
    expect(bucketRamGb(discrete(8, 48))).toBe('32')
    expect(bucketRamGb(discrete(8, 64))).toBe('64+')
    expect(bucketRamGb(mps(24))).toBe('32')
  })

  it('preserves unknown VRAM when hardware probe times out instead of marking GPU workflows below_min_vram or slow', async () => {
    const timedOutWin = buildHardwareProfile(undefined, {
      platform: 'win32',
      arch: 'x64',
      systemRamGb: 32
    })
    expect(timedOutWin).toEqual({
      backend: null,
      vram_gb: null,
      ram_gb: 32,
      unified_ram_gb: null,
      unified_memory: false
    })
    expect(effectiveMemoryBudgets(timedOutWin)).toEqual({
      effectiveVramGb: null,
      effectiveRamGb: 32
    })
    expect(bucketVramGb(timedOutWin)).toBe('unknown')

    const gpuWorkflow = { residentGb: 12, vramBound: true, provenance: 'measured' as const }
    const badge = evaluateHardwareFit(gpuWorkflow, timedOutWin)
    expect(badge).toBe('ok')
    expect(
      computeSpeedTier({
        spec: gpuWorkflow,
        hardware: timedOutWin,
        badge,
        openSource: true,
        outputModality: 'image',
        itemId: 'image_flux_dev',
        title: 'Flux Dev'
      })
    ).not.toBe('slow')

    const cpuOnly = buildHardwareProfile(
      { gpu_vendor: null, gpus: [{ model: 'VMware SVGA 3D' }] },
      { platform: 'win32', arch: 'x64', systemRamGb: 32 }
    )
    expect(cpuOnly.backend).toBe('cpu')
    expect(effectiveMemoryBudgets(cpuOnly)).toEqual({
      effectiveVramGb: 0,
      effectiveRamGb: 32
    })
    expect(bucketVramGb(cpuOnly)).toBe('0')
    expect(evaluateHardwareFit(gpuWorkflow, cpuOnly)).toBe('below_min_vram')

    mockState.probedHardware = undefined
    const totalMemory = vi.spyOn(os, 'totalmem').mockReturnValue(32 * 1024 ** 3)
    onTestFinished(() => totalMemory.mockRestore())
    const hostEnv = await readSearchHostEnvironment()
    if (!(process.platform === 'darwin' && process.arch === 'arm64')) {
      expect(hostEnv.hardware.backend).toBeNull()
      expect(hostEnv.hardware.vram_gb).toBeNull()
      expect(evaluateHardwareFit(gpuWorkflow, hostEnv.hardware)).toBe('ok')
    }
  })
})
