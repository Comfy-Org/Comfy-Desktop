import { getWindowsGpuDriverVersions, vendorMatches } from '../../lib/gpu'
import { t } from '../../lib/i18n'
import { torchSeriesInfo } from './torchIndexManifest'
import { torchLocalTag } from './torchStackTypes'

const DRIVER_TOO_OLD = /The NVIDIA driver on your system is too old/
const TURING_OR_NEWER_NVIDIA = /\bRTX\b|\bGTX 16\d\d\b/i
const NEWEST_TORCH_DRIVER = '580.88'

export function isNvidiaDriverTooOld(output: string | undefined): boolean {
  return DRIVER_TOO_OLD.test(output ?? '')
}

export function driverHintFor(gpuNames: string[], requiredDriver: string | undefined): string {
  const nvidia = gpuNames.filter((name) => vendorMatches('nvidia', name))
  if (nvidia.length > 0 && !nvidia.some((name) => TURING_OR_NEWER_NVIDIA.test(name))) {
    return t('errors.gpuNeedsOlderPytorch')
  }
  return t('errors.nvidiaDriverTooOld', { version: requiredDriver ?? NEWEST_TORCH_DRIVER })
}

export async function nvidiaDriverTooOldHint(
  output: string | undefined,
  torchVersion: string | null
): Promise<string | null> {
  if (!isNvidiaDriverTooOld(output)) return null
  const required =
    torchSeriesInfo(torchLocalTag(torchVersion))?.minDriver?.[
      process.platform as 'win32' | 'linux' | 'darwin'
    ]
  return driverHintFor([...(await getWindowsGpuDriverVersions()).keys()], required)
}
