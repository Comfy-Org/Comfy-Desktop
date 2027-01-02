import fs from 'fs'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ChildProcessModule from 'child_process'
import type * as GpuModule from '../../lib/gpu'
import type * as EnvPathsModule from './envPaths'

const nvidiaSmi = vi.hoisted(() => ({ driver: undefined as string | undefined }))

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../../lib/fetch', () => ({ fetchJSON: vi.fn(async () => null) }))
vi.mock('../../lib/i18n', () => ({
  t: (key: string, params?: Record<string, string>) => `${key} ${JSON.stringify(params ?? {})}`
}))
vi.mock('../../lib/paths', async () => {
  const os = await import('os')
  const path = await import('path')
  const dir = path.join(
    os.tmpdir(),
    `gpu-fallback-test-${process.pid}-${Math.random().toString(36).slice(2)}`
  )
  return { dataDir: () => dir }
})
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  const execFile = vi.fn((...args: unknown[]) => {
    const done = args.at(-1) as (err: Error | null, stdout: string) => void
    if (nvidiaSmi.driver) done(null, `${nvidiaSmi.driver}\n`)
    else done(new Error('nvidia-smi not found'), '')
  })
  return { ...actual, execFile, default: { ...actual, execFile } }
})
vi.mock('../../lib/gpu', async (importOriginal) => ({
  ...(await importOriginal<typeof GpuModule>()),
  detectGPUCached: vi.fn(),
  listWindowsVideoControllers: vi.fn(async () => [])
}))
vi.mock('./envPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof EnvPathsModule>()),
  getTorchVersion: vi.fn(() => '2.12.1+cu130')
}))
vi.mock('./torchStackCatalog', () => ({ entryPythonCompatible: vi.fn(() => true) }))

import { detectGPUCached, listWindowsVideoControllers } from '../../lib/gpu'
import type { VideoController } from '../../lib/gpu'
import type { InstallationRecord } from '../../installations'
import { getTorchVersion } from './envPaths'
import {
  _resetRemoteForTest,
  _setComputeCapProbeForTest,
  _setComputeCapsForTest,
  _setNvidiaDriverProbeForTest,
  _setRemoteDefsForTest,
  refreshRemoteIndexStacks
} from './torchIndexManifest'
import { fetchJSON } from '../../lib/fetch'
import { dataDir } from '../../lib/paths'
import { entryPythonCompatible } from './torchStackCatalog'
import {
  checkNvidiaDriverForInstall,
  detectGpuFallback,
  isLegacyGpu,
  oldestSupportedNvidiaDriver,
  onlyLegacyGpuOf,
  torchStackForNvidiaHardware,
  withGpuFallbackWarning
} from './gpuFallback'
import type { TorchIndexStackDef } from './torchIndexManifest'

const AMD = 'PCI\\VEN_1002&DEV_73FF&SUBSYS_00000000&REV_C7\\4&1'
const INTEL = 'PCI\\VEN_8086&DEV_3E92&SUBSYS_00000000&REV_00\\3&1'

const NVIDIA = 'PCI\\VEN_10DE&DEV_2504&SUBSYS_00000000&REV_A1\\4&1'

const amd = (name: string, pnpDeviceId = AMD): VideoController => ({ name, pnpDeviceId })
const geforce = (name: string): VideoController => ({ name, pnpDeviceId: NVIDIA })
const intel = (name: string): VideoController => ({ name, pnpDeviceId: INTEL })

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

beforeEach(() => {
  setPlatform('win32')
  _setComputeCapProbeForTest(async () => null)
  vi.mocked(entryPythonCompatible).mockReturnValue(true)
  vi.mocked(getTorchVersion).mockReturnValue('2.12.1+cu130')
})

afterEach(() => {
  setPlatform(realPlatform)
  _setComputeCapsForTest(undefined)
  _setComputeCapProbeForTest(undefined)
  _setNvidiaDriverProbeForTest(undefined)
  _setRemoteDefsForTest(null)
  nvidiaSmi.driver = undefined
  vi.clearAllMocks()
  fs.rmSync(dataDir(), { recursive: true, force: true })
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
    'AMD Radeon HD 7700 Series',
    'Radeon (TM) RX 470 Graphics',
    'Radeon (TM) RX 480 Graphics',
    'Radeon RX 540',
    'Radeon RX 640',
    'AMD Radeon R7 Graphics',
    'AMD Radeon R7 M260',
    'AMD Radeon R9 290X',
    'AMD Radeon HD 8570D',
    'AMD Radeon HD 8790M',
    'AMD Radeon HD 7660G',
    'Radeon RX 560X',
    'AMD Radeon RX 580X',
    'AMD Radeon 540X',
    'AMD Radeon 530',
    'AMD Radeon 520'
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
    'AMD Radeon(TM) Graphics',
    'AMD Radeon RX 6400',
    'AMD Radeon(TM) 610M'
  ])('keeps the AMD %s on the GPU build', (name) => {
    expect(isLegacyGpu(amd(name))).toBe(false)
  })

  it.each(['15DD', '15D8', '1636', '1638', '164C', '15E7'])(
    'sends the Vega iGPU with device id %s to the CPU build, though it is called Radeon(TM) Graphics',
    (device) => {
      expect(
        isLegacyGpu(amd('AMD Radeon(TM) Graphics', `PCI\\VEN_1002&DEV_${device}&SUBSYS_1`))
      ).toBe(true)
    }
  )

  it.each(['164E', '1681', '15BF'])(
    'keeps the RDNA iGPU with device id %s, also called Radeon(TM) Graphics, on the GPU build',
    (device) => {
      expect(
        isLegacyGpu(amd('AMD Radeon(TM) Graphics', `PCI\\VEN_1002&DEV_${device}&SUBSYS_1`))
      ).toBe(false)
    }
  )

  it.each([
    'Intel(R) HD Graphics 4600',
    'Intel(R) HD Graphics 520',
    'Intel(R) HD Graphics',
    'Intel(R) HD Graphics Family',
    'Intel(R) UHD Graphics 620',
    'Intel(R) UHD Graphics 630',
    'Intel(R) Iris(R) Plus Graphics',
    'Intel(R) Iris(R) Graphics 540',
    'Intel(R) UHD Graphics P630',
    'Intel(R) Iris(R) Pro Graphics 5200'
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

  it('ignores nightly builds, which the install never switches to', () => {
    _setRemoteDefsForTest(
      [
        {
          indexTag: 'cu118',
          accel: 'nvidia',
          platforms: ['win32'],
          packages: { torch: '2.14.0.dev20261120+cu118' },
          date: new Date().toISOString().slice(0, 10),
          kind: 'pytorch-nightly-index'
        },
        {
          indexTag: 'cu128',
          accel: 'nvidia',
          platforms: ['win32'],
          packages: { torch: '2.11.0+cu128' },
          date: '2026-03-23'
        }
      ],
      { cu118: { minDriver: { win32: '452.39' } } }
    )
    expect(oldestSupportedNvidiaDriver()).toBe('527.41')
  })
})

describe('detectGpuFallback', () => {
  const nvidia = { id: 'nvidia' as const, label: 'NVIDIA', model: null }

  it('falls back to CPU for an NVIDIA driver no CUDA PyTorch supports', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    nvidiaSmi.driver = '512.15'
    expect(await detectGpuFallback()).toEqual({
      kind: 'old-nvidia-driver',
      driverVersion: '512.15',
      minimumVersion: '527.41'
    })
  })

  it('names the NVIDIA GPU whose driver is too old', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([
      intel('Intel(R) UHD Graphics 770'),
      geforce('NVIDIA GeForce RTX 3060')
    ])
    _setComputeCapProbeForTest(async () => [8.6])
    nvidiaSmi.driver = '512.15'
    expect(await detectGpuFallback()).toEqual({
      kind: 'old-nvidia-driver',
      driverVersion: '512.15',
      minimumVersion: '527.41',
      gpuName: 'NVIDIA GeForce RTX 3060'
    })
  })

  it('does not ask a GPU that no CUDA PyTorch runs on to update its driver', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([geforce('NVIDIA GeForce GTX 780')])
    _setComputeCapProbeForTest(async () => [3.5])
    nvidiaSmi.driver = '512.15'
    expect(await detectGpuFallback()).toEqual({
      kind: 'legacy-gpu',
      model: 'NVIDIA GeForce GTX 780'
    })
  })

  it.each(['527.41', '566.26', '581.57'])(
    'keeps the GPU build for NVIDIA driver %s, which a CUDA PyTorch supports',
    async (driver) => {
      vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
      nvidiaSmi.driver = driver
      expect(await detectGpuFallback()).toBeNull()
    }
  )

  it('keeps the GPU build when the NVIDIA driver cannot be read', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    expect(await detectGpuFallback()).toBeNull()
  })

  it('falls back to CPU when every GPU of the detected vendor is legacy', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'amd', label: 'AMD', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('Radeon RX 580 Series')])
    expect(await detectGpuFallback()).toEqual({ kind: 'legacy-gpu', model: 'Radeon RX 580 Series' })

    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('AMD Radeon RX 6600')])
    expect(await detectGpuFallback()).toBeNull()
  })

  it('names a legacy GPU by its vendor when Windows reports no name for it', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'amd', label: 'AMD', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([
      amd('', 'PCI\\VEN_1002&DEV_1638&SUBSYS_1')
    ])
    expect(await detectGpuFallback()).toEqual({ kind: 'legacy-gpu', model: 'AMD' })
  })

  it('falls back to CPU for an Intel GPU too old for the XPU build', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'intel', label: 'Intel', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([intel('Intel(R) UHD Graphics 630')])
    expect(await detectGpuFallback()).toEqual({
      kind: 'legacy-gpu',
      model: 'Intel(R) UHD Graphics 630'
    })
  })

  it('never recommends CPU off Windows, where no CPU build is published', async () => {
    setPlatform('linux')
    vi.mocked(detectGPUCached).mockResolvedValue(nvidia)
    nvidiaSmi.driver = '470.256.02'
    expect(await detectGpuFallback()).toBeNull()
  })

  it('has no fallback without a GPU or on Apple Silicon', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue(null)
    expect(await detectGpuFallback()).toBeNull()
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'mps', label: 'Apple', model: null })
    expect(await detectGpuFallback()).toBeNull()
  })
})

describe('withGpuFallbackWarning', () => {
  it('adds why the CPU build is recommended to the hardware check', async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'amd', label: 'AMD', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('Radeon RX 580 Series')])
    expect(await withGpuFallbackWarning({ supported: true })).toEqual({
      supported: true,
      warning: 'newInstall.legacyGpuCpu {"model":"Radeon RX 580 Series"}',
      gpuFallback: { kind: 'legacy-gpu', model: 'Radeon RX 580 Series' }
    })

    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'nvidia', label: 'NVIDIA', model: null })
    nvidiaSmi.driver = '512.15'
    expect(await withGpuFallbackWarning({ supported: true })).toEqual({
      supported: true,
      warning: 'newInstall.oldNvidiaDriverCpu {"driverVersion":"512.15","minimumVersion":"527.41"}',
      gpuFallback: { kind: 'old-nvidia-driver', driverVersion: '512.15', minimumVersion: '527.41' }
    })
  })

  it("keeps the hardware check's own warning, and adds none without a fallback", async () => {
    vi.mocked(detectGPUCached).mockResolvedValue({ id: 'amd', label: 'AMD', model: null })
    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('Radeon RX 580 Series')])
    expect(await withGpuFallbackWarning({ supported: true, warning: 'kfd' })).toEqual({
      supported: true,
      warning: 'kfd'
    })

    vi.mocked(listWindowsVideoControllers).mockResolvedValue([amd('AMD Radeon RX 6600')])
    expect((await withGpuFallbackWarning({ supported: true })).warning).toBeUndefined()
  })
})

describe('checkNvidiaDriverForInstall', () => {
  it('measures the driver against the oldest CUDA PyTorch, not the bundled one', async () => {
    nvidiaSmi.driver = '566.26'
    expect(await checkNvidiaDriverForInstall()).toEqual({
      driverVersion: '566.26',
      minimumVersion: '527.41',
      supported: true
    })
    nvidiaSmi.driver = '512.15'
    expect((await checkNvidiaDriverForInstall())?.supported).toBe(false)
  })
})

describe('torchStackForNvidiaHardware', () => {
  const realArch = process.arch
  beforeEach(() => {
    Object.defineProperty(process, 'arch', { value: 'x64' })
  })
  afterEach(() => {
    Object.defineProperty(process, 'arch', { value: realArch })
  })

  const installation = {
    status: 'installing',
    variant: 'win-nvidia'
  } as unknown as InstallationRecord
  const probeCaps = vi.fn<() => Promise<number[] | null>>()
  const probeDriver = vi.fn<() => Promise<string | null>>()

  function withDriverAndCaps(driver: string | null, caps: number[] | null): void {
    probeDriver.mockResolvedValue(driver)
    _setNvidiaDriverProbeForTest(probeDriver)
    probeCaps.mockResolvedValue(caps)
    _setComputeCapProbeForTest(probeCaps)
  }

  const stack = (
    indexTag: string,
    torch: string,
    date: string,
    extra: Partial<TorchIndexStackDef> = {}
  ): TorchIndexStackDef => ({
    indexTag,
    accel: 'nvidia',
    platforms: ['win32', 'linux'],
    packages: { torch },
    date,
    computeCap: indexTag === 'cu126' ? { min: 5.0, max: 9.0 } : { min: 7.5, max: 12.0 },
    ...extra
  })

  function withLiveLikeManifest(): void {
    _setRemoteDefsForTest([
      stack('cu130', '2.12.1+cu130', '2026-11-01', { computeCap: { min: 7.5, max: 12.1 } }),
      stack('cu126', '2.14.0.dev20261120+cu126', new Date().toISOString().slice(0, 10), {
        kind: 'pytorch-nightly-index'
      }),
      stack('cu126', '2.13.0+cu126', '2026-07-08'),
      stack('cu126', '2.12.1+cu126', '2026-06-17'),
      stack('cu128', '2.11.0+cu128', '2026-03-23')
    ])
  }

  const pick = async (): Promise<string | undefined> =>
    (await torchStackForNvidiaHardware(installation))?.entry?.packages.torch

  const catalog = {
    schemaVersion: 1,
    stacks: [
      stack('cu130', '2.12.1+cu130', '2026-11-01'),
      stack('cu126', '2.13.0+cu126', '2026-07-08'),
      stack('cu126', '2.12.1+cu126', '2026-06-17')
    ]
  }

  function withDiskCatalog(): void {
    _resetRemoteForTest()
    fs.mkdirSync(dataDir(), { recursive: true })
    fs.writeFileSync(
      path.join(dataDir(), 'torch-index-manifest-cache.json'),
      JSON.stringify(catalog)
    )
  }

  it.each([
    ['win32', 'win-nvidia', undefined],
    ['linux', 'linux-nvidia', 'v0.3.48']
  ] as const)(
    'keeps the PyTorch version on %s when only the GPU needs an older CUDA build',
    async (platform, variant, comfyVersionTag) => {
      setPlatform(platform)
      withLiveLikeManifest()
      withDriverAndCaps('591.44', [6.1])
      const choice = await torchStackForNvidiaHardware({
        ...installation,
        variant,
        comfyVersionTag
      })
      expect(choice?.entry?.packages.torch).toBe('2.12.1+cu126')
      expect(choice?.mismatch).toBeNull()
    }
  )

  it.each([
    { status: undefined },
    { installedOnce: true },
    { comfyVersion: { commit: 'abc1234', baseTag: 'v0.3.48', commitsAhead: 0 } },
    { pendingSnapshotRestore: 'snapshot.json' },
    { adopted: true }
  ])('only applies required driver changes outside a fresh install (%j)', async (fields) => {
    const existing = { ...installation, ...fields }
    withLiveLikeManifest()
    withDriverAndCaps('591.44', [6.1])
    expect(await torchStackForNvidiaHardware(existing)).toBeNull()
    expect(probeCaps).not.toHaveBeenCalled()
    withDriverAndCaps('566.26', [6.1])
    expect((await torchStackForNvidiaHardware(existing))?.entry?.packages.torch).toBe(
      '2.12.1+cu126'
    )
  })

  it('keeps the bundled PyTorch version in its CUDA 12 build when one exists', async () => {
    withLiveLikeManifest()
    withDriverAndCaps('566.26', [8.9])
    expect(await pick()).toBe('2.12.1+cu126')
  })

  it('otherwise takes the newest stable CUDA 12 build the GPU runs, never a nightly', async () => {
    withLiveLikeManifest()
    withDriverAndCaps('566.26', [6.1])
    vi.mocked(getTorchVersion).mockReturnValue('2.15.0+cu130')
    expect(await pick()).toBe('2.13.0+cu126')
  })

  it('skips a CUDA build whose minimum driver is not published', async () => {
    _setRemoteDefsForTest([
      stack('cu127', '2.12.1+cu127', '2026-11-01'),
      stack('cu126', '2.12.1+cu126', '2026-06-17')
    ])
    withDriverAndCaps('566.26', [8.9])
    expect(await pick()).toBe('2.12.1+cu126')
  })

  it('picks CUDA 12.8 PyTorch for an RTX 50 card, which CUDA 12.6 cannot run', async () => {
    withLiveLikeManifest()
    withDriverAndCaps('566.26', [12.0])
    expect(await pick()).toBe('2.11.0+cu128')
  })

  it('reads the published manifest before picking', async () => {
    _resetRemoteForTest()
    vi.mocked(fetchJSON).mockResolvedValueOnce({
      schemaVersion: 1,
      stacks: [
        {
          indexTag: 'cu126',
          accel: 'nvidia',
          platforms: ['win32'],
          packages: { torch: '2.12.1+cu126', torchvision: '0.27.1+cu126' },
          date: '2026-06-17',
          computeCap: { min: 5.0, max: 9.0 }
        }
      ]
    })
    withDriverAndCaps('566.26', [8.9])
    expect(await pick()).toBe('2.12.1+cu126')
  })

  it('uses the built-in builds when the manifest cannot be fetched', async () => {
    withDriverAndCaps('566.26', [6.1])
    expect(await pick()).toBe('2.11.0+cu126')
    withDriverAndCaps('566.26', [12.0])
    expect(await pick()).toBe('2.11.0+cu128')
  })

  it('uses the published series minimum on a cold install even if the exact bundle is newer', async () => {
    _resetRemoteForTest()
    vi.mocked(fetchJSON).mockResolvedValueOnce(catalog)
    vi.mocked(getTorchVersion).mockReturnValue('2.14.1+cu130')
    withDriverAndCaps('591.44', [6.1, 7.0])
    expect(await pick()).toBe('2.13.0+cu126')
  })

  it('skips the network when the disk catalog already shows a compatible GPU', async () => {
    withDiskCatalog()
    withDriverAndCaps('591.44', [8.9])
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    expect(fetchJSON).not.toHaveBeenCalled()
  })

  it.each([
    { reason: 'withdrawn build', fresh: { schemaVersion: 1, stacks: [catalog.stacks[0]] } },
    { reason: 'unavailable catalog', fresh: null },
    {
      reason: 'new driver requirement',
      fresh: { ...catalog, series: { cu130: { minDriver: { win32: '600.0' } } } }
    }
  ])('does not switch based on a stale disk catalog after $reason', async ({ fresh }) => {
    withDiskCatalog()
    withDriverAndCaps('591.44', [6.1])
    vi.mocked(fetchJSON).mockResolvedValueOnce(fresh)
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    expect(fetchJSON).toHaveBeenCalledOnce()
  })

  it.each(['timeout', 'cancellation'])(
    'stops waiting on %s without cancelling another catalog reader',
    async (reason) => {
      _resetRemoteForTest()
      withDriverAndCaps('591.44', [6.1])
      const deadline = new AbortController()
      const cancel = new AbortController()
      const timer = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(deadline.signal)
      const response = Promise.withResolvers<unknown>()
      vi.mocked(fetchJSON).mockImplementationOnce(() => {
        if (reason === 'timeout') deadline.abort()
        else cancel.abort()
        return response.promise
      })
      try {
        expect(await torchStackForNvidiaHardware(installation, cancel.signal)).toBeNull()
        const otherReader = refreshRemoteIndexStacks()
        response.resolve(catalog)
        await otherReader
        expect(fetchJSON).toHaveBeenCalledTimes(1)
        expect(await pick()).toBe('2.12.1+cu126')
      } finally {
        timer.mockRestore()
      }
    }
  )

  it.each([
    { caps: [8.9] },
    { caps: [6.1, 7.5] },
    { caps: [6.1, 13.0] },
    { caps: [6.1, NaN] },
    { caps: [6.1, 0] },
    { caps: [3.0] },
    { caps: [] },
    { caps: null }
  ])('keeps the bundle for $caps without refreshing the catalog', async ({ caps }) => {
    withLiveLikeManifest()
    withDriverAndCaps('591.44', caps)
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    expect(fetchJSON).not.toHaveBeenCalled()
  })

  it('keeps the bundle when nvidia-smi reports an older GPU alongside an unknown adapter', async () => {
    withLiveLikeManifest()
    withDriverAndCaps('591.44', null)
    _setComputeCapProbeForTest(undefined)
    nvidiaSmi.driver = '6.1\r\nN/A'
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
  })

  it('does not infer a missing series minimum from a lower CUDA series', async () => {
    _resetRemoteForTest()
    withDriverAndCaps('591.44', [6.1])
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
  })

  it('requires the installed series and proposed build to both publish GPU ranges', async () => {
    const bundled = stack('cu130', '2.12.1+cu130', '2026-11-01')
    const candidate = stack('cu126', '2.12.1+cu126', '2026-06-17')
    withDriverAndCaps('591.44', [6.1])
    _setRemoteDefsForTest([{ ...bundled, computeCap: undefined }, candidate])
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    _setRemoteDefsForTest([bundled, { ...candidate, computeCap: undefined }])
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
  })

  it('respects Python and driver compatibility even when the GPU needs a different build', async () => {
    withLiveLikeManifest()
    withDriverAndCaps('591.44', [6.1])
    vi.mocked(entryPythonCompatible).mockReturnValue(false)
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    vi.mocked(entryPythonCompatible).mockReturnValue(true)
    _setRemoteDefsForTest(
      [stack('cu130', '2.12.1+cu130', '2026-11-01'), stack('cu126', '2.12.1+cu126', '2026-06-17')],
      { cu126: { minDriver: { win32: '600.0' } } }
    )
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
  })

  it('skips the GPU switch without a detected driver or for nightly, ARM or non-NVIDIA installs', async () => {
    withLiveLikeManifest()
    withDriverAndCaps(null, [6.1])
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    withDriverAndCaps('591.44', [6.1])
    vi.mocked(getTorchVersion).mockReturnValueOnce('2.15.0.dev20261120+cu130')
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    expect(await torchStackForNvidiaHardware({ ...installation, variant: 'win-amd' })).toBeNull()
    Object.defineProperty(process, 'arch', { value: 'arm64' })
    expect(
      await torchStackForNvidiaHardware({ ...installation, variant: 'win-nvidia-arm64' })
    ).toBeNull()
    expect(probeCaps).not.toHaveBeenCalled()
  })

  it('leaves a ROCm or unknown PyTorch alone without probing the NVIDIA driver', async () => {
    withDriverAndCaps('566.26', [8.9])
    vi.mocked(getTorchVersion).mockReturnValueOnce('2.12.0+rocm7.14.0')
    expect(
      await torchStackForNvidiaHardware({ variant: 'win-amd' } as unknown as InstallationRecord)
    ).toBeNull()
    vi.mocked(getTorchVersion).mockReturnValueOnce(null)
    expect(await torchStackForNvidiaHardware(installation)).toBeNull()
    expect(probeDriver).not.toHaveBeenCalled()
  })

  it('says a switch is needed but nothing fits when no CUDA 12 build suits the driver, GPU or Python', async () => {
    const nothingFits = {
      mismatch: { required: '580.88', detected: '512.15' },
      entry: undefined
    }
    withDriverAndCaps('512.15', [8.9])
    expect(await torchStackForNvidiaHardware(installation)).toEqual(nothingFits)

    withDriverAndCaps('566.26', [8.9])
    vi.mocked(entryPythonCompatible).mockReturnValue(false)
    expect((await torchStackForNvidiaHardware(installation))?.entry).toBeUndefined()
  })
})
