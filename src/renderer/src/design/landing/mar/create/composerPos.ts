import { reactive, watch } from 'vue'
import { futureOnly } from './futureOnly'

export type ComposerPos = 'bottom' | 'center'

const KEY = 'comfy.design.mar.composerPos'

export const COMPOSER_POSITIONS: { value: ComposerPos; label: string }[] = [
  { value: 'bottom', label: 'Bottom' },
  { value: 'center', label: 'Center' }
]

const chosen = reactive<{ id: ComposerPos }>({
  id: (() => {
    try {
      return localStorage.getItem(KEY) === 'center' ? 'center' : 'bottom'
    } catch {
      return 'bottom'
    }
  })()
})

export const composerPos = futureOnly(chosen, 'bottom')

watch(
  () => chosen.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)
