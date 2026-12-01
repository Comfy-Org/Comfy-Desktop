import { reactive, watch } from 'vue'
import { can } from '../../milestones'

export type ExploreRows = 'switch' | 'rows'

export const EXPLORE_ROWS: { value: ExploreRows; label: string }[] = [
  { value: 'switch', label: 'One row, Workflows | Apps switch' },
  { value: 'rows', label: 'Two rows, Workflows then Apps' }
]

export const defaultExploreRows = (): ExploreRows => (can.value.library ? 'rows' : 'switch')

export const exploreRows = reactive<{ id: ExploreRows }>({ id: defaultExploreRows() })

watch(defaultExploreRows, (id) => (exploreRows.id = id))
