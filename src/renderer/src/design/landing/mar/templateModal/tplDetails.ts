import { reactive } from 'vue'

export type TplDetails = 'main' | 'current' | 'compact' | 'split' | 'checklist' | 'tabs'

export const TPL_DETAILS: { value: TplDetails; label: string }[] = [
  { value: 'main', label: 'Main (shipping)' },
  { value: 'checklist', label: 'Checklist' },
  { value: 'current', label: 'Current' },
  { value: 'compact', label: 'Compact' },
  { value: 'split', label: 'Split' },
  { value: 'tabs', label: 'Tabs' }
]

export const DEFAULT_TPL_DETAILS: TplDetails = 'main'

export const LAYERED_DETAILS: TplDetails[] = ['split', 'checklist', 'tabs']

export const tplDetails = reactive<{ id: TplDetails }>({ id: DEFAULT_TPL_DETAILS })
