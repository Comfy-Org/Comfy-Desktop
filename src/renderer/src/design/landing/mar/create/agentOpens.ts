import { reactive, watch } from 'vue'
import { futureOnly } from './futureOnly'

export type AgentOpens = 'create' | 'comfy'

const KEY = 'comfy.design.mar.agentOpens'

export const AGENT_OPENS: { value: AgentOpens; label: string }[] = [
  { value: 'create', label: 'In Create' },
  { value: 'comfy', label: 'In ComfyUI' }
]

const chosen = reactive<{ id: AgentOpens }>({
  id: (() => {
    try {
      return localStorage.getItem(KEY) === 'comfy' ? 'comfy' : 'create'
    } catch {
      return 'create'
    }
  })()
})

export const agentOpens = futureOnly(chosen, 'create')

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
