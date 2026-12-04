import { computed, reactive, watch } from 'vue'
import type { ProtoInstance } from '../../mock'
import { activeInstance } from '../../useProto'
import { START_TICK_MS, beginStart, cancelRun, nowOf, runs } from '../build/homeRun'
import { startFailures } from '../build/comfyStart'
import { agentStart } from '../create/looks/v07Agent'
import { startWithAgentAsk } from '../create/createScreen'
import { homeAgent, startHomeAgent } from './homeAgent'

/**
 * A prompt sent from Home on the Homepage Agent milestone (DES-1328).
 * Ask the agent opens › M1: ComfyUI opens on the picked build with the
 * prompt handed to its agent. A local build that isn't running starts
 * first, and Home says so (Alex 12-04: the agent needs a running build, so
 * the message waits on Home until ComfyUI is up). M2 starts our chat.
 */
export const homeStart = reactive({
  build: null as ProtoInstance | null,
  prompt: ''
})

/** Seconds left on the start, from Mar's start progress. */
export const homeStartLeft = computed(() => {
  const run = homeStart.build ? runs.get(homeStart.build.id) : undefined
  return Math.max(1, Math.ceil(((100 - (run?.percent ?? 0)) * START_TICK_MS) / 1000))
})

const needsStart = (i: ProtoInstance): boolean => i.kind === 'local' && nowOf(i) !== 'running'

function openInComfy(prompt: string): void {
  startWithAgentAsk(agentStart(prompt))
}

export function askFromHome(prompt: string): void {
  if (!homeAgent.m4Handoff) return startHomeAgent(prompt)
  const build = activeInstance.value
  if (!needsStart(build)) return openInComfy(prompt)
  Object.assign(homeStart, { build, prompt })
  beginStart(build)
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

export function cancelHomeStart(): void {
  if (homeStart.build) cancelRun(homeStart.build)
  Object.assign(homeStart, { build: null, prompt: '' })
}

watch(
  () => {
    const b = homeStart.build
    return b ? { now: nowOf(b), failed: startFailures.has(b.id) } : null
  },
  (s) => {
    if (!s || (s.now !== 'running' && !s.failed)) return
    const prompt = homeStart.prompt
    Object.assign(homeStart, { build: null, prompt: '' })
    openInComfy(prompt)
  }
)
