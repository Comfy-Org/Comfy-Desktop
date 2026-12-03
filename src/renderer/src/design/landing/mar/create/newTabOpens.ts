import { computed, reactive } from 'vue'
import { can } from '../../milestones'
import { CATALOG_NAME } from '../shell/catalogNames'
import { homeHidesPersonal } from '../home/homeUser'

export type NewTabOpens = 'byUser' | 'create' | 'templates'

export const NEW_TAB_OPENS: { value: NewTabOpens; label: string }[] = [
  { value: 'create', label: 'Create: search, agent, blank canvas' },
  { value: 'byUser', label: 'By user: templates first, then Create' },
  { value: 'templates', label: `${CATALOG_NAME} dialog` }
]

export const newTabOpens = reactive<{ id: NewTabOpens }>({ id: 'create' })

export const newTabShowsTemplates = computed(
  () =>
    can.value.library &&
    (newTabOpens.id === 'templates' || (newTabOpens.id === 'byUser' && homeHidesPersonal.value))
)
