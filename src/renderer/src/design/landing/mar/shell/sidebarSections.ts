import { computed, reactive } from 'vue'

export type SidebarSections = 'yourWork' | 'library'

export const SIDEBAR_SECTIONS: { value: SidebarSections; label: string }[] = [
  { value: 'yourWork', label: 'Your work' },
  { value: 'library', label: 'Library' }
]

export const sidebarSections = reactive<{ id: SidebarSections }>({ id: 'yourWork' })

export const yourWorkSidebar = computed(() => sidebarSections.id === 'yourWork')
