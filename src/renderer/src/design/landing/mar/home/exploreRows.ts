import { computed, reactive, ref } from 'vue'
import { can } from '../../milestones'
import { homeArcMix } from '../userStates/homeArcMix'

export type ExploreRows = 'switch' | 'rows'

export const EXPLORE_ROWS: { value: ExploreRows; label: string }[] = [
  { value: 'switch', label: 'One row, Workflows | Apps switch' },
  { value: 'rows', label: 'Two rows, Workflows then Apps' }
]

export const exploreRows = reactive<{ id: ExploreRows }>({ id: 'switch' })

export type ExploreSide = 'templates' | 'apps'

export const exploreSplit = computed(
  () => exploreRows.id === 'rows' && can.value.onboarding && homeArcMix.id === 'tabs'
)

export const exploreSide = ref<ExploreSide>('templates')

export const EXPLORE_SIDE_TITLES: Record<ExploreSide, string> = {
  templates: 'Templates',
  apps: 'App gallery'
}
