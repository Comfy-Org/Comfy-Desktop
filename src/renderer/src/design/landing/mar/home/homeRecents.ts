import { reactive } from 'vue'

export type HomeRecents = 'show' | 'hide'

export const HOME_RECENTS: { value: HomeRecents; label: string }[] = [
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' }
]

export const homeRecents = reactive<{ id: HomeRecents }>({ id: 'show' })
