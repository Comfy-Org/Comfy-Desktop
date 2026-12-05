import { findExceptionLine } from '@comfyorg/desktop-host-contract/src/shared/errorEvent'
import type { InstallationRecord } from '../../installations'
import { t } from '../../lib/i18n'
import { getTorchVersion } from './envPaths'
import {
  nvidiaDriverMismatch,
  refreshComputeCaps,
  refreshNvidiaDriver,
  seriesMayFitDetectedGpu,
  torchFitsDetectedGpu,
  torchSeriesInfo
} from './torchIndexManifest'
import { getCachedTorchStacks } from './torchStackCatalog'
import { isDevVersion, torchLocalTag } from './torchStackTypes'
import { torchSeriesBase } from './torchSeriesLabel'

const DRIVER_TOO_OLD = /The NVIDIA driver on your system is too old/

export function isNvidiaDriverTooOld(output: string | undefined): boolean {
  return DRIVER_TOO_OLD.test(findExceptionLine(output ?? '') ?? '')
}

function fitsDetectedDriver(seriesId: string): boolean {
  const info = torchSeriesInfo(seriesId)
  const required = info?.minDriver?.[process.platform as 'win32' | 'linux' | 'darwin']
  return !!required && !nvidiaDriverMismatch(info)
}

function cudaNumber(torch: string): number {
  return Number(/^cu(\d+)$/.exec(torchLocalTag(torch))?.[1] ?? 0)
}

function runnableSeriesLabel(
  installation: InstallationRecord,
  installedSeries: string
): string | undefined {
  const runnable = getCachedTorchStacks(installation)
    .filter((stack) => !stack.capWarning)
    .map((stack) => stack.packages.torch)
    .filter((torch) => {
      const series = torchLocalTag(torch)
      return (
        !isDevVersion(torch) &&
        series !== installedSeries &&
        torchFitsDetectedGpu(torch) &&
        fitsDetectedDriver(series)
      )
    })
    .sort((a, b) => cudaNumber(b) - cudaNumber(a))
  return runnable[0] ? torchSeriesBase(runnable[0]).label : undefined
}

export async function nvidiaDriverTooOldHint(
  output: string | undefined,
  installation: InstallationRecord
): Promise<string | null> {
  if (installation.sourceId !== 'standalone' || !isNvidiaDriverTooOld(output)) return null
  await Promise.all([refreshNvidiaDriver(), refreshComputeCaps()])
  const installedSeries = torchLocalTag(getTorchVersion(installation))
  const mismatch = nvidiaDriverMismatch(torchSeriesInfo(installedSeries))
  if (!mismatch) return t('errors.nvidiaDriverTooOld')
  const series = runnableSeriesLabel(installation, installedSeries)
  const update = seriesMayFitDetectedGpu(installedSeries)
  if (update && series) {
    return t('errors.nvidiaDriverTooOldUpdateOrSwitch', { version: mismatch.required, series })
  }
  if (update) return t('errors.nvidiaDriverTooOldUpdate', { version: mismatch.required })
  if (series) return t('errors.nvidiaDriverTooOldSwitch', { series })
  return t('errors.nvidiaDriverTooOld')
}
