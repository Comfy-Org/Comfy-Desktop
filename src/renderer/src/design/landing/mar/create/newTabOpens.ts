import { computed, reactive } from 'vue'
import { can } from '../../milestones'
import { homeHidesPersonal } from '../home/homeUser'

export type NewTabOpens = 'byUser' | 'create' | 'templates'

export const NEW_TAB_OPENS: { value: NewTabOpens; label: string }[] = [
  { value: 'byUser', label: 'By user: templates first, then Create' },
  { value: 'create', label: 'Create: search, recents, blank canvas' },
  { value: 'templates', label: 'Workflow templates dialog' }
]

export const newTabOpens = reactive<{ id: NewTabOpens }>({ id: 'byUser' })

export const newTabShowsTemplates = computed(
  () =>
    can.value.library &&
    (newTabOpens.id === 'templates' || (newTabOpens.id === 'byUser' && homeHidesPersonal.value))
)
