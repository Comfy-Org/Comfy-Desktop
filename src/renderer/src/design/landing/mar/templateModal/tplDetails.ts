import { reactive } from 'vue'

export type TplDetails = 'main' | 'current' | 'compact' | 'split' | 'checklist' | 'tabs'

export const TPL_DETAILS: { value: TplDetails; label: string }[] = [
  { value: 'checklist', label: 'Checklist' },
  { value: 'main', label: 'Main (shipping)' },
  { value: 'current', label: 'Current' },
  { value: 'compact', label: 'Compact' },
  { value: 'split', label: 'Split' },
  { value: 'tabs', label: 'Tabs' }
]

export const DEFAULT_TPL_DETAILS: TplDetails = 'checklist'

export const LAYERED_DETAILS: TplDetails[] = ['split', 'checklist', 'tabs']

export const tplDetails = reactive<{ id: TplDetails }>({ id: DEFAULT_TPL_DETAILS })
