import { reactive } from 'vue'

export type TplDetails = 'current' | 'compact' | 'split' | 'checklist' | 'tabs'

export const TPL_DETAILS: { value: TplDetails; label: string }[] = [
  { value: 'checklist', label: 'Checklist' },
  { value: 'current', label: 'Current' },
  { value: 'compact', label: 'Compact' },
  { value: 'split', label: 'Split' },
  { value: 'tabs', label: 'Tabs' }
]

export const LAYERED_DETAILS: TplDetails[] = ['split', 'checklist', 'tabs']

export const tplDetails = reactive<{ id: TplDetails }>({ id: 'checklist' })
