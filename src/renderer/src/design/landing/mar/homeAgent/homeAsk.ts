import { computed, reactive, watch } from 'vue'
import type { ProtoInstance } from '../../mock'
import { activeInstance, proto, toast } from '../../useProto'
import {
  START_TICK_MS,
  beginStart,
  cancelRun,
  nowOf,
  restartAfterFailure,
  runs
} from '../build/homeRun'
import { startFailures } from '../build/comfyStart'
import { agentStart } from '../create/looks/v07Agent'
import { startWithAgentAsk } from '../create/createScreen'
import { askOpensOf, homeAgent, startHomeAgent, titleFor } from './homeAgent'
import { orchestrate } from './subagents'
import { OUR_HOME_BOX } from './palette'

/**
 * A prompt sent to the agent on the Homepage Agent milestone (DES-1328).
 * The agent needs a running build (Alex 12-04), so a local build that isn't
 * running starts first and the message waits where it was sent, with
 * "Starting …" and Cancel (HomeStartLine). Then Ask the agent opens › M1:
 * ComfyUI on the build with the prompt handed to its agent; M2: our chat.
 */
export const homeStart = reactive({
  build: null as ProtoInstance | null,
  prompt: '',
  /** What waits: a message (quoted) or an action ("Continue in ComfyUI"). */
  kind: 'message' as 'message' | 'action',
  /** Cancel drops only what waits; the build keeps starting (Agent page). */
  keepStart: false
})

/** A build's state for the Agent page's chip (Cloud is always ready). */
export type BuildNow = 'running' | 'starting' | 'stopped' | 'failed'
export function buildNowOf(i: ProtoInstance): BuildNow {
  if (i.kind !== 'local') return 'running'
  if (startFailures.has(i.id)) return 'failed'
  const now = nowOf(i)
  return now === 'running' ? 'running' : now === 'starting' ? 'starting' : 'stopped'
}
/** Seconds left on a build's start. */
export function startLeft(i: ProtoInstance): number {
  const run = runs.get(i.id)
  return Math.max(1, Math.ceil(((100 - (run?.percent ?? 0)) * START_TICK_MS) / 1000))
}
/** A new chat's stopped build starts quietly (Alex 12-04). */
export function startInBackground(i: ProtoInstance): void {
  if (buildNowOf(i) === 'stopped') beginStart(i)
}
export function retryStart(i: ProtoInstance): void {
  restartAfterFailure(i)
}

/** Seconds left on the start, from Mar's start progress. */
export const homeStartLeft = computed(() => {
  const run = homeStart.build ? runs.get(homeStart.build.id) : undefined
  return Math.max(1, Math.ceil(((100 - (run?.percent ?? 0)) * START_TICK_MS) / 1000))
})

const needsStart = (i: ProtoInstance): boolean => i.kind === 'local' && nowOf(i) !== 'running'

function openInComfy(prompt: string): void {
  startWithAgentAsk(agentStart(prompt))
  const tab = proto.tabs.find((t) => t.id === proto.activeTab)
  if (tab?.workflow === 'Untitled workflow') tab.workflow = titleFor(prompt)
}

let pending: (() => void) | null = null

/** Runs `send` now if the build is up; else starts it and waits. */
export function whenBuildReady(
  prompt: string,
  send: () => void,
  opts: { build?: ProtoInstance; kind?: 'message' | 'action'; keepStart?: boolean } = {}
): void {
  const build = opts.build ?? activeInstance.value
  if (!needsStart(build)) return send()
  if (startFailures.has(build.id)) restartAfterFailure(build)
  pending = send
  Object.assign(homeStart, {
    build,
    prompt,
    kind: opts.kind ?? 'message',
    keepStart: opts.keepStart ?? false
  })
  beginStart(build)
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

export function askFromHome(prompt: string): void {
  whenBuildReady(prompt, () => {
    if (homeAgent.m4Handoff) return openInComfy(prompt)
    if (!startsSubagents(prompt)) startHomeAgent(prompt)
  })
}

/** M2/M3: the prompt goes to the orchestrator (subagents.ts). The old
 *  single chat stays for M1's Agent page and the design scripts. */
export function startsSubagents(prompt: string): boolean {
  if (OUR_HOME_BOX || askOpensOf() === 'comfy') return false
  orchestrate(prompt)
  return true
}

function settle(): (() => void) | null {
  const send = pending
  pending = null
  Object.assign(homeStart, { build: null, prompt: '' })
  return send
}

export function cancelHomeStart(): void {
  if (homeStart.build && !homeStart.keepStart) cancelRun(homeStart.build)
  settle()
}

watch(
  () => {
    const b = homeStart.build
    return b ? { now: nowOf(b), failed: startFailures.has(b.id) } : null
  },
  (s) => {
    if (!s || (s.now !== 'running' && !s.failed)) return
    const name = homeStart.build?.name ?? 'the build'
    const send = settle()
    if (s.failed && !homeAgent.m4Handoff)
      return toast(`Couldn't start ${name}. Your message wasn't sent.`)
    send?.()
  }
)
