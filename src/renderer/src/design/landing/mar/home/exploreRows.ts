import { reactive } from 'vue'

export type ExploreRows = 'switch' | 'rows'

export const EXPLORE_ROWS: { value: ExploreRows; label: string }[] = [
  { value: 'switch', label: 'One row, Workflows | Apps switch' },
  { value: 'rows', label: 'Two rows, Workflows then Apps' }
]

export const exploreRows = reactive<{ id: ExploreRows }>({ id: 'switch' })
