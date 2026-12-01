import { reactive, watch } from 'vue'

export type ComposerSearch = 'simple' | 'smart' | 'router'

const KEY = 'comfy.design.mar.composerSearch'

export const COMPOSER_SEARCHES: { value: ComposerSearch; label: string }[] = [
  { value: 'simple', label: 'Simple' },
  { value: 'smart', label: 'Smart' },
  { value: 'router', label: 'Smart (router)' }
]

export const composerSearch = reactive<{ id: ComposerSearch }>({
  id: (() => {
    try {
      const stored = localStorage.getItem(KEY)
      return stored === 'simple' || stored === 'router' ? stored : 'smart'
    } catch {
      return 'smart'
    }
  })()
})

watch(
  () => composerSearch.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)

export const routerSearch = (): boolean => composerSearch.id === 'router'
