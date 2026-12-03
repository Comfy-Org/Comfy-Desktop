import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as GpuModule from '../../lib/gpu'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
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
vi.mock('../../lib/i18n', () => ({
  t: (key: string, params?: Record<string, string>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))
vi.mock('../../lib/gpu', async (importOriginal) => ({
  ...(await importOriginal<typeof GpuModule>()),
  getWindowsGpuDriverVersions: vi.fn(async () => new Map<string, string>())
}))

import { getWindowsGpuDriverVersions } from '../../lib/gpu'
import { driverHintFor, isNvidiaDriverTooOld, nvidiaDriverTooOldHint } from './nvidiaDriverHint'

const DRIVER_TOO_OLD_STDERR = [
  'Traceback (most recent call last):',
  '  File "C:\\ComfyUI\\comfy\\model_management.py", line 364, in <module>',
  '    total_vram = get_total_memory(get_torch_device()) / (1024 * 1024)',
  'RuntimeError: The NVIDIA driver on your system is too old (found version 12040). Please update your GPU driver by downloading and installing a new version from the URL: http://www.nvidia.com/Download/index.aspx Alternatively, go to: https://pytorch.org to install a PyTorch version that has been compiled with your version of the CUDA driver.'
].join('\n')

const UPDATE_DRIVER = (version: string): string =>
  `errors.nvidiaDriverTooOld ${JSON.stringify({ version })}`
const OLDER_PYTORCH = 'errors.gpuNeedsOlderPytorch'

const realPlatform = process.platform
function setPlatform(platform: NodeJS.Platform): void {
  Object.defineProperty(process, 'platform', { value: platform })
}

function gpus(...names: string[]): Map<string, string> {
  return new Map(names.map((name) => [name.toLowerCase(), '31.0.15.6094']))
}

beforeEach(() => {
  setPlatform('win32')
})

afterEach(() => {
  setPlatform(realPlatform)
  vi.clearAllMocks()
  vi.mocked(getWindowsGpuDriverVersions).mockResolvedValue(new Map())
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

  it('does not match other startup failures or missing output', () => {
    expect(isNvidiaDriverTooOld('RuntimeError: CUDA error: out of memory')).toBe(false)
    expect(isNvidiaDriverTooOld(undefined)).toBe(false)
  })
})

describe('driverHintFor', () => {
  it.each(['NVIDIA GeForce RTX 3080', 'NVIDIA GeForce GTX 1660 SUPER', 'NVIDIA RTX A4000'])(
    'tells %s to update the driver or switch to CUDA 12.8',
    (name) => {
      expect(driverHintFor([name], '580.88')).toBe(UPDATE_DRIVER('580.88'))
    }
  )

  it.each(['NVIDIA GeForce GTX 1080', 'NVIDIA GeForce GTX 970', 'NVIDIA TITAN V'])(
    'tells %s to switch to CUDA 12.6, without a driver update',
    (name) => {
      expect(driverHintFor([name], '580.88')).toBe(OLDER_PYTORCH)
    }
  )

  it('asks for a driver update when one of several NVIDIA GPUs is RTX 20 or newer', () => {
    expect(driverHintFor(['NVIDIA GeForce GTX 1080', 'NVIDIA GeForce RTX 2070'], '580.88')).toBe(
      UPDATE_DRIVER('580.88')
    )
  })

  it('asks for a driver update when no NVIDIA GPU name is known', () => {
    expect(driverHintFor([], '580.88')).toBe(UPDATE_DRIVER('580.88'))
    expect(driverHintFor(['Intel(R) UHD Graphics 770'], '580.88')).toBe(UPDATE_DRIVER('580.88'))
  })

  it('asks for 580.88 when the installed PyTorch has no known driver minimum', () => {
    expect(driverHintFor([], undefined)).toBe(UPDATE_DRIVER('580.88'))
  })
})

describe('nvidiaDriverTooOldHint', () => {
  it('adds no hint when the output is not the driver-too-old error', async () => {
    expect(await nvidiaDriverTooOldHint('Traceback: something else', '2.9.1+cu130')).toBeNull()
    expect(getWindowsGpuDriverVersions).not.toHaveBeenCalled()
  })

  it("names the driver the installed PyTorch's CUDA series needs", async () => {
    vi.mocked(getWindowsGpuDriverVersions).mockResolvedValue(gpus('NVIDIA GeForce RTX 4070'))
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, '2.9.1+cu130')).toBe(
      UPDATE_DRIVER('580.88')
    )
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, '2.11.0+cu128')).toBe(
      UPDATE_DRIVER('527.41')
    )
  })

  it('falls back to 580.88 when the installed PyTorch is unknown', async () => {
    vi.mocked(getWindowsGpuDriverVersions).mockResolvedValue(gpus('NVIDIA GeForce RTX 4070'))
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, null)).toBe(UPDATE_DRIVER('580.88'))
  })

  it('reads the GPU name from the Windows GPU list', async () => {
    vi.mocked(getWindowsGpuDriverVersions).mockResolvedValue(gpus('NVIDIA GeForce GTX 1080 Ti'))
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, '2.9.1+cu130')).toBe(OLDER_PYTORCH)
  })

  it('asks for a driver update when the GPU list is empty', async () => {
    expect(await nvidiaDriverTooOldHint(DRIVER_TOO_OLD_STDERR, '2.9.1+cu130')).toBe(
      UPDATE_DRIVER('580.88')
    )
  })
})
