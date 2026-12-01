import { reactive, watch } from 'vue'
import { futureOnly } from './futureOnly'

export type CreateInput = 'agent' | 'search'

const KEY = 'comfy.design.mar.createInput'

export const CREATE_INPUTS: { value: CreateInput; label: string }[] = [
  { value: 'agent', label: 'Agent' },
  { value: 'search', label: 'Search' }
]

const chosen = reactive<{ id: CreateInput }>({
  id: (() => {
    try {
      return localStorage.getItem(KEY) === 'search' ? 'search' : 'agent'
    } catch {
      return 'agent'
    }
  })()
})

export const createInput = futureOnly(chosen, 'agent')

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
