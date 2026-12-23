import { execFile } from 'child_process'
import fs from 'fs'
import path from 'path'
import type {
  HardwareValidation,
  NvidiaDriverCheck
} from '@comfyorg/desktop-host-contract/src/types/ipc'

type GpuId = 'nvidia' | 'amd' | 'intel' | 'mps'

export interface GpuInfo {
  id: GpuId
  label: string
  model: string | null
}

const GPU_LABELS: Record<GpuId, string> = {
  nvidia: 'NVIDIA',
  amd: 'AMD',
  intel: 'Intel',
  mps: 'Apple Silicon'
}

const NVIDIA_VENDOR_ID = '10DE'
const AMD_VENDOR_ID = '1002'
const INTEL_VENDOR_ID = '8086'

function pickGPU(hasNvidia: boolean, hasAmd: boolean, hasIntel: boolean): GpuId | null {
  if (hasNvidia) return 'nvidia'
  if (hasAmd) return 'amd'
  if (hasIntel) return 'intel'
  return null
}

const PS_UTF8_PREFIX = '[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false); '

function runPowershellJson(command: string): Promise<string | null> {
  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-Command', PS_UTF8_PREFIX + command],
      { timeout: 10000, windowsHide: true },
      (err: Error | null, stdout: string) => {
        resolve(err ? null : stdout)
      }
    )
  })
}

async function detectGPU(): Promise<GpuInfo | null> {
  let id: GpuId | null = null
  if (process.platform === 'win32') {
    id = await detectWindowsGPU()
  } else if (process.platform === 'darwin') {
    id = await detectMacGPU()
  } else if (process.platform === 'linux') {
    id = await detectLinuxGPU()
  }
  if (!id) return null
  return { id, label: GPU_LABELS[id], model: null }
}

let cachedGpuPromise: Promise<GpuInfo | null> | null = null

async function detectGPUCached(): Promise<GpuInfo | null> {
  if (!cachedGpuPromise) {
    cachedGpuPromise = detectGPU().catch(() => null)
  }
  const gpu = await cachedGpuPromise
  if (gpu === null) cachedGpuPromise = null
  return gpu
}

async function detectWindowsGPU(): Promise<GpuId | null> {
  const controllers = await queryVideoControllers()
  if (controllers.length > 0) cachedControllers = Promise.resolve(controllers)
  const vendors = new Set(controllers.map((c) => vendorOfPnpId(c.pnpDeviceId)))
  const wmiResult = pickGPU(vendors.has('nvidia'), vendors.has('amd'), vendors.has('intel'))
  if (wmiResult) return wmiResult
  if (await hasNvidiaSmi()) return 'nvidia'
  return null
}

export interface VideoController {
  name: string
  pnpDeviceId: string
}

export function parseVideoControllers(stdout: string): VideoController[] {
  try {
    const parsed: unknown = JSON.parse(stdout)
    return (Array.isArray(parsed) ? parsed : [parsed]).flatMap((entry: unknown) => {
      const rec = (entry ?? {}) as Record<string, unknown>
      return typeof rec.PNPDeviceID === 'string'
        ? [{ name: typeof rec.Name === 'string' ? rec.Name : '', pnpDeviceId: rec.PNPDeviceID }]
        : []
    })
  } catch {
    return []
  }
}

async function queryVideoControllers(): Promise<VideoController[]> {
  const stdout = await runPowershellJson(
    'Get-CimInstance Win32_VideoController | Select-Object Name, PNPDeviceID | ConvertTo-Json -Compress'
  )
  return stdout === null ? [] : parseVideoControllers(stdout)
}

let cachedControllers: Promise<VideoController[]> | null = null

export function listWindowsVideoControllers(): Promise<VideoController[]> {
  if (process.platform !== 'win32') return Promise.resolve([])
  cachedControllers ??= queryVideoControllers().then((controllers) => {
    if (controllers.length === 0) cachedControllers = null
    return controllers
  })
  return cachedControllers
}

export function vendorOfPnpId(pnpDeviceId: string): GpuId | null {
  const vendor = pnpDeviceId.match(/ven_([0-9a-f]{4})/i)?.[1]?.toUpperCase()
  if (vendor === NVIDIA_VENDOR_ID) return 'nvidia'
  if (vendor === AMD_VENDOR_ID) return 'amd'
  if (vendor === INTEL_VENDOR_ID) return 'intel'
  return null
}

export function parseWmiDriverVersions(stdout: string): Map<string, string> {
  const map = new Map<string, string>()
  let parsed: unknown
  try {
    parsed = JSON.parse(stdout)
  } catch {
    return map
  }
  const list: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
  for (const entry of list) {
    if (!entry || typeof entry !== 'object') continue
    const rec = entry as Record<string, unknown>
    const name = rec.Name
    const version = rec.DriverVersion
    if (typeof name === 'string' && typeof version === 'string' && version.trim()) {
      map.set(name.toLowerCase(), version.trim())
    }
  }
  return map
}

export function getWindowsGpuDriverVersions(): Promise<Map<string, string>> {
  if (process.platform !== 'win32') return Promise.resolve(new Map())
  return runPowershellJson(
    'Get-CimInstance Win32_VideoController | Select-Object Name,DriverVersion | ConvertTo-Json -Compress'
  ).then((stdout) => (stdout === null ? new Map() : parseWmiDriverVersions(stdout)))
}

function hasNvidiaSmi(): Promise<boolean> {
  return new Promise((resolve) => {
    execFile('nvidia-smi', { timeout: 5000, windowsHide: true }, (err: Error | null) => {
      resolve(!err)
    })
  })
}

async function detectLinuxGPU(): Promise<GpuId | null> {
  const lspciResult = await queryLspciVendors()
  if (lspciResult) return lspciResult
  const sysfsResult = querySysfsVendors()
  if (sysfsResult) return sysfsResult
  if (await hasNvidiaSmi()) return 'nvidia'
  return null
}

function queryLspciVendors(): Promise<GpuId | null> {
  return new Promise((resolve) => {
    execFile('lspci', ['-nn'], { timeout: 5000 }, (err: Error | null, stdout: string) => {
      if (err) return resolve(null)
      let hasNvidia = false,
        hasAmd = false,
        hasIntel = false
      for (const line of stdout.split('\n')) {
        if (!/vga|3d|display/i.test(line)) continue
        const match = line.match(/\[([0-9a-f]{4}):[0-9a-f]{4}\]/i)
        if (!match || !match[1]) continue
        const vendor = match[1].toUpperCase()
        if (vendor === NVIDIA_VENDOR_ID) hasNvidia = true
        else if (vendor === AMD_VENDOR_ID) hasAmd = true
        else if (vendor === INTEL_VENDOR_ID) hasIntel = true
      }
      resolve(pickGPU(hasNvidia, hasAmd, hasIntel))
    })
  })
}

function querySysfsVendors(): GpuId | null {
  try {
    const cards = fs.readdirSync('/sys/class/drm').filter((d) => /^card\d+$/.test(d))
    let hasNvidia = false,
      hasAmd = false,
      hasIntel = false
    for (const card of cards) {
      try {
        const vendor = fs
          .readFileSync(`/sys/class/drm/${card}/device/vendor`, 'utf-8')
          .trim()
          .replace(/^0x/i, '')
          .toUpperCase()
        if (vendor === NVIDIA_VENDOR_ID) hasNvidia = true
        else if (vendor === AMD_VENDOR_ID) hasAmd = true
        else if (vendor === INTEL_VENDOR_ID) hasIntel = true
      } catch {}
    }
    return pickGPU(hasNvidia, hasAmd, hasIntel)
  } catch {}
  return null
}

async function detectMacGPU(): Promise<GpuId | null> {
  return new Promise((resolve) => {
    execFile(
      'sysctl',
      ['-n', 'machdep.cpu.brand_string'],
      { timeout: 5000 },
      (err: Error | null, stdout: string) => {
        if (err) return resolve(null)
        resolve(stdout.toLowerCase().includes('apple') ? 'mps' : null)
      }
    )
  })
}

const NVIDIA_DRIVER_MIN_VERSION = '580'

export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number)
  const pb = b.split('.').map(Number)
  const len = Math.max(pa.length, pb.length)
  for (let i = 0; i < len; i++) {
    const na = pa[i] ?? 0
    const nb = pb[i] ?? 0
    if (na !== nb) return na - nb
  }
  return 0
}

export function parseNvidiaDriverVersion(output: string): string | undefined {
  const match = output.match(/driver version\s*:\s*([\d.]+)/i)
  return match?.[1]
}

function getNvidiaDriverVersionQuery(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      ['--query-gpu=driver_version', '--format=csv,noheader'],
      { timeout: 5000, windowsHide: true },
      (err: Error | null, stdout: string) => {
        if (err) return resolve(undefined)
        const version = stdout
          .split(/\r?\n/)
          .map((line) => line.trim())
          .find(Boolean)
        resolve(version || undefined)
      }
    )
  })
}

function getNvidiaDriverVersionFallback(): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      'nvidia-smi',
      { timeout: 5000, windowsHide: true },
      (err: Error | null, stdout: string) => {
        if (err) return resolve(undefined)
        resolve(parseNvidiaDriverVersion(stdout))
      }
    )
  })
}

const NVIDIA_DRIVER_VERSION_SHAPE = /^\d+(\.\d+)*$/

export function sanitizeNvidiaDriverVersion(version: string | undefined): string | undefined {
  return version && NVIDIA_DRIVER_VERSION_SHAPE.test(version) ? version : undefined
}

export async function detectNvidiaDriverVersion(): Promise<string | undefined> {
  return sanitizeNvidiaDriverVersion(
    (await getNvidiaDriverVersionQuery()) ?? (await getNvidiaDriverVersionFallback())
  )
}

async function checkNvidiaDriver(
  minimumVersion = NVIDIA_DRIVER_MIN_VERSION
): Promise<NvidiaDriverCheck | null> {
  if (process.platform === 'darwin') return null

  const driverVersion = await detectNvidiaDriverVersion()
  if (!driverVersion) return null

  return {
    driverVersion,
    minimumVersion,
    supported: compareVersions(driverVersion, minimumVersion) >= 0
  }
}

export interface SystemGpuEntry {
  vendor: string
  model: string
  vram_mb: number | null
  driver_version: string | null
}

const VIRTUAL_MACHINE_GPU_PATTERNS: RegExp[] = [
  /vmware/i,
  /virtualbox/i,
  /hyper-?v/i,
  /virtio/i,
  /\bqxl\b/i,
  /bochs/i
]

const VIRTUAL_GPU_PATTERNS: RegExp[] = [
  ...VIRTUAL_MACHINE_GPU_PATTERNS,
  /microsoft basic render/i,
  /microsoft basic display/i,
  /microsoft remote display/i,
  /remote desktop/i,
  /\brdp\b/i,
  /parsec/i,
  /llvmpipe/i,
  /softpipe/i,
  /citrix/i,
  /indirect display/i,
  /spacedesk/i,
  /virtual monitor/i,
  /\bidd\b/i
]

export function isVirtualMachineGpu(model: string): boolean {
  return VIRTUAL_MACHINE_GPU_PATTERNS.some((re) => re.test(model))
}

export function isVirtualGpu(model: string | null | undefined): boolean {
  if (!model) return false
  return VIRTUAL_GPU_PATTERNS.some((re) => re.test(model))
}

export function vendorMatches(id: GpuId, ...parts: (string | null | undefined)[]): boolean {
  const v = parts.filter(Boolean).join(' ').toLowerCase()
  switch (id) {
    case 'nvidia':
      return v.includes('nvidia')
    case 'amd':
      return (
        v.includes('amd') ||
        v.includes('advanced micro') ||
        v.includes('ati') ||
        v.includes('radeon')
      )
    case 'intel':
      return v.includes('intel')
    case 'mps':
      return v.includes('apple')
  }
}

export function selectPrimaryGpu(
  gpus: SystemGpuEntry[],
  detectedVendor: GpuId | null
): SystemGpuEntry | null {
  if (gpus.length === 0) return null
  const real = gpus.filter((g) => !isVirtualGpu(g.model))
  const pool = real.length > 0 ? real : gpus
  const byVramDesc = (a: SystemGpuEntry, b: SystemGpuEntry): number =>
    (b.vram_mb ?? 0) - (a.vram_mb ?? 0)
  if (detectedVendor) {
    const matching = pool.filter((g) => vendorMatches(detectedVendor, g.vendor, g.model))
    if (matching.length > 0) return [...matching].sort(byVramDesc)[0]!
  }
  return [...pool].sort(byVramDesc)[0]!
}

export function parseAmdSmiDriverVersion(stdout: string): string | undefined {
  const findValue = (obj: Record<string, unknown>, re: RegExp): unknown => {
    for (const [key, value] of Object.entries(obj)) {
      if (re.test(key)) return value
    }
    return undefined
  }
  try {
    const parsed: unknown = JSON.parse(stdout)
    const entries: unknown[] = Array.isArray(parsed) ? parsed : [parsed]
    for (const entry of entries) {
      if (!entry || typeof entry !== 'object') continue
      const rec = entry as Record<string, unknown>
      const driver = findValue(rec, /^driver$/i)
      if (driver && typeof driver === 'object') {
        const version = findValue(driver as Record<string, unknown>, /version/i)
        if (typeof version === 'string' && version.trim()) return version.trim()
      }
      const flat = findValue(rec, /driver.?version/i)
      if (typeof flat === 'string' && flat.trim()) return flat.trim()
    }
  } catch {}
  return undefined
}

export function parseRocmSmiDriverVersion(stdout: string): string | undefined {
  try {
    const parsed: unknown = JSON.parse(stdout)
    if (!parsed || typeof parsed !== 'object') return undefined
    for (const scope of Object.values(parsed as Record<string, unknown>)) {
      if (!scope || typeof scope !== 'object') continue
      for (const [key, value] of Object.entries(scope as Record<string, unknown>)) {
        if (/driver version/i.test(key) && typeof value === 'string' && value.trim()) {
          return value.trim()
        }
      }
    }
  } catch {}
  return undefined
}

function tryExecFile(file: string, args: string[]): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile(
      file,
      args,
      { timeout: 5000, windowsHide: true },
      (err: Error | null, stdout: string) => {
        resolve(err ? undefined : stdout)
      }
    )
  })
}

async function getAmdDriverVersionLinux(): Promise<string | undefined> {
  if (process.platform !== 'linux') return undefined
  const amdSmi = ['amd-smi', '/opt/rocm/bin/amd-smi']
  for (const bin of amdSmi) {
    const out = await tryExecFile(bin, ['static', '--driver', '--json'])
    const version = out && parseAmdSmiDriverVersion(out)
    if (version) return version
  }
  const rocmSmi = ['rocm-smi', '/opt/rocm/bin/rocm-smi']
  for (const bin of rocmSmi) {
    const out = await tryExecFile(bin, ['--showdriverversion', '--json'])
    const version = out && parseRocmSmiDriverVersion(out)
    if (version) return version
  }
  return undefined
}

async function checkAmdDriver(): Promise<string | undefined> {
  return getAmdDriverVersionLinux()
}

const KFD_PATH = '/dev/kfd'

export async function checkLinuxAmdKfdAccess(kfdPath = KFD_PATH): Promise<string | null> {
  if (process.platform !== 'linux') return null
  if (!fs.existsSync(kfdPath)) {
    return (
      `No AMD GPU compute interface was found (${kfdPath} does not exist). ` +
      'The amdgpu kernel driver may not be loaded; ComfyUI will not be able to use the GPU until it is.'
    )
  }
  try {
    await fs.promises.access(kfdPath, fs.constants.R_OK | fs.constants.W_OK)
    return null
  } catch {
    return (
      `Your user cannot access the AMD GPU compute interface (${kfdPath}), so ComfyUI will not be able to use the GPU. ` +
      'This usually means your user is not in the "render" group. ' +
      'Run "sudo usermod -aG render $USER", then log out and back in, and try again.'
    )
  }
}

async function validateHardware(): Promise<HardwareValidation> {
  if (process.platform === 'darwin') {
    const gpu = await detectMacGPU()
    if (!gpu) {
      return {
        supported: false,
        error: 'ComfyUI requires Apple Silicon (M1/M2/M3) Mac. Intel-based Macs are not supported.'
      }
    }
  }
  if (process.platform === 'linux') {
    const gpu = await detectGPU()
    if (gpu?.id === 'amd') {
      const warning = await checkLinuxAmdKfdAccess()
      if (warning) return { supported: true, warning }
    }
  }
  return { supported: true }
}

export const LINUX_PCIE_BAR_CEILING_MB = 1024

export function normalizeLinuxDiscreteVramMb(
  vramMb: number | null | undefined,
  isNvidia: boolean
): number | null {
  if (typeof vramMb !== 'number' || !Number.isFinite(vramMb) || vramMb <= 0) return null
  if (!isNvidia && vramMb <= LINUX_PCIE_BAR_CEILING_MB) return null
  return Math.round(vramMb)
}

export function parseNvidiaSmiGpus(stdout: string): SystemGpuEntry[] {
  const out: SystemGpuEntry[] = []
  for (const rawLine of stdout.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line) continue
    const parts = line.split(',').map((part) => part.trim())
    if (parts.length < 2) continue
    const model = parts[0] || ''
    if (!model) continue
    const parsedMb = Number.parseFloat(parts[1] ?? '')
    const vramMb = Number.isFinite(parsedMb) && parsedMb > 0 ? Math.round(parsedMb) : null
    const rawDriver = parts[2] ?? ''
    const driverVersion =
      sanitizeNvidiaDriverVersion(rawDriver) ??
      (rawDriver && !/n\/a/i.test(rawDriver) ? rawDriver : null)
    out.push({
      vendor: 'NVIDIA',
      model,
      vram_mb: vramMb,
      driver_version: driverVersion
    })
  }
  return out
}

function nvidiaSmiCandidates(): string[] {
  if (process.platform !== 'win32') return ['nvidia-smi']
  const systemRoot = process.env['SystemRoot'] || 'C:\\Windows'
  const programFiles = process.env['ProgramFiles'] || 'C:\\Program Files'
  return [
    'nvidia-smi',
    path.win32.join(systemRoot, 'System32', 'nvidia-smi.exe'),
    path.win32.join(programFiles, 'NVIDIA Corporation', 'NVSMI', 'nvidia-smi.exe')
  ]
}

async function queryNvidiaSmiGpus(): Promise<SystemGpuEntry[]> {
  if (process.platform === 'darwin') return []
  const args = ['--query-gpu=name,memory.total,driver_version', '--format=csv,noheader,nounits']
  for (const candidate of nvidiaSmiCandidates()) {
    const stdout = await tryExecFile(candidate, args)
    if (stdout) {
      const parsed = parseNvidiaSmiGpus(stdout)
      if (parsed.length > 0) return parsed
    }
  }
  return []
}

export function parseWindowsSystemGpus(
  stdout: string | null,
  nvidiaGpus: readonly SystemGpuEntry[] = []
): SystemGpuEntry[] {
  const entries: SystemGpuEntry[] = []
  let nvidiaIdx = 0
  if (stdout) {
    try {
      const parsed: unknown = JSON.parse(stdout)
      const list = Array.isArray(parsed) ? parsed : [parsed]
      for (const item of list) {
        if (!item || typeof item !== 'object') continue
        const rec = item as Record<string, unknown>
        const model = typeof rec.Name === 'string' ? rec.Name.trim() : ''
        const rawVendor = typeof rec.Vendor === 'string' ? rec.Vendor.trim() : ''
        const pnp = typeof rec.PNPDeviceID === 'string' ? rec.PNPDeviceID : ''
        const pnpVendor = vendorOfPnpId(pnp)
        const vendor =
          rawVendor ||
          (pnpVendor ? GPU_LABELS[pnpVendor] : '') ||
          (vendorMatches('nvidia', model)
            ? 'NVIDIA'
            : vendorMatches('amd', model)
              ? 'AMD'
              : vendorMatches('intel', model)
                ? 'Intel'
                : '')
        if (!model && !vendor) continue
        const rawDriver = typeof rec.DriverVersion === 'string' ? rec.DriverVersion.trim() : ''
        const qwBytes = typeof rec.QwMemorySize === 'number' ? rec.QwMemorySize : null
        const adapterBytes = typeof rec.AdapterRAM === 'number' ? rec.AdapterRAM : null
        const rawBytes = qwBytes && qwBytes > 0 ? qwBytes : adapterBytes
        let vramMb =
          typeof rawBytes === 'number' && Number.isFinite(rawBytes) && rawBytes > 0
            ? Math.round(rawBytes / (1024 * 1024))
            : null
        let driverVersion: string | null = rawDriver || null

        if (vendorMatches('nvidia', vendor, model) && nvidiaGpus.length > 0) {
          const matched =
            nvidiaGpus.find((nv) => nv.model.toLowerCase() === model.toLowerCase()) ??
            nvidiaGpus[Math.min(nvidiaIdx, nvidiaGpus.length - 1)]
          nvidiaIdx += 1
          if (matched) {
            if (matched.vram_mb !== null) vramMb = matched.vram_mb
            if (matched.driver_version) driverVersion = matched.driver_version
          }
        }
        entries.push({ vendor, model, vram_mb: vramMb, driver_version: driverVersion })
      }
    } catch {}
  }
  if (entries.length === 0 && nvidiaGpus.length > 0) {
    return [...nvidiaGpus]
  }
  return entries
}

async function queryWindowsSystemGpus(): Promise<SystemGpuEntry[]> {
  const psScript =
    "$reg = @{}; Get-ItemProperty 'HKLM:\\SYSTEM\\ControlSet001\\Control\\Class\\{4d36e968-e325-11ce-bfc1-08002be10318}\\0*' -ErrorAction SilentlyContinue | ForEach-Object { $n = $_.'DriverDesc'; $q = $_.'HardwareInformation.qwMemorySize'; if ($n -and $q) { $reg[$n.ToString().ToLower()] = [int64]$q } }; Get-CimInstance Win32_VideoController | ForEach-Object { $k = if ($_.Name) { $_.Name.ToString().ToLower() } else { '' }; $qw = if ($k -and $reg.ContainsKey($k)) { $reg[$k] } else { $null }; [pscustomobject]@{ Name = $_.Name; Vendor = $_.AdapterCompatibility; PNPDeviceID = $_.PNPDeviceID; DriverVersion = $_.DriverVersion; AdapterRAM = $_.AdapterRAM; QwMemorySize = $qw } } | ConvertTo-Json -Compress"
  const [wmiStdout, nvidiaGpus] = await Promise.all([
    runPowershellJson(psScript),
    queryNvidiaSmiGpus()
  ])
  return parseWindowsSystemGpus(wmiStdout, nvidiaGpus)
}

export interface LinuxSysfsGpuSlot {
  vramMb: number | null
  driver: string | null
}

async function readLinuxSysfsGpuSlots(
  drmRoot = '/sys/class/drm'
): Promise<Map<string, LinuxSysfsGpuSlot>> {
  const slots = new Map<string, LinuxSysfsGpuSlot>()
  try {
    const entries = await fs.promises.readdir(drmRoot)
    for (const card of entries) {
      if (!/^card\d+$/.test(card)) continue
      const devDir = path.join(drmRoot, card, 'device')
      const uevent = await fs.promises.readFile(path.join(devDir, 'uevent'), 'utf8').catch(() => '')
      const slotMatch = uevent.match(/^PCI_SLOT_NAME=(.+)$/m)
      const driverMatch = uevent.match(/^DRIVER=(.+)$/m)
      const fullSlot = slotMatch?.[1]?.trim().toLowerCase() ?? ''
      const shortSlot = fullSlot.replace(/^0000:/, '')
      const vramRaw = await fs.promises
        .readFile(path.join(devDir, 'mem_info_vram_total'), 'utf8')
        .catch(() => '')
      const vramBytes = Number.parseInt(vramRaw.trim(), 10)
      const vramMb =
        Number.isFinite(vramBytes) && vramBytes > 0 ? Math.round(vramBytes / (1024 * 1024)) : null
      const info: LinuxSysfsGpuSlot = {
        vramMb,
        driver: driverMatch?.[1]?.trim() || null
      }
      if (fullSlot) slots.set(fullSlot, info)
      if (shortSlot) slots.set(shortSlot, info)
    }
  } catch {}
  return slots
}

function parseLspciMemorySizeMb(line: string): number | null {
  if (!/prefetchable/i.test(line) || /\bdisabled\b/i.test(line)) return null
  const match = line.match(/\[size=(\d+(?:\.\d+)?)([KMGTP])\]/i)
  if (!match) return null
  const amount = Number.parseFloat(match[1] ?? '')
  const unit = (match[2] ?? '').toUpperCase()
  if (!Number.isFinite(amount) || amount <= 0) return null
  if (unit === 'K') return Math.round(amount / 1024)
  if (unit === 'M') return Math.round(amount)
  if (unit === 'G') return Math.round(amount * 1024)
  if (unit === 'T') return Math.round(amount * 1024 * 1024)
  return null
}

export function parseLinuxLspciGpus(
  lspciVerbose: string,
  sysfsBySlot: ReadonlyMap<string, LinuxSysfsGpuSlot> = new Map(),
  nvidiaGpus: readonly SystemGpuEntry[] = []
): SystemGpuEntry[] {
  const blocks = lspciVerbose.split(/\n\s*\n/)
  const out: SystemGpuEntry[] = []
  let nvidiaIdx = 0

  for (const block of blocks) {
    const lines = block
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean)
    const header = lines[0]?.trim() ?? ''
    if (!header) continue
    const headerMatch = header.match(
      /^([0-9a-f:.]+)\s+(VGA compatible controller|3D controller|Display controller):\s+(.+)$/i
    )
    if (!headerMatch) continue
    const slot = (headerMatch[1] ?? '').toLowerCase()
    const shortSlot = slot.replace(/^0000:/, '')
    const rawDesc = (headerMatch[3] ?? '').replace(/\s*\(rev [^)]+\)\s*$/i, '').trim()

    let vendor = ''
    let model = rawDesc
    if (vendorMatches('nvidia', rawDesc)) vendor = 'NVIDIA'
    else if (vendorMatches('amd', rawDesc)) vendor = 'AMD'
    else if (vendorMatches('intel', rawDesc)) vendor = 'Intel'

    let maxBarMb: number | null = null
    let kernelDriver: string | null = null
    for (let i = 1; i < lines.length; i++) {
      const line = lines[i]!
      const barMb = parseLspciMemorySizeMb(line)
      if (barMb !== null && (maxBarMb === null || barMb > maxBarMb)) {
        maxBarMb = barMb
      }
      const drvMatch = line.match(/Kernel driver in use:\s*(\S+)/i)
      if (drvMatch?.[1]) kernelDriver = drvMatch[1].trim()
    }

    const isNvidia = vendor === 'NVIDIA'
    const sysfs = sysfsBySlot.get(slot) ?? sysfsBySlot.get(shortSlot)
    let vramMb: number | null =
      sysfs?.vramMb && sysfs.vramMb > 0
        ? sysfs.vramMb
        : normalizeLinuxDiscreteVramMb(maxBarMb, isNvidia)
    let driverVersion: string | null = kernelDriver ?? sysfs?.driver ?? null

    if (isNvidia && nvidiaGpus.length > 0) {
      const matched =
        nvidiaGpus.find((nv) => model.toLowerCase().includes(nv.model.toLowerCase())) ??
        nvidiaGpus[Math.min(nvidiaIdx, nvidiaGpus.length - 1)]
      nvidiaIdx += 1
      if (matched) {
        model = matched.model || model
        if (matched.vram_mb !== null) vramMb = matched.vram_mb
        if (matched.driver_version) driverVersion = matched.driver_version
      }
    }

    out.push({
      vendor,
      model,
      vram_mb: vramMb,
      driver_version: driverVersion
    })
  }

  if (out.length === 0 && nvidiaGpus.length > 0) {
    return [...nvidiaGpus]
  }
  return out
}

async function queryLinuxSystemGpus(): Promise<SystemGpuEntry[]> {
  const [lspciOut, sysfsSlots, nvidiaGpus] = await Promise.all([
    tryExecFile('lspci', ['-v']),
    readLinuxSysfsGpuSlots(),
    queryNvidiaSmiGpus()
  ])
  return parseLinuxLspciGpus(lspciOut ?? '', sysfsSlots, nvidiaGpus)
}

export function parseMacSystemProfilerGpus(stdout: string): SystemGpuEntry[] {
  try {
    const parsed = JSON.parse(stdout) as { SPDisplaysDataType?: unknown[] }
    const items = Array.isArray(parsed?.SPDisplaysDataType) ? parsed.SPDisplaysDataType : []
    const out: SystemGpuEntry[] = []
    for (const item of items) {
      if (!item || typeof item !== 'object') continue
      const rec = item as Record<string, unknown>
      const model = typeof rec.sppci_model === 'string' ? rec.sppci_model.trim() : ''
      const rawVendor =
        typeof rec.spdisplays_vendor === 'string' ? rec.spdisplays_vendor.trim() : ''
      const vendor =
        rawVendor.replace(/^sppci_vendor_/i, '') || (model.includes('Apple') ? 'Apple' : '')
      const rawVram =
        typeof rec.spdisplays_vram === 'string'
          ? rec.spdisplays_vram
          : typeof rec._spdisplays_vram === 'string'
            ? rec._spdisplays_vram
            : ''
      const vramMatch = rawVram.match(/(\d+(?:\.\d+)?)\s*(GB|MB)/i)
      let vramMb: number | null = null
      if (vramMatch) {
        const val = Number.parseFloat(vramMatch[1] ?? '')
        if (Number.isFinite(val) && val > 0) {
          vramMb = vramMatch[2]!.toUpperCase() === 'GB' ? Math.round(val * 1024) : Math.round(val)
        }
      }
      if (model || vendor) {
        out.push({ vendor, model, vram_mb: vramMb, driver_version: null })
      }
    }
    return out
  } catch {
    return []
  }
}

async function queryMacSystemGpus(): Promise<SystemGpuEntry[]> {
  const stdout = await tryExecFile('system_profiler', ['SPDisplaysDataType', '-json'])
  return stdout ? parseMacSystemProfilerGpus(stdout) : []
}

export async function querySystemGpus(): Promise<SystemGpuEntry[]> {
  if (process.platform === 'win32') return queryWindowsSystemGpus()
  if (process.platform === 'linux') return queryLinuxSystemGpus()
  if (process.platform === 'darwin') return queryMacSystemGpus()
  return []
}

export { detectGPU, detectGPUCached, checkNvidiaDriver, checkAmdDriver, validateHardware }
