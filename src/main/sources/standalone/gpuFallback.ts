import {
  checkNvidiaDriver,
  compareVersions,
  detectGPUCached,
  listWindowsVideoControllers,
  vendorOfPnpId
} from '../../lib/gpu'
import type { VideoController } from '../../lib/gpu'
import { t } from '../../lib/i18n'
import type { InstallationRecord } from '../../installations'
import type {
  GpuFallback,
  HardwareValidation,
  NvidiaDriverCheck
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { getTorchVersion, variantAccel, variantMatchesHost } from './envPaths'
import type { TorchSeriesInfo } from './torchIndexManifest'
import {
  allGpusBelowCudaMinimum,
  indexStacksForVariant,
  nvidiaDriverMismatch,
  refreshComputeCaps,
  refreshNvidiaDriver,
  refreshRemoteIndexStacks,
  torchSeriesInfo,
  torchFitsDetectedGpu
} from './torchIndexManifest'
import { entryPythonCompatible } from './torchStackCatalog'
import type { TorchStackEntry } from './torchStackCatalog'
import { isDevVersion, publicVersion, torchLocalTag } from './torchStackTypes'

const LEGACY_GPU_NAMES: Partial<Record<string, RegExp>> = {
  amd: /\bRX ?(4[6-9]0|5[4-9]0|640)X?\b|\bRadeon 5[2-4]0X?\b|\bVega\b|\bR[4-9] (M?\d{3}X?|Graphics)\b|\bHD \d{4}[A-Z]?\b/i,
  intel: /\bHD Graphics\b|\bUHD Graphics P?6\d\d\b|\bIris\(R\) (Plus|Pro|Graphics)\b/i
}

const AMD_VEGA_IGPU_DEVICE = /dev_(15dd|15d8|1636|1638|164c|15e7)/i

export function isLegacyGpu(controller: VideoController): boolean {
  const vendor = vendorOfPnpId(controller.pnpDeviceId)
  if (vendor === 'amd' && AMD_VEGA_IGPU_DEVICE.test(controller.pnpDeviceId)) return true
  return !!vendor && !!LEGACY_GPU_NAMES[vendor]?.test(controller.name)
}

export function onlyLegacyGpuOf(controllers: VideoController[], vendor: string): string | null {
  const ofVendor = controllers.filter((c) => vendorOfPnpId(c.pnpDeviceId) === vendor)
  return ofVendor.length > 0 && ofVendor.every(isLegacyGpu) ? ofVendor[0]!.name : null
}

function seriesOf(torch: string): TorchSeriesInfo | null {
  return torchSeriesInfo(torchLocalTag(torch))
}

function minimumDriverOf(series: TorchSeriesInfo | null): string | undefined {
  return series?.minDriver?.[process.platform as 'win32' | 'linux' | 'darwin']
}

export function oldestSupportedNvidiaDriver(): string | null {
  const drivers = indexStacksForVariant('nvidia').flatMap((entry) => {
    const minimum = minimumDriverOf(seriesOf(entry.packages.torch))
    return minimum && !isDevVersion(entry.packages.torch) ? [minimum] : []
  })
  return drivers.sort(compareVersions)[0] ?? null
}

export function checkNvidiaDriverForInstall(): Promise<NvidiaDriverCheck | null> {
  return checkNvidiaDriver(oldestSupportedNvidiaDriver() ?? undefined)
}

async function nvidiaGpuName(): Promise<string | undefined> {
  const controllers = await listWindowsVideoControllers()
  return controllers.find((c) => vendorOfPnpId(c.pnpDeviceId) === 'nvidia' && c.name)?.name
}

async function noTorchRunsOnNvidiaGpu(): Promise<boolean> {
  await refreshComputeCaps()
  const stacks = indexStacksForVariant('nvidia').filter(
    (entry) => !isDevVersion(entry.packages.torch)
  )
  return stacks.length > 0 && stacks.every((entry) => !!entry.capWarning)
}

async function nvidiaDriverFallback(): Promise<GpuFallback | null> {
  const check = await checkNvidiaDriverForInstall()
  if (!check || check.supported) return null
  const gpuName = await nvidiaGpuName()
  if (await noTorchRunsOnNvidiaGpu()) {
    return { kind: 'legacy-gpu', model: gpuName ?? 'NVIDIA' }
  }
  return {
    kind: 'old-nvidia-driver',
    driverVersion: check.driverVersion,
    minimumVersion: check.minimumVersion,
    ...(gpuName ? { gpuName } : {})
  }
}

export async function detectGpuFallback(): Promise<GpuFallback | null> {
  if (process.platform !== 'win32') return null
  const gpu = await detectGPUCached()
  if (gpu?.id === 'nvidia') return nvidiaDriverFallback()
  if (gpu?.id !== 'amd' && gpu?.id !== 'intel') return null
  const model = onlyLegacyGpuOf(await listWindowsVideoControllers(), gpu.id)
  return model === null ? null : { kind: 'legacy-gpu', model: model || gpu.label }
}

function gpuFallbackWarning(fallback: GpuFallback | null): string | undefined {
  if (!fallback) return undefined
  return fallback.kind === 'old-nvidia-driver'
    ? t('newInstall.oldNvidiaDriverCpu', {
        driverVersion: fallback.driverVersion,
        minimumVersion: fallback.minimumVersion
      })
    : t('newInstall.legacyGpuCpu', { model: fallback.model })
}

export async function withGpuFallbackWarning(
  result: HardwareValidation
): Promise<HardwareValidation> {
  const fallback = await detectGpuFallback()
  return {
    warning: gpuFallbackWarning(fallback),
    ...(fallback && !result.warning ? { gpuFallback: fallback } : {}),
    ...result
  }
}

type DriverMismatch = NonNullable<ReturnType<typeof nvidiaDriverMismatch>>
type NvidiaTorchSwitch =
  | { mismatch: DriverMismatch | null; entry: TorchStackEntry }
  | { mismatch: DriverMismatch; entry: undefined }

function isNewNvidiaInstall(installation: InstallationRecord, variant: string): boolean {
  return (
    installation.status === 'installing' &&
    !installation.installedOnce &&
    installation.comfyVersion == null &&
    !installation.pendingSnapshotRestore &&
    !installation.adopted &&
    process.arch === 'x64' &&
    (process.platform === 'win32' || process.platform === 'linux') &&
    variantMatchesHost(variant) &&
    variantAccel(variant) === 'nvidia'
  )
}

export async function torchStackForNvidiaHardware(
  installation: InstallationRecord,
  signal?: AbortSignal
): Promise<NvidiaTorchSwitch | null> {
  const installed = getTorchVersion(installation)
  const installedSeries = installed ? seriesOf(installed) : null
  if (!installed || !minimumDriverOf(installedSeries)) return null
  await refreshNvidiaDriver()
  const mismatch = nvidiaDriverMismatch(installedSeries)
  const variant = String(installation.variant)
  if (mismatch) {
    await Promise.all([refreshComputeCaps(), refreshRemoteIndexStacks()])
  } else {
    if (
      !isNewNvidiaInstall(installation, variant) ||
      isDevVersion(installed) ||
      !(await allGpusBelowCudaMinimum(torchLocalTag(installed), signal))
    )
      return null
    const activeSeries = seriesOf(installed)
    if (!minimumDriverOf(activeSeries) || nvidiaDriverMismatch(activeSeries)) return null
  }
  const runnable = indexStacksForVariant(variant).filter((entry) => {
    const series = seriesOf(entry.packages.torch)
    return (
      !entry.capWarning &&
      (mismatch || torchFitsDetectedGpu(entry.packages.torch)) &&
      !isDevVersion(entry.packages.torch) &&
      entryPythonCompatible(installation, entry) &&
      !!minimumDriverOf(series) &&
      !nvidiaDriverMismatch(series)
    )
  })
  const entry =
    runnable.find((e) => publicVersion(e.packages.torch) === publicVersion(installed)) ??
    runnable[0]
  if (entry) return { mismatch, entry }
  return mismatch ? { mismatch, entry } : null
}
