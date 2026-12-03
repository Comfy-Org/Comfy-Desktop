import { computed, reactive } from 'vue'
import { can } from '../../milestones'

export type DetailPanel = 'improved' | 'current'

export const DETAIL_PANELS: { value: DetailPanel; label: string }[] = [
  { value: 'improved', label: 'Improved' },
  { value: 'current', label: 'Current' }
]

export const detailPanel = reactive<{ id: DetailPanel }>({ id: 'improved' })

export const detailImproved = computed(() => can.value.library && detailPanel.id === 'improved')
