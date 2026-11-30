import { reactive } from 'vue'

export type HomeAgentInput = 'show' | 'hide'

export const HOME_AGENT_INPUTS: { value: HomeAgentInput; label: string }[] = [
  { value: 'show', label: 'Show' },
  { value: 'hide', label: 'Hide' }
]

export const homeAgentInput = reactive<{ id: HomeAgentInput }>({ id: 'show' })
