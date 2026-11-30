import { computed, reactive } from 'vue'
import { can } from '../../milestones'

export type SidebarLayout = 'flat' | 'explore'

export const SIDEBAR_LAYOUTS: { value: SidebarLayout; label: string }[] = [
  { value: 'flat', label: 'Flat' },
  { value: 'explore', label: 'Explore' }
]

const SIDEBAR_LAYOUT_ALIASES: Record<string, SidebarLayout> = { library: 'explore' }

export const SIDEBAR_LAYOUT_PARAMS = [
  ...SIDEBAR_LAYOUTS.map((o) => o.value),
  ...Object.keys(SIDEBAR_LAYOUT_ALIASES)
]

export const sidebarLayout = reactive<{ id: SidebarLayout }>({ id: 'flat' })

export function setSidebarLayout(param: string): void {
  sidebarLayout.id = SIDEBAR_LAYOUT_ALIASES[param] ?? (param as SidebarLayout)
}

export const libraryNav = computed(() => can.value.onboarding && sidebarLayout.id === 'explore')
