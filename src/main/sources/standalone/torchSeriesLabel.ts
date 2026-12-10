import { t } from '../../lib/i18n'
import { torchLocalTag } from './torchStackTypes'

export function torchSeriesBase(torch: string | null | undefined): { id: string; label: string } {
  const tag = torchLocalTag(torch)
  const cu = /^cu(\d{2,})$/.exec(tag)?.[1]
  if (cu) return { id: tag, label: `CUDA ${cu.slice(0, -1)}.${cu.slice(-1)} (${tag})` }
  const rocm = /^rocm([\d.]+)$/.exec(tag)?.[1]
  if (rocm) return { id: tag, label: `ROCm ${rocm}` }
  if (tag === 'xpu') return { id: 'xpu', label: 'Intel XPU' }
  if (tag === 'cpu') return { id: 'cpu', label: 'CPU' }
  if (tag === '') return { id: 'default', label: t('standalone.pytorchSeriesDefault') }
  return { id: tag, label: tag }
}
