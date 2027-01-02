import { clipboard, type WebContents } from 'electron'
import { findEntryByHostWindow, findHostWindowByPanelSender } from '../../host/registry'
import { hasSystemModal, openSystemModalAsync } from '../../popups/systemModal'
import { torchSeriesBase } from '../../sources/standalone/torchSeriesLabel'
import type { GpuSetupNotice } from '../../types/sources'
import { getLocale, t } from '../i18n'

function recoverySteps({ torchVersion, diskShortfallBytes }: GpuSetupNotice): string {
  const steps = t('standalone.gpuSetupSteps', {
    backend: torchSeriesBase(torchVersion).label,
    version: torchVersion
  })
  if (!diskShortfallBytes || diskShortfallBytes <= 0) return steps
  const gb = Math.ceil((diskShortfallBytes / 1024 ** 3) * 10) / 10
  const space = t('standalone.gpuSetupSpace', { gb: gb.toLocaleString(getLocale()) })
  return `${space}\n${steps}`
}

export async function showGpuSetupNotice(
  sender: WebContents,
  notice: GpuSetupNotice
): Promise<void> {
  try {
    if (sender.isDestroyed()) return
    const parent = findHostWindowByPanelSender(sender)
    if (!parent || parent.isDestroyed() || hasSystemModal(parent)) return
    const host = findEntryByHostWindow(parent)
    if (!host) return
    const steps = recoverySteps(notice)
    const proceed = t('common.continue')
    const copy = await openSystemModalAsync({
      parent,
      spec: {
        title: t('standalone.gpuSetupTitle'),
        message: `${t('standalone.gpuSetupIncomplete')}\n\n${steps}`,
        confirmLabel: t('standalone.gpuSetupCopy'),
        secondaryLabel: proceed,
        cancelLabel: proceed,
        theme: host.lastTheme
      }
    })
    if (copy && !parent.isDestroyed() && !sender.isDestroyed()) clipboard.writeText(steps)
  } catch (err) {
    console.warn('GPU setup notice failed:', err)
  }
}
