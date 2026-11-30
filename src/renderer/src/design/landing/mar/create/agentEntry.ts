import { reactive, watch } from 'vue'

export type AgentEntry = 'current' | 'canvas' | 'fallback'

const KEY = 'comfy.design.mar.agentEntry'

export const AGENT_ENTRIES: { value: AgentEntry; label: string }[] = [
  { value: 'current', label: 'Current' },
  { value: 'canvas', label: 'Canvas' },
  { value: 'fallback', label: 'Fallback' }
]

function storedEntry(): AgentEntry {
  try {
    const stored = localStorage.getItem(KEY)
    return AGENT_ENTRIES.some((e) => e.value === stored) ? (stored as AgentEntry) : 'current'
  } catch {
    return 'current'
  }
}

export const agentEntry = reactive<{ id: AgentEntry }>({ id: storedEntry() })

export const agentInResults = (): boolean => agentEntry.id === 'current'

watch(
  () => agentEntry.id,
  (id) => {
    try {
      localStorage.setItem(KEY, id)
    } catch {
      return
    }
  }
)
