import { computed, reactive } from 'vue'
import { can } from '../../milestones'

export type HomeUser = 'new' | 'returning'

export const HOME_USERS: { value: HomeUser; label: string }[] = [
  { value: 'new', label: 'New' },
  { value: 'returning', label: 'Returning' }
]

export const homeUser = reactive<{ id: HomeUser }>({ id: 'new' })

export const homeHidesPersonal = computed(() => can.value.library && homeUser.id === 'new')
