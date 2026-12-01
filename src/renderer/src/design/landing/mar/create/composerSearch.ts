import { reactive, watch } from 'vue'
import { futureOnly } from './futureOnly'

export type ComposerSearch = 'simple' | 'smart' | 'router'

const KEY = 'comfy.design.mar.composerSearch'

export const COMPOSER_SEARCHES: { value: ComposerSearch; label: string }[] = [
  { value: 'router', label: 'Router' },
  { value: 'smart', label: 'Smart' },
  { value: 'simple', label: 'Simple' }
]

const chosen = reactive<{ id: ComposerSearch }>({
  id: (() => {
    try {
      const stored = localStorage.getItem(KEY)
      return stored === 'simple' || stored === 'smart' ? stored : 'router'
    } catch {
      return 'router'
    }
  })()
})

export const composerSearch = futureOnly(chosen, 'router')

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

export const routerSearch = (): boolean => composerSearch.id === 'router'
