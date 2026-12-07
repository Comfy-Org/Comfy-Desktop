import { findExceptionLine } from '@comfyorg/desktop-host-contract/src/shared/errorEvent'
import type {
  NvidiaDriverLaunchHint,
  NvidiaDriverTorchSwitch
} from '@comfyorg/desktop-host-contract/src/types/ipc'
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

function runnableTorchSwitch(
  installation: InstallationRecord,
  installedSeries: string
): NvidiaDriverTorchSwitch | undefined {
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
  const torch = runnable[0]
  if (!torch) return undefined
  const { id, label } = torchSeriesBase(torch)
  return { torch, series: id, label }
}

export async function nvidiaDriverTooOldHint(
  output: string | undefined,
  installation: InstallationRecord
): Promise<NvidiaDriverLaunchHint | null> {
  if (installation.sourceId !== 'standalone' || !isNvidiaDriverTooOld(output)) return null
  await Promise.all([refreshNvidiaDriver(), refreshComputeCaps()])
  const installedSeries = torchLocalTag(getTorchVersion(installation))
  const mismatch = nvidiaDriverMismatch(torchSeriesInfo(installedSeries))
  if (!mismatch) return { message: t('errors.nvidiaDriverTooOld') }
  const torchSwitch = runnableTorchSwitch(installation, installedSeries)
  const version = seriesMayFitDetectedGpu(installedSeries) ? mismatch.required : undefined
  if (version && torchSwitch) {
    return {
      message: t('errors.nvidiaDriverTooOldUpdateOrSwitch', {
        version,
        series: torchSwitch.label
      }),
      minimumDriverVersion: version,
      torchSwitch
    }
  }
  if (version) {
    return {
      message: t('errors.nvidiaDriverTooOldUpdate', { version }),
      minimumDriverVersion: version
    }
  }
  if (torchSwitch) {
    return {
      message: t('errors.nvidiaDriverTooOldSwitch', { series: torchSwitch.label }),
      torchSwitch
    }
  }
  return { message: t('errors.nvidiaDriverTooOld') }
}
