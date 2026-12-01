import { computed, reactive } from 'vue'

export type SidebarSections = 'yourWork' | 'library'

export const SIDEBAR_SECTIONS: { value: SidebarSections; label: string }[] = [
  { value: 'library', label: 'Library' },
  { value: 'yourWork', label: 'Your work' }
]

export const sidebarSections = reactive<{ id: SidebarSections }>({ id: 'library' })

export const yourWorkSidebar = computed(() => sidebarSections.id === 'yourWork')
