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
import { getTorchVersion } from './envPaths'
import {
  indexStacksForVariant,
  nvidiaDriverMismatch,
  refreshComputeCaps,
  refreshNvidiaDriver,
  refreshRemoteIndexStacks,
  torchSeriesInfo
} from './torchIndexManifest'
import { entryPythonCompatible } from './torchStackCatalog'
import type { TorchStackEntry } from './torchStackCatalog'
import { torchLocalTag } from './torchStackTypes'
import type { TorchStackSource } from './torchStackTypes'

const LEGACY_GPU_NAMES: Partial<Record<string, RegExp>> = {
  amd: /\bRX ?(4[6-9]0|5[4-9]0|640)\b|\bVega\b|\bR[4-9] (M?\d{3}X?|Graphics)\b|\bHD \d{4}\b/i,
  intel: /\bHD Graphics\b|\bUHD Graphics P?6\d\d\b|\bIris\(R\) (Plus|Pro|Graphics)\b/i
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
  if (process.platform !== 'win32') return null
  const gpu = await detectGPUCached()
  if (gpu?.id === 'nvidia') {
    const minimum = oldestSupportedNvidiaDriver()
    const check = minimum ? await checkNvidiaDriver(minimum) : null
    return check && !check.supported
      ? {
          kind: 'old-nvidia-driver',
          driverVersion: check.driverVersion,
          minimumVersion: check.minimumVersion
        }
      : null
  }
  if (gpu?.id !== 'amd' && gpu?.id !== 'intel') return null
  const model = onlyLegacyGpuOf(await listWindowsVideoControllers(), gpu.id)
  return model ? { kind: 'legacy-gpu', model } : null
}

let cachedFallback: Promise<GpuFallback | null> | null = null

export function detectGpuFallbackCached(): Promise<GpuFallback | null> {
  cachedFallback ??= detectGpuFallback().catch(() => null)
  return cachedFallback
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
  await refreshNvidiaDriver()
  if (!nvidiaDriverMismatch(torchSeriesInfo(torchLocalTag(getTorchVersion(installation))))) {
    return null
  }
  await Promise.all([refreshComputeCaps(), refreshRemoteIndexStacks()])
  return (
    indexStacksForVariant(String(installation.variant)).find(
      (entry) =>
        !entry.capWarning &&
        entryPythonCompatible(installation, entry) &&
        !nvidiaDriverMismatch(torchSeriesInfo(seriesOf(entry.source) ?? ''))
    ) ?? null
  )
}
