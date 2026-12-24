import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  parseNvidiaDriverVersion,
  sanitizeNvidiaDriverVersion,
  isVirtualGpu,
  selectPrimaryGpu,
  parseAmdSmiDriverVersion,
  parseRocmSmiDriverVersion,
  parseWmiDriverVersions,
  parseVideoControllers,
  vendorOfPnpId,
  checkLinuxAmdKfdAccess,
  normalizeLinuxDiscreteVramMb,
  parseNvidiaSmiGpus,
  parseWindowsSystemGpus,
  parseLinuxLspciGpus,
  type SystemGpuEntry
} from './gpu'

describe('parseNvidiaDriverVersion', () => {
  it('parses driver version from nvidia-smi table output', () => {
    const output = `
+-----------------------------------------------------------------------------------------+
| NVIDIA-SMI 591.59                 Driver Version: 591.59         CUDA Version: 13.1     |
|  GPU  Name                     TCC/WDDM  | Bus-Id          Disp.A | Volatile Uncorr. ECC |
+-----------------------------------------------------------------------------------------+`
    expect(parseNvidiaDriverVersion(output)).toBe('591.59')
  })

  it('parses driver version case-insensitively', () => {
    expect(parseNvidiaDriverVersion('driver version: 535.129.03')).toBe('535.129.03')
    expect(parseNvidiaDriverVersion('DRIVER VERSION: 580.00')).toBe('580.00')
  })

  it('returns undefined for output without driver version', () => {
    expect(parseNvidiaDriverVersion('No devices found')).toBeUndefined()
    expect(parseNvidiaDriverVersion('')).toBeUndefined()
  })

  it('handles Linux-style three-part versions', () => {
    expect(parseNvidiaDriverVersion('Driver Version: 535.183.01')).toBe('535.183.01')
  })
})

describe('sanitizeNvidiaDriverVersion', () => {
  it('accepts dotted numeric versions', () => {
    expect(sanitizeNvidiaDriverVersion('580.88')).toBe('580.88')
    expect(sanitizeNvidiaDriverVersion('535.183.01')).toBe('535.183.01')
  })

  it('rejects nvidia-smi output that is not a version', () => {
    expect(sanitizeNvidiaDriverVersion('No devices were found')).toBeUndefined()
    expect(sanitizeNvidiaDriverVersion('WARNING: infoROM is corrupted')).toBeUndefined()
    expect(sanitizeNvidiaDriverVersion('.580')).toBeUndefined()
    expect(sanitizeNvidiaDriverVersion('')).toBeUndefined()
    expect(sanitizeNvidiaDriverVersion(undefined)).toBeUndefined()
  })
})

const gpu = (
  vendor: string,
  model: string,
  vram_mb: number | null = null,
  driver_version: string | null = null
): SystemGpuEntry => ({ vendor, model, vram_mb, driver_version })

describe('isVirtualGpu', () => {
  it('flags known virtual / remote display adapters', () => {
    expect(isVirtualGpu('Microsoft Basic Render Driver')).toBe(true)
    expect(isVirtualGpu('Microsoft Remote Display Adapter')).toBe(true)
    expect(isVirtualGpu('Parsec Virtual Display Adapter')).toBe(true)
    expect(isVirtualGpu('VMware SVGA 3D')).toBe(true)
    expect(isVirtualGpu('Oracle VirtualBox Graphics Adapter')).toBe(true)
    expect(isVirtualGpu('spacedesk Graphics Adapter')).toBe(true)
  })

  it('flags hypervisor / software-render adapters', () => {
    expect(isVirtualGpu('Microsoft Hyper-V Video')).toBe(true)
    expect(isVirtualGpu('Red Hat VirtIO GPU')).toBe(true)
    expect(isVirtualGpu('llvmpipe (LLVM 15.0.7, 256 bits)')).toBe(true)
    expect(isVirtualGpu('Microsoft Basic Display Adapter')).toBe(true)
  })

  it('does not flag real GPUs', () => {
    expect(isVirtualGpu('NVIDIA GeForce RTX 4090')).toBe(false)
    expect(isVirtualGpu('AMD Radeon RX 7900 XTX')).toBe(false)
    expect(isVirtualGpu('Intel Arc A770')).toBe(false)
    expect(isVirtualGpu(null)).toBe(false)
    expect(isVirtualGpu('')).toBe(false)
  })
})

describe('selectPrimaryGpu', () => {
  it('returns null for an empty list', () => {
    expect(selectPrimaryGpu([], 'nvidia')).toBeNull()
  })

  it('skips a leading virtual display in favour of the real GPU', () => {
    const gpus = [
      gpu('Microsoft', 'Microsoft Basic Render Driver', null),
      gpu('NVIDIA', 'NVIDIA GeForce RTX 4090', 24576, '591.59')
    ]
    expect(selectPrimaryGpu(gpus, 'nvidia')?.model).toBe('NVIDIA GeForce RTX 4090')
  })

  it('prefers the controller matching the detected vendor', () => {
    const gpus = [
      gpu('Intel Corporation', 'Intel UHD Graphics 770', 128),
      gpu('NVIDIA', 'NVIDIA GeForce RTX 4080', 16384)
    ]
    expect(selectPrimaryGpu(gpus, 'nvidia')?.model).toBe('NVIDIA GeForce RTX 4080')
    expect(selectPrimaryGpu(gpus, 'intel')?.model).toBe('Intel UHD Graphics 770')
  })

  it('breaks ties on VRAM within the matched vendor', () => {
    const gpus = [
      gpu('NVIDIA', 'NVIDIA RTX A2000', 6144),
      gpu('NVIDIA', 'NVIDIA GeForce RTX 4090', 24576)
    ]
    expect(selectPrimaryGpu(gpus, 'nvidia')?.model).toBe('NVIDIA GeForce RTX 4090')
  })

  it('falls back to highest-VRAM real GPU when vendor does not match', () => {
    const gpus = [
      gpu('Microsoft', 'Microsoft Basic Render Driver', null),
      gpu('AMD', 'AMD Radeon RX 6600', 8192),
      gpu('AMD', 'AMD Radeon RX 7900 XTX', 24576)
    ]
    expect(selectPrimaryGpu(gpus, null)?.model).toBe('AMD Radeon RX 7900 XTX')
  })

  it('falls back to a virtual adapter only when nothing else exists', () => {
    const gpus = [gpu('Microsoft', 'Microsoft Basic Render Driver', null)]
    expect(selectPrimaryGpu(gpus, 'nvidia')?.model).toBe('Microsoft Basic Render Driver')
  })

  it('matches the detected vendor via the model name when vendor is empty', () => {
    const gpus = [
      gpu('Microsoft', 'Microsoft Basic Render Driver', null),
      gpu('', 'Intel UHD Graphics 770', 2048),
      gpu('', 'NVIDIA GeForce RTX 4090', 24576)
    ]
    expect(selectPrimaryGpu(gpus, 'nvidia')?.model).toBe('NVIDIA GeForce RTX 4090')
    expect(selectPrimaryGpu(gpus, 'intel')?.model).toBe('Intel UHD Graphics 770')
  })

  it('matches AMD via Radeon-branded model with empty vendor', () => {
    const gpus = [gpu('', 'NVIDIA GeForce RTX 4090', 24576), gpu('', 'Radeon RX 7900 XTX', 24576)]
    expect(selectPrimaryGpu(gpus, 'amd')?.model).toBe('Radeon RX 7900 XTX')
  })
})

describe('parseAmdSmiDriverVersion', () => {
  it('parses the driver version from amd-smi static --json array output', () => {
    const out = JSON.stringify([
      { gpu: 0, driver: { name: 'amdgpu', version: '6.9.0-rc5+' } },
      { gpu: 1, driver: { name: 'amdgpu', version: '6.9.0-rc5+' } }
    ])
    expect(parseAmdSmiDriverVersion(out)).toBe('6.9.0-rc5+')
  })

  it('tolerates uppercase VERSION key and object (non-array) shape', () => {
    const out = JSON.stringify({ driver: { NAME: 'amdgpu', VERSION: '6.8.5' } })
    expect(parseAmdSmiDriverVersion(out)).toBe('6.8.5')
  })

  it('tolerates an uppercase DRIVER section key', () => {
    const out = JSON.stringify([{ DRIVER: { NAME: 'amdgpu', VERSION: '6.9.0-rc5+' } }])
    expect(parseAmdSmiDriverVersion(out)).toBe('6.9.0-rc5+')
  })

  it('parses a flat driver_version / DRIVER_VERSION key', () => {
    expect(parseAmdSmiDriverVersion(JSON.stringify([{ driver_version: '6.8.5' }]))).toBe('6.8.5')
    expect(parseAmdSmiDriverVersion(JSON.stringify({ DRIVER_VERSION: '5.7.1' }))).toBe('5.7.1')
  })

  it('returns undefined for malformed or empty output', () => {
    expect(parseAmdSmiDriverVersion('not json')).toBeUndefined()
    expect(parseAmdSmiDriverVersion(JSON.stringify([{ gpu: 0 }]))).toBeUndefined()
    expect(parseAmdSmiDriverVersion('')).toBeUndefined()
  })
})

describe('parseRocmSmiDriverVersion', () => {
  it('parses the system-scoped driver version', () => {
    const out = JSON.stringify({ system: { 'Driver version': '6.8.5' } })
    expect(parseRocmSmiDriverVersion(out)).toBe('6.8.5')
  })

  it('parses a per-card driver version', () => {
    const out = JSON.stringify({ card0: { 'Driver version': '5.0.71' } })
    expect(parseRocmSmiDriverVersion(out)).toBe('5.0.71')
  })

  it('returns undefined when no driver version key is present', () => {
    expect(parseRocmSmiDriverVersion(JSON.stringify({ system: {} }))).toBeUndefined()
    expect(parseRocmSmiDriverVersion('not json')).toBeUndefined()
  })
})

describe('parseVideoControllers', () => {
  it('reads the PCI id and name of each controller, from an array or a single object, keeping nameless ones', () => {
    const pnp = 'PCI\\VEN_1002&DEV_67DF&SUBSYS_E3871DA2&REV_E7\\4&1'
    expect(
      parseVideoControllers(
        JSON.stringify([
          { Name: 'Radeon RX 580 Series', PNPDeviceID: pnp },
          { PNPDeviceID: 'PCI\\VEN_10DE&DEV_2684' },
          { Name: 'Missing id' },
          null
        ])
      )
    ).toEqual([
      { name: 'Radeon RX 580 Series', pnpDeviceId: pnp },
      { name: '', pnpDeviceId: 'PCI\\VEN_10DE&DEV_2684' }
    ])
    expect(parseVideoControllers(JSON.stringify({ Name: 'Solo', PNPDeviceID: 'X' }))).toEqual([
      { name: 'Solo', pnpDeviceId: 'X' }
    ])
  })

  it('returns nothing for malformed output', () => {
    expect(parseVideoControllers('not json')).toEqual([])
  })
})

describe('vendorOfPnpId', () => {
  it('maps the PCI vendor id to the GPU vendor, in any case', () => {
    expect(vendorOfPnpId('PCI\\VEN_10DE&DEV_2684')).toBe('nvidia')
    expect(vendorOfPnpId('pci\\ven_1002&dev_1638')).toBe('amd')
    expect(vendorOfPnpId('PCI\\VEN_8086&DEV_3E92')).toBe('intel')
    expect(vendorOfPnpId('ROOT\\BasicDisplay\\0000')).toBeNull()
  })
})

describe('parseWmiDriverVersions', () => {
  it('parses an array of controllers, keyed by lowercased name', () => {
    const out = JSON.stringify([
      { Name: 'NVIDIA GeForce RTX 5090', DriverVersion: '32.0.15.9174' },
      { Name: 'AMD Radeon(TM) Graphics', DriverVersion: '31.0.22044.1' }
    ])
    const map = parseWmiDriverVersions(out)
    expect(map.get('nvidia geforce rtx 5090')).toBe('32.0.15.9174')
    expect(map.get('amd radeon(tm) graphics')).toBe('31.0.22044.1')
  })

  it('parses a single bare object (ConvertTo-Json single-item shape)', () => {
    const out = JSON.stringify({ Name: 'Intel Arc A770', DriverVersion: '31.0.101.5333' })
    const map = parseWmiDriverVersions(out)
    expect(map.get('intel arc a770')).toBe('31.0.101.5333')
  })

  it('skips entries with missing or blank driver versions', () => {
    const out = JSON.stringify([
      { Name: 'Real GPU', DriverVersion: '1.2.3.4' },
      { Name: 'No Version' },
      { Name: 'Blank Version', DriverVersion: '   ' }
    ])
    const map = parseWmiDriverVersions(out)
    expect(map.get('real gpu')).toBe('1.2.3.4')
    expect(map.has('no version')).toBe(false)
    expect(map.has('blank version')).toBe(false)
  })

  it('returns an empty map for malformed or empty output', () => {
    expect(parseWmiDriverVersions('not json').size).toBe(0)
    expect(parseWmiDriverVersions('').size).toBe(0)
  })
})

describe('checkLinuxAmdKfdAccess', () => {
  let tmpDir: string
  const realPlatform = process.platform

  beforeEach(() => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'kfd-test-'))
    Object.defineProperty(process, 'platform', { value: 'linux' })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
    try {
      fs.chmodSync(path.join(tmpDir, 'kfd'), 0o600)
    } catch {}
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('returns null off Linux', async () => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
    expect(await checkLinuxAmdKfdAccess(path.join(tmpDir, 'missing'))).toBeNull()
  })

  it('warns about the amdgpu driver when the node is missing', async () => {
    const warning = await checkLinuxAmdKfdAccess(path.join(tmpDir, 'kfd'))
    expect(warning).toContain('does not exist')
    expect(warning).toContain('amdgpu')
  })

  it('warns with render-group guidance when the node is not writable', async () => {
    const node = path.join(tmpDir, 'kfd')
    fs.writeFileSync(node, '')
    fs.chmodSync(node, 0o400)
    const warning = await checkLinuxAmdKfdAccess(node)
    expect(warning).toContain('render')
    expect(warning).toContain('usermod')
  })

  it('returns null when the node is readable and writable', async () => {
    const node = path.join(tmpDir, 'kfd')
    fs.writeFileSync(node, '')
    expect(await checkLinuxAmdKfdAccess(node)).toBeNull()
  })
})

describe('async GPU controller parsing and Linux non-Resizable-BAR VRAM guard', () => {
  it('parses async nvidia-smi CSV rows and merges true 64-bit VRAM into Windows WMI controllers', () => {
    const nv = parseNvidiaSmiGpus('NVIDIA GeForce RTX 4090, 24564, 580.88\n')
    expect(nv).toEqual([
      {
        vendor: 'NVIDIA',
        model: 'NVIDIA GeForce RTX 4090',
        vram_mb: 24564,
        driver_version: '580.88'
      }
    ])

    const winMerged = parseWindowsSystemGpus(
      JSON.stringify([
        {
          Name: 'NVIDIA GeForce RTX 4090',
          Vendor: 'NVIDIA',
          PNPDeviceID: 'PCI\\VEN_10DE&DEV_2684',
          DriverVersion: '32.0.15.8088',
          AdapterRAM: 4293918720,
          QwMemorySize: null
        },
        {
          Name: 'AMD Radeon RX 7900 XTX',
          Vendor: 'Advanced Micro Devices, Inc.',
          PNPDeviceID: 'PCI\\VEN_1002&DEV_744C',
          DriverVersion: '31.0.24033.1003',
          AdapterRAM: 4293918720,
          QwMemorySize: 25769803776
        }
      ]),
      nv
    )
    expect(winMerged).toEqual([
      {
        vendor: 'NVIDIA',
        model: 'NVIDIA GeForce RTX 4090',
        vram_mb: 24564,
        driver_version: '580.88'
      },
      {
        vendor: 'Advanced Micro Devices, Inc.',
        model: 'AMD Radeon RX 7900 XTX',
        vram_mb: 24576,
        driver_version: '31.0.24033.1003'
      }
    ])
  })

  it('treats <= 1 GB Linux non-NVIDIA lspci PCIe BAR apertures as null unknown VRAM while keeping sysfs or ResizeBAR VRAM', () => {
    expect(normalizeLinuxDiscreteVramMb(256, false)).toBeNull()
    expect(normalizeLinuxDiscreteVramMb(512, false)).toBeNull()
    expect(normalizeLinuxDiscreteVramMb(1024, false)).toBeNull()
    expect(normalizeLinuxDiscreteVramMb(16384, false)).toBe(16384)
    expect(normalizeLinuxDiscreteVramMb(1024, true)).toBe(1024)

    const lspciSmallBar = [
      '03:00.0 VGA compatible controller: Advanced Micro Devices, Inc. [AMD/ATI] Navi 31 [Radeon RX 7900 XTX] (rev c8)',
      '\tMemory at d0000000 (64-bit, prefetchable) [size=256M]',
      '\tMemory at e0000000 (64-bit, prefetchable) [size=2M]',
      '\tKernel driver in use: amdgpu'
    ].join('\n')

    expect(parseLinuxLspciGpus(lspciSmallBar)).toEqual([
      {
        vendor: 'AMD',
        model: 'Advanced Micro Devices, Inc. [AMD/ATI] Navi 31 [Radeon RX 7900 XTX]',
        vram_mb: null,
        driver_version: 'amdgpu'
      }
    ])

    const withSysfs = parseLinuxLspciGpus(
      lspciSmallBar,
      new Map([['03:00.0', { vramMb: 24560, driver: 'amdgpu' }]])
    )
    expect(withSysfs[0]?.vram_mb).toBe(24560)
  })
})
