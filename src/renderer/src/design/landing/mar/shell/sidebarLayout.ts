import { computed, reactive } from 'vue'
import { can } from '../../milestones'

export type SidebarLayout = 'flat' | 'library'

export const SIDEBAR_LAYOUTS: { value: SidebarLayout; label: string }[] = [
  { value: 'flat', label: 'Flat' },
  { value: 'library', label: 'Explore + Library' }
]

export const sidebarLayout = reactive<{ id: SidebarLayout }>({ id: 'flat' })

export const libraryNav = computed(() => can.value.onboarding && sidebarLayout.id === 'library')
