import { reactive, watch } from 'vue'
import { futureOnly } from './futureOnly'

export type AgentEntry = 'current' | 'canvas' | 'fallback'

const KEY = 'comfy.design.mar.agentEntry'

export const AGENT_ENTRIES: { value: AgentEntry; label: string }[] = [
  { value: 'current', label: 'In results' },
  { value: 'canvas', label: 'Canvas button' },
  { value: 'fallback', label: 'Link' }
]

function storedEntry(): AgentEntry {
  try {
    const stored = localStorage.getItem(KEY)
    return AGENT_ENTRIES.some((e) => e.value === stored) ? (stored as AgentEntry) : 'current'
  } catch {
    return 'current'
  }
}

const chosen = reactive<{ id: AgentEntry }>({ id: storedEntry() })

export const agentInResults = (): boolean => agentEntry.id === 'current'

export const agentEntry = futureOnly(chosen, 'current')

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
