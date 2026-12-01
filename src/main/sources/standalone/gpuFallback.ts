import {
  compareVersions,
  detectGPUCached,
  detectNvidiaDriverVersion,
  listWindowsVideoControllers,
  vendorOfPnpId
} from '../../lib/gpu'
import type { VideoController } from '../../lib/gpu'
import { t } from '../../lib/i18n'
import type { InstallationRecord } from '../../installations'
import { getTorchVersion, variantAccel } from './envPaths'
import {
  indexStacksForVariant,
  nvidiaDriverMismatch,
  refreshNvidiaDriver,
  torchSeriesInfo
} from './torchIndexManifest'
import { refreshTorchStackCatalog } from './torchStackCatalog'
import type { TorchStackEntry } from './torchStackCatalog'
import { torchLocalTag } from './torchStackTypes'
import type { TorchStackSource } from './torchStackTypes'

const LEGACY_GPU_NAMES: Partial<Record<string, RegExp>> = {
  amd: /\bRX ?(4[6-9]0|5[5-9]0)\b|\bVega\b|\bR[579] \d{3}\b|\bHD \d{4}\b/i,
  intel: /\bHD Graphics\b|\bUHD Graphics 6\d\d\b|\bIris\(R\) (Plus|Pro)\b/i
}

const AMD_VEGA_IGPU_DEVICE = /dev_(15dd|15d8|1636|1638|164c|15e7)/i

export type GpuFallback =
  | { kind: 'old-nvidia-driver'; driverVersion: string; minimumVersion: string }
  | { kind: 'legacy-gpu'; model: string }

export function isLegacyGpu(controller: VideoController): boolean {
  const vendor = vendorOfPnpId(controller.pnpDeviceId)
  if (vendor === 'amd' && AMD_VEGA_IGPU_DEVICE.test(controller.pnpDeviceId)) return true
  return !!vendor && !!LEGACY_GPU_NAMES[vendor]?.test(controller.name)
}

export function onlyLegacyGpuOf(controllers: VideoController[], vendor: string): string | null {
  const ofVendor = controllers.filter((c) => vendorOfPnpId(c.pnpDeviceId) === vendor)
  return ofVendor.length > 0 && ofVendor.every(isLegacyGpu) ? ofVendor[0]!.name : null
}

function seriesOf(source: TorchStackSource): string | null {
  return 'indexTag' in source ? source.indexTag : null
}

export function oldestSupportedNvidiaDriver(): string | null {
  const platform = process.platform as 'win32' | 'linux' | 'darwin'
  const drivers = indexStacksForVariant('nvidia').flatMap((entry) => {
    const series = seriesOf(entry.source)
    const minimum = series ? torchSeriesInfo(series)?.minDriver?.[platform] : undefined
    return minimum ? [minimum] : []
  })
  return drivers.sort(compareVersions)[0] ?? null
}

export async function detectGpuFallback(): Promise<GpuFallback | null> {
  const gpu = await detectGPUCached()
  if (gpu?.id === 'nvidia') {
    const minimumVersion = oldestSupportedNvidiaDriver()
    const driverVersion = await detectNvidiaDriverVersion()
    if (!minimumVersion || !driverVersion) return null
    return compareVersions(driverVersion, minimumVersion) < 0
      ? { kind: 'old-nvidia-driver', driverVersion, minimumVersion }
      : null
  }
  if (gpu?.id !== 'amd' && gpu?.id !== 'intel') return null
  const model = onlyLegacyGpuOf(await listWindowsVideoControllers(), gpu.id)
  return model ? { kind: 'legacy-gpu', model } : null
}

export function gpuFallbackWarning(fallback: GpuFallback | null): string | undefined {
  if (!fallback) return undefined
  return fallback.kind === 'old-nvidia-driver'
    ? t('newInstall.oldNvidiaDriverCpu', {
        driverVersion: fallback.driverVersion,
        minimumVersion: fallback.minimumVersion
      })
    : t('newInstall.legacyGpuCpu', { model: fallback.model })
}

export async function torchStackForNvidiaDriver(
  installation: InstallationRecord
): Promise<TorchStackEntry | null> {
  if (variantAccel(String(installation.variant ?? '')) !== 'nvidia') return null
  await refreshNvidiaDriver()
  if (!nvidiaDriverMismatch(torchSeriesInfo(torchLocalTag(getTorchVersion(installation))))) {
    return null
  }
  const stacks = await refreshTorchStackCatalog(installation)
  return (
    stacks.find((entry) => {
      const series = seriesOf(entry.source)
      return !!series && !entry.capWarning && !nvidiaDriverMismatch(torchSeriesInfo(series))
    }) ?? null
  )
}
