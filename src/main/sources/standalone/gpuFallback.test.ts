import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GpuModule from '../../lib/gpu'
import type * as EnvPathsModule from './envPaths'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../../lib/fetch', () => ({ fetchJSON: vi.fn(async () => null) }))
vi.mock('../../lib/i18n', () => ({
  t: (key: string, params?: Record<string, string>) => `${key} ${JSON.stringify(params ?? {})}`
}))
vi.mock('../../lib/paths', async () => {
  const os = await import('os')
  const path = await import('path')
  const dir = path.join(os.tmpdir(), `gpu-fallback-test-${process.pid}`)
  return { dataDir: () => dir }
})
vi.mock('../../lib/gpu', async (importOriginal) => ({
  ...(await importOriginal<typeof GpuModule>()),
  detectGPUCached: vi.fn(),
  detectNvidiaDriverVersion: vi.fn(),
  listWindowsVideoControllers: vi.fn(async () => [])
}))
vi.mock('./envPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof EnvPathsModule>()),
  getTorchVersion: vi.fn(() => '2.12.1+cu130')
}))
vi.mock('./torchStackCatalog', () => ({ refreshTorchStackCatalog: vi.fn() }))

import {
  detectGPUCached,
  detectNvidiaDriverVersion,
  listWindowsVideoControllers
} from '../../lib/gpu'
import type { VideoController } from '../../lib/gpu'
import type { InstallationRecord } from '../../installations'
import { getTorchVersion } from './envPaths'
import {
  _setComputeCapsForTest,
  _setNvidiaDriverProbeForTest,
  _setRemoteDefsForTest,
  indexStacksForVariant
} from './torchIndexManifest'
import { refreshTorchStackCatalog } from './torchStackCatalog'
import {
  detectGpuFallback,
  gpuFallbackWarning,
  isLegacyGpu,
  oldestSupportedNvidiaDriver,
  onlyLegacyGpuOf,
  torchStackForNvidiaDriver
} from './gpuFallback'

const AMD = 'PCI\\VEN_1002&DEV_73FF&SUBSYS_00000000&REV_C7\\4&1'
const INTEL = 'PCI\\VEN_8086&DEV_3E92&SUBSYS_00000000&REV_00\\3&1'

const amd = (name: string, pnpDeviceId = AMD): VideoController => ({ name, pnpDeviceId })
const intel = (name: string): VideoController => ({ name, pnpDeviceId: INTEL })

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

beforeEach(() => {
  setPlatform('win32')
})

afterEach(() => {
  setPlatform(realPlatform)
  _setComputeCapsForTest(undefined)
  _setNvidiaDriverProbeForTest(undefined)
  _setRemoteDefsForTest(null)
  vi.clearAllMocks()
})

describe('isLegacyGpu', () => {
  it.each([
    'AMD Radeon RX 580 2048SP',
    'Radeon RX 580 Series',
    'Radeon RX 570 Series',
    'Radeon RX550/550 Series',
    'AMD Radeon RX590 GME',
    'Radeon RX 560 Series',
    'AMD Radeon(TM) Vega 8 Graphics',
    'AMD Radeon(TM) RX Vega 11 Graphics',
    'Radeon RX Vega',
    'AMD Radeon R7 200 Series',
    'AMD Radeon HD 7700 Series'
  ])('sends the AMD %s to the CPU build', (name) => {
    expect(isLegacyGpu(amd(name))).toBe(true)
  })

  it.each([
    'AMD Radeon RX 6600',
    'AMD Radeon RX 6700 XT',
    'AMD Radeon RX 5700 XT',
    'AMD Radeon RX 5500 XT',
    'Radeon RX 5500 XT',
    'AMD Radeon RX 7900 XTX',
    'AMD Radeon RX 9070 XT',
    'AMD Radeon 780M Graphics',
    'AMD Radeon(TM) 8060S Graphics',
    'AMD Radeon(TM) Graphics'
  ])('keeps the AMD %s on the GPU build', (name) => {
    expect(isLegacyGpu(amd(name))).toBe(false)
  })

  it('tells a Vega iGPU from an RDNA2 iGPU by device id when both are called Radeon(TM) Graphics', () => {
    expect(isLegacyGpu(amd('AMD Radeon(TM) Graphics', 'PCI\\VEN_1002&DEV_1638&SUBSYS_1'))).toBe(
      true
    )
    expect(isLegacyGpu(amd('AMD Radeon(TM) Graphics', 'PCI\\VEN_1002&DEV_164E&SUBSYS_1'))).toBe(
      false
    )
  })

  it.each([
    'Intel(R) HD Graphics 4600',
    'Intel(R) HD Graphics 520',
    'Intel(R) HD Graphics',
    'Intel(R) HD Graphics Family',
    'Intel(R) UHD Graphics 620',
    'Intel(R) UHD Graphics 630',
    'Intel(R) Iris(R) Plus Graphics'
  ])('sends the Intel %s to the CPU build', (name) => {
    expect(isLegacyGpu(intel(name))).toBe(true)
  })

  it.each([
    'Intel(R) Iris(R) Xe Graphics',
    'Intel(R) UHD Graphics',
    'Intel(R) UHD Graphics 770',
    'Intel(R) Graphics',
    'Intel(R) Arc(TM) A770 Graphics',
    'Intel(R) Arc(TM) 140V GPU (16GB)'
  ])('keeps the Intel %s on the GPU build', (name) => {
    expect(isLegacyGpu(intel(name))).toBe(false)
  })
})

describe('onlyLegacyGpuOf', () => {
  it('names the GPU only when every GPU of the vendor is legacy', () => {
    expect(onlyLegacyGpuOf([amd('Radeon RX 570 Series')], 'amd')).toBe('Radeon RX 570 Series')
    expect(
      onlyLegacyGpuOf([amd('AMD Radeon(TM) Vega 8 Graphics'), amd('AMD Radeon RX 6600')], 'amd')
    ).toBeNull()
    expect(
      onlyLegacyGpuOf(
        [intel('Intel(R) UHD Graphics 630'), intel('Intel(R) Arc(TM) A770 Graphics')],
        'intel'
      )
    ).toBeNull()
  })

  it('ignores GPUs from other vendors and needs at least one of the vendor', () => {
    expect(
      onlyLegacyGpuOf([intel('Intel(R) Iris(R) Xe Graphics'), amd('Radeon RX 580 Series')], 'amd')
    ).toBe('Radeon RX 580 Series')
    expect(onlyLegacyGpuOf([], 'amd')).toBeNull()
    expect(onlyLegacyGpuOf([intel('Intel(R) HD Graphics 4600')], 'amd')).toBeNull()
  })
})

describe('oldestSupportedNvidiaDriver', () => {
  it('is the lowest minimum driver across the NVIDIA PyTorch series on this platform', () => {
    expect(oldestSupportedNvidiaDriver()).toBe('527.41')
    setPlatform('linux')
    expect(oldestSupportedNvidiaDriver()).toBe('525.60.13')
  })

  it('stays at the CUDA 12 minimum when the manifest also offers CUDA 13 PyTorch', () => {
    const stack = (indexTag: string, torch: string) => ({
      indexTag,
      accel: 'nvidia' as const,
      platforms: ['win32' as const],
      packages: { torch },
      date: '2026-06-17'
    })
    _setRemoteDefsForTest([stack('cu130', '2.12.1+cu130'), stack('cu128', '2.11.0+cu128')])
    expect(oldestSupportedNvidiaDriver()).toBe('527.41')
  })
})

describe('detectGpuFallback', () => {
  const nvidia = { id: 'nvidia' as const, label: 'NVIDIA', model: null }

  it('falls back to CPU for an NVIDIA driver no CUDA PyTorch supports', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    vi.mocked(detectNvidiaDriverVersion).mockResolvedValue('512.15')
    expect(await detectGpuFallback()).toEqual({
      kind: 'old-nvidia-driver',
      driverVersion: '512.15',
      minimumVersion: '527.41'
    })
  })

  it.each(['527.41', '566.26', '581.57'])(
    'keeps the GPU build for NVIDIA driver %s, which a CUDA PyTorch supports',
    async (driver) => {
      vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
      vi.mocked(detectNvidiaDriverVersion).mockResolvedValue(driver)
      expect(await detectGpuFallback()).toBeNull()
    }
  )

  it('keeps the GPU build when the NVIDIA driver cannot be read', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    vi.mocked(detectNvidiaDriverVersion).mockResolvedValue(undefined)
    expect(await detectGpuFallback()).toBeNull()
  })

  it('falls back to CPU when every GPU of the detected vendor is legacy', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'amd', label: 'AMD', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('Radeon RX 580 Series')])
    expect(await detectGpuFallback()).toEqual({ kind: 'legacy-gpu', model: 'Radeon RX 580 Series' })

    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('AMD Radeon RX 6600')])
    expect(await detectGpuFallback()).toBeNull()
  })

  it('has no fallback without a GPU or on Apple Silicon', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(null)
    expect(await detectGpuFallback()).toBeNull()
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'mps', label: 'Apple', model: null })
    expect(await detectGpuFallback()).toBeNull()
  })
})

describe('gpuFallbackWarning', () => {
  it('says why ComfyUI will run on the CPU', () => {
    expect(gpuFallbackWarning(null)).toBeUndefined()
    expect(
      gpuFallbackWarning({
        kind: 'old-nvidia-driver',
        driverVersion: '512.15',
        minimumVersion: '527.41'
      })
    ).toBe('newInstall.oldNvidiaDriverCpu {"driverVersion":"512.15","minimumVersion":"527.41"}')
    expect(gpuFallbackWarning({ kind: 'legacy-gpu', model: 'Radeon RX 580 Series' })).toBe(
      'newInstall.legacyGpuCpu {"model":"Radeon RX 580 Series"}'
    )
  })
})

describe('torchStackForNvidiaDriver', () => {
  const installation = { variant: 'win-nvidia' } as unknown as InstallationRecord

  function withDriverAndCaps(driver: string, caps: number[]): void {
    _setNvidiaDriverProbeForTest(async () => driver)
    _setComputeCapsForTest(caps)
    vi.mocked(refreshTorchStackCatalog).mockImplementation(async () =>
      indexStacksForVariant('win-nvidia')
    )
  }

  it('picks CUDA 12.8 PyTorch for an RTX 50 card on a pre-580 driver', async () => {
    withDriverAndCaps('566.26', [12.0])
    expect((await torchStackForNvidiaDriver(installation))?.packages.torch).toBe('2.11.0+cu128')
  })

  it('picks CUDA 12.6 PyTorch for a GTX 10 card on a pre-580 driver', async () => {
    withDriverAndCaps('566.26', [6.1])
    expect((await torchStackForNvidiaDriver(installation))?.packages.torch).toBe('2.11.0+cu126')
  })

  it('keeps the bundled PyTorch when the driver supports it', async () => {
    withDriverAndCaps('581.57', [8.9])
    expect(await torchStackForNvidiaDriver(installation)).toBeNull()
    expect(refreshTorchStackCatalog).not.toHaveBeenCalled()
  })

  it('finds nothing when no CUDA series supports the driver', async () => {
    withDriverAndCaps('512.15', [8.9])
    expect(await torchStackForNvidiaDriver(installation)).toBeNull()
  })

  it('leaves non-NVIDIA installs and an unknown PyTorch alone', async () => {
    withDriverAndCaps('566.26', [8.9])
    expect(
      await torchStackForNvidiaDriver({ variant: 'win-amd' } as unknown as InstallationRecord)
    ).toBeNull()
    vi.mocked(getTorchVersion).mockReturnValueOnce(null)
    expect(await torchStackForNvidiaDriver(installation)).toBeNull()
  })
})
