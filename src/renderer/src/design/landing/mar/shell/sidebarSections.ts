import { computed, reactive } from 'vue'
import { can } from '../../milestones'
import {
  CATALOG_NAME,
  LEGACY_CATALOG_NAME,
  MY_ASSETS_NAME,
  MY_BUILDS_NAME,
  MY_WORKFLOWS_NAME,
  OWN_ASSETS_NAME,
  OWN_BUILDS_NAME,
  OWN_WORKFLOWS_NAME
} from './catalogNames'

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

export const catalogName = computed(() =>
  can.value.library || templatesOnTop.value ? CATALOG_NAME : LEGACY_CATALOG_NAME
)
export const catalogNoun = computed(() => catalogName.value.toLowerCase())
const myNames = computed(() => can.value.library && myLabels.value)
export const ownWorkflowsName = computed(() =>
  myNames.value ? MY_WORKFLOWS_NAME : OWN_WORKFLOWS_NAME
)
export const ownAssetsName = computed(() => (myNames.value ? MY_ASSETS_NAME : OWN_ASSETS_NAME))
export const ownBuildsName = computed(() => (myNames.value ? MY_BUILDS_NAME : OWN_BUILDS_NAME))
