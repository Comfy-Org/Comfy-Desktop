import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as EnvPathsModule from './envPaths'
import type * as I18nModule from '../../lib/i18n'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {}
}))
vi.mock('../../lib/fetch', () => ({ fetchJSON: vi.fn(async () => null) }))
vi.mock('../../lib/paths', async () => {
  const os = await import('os')
  const path = await import('path')
  const dir = path.join(
    os.tmpdir(),
    `nvidia-driver-hint-test-${process.pid}-${Math.random().toString(36).slice(2)}`
  )
  return { dataDir: () => dir }
})
vi.mock('../../lib/i18n', async (importOriginal) => ({
  ...(await importOriginal<typeof I18nModule>()),
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))
vi.mock('./envPaths', async (importOriginal) => ({
  ...(await importOriginal<typeof EnvPathsModule>()),
  getTorchVersion: vi.fn(() => null)
}))
vi.mock('./torchStackCatalog', () => ({ getCachedTorchStacks: vi.fn(() => []) }))

import type { InstallationRecord } from '../../installations'
import { getTorchVersion } from './envPaths'
import {
  _setComputeCapProbeForTest,
  _setNvidiaDriverProbeForTest,
  _setRemoteDefsForTest
} from './torchIndexManifest'
import type { TorchIndexStackDef } from './torchIndexManifest'
import { getCachedTorchStacks } from './torchStackCatalog'
import type { TorchStackEntry } from './torchStackCatalog'
import { isNvidiaDriverTooOld, nvidiaDriverTooOldHint } from './nvidiaDriverHint'

const DRIVER_TOO_OLD_STDERR = [
  'Traceback (most recent call last):',
  '  File "C:\\ComfyUI\\comfy\\model_management.py", line 364, in <module>',
  '    total_vram = get_total_memory(get_torch_device()) / (1024 * 1024)',
  'RuntimeError: The NVIDIA driver on your system is too old (found version 12040). Please update your GPU driver by downloading and installing a new version from the URL: http://www.nvidia.com/Download/index.aspx Alternatively, go to: https://pytorch.org to install a PyTorch version that has been compiled with your version of the CUDA driver.'
].join('\n')

const TORCH = { cu126: '2.11.0+cu126', cu128: '2.11.0+cu128', cu130: '2.9.1+cu130' }

function def(indexTag: string, computeCap: { min: number; max: number }): TorchIndexStackDef {
  return {
    indexTag,
    accel: 'nvidia',
    platforms: ['win32', 'linux'],
    packages: { torch: TORCH[indexTag as keyof typeof TORCH] },
    date: '2026-03-25',
    computeCap
  }
}

const CATALOG = [
  def('cu126', { min: 5.0, max: 9.0 }),
  def('cu128', { min: 7.5, max: 12.0 }),
  def('cu130', { min: 7.5, max: 12.0 })
]

const PASCAL = 6.1
const AMPERE = 8.6

const standalone = { id: 'b1', sourceId: 'standalone' } as InstallationRecord
const portable = { id: 'p1', sourceId: 'portable' } as InstallationRecord

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

function machine(opts: {
  driver: string | null
  caps: number[] | null
  installed: keyof typeof TORCH
}): void {
  _setNvidiaDriverProbeForTest(async () => opts.driver)
  _setComputeCapProbeForTest(async () => opts.caps)
  vi.mocked(getTorchVersion).mockReturnValue(TORCH[opts.installed])
  vi.mocked(getCachedTorchStacks).mockReturnValue(
    Object.values(TORCH).map((torch) => ({ packages: { torch } }) as TorchStackEntry)
  )
}

beforeEach(() => {
  setPlatform('win32')
  _setRemoteDefsForTest(CATALOG)
})

afterEach(() => {
  setPlatform(realPlatform)
  _setRemoteDefsForTest(null)
  _setNvidiaDriverProbeForTest(undefined)
  _setComputeCapProbeForTest(undefined)
  vi.mocked(getTorchVersion).mockReturnValue(null)
  vi.mocked(getCachedTorchStacks).mockReturnValue([])
})

describe('isNvidiaDriverTooOld', () => {
  it("matches PyTorch's driver-too-old error in ComfyUI's startup output", () => {
    expect(isNvidiaDriverTooOld(DRIVER_TOO_OLD_STDERR)).toBe(true)
  })

  it('does not match a machine with no NVIDIA driver at all', () => {
    expect(
      isNvidiaDriverTooOld(
        'RuntimeError: Found no NVIDIA driver on your system. Please check that you have an NVIDIA GPU and installed a driver from http://www.nvidia.com/Download/index.aspx'
      )
    ).toBe(false)
  })

  it("does not match torch's CUDA warning when a different error stopped ComfyUI", () => {
    expect(
      isNvidiaDriverTooOld(
        [
          'C:\\ComfyUI\\torch\\cuda\\__init__.py:182: UserWarning: CUDA initialization: The NVIDIA driver on your system is too old (found version 12040).',
          'Traceback (most recent call last):',
          "ModuleNotFoundError: No module named 'comfy_extras'"
        ].join('\n')
      )
    ).toBe(false)
  })

  it('does not match other startup failures or missing output', () => {
    expect(isNvidiaDriverTooOld('RuntimeError: CUDA error: out of memory')).toBe(false)
    expect(isNvidiaDriverTooOld(undefined)).toBe(false)
  })
})

describe('nvidiaDriverTooOldHint', () => {
  it('adds no hint when the output is not the driver-too-old error', async () => {
    machine({ driver: '512.15', caps: [AMPERE], installed: 'cu130' })
    expect(await nvidiaDriverTooOldHint('Traceback: something else', standalone)).toBeNull()
  })

  it('adds no hint for a portable build, whose Update tab cannot change PyTorch', async () => {
    const driverProbe = vi.fn(async () => '512.15')
    _setNvidiaDriverProbeForTest(driverProbe)
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, portable)).toBeNull()
    expect(driverProbe).not.toHaveBeenCalled()
  })

  it('tells a GTX 1080 on CUDA 12.6 below 527.41 to update the driver, not to pick CUDA 12.6 again', async () => {
    machine({ driver: '512.15', caps: [PASCAL], installed: 'cu126' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdate {"version":"527.41"}'
    )
  })

  it('gives a GTX 1080 on CUDA 13.0 below 527.41 generic advice, since no series runs on it at this driver', async () => {
    machine({ driver: '512.15', caps: [PASCAL], installed: 'cu130' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOld'
    )
  })

  it('tells a GTX 1080 on Linux CUDA 13.0 to switch to CUDA 12.6, which its driver and GPU can run', async () => {
    setPlatform('linux')
    machine({ driver: '570.86.15', caps: [PASCAL], installed: 'cu130' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldSwitch {"series":"CUDA 12.6 (cu126)"}'
    )
  })

  it('gives generic advice on Linux when the GPU cannot be read', async () => {
    setPlatform('linux')
    machine({ driver: '570.86.15', caps: null, installed: 'cu130' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOld'
    )
  })

  it('gives generic advice when the driver cannot be read', async () => {
    machine({ driver: null, caps: [AMPERE], installed: 'cu130' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOld'
    )
  })

  it('gives generic advice when the installed PyTorch is unknown', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    vi.mocked(getTorchVersion).mockReturnValue(null)
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOld'
    )
  })

  it('tells an RTX on CUDA 12.8 below 527.41 to update the driver, not to pick CUDA 12.8 again', async () => {
    machine({ driver: '512.15', caps: [AMPERE], installed: 'cu128' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdate {"version":"527.41"}'
    )
  })

  it('tells an RTX on CUDA 13.0 at 566 to update to 580.88 or switch to the newest CUDA 12 series', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.8 (cu128)"}'
    )
  })

  it('names only series the Update tab offers this build', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    vi.mocked(getCachedTorchStacks).mockReturnValue([
      { packages: { torch: TORCH.cu130 } } as TorchStackEntry,
      { packages: { torch: TORCH.cu126 } } as TorchStackEntry
    ])
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.6 (cu126)"}'
    )
  })

  it('skips an offered series whose own entry has no GPU range in the catalog', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    vi.mocked(getCachedTorchStacks).mockReturnValue([
      { packages: { torch: TORCH.cu130 } } as TorchStackEntry,
      { packages: { torch: '2.12.0+cu128' } } as TorchStackEntry,
      { packages: { torch: TORCH.cu126 } } as TorchStackEntry
    ])
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.6 (cu126)"}'
    )
  })

  it('still offers the driver update for CUDA 13.0 when only the built-in catalog is loaded', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    _setRemoteDefsForTest(null)
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.8 (cu128)"}'
    )
  })

  it('tells a GTX 1080 on CUDA 13.0 with only the built-in catalog to switch, not to update the driver', async () => {
    machine({ driver: '566.36', caps: [PASCAL], installed: 'cu130' })
    _setRemoteDefsForTest(null)
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldSwitch {"series":"CUDA 12.6 (cu126)"}'
    )
  })

  it('skips an offered series whose own entry does not support this GPU', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    vi.mocked(getCachedTorchStacks).mockReturnValue([
      { packages: { torch: TORCH.cu130 } } as TorchStackEntry,
      {
        packages: { torch: TORCH.cu128 },
        capWarning: { min: 5, max: 7, detected: [AMPERE] }
      } as TorchStackEntry,
      { packages: { torch: TORCH.cu126 } } as TorchStackEntry
    ])
    expect((await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone))?.message).toBe(
      'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.6 (cu126)"}'
    )
  })

  it('hands the driver minimum and the PyTorch to switch to over as data for the banner', async () => {
    machine({ driver: '566.36', caps: [AMPERE], installed: 'cu130' })
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone)).toEqual({
      message:
        'errors.nvidiaDriverTooOldUpdateOrSwitch {"version":"580.88","series":"CUDA 12.8 (cu128)"}',
      minimumDriverVersion: '580.88',
      torchSwitch: { torch: TORCH.cu128, series: 'cu128', label: 'CUDA 12.8 (cu128)' }
    })
  })

  it('hands over only the switch when a driver update cannot help this GPU', async () => {
    setPlatform('linux')
    machine({ driver: '570.86.15', caps: [PASCAL], installed: 'cu130' })
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone)).toEqual({
      message: 'errors.nvidiaDriverTooOldSwitch {"series":"CUDA 12.6 (cu126)"}',
      torchSwitch: { torch: TORCH.cu126, series: 'cu126', label: 'CUDA 12.6 (cu126)' }
    })
  })

  it('hands over only the driver minimum when no other PyTorch runs today', async () => {
    machine({ driver: '512.15', caps: [AMPERE], installed: 'cu128' })
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, standalone)).toEqual({
      message: 'errors.nvidiaDriverTooOldUpdate {"version":"527.41"}',
      minimumDriverVersion: '527.41'
    })
  })
})
