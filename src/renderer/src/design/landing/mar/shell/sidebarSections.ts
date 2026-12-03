import { computed, reactive } from 'vue'

export type SidebarSections = 'yourWork' | 'library' | 'templates'

export const SIDEBAR_SECTIONS: { value: SidebarSections; label: string }[] = [
  { value: 'yourWork', label: 'My work' },
  { value: 'library', label: 'Library' },
  { value: 'templates', label: 'Templates on top' }
]

export const sidebarSections = reactive<{ id: SidebarSections }>({ id: 'yourWork' })

export const yourWorkSidebar = computed(() => sidebarSections.id === 'yourWork')
export const templatesOnTop = computed(() => sidebarSections.id === 'templates')
export const myLabels = computed(() => sidebarSections.id === 'library')
export const buildsInFoot = computed(() => sidebarSections.id === 'templates')
export const sideFoot = computed(() => sidebarSections.id === 'templates')
export const catalogName = computed(() => (templatesOnTop.value ? 'Templates' : 'Workflows'))
