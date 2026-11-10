import { computed, reactive, watch } from 'vue'
import { can } from '../../milestones'
import { INSTANCES } from '../../mock'
import { asleep } from './asleep'
import { activeInstance, hostActions, proto, toast } from '../../useProto'
import { shownCredits } from '../../account'
import type { ProtoInstance } from '../../mock'
import { firstTime } from '../userStates/userState'

/**
 * DES-1328 Homepage Agent (milestone 12, Alex's prototype on Mar's New UI).
 * One conversation that starts on Home, goes full screen on send, and goes
 * with the workflow into ComfyUI (Path A: it is the agent session of the
 * build in "Runs on"). Scripted, like agent.ts.
 *
 * Rules the flow keeps (PRD decisions 1, 2, 5; figma-designer-2's cut):
 *  - It runs only on the build in "Runs on": building and the test run.
 *    No hidden Cloud test run.
 *  - The agent finishes a first result in full screen, then Open in ComfyUI
 *    hands over the graph.
 *  - Never block typing. Signed out or nothing to run on: the prompt is
 *    kept and one setup card shows in the thread; the agent resumes on its
 *    own once it's sorted.
 */

/** Home · how loud the apps are (Prototype menu › Home apps). */
export type HomeApps = 'cards' | 'chips' | 'collapsed'
export const HOME_APPS: { value: HomeApps; label: string }[] = [
  { value: 'cards', label: 'A · Small cards' },
  { value: 'chips', label: 'B · Starter chips' },
  { value: 'collapsed', label: 'C · Collapsed' }
]

/** Prototype menu › Agent state: what's missing before the agent can run. */
export type AgentBlock = 'ready' | 'signedOut' | 'noBuild'
export const AGENT_BLOCKS: { value: AgentBlock; label: string }[] = [
  { value: 'ready', label: 'Ready' },
  { value: 'signedOut', label: 'Signed out' },
  { value: 'noBuild', label: 'No build' }
]

export interface HomeAgentResult {
  title: string
  thumbId: string
  nodes: number
  model: string
  size: string
}

export interface HomeAgentMessage {
  id: number
  role: 'user' | 'agent'
  text: string
  /** Said before the steps ("On it. …"); `text` comes after them. */
  intro?: string
  steps?: string[]
  shown?: number
  pending?: boolean
  result?: HomeAgentResult
  /** One setup card: sign in, or pick where to run. Done once resolved. */
  setup?: 'signin' | 'pick'
  setupDone?: boolean
}

const KEY = 'comfy.design.homeAgent.apps'
function savedApps(): HomeApps {
  try {
    const v = localStorage.getItem(KEY)
    return HOME_APPS.some((a) => a.value === v) ? (v as HomeApps) : 'chips'
  } catch {
    return 'chips'
  }
}

export const homeAgent = reactive({
  apps: savedApps(),
  messages: [] as HomeAgentMessage[],
  /** The chat's name: in the sidebar, the header, ComfyUI's tab. */
  title: '',
  busy: false,
  /** Runs finished: the cost note shows before the first one only. */
  runs: 0,
  /** The workflow went to ComfyUI: its Agent panel opens on this chat. */
  handoff: false,
  /** No build: where to run was picked in the thread. */
  picked: false
})

watch(
  () => homeAgent.apps,
  (v) => {
    try {
      localStorage.setItem(KEY, v)
    } catch {
      // Storage blocked: the pick lasts for this window only.
    }
  }
)

/** Agent state, read from (and written to) the prototype's shared data, so
 *  the sidebar, Run on and Builds all agree. */
export const agentBlock = computed<AgentBlock>({
  get: () => (!proto.signedIn ? 'signedOut' : proto.fresh ? 'noBuild' : 'ready'),
  set: (v) => {
    proto.signedIn = v !== 'signedOut'
    proto.fresh = v === 'noBuild'
    homeAgent.picked = false
    if (v === 'ready' && proto.activeInstanceId === 'cloud') proto.activeInstanceId = 'local-1'
  }
})

// Video Lab is asleep in this milestone (the wireframes' Builds and Runs
// on agree); leaving the milestone gives it back its mock state.
const SLEEPERS = ['local-video']
const awakeState = new Map<string, ProtoInstance['state']>()
watch(
  () => can.value.homeAgent,
  (on) => {
    for (const id of SLEEPERS) {
      const inst = INSTANCES.find((i) => i.id === id)
      if (!inst) continue
      if (on) {
        if (!awakeState.has(id)) awakeState.set(id, inst.state)
        inst.state = 'stopped'
        asleep.add(id)
      } else {
        if (awakeState.has(id)) inst.state = awakeState.get(id)!
        asleep.delete(id)
      }
    }
  },
  { immediate: true }
)

export const isCloud = (i: ProtoInstance): boolean => i.kind === 'cloud'

/** Nothing picked to run on yet: no local build (Agent state › No build).
 *  A new user goes straight to Comfy Cloud, the fast path (H1), with the
 *  cost note; only someone who's used Comfy before is asked. */
export const needsPick = computed(() => proto.fresh && !homeAgent.picked && !firstTime.value)

/** What a run costs, in one quiet line (placeholder numbers, see notes). */
export function costLine(i: ProtoInstance): string {
  if (!isCloud(i)) return `Runs on ${i.name} · your GPU, no credits`
  const have = shownCredits.value
  return `Runs on Comfy Cloud · about 6 credits per image${have ? ` · you have ${have}` : ''}`
}

let nextId = 1
function say(m: Omit<HomeAgentMessage, 'id'>): HomeAgentMessage {
  homeAgent.messages.push({ id: nextId++, ...m })
  return homeAgent.messages[homeAgent.messages.length - 1]!
}

/** Reveal steps one by one, as Mar's agent does (agent.ts). */
function think(m: HomeAgentMessage, done: () => void): void {
  homeAgent.busy = true
  m.shown = 0
  const tick = (): void => {
    if ((m.shown ?? 0) < (m.steps?.length ?? 0)) {
      m.shown = (m.shown ?? 0) + 1
      setTimeout(tick, 520)
    } else {
      m.pending = false
      homeAgent.busy = false
      done()
    }
  }
  setTimeout(tick, 400)
}

/** A short chat name from the prompt. */
function titleFor(prompt: string): string {
  if (/sneaker|shoe/i.test(prompt) && /marble/i.test(prompt)) return 'Sneaker on marble'
  const words = prompt
    .replace(/[^\p{L}\p{N}\s'-]/gu, '')
    .split(/\s+/)
    .filter(Boolean)
  const t = words.slice(0, 5).join(' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

export function resetHomeAgent(): void {
  homeAgent.messages = []
  homeAgent.title = ''
  homeAgent.busy = false
  homeAgent.handoff = false
}

function goFullScreen(): void {
  proto.mode = 'agent'
  proto.page = 'agent'
  proto.activeTab = 'home'
}

/** Home's composer: the agent takes it from here, full screen. Never
 *  blocked: what's missing becomes a card in the thread. */
export function startHomeAgent(prompt: string): void {
  const t = prompt.trim()
  if (!t) return
  resetHomeAgent()
  homeAgent.title = titleFor(t)
  goFullScreen()
  say({ role: 'user', text: t })
  next()
}

/** What the agent does now: ask for what's missing, or run. */
function next(): void {
  const open = homeAgent.messages.find((m) => m.setup && !m.setupDone)
  if (open) return
  if (!proto.signedIn) {
    say({
      role: 'agent',
      text: "I can make this. Sign in first so I can build and run it. Your prompt is saved, and I'll start as soon as you're back.",
      setup: 'signin'
    })
    return
  }
  if (needsPick.value) {
    say({
      role: 'agent',
      text: "Your prompt is ready. You don't have ComfyUI on this computer yet, so pick where to run it.",
      setup: 'pick'
    })
    return
  }
  run()
}

function run(): void {
  const build = activeInstance.value
  const cloud = isCloud(build)
  const m = say({
    role: 'agent',
    intro: `On it. I'll build a workflow for this and test it on ${build.name}.`,
    text: 'Here is your first result. Open it in ComfyUI to see the workflow behind it and change anything. Or tell me what to change here.',
    steps: [
      'Read your prompt',
      'Searched 214 templates and your workflows',
      'Picked Flux 2 dev with the relight LoRA',
      'Wired 9 nodes',
      `Test run on ${build.name} · 14 s${cloud ? ' · 6 credits' : ''}`,
      'Checked the result'
    ],
    pending: true
  })
  think(m, () => {
    m.result = {
      title: homeAgent.title,
      thumbId: 'template_product_placement',
      nodes: 9,
      model: 'Flux 2 dev',
      size: '1024 × 1024'
    }
    homeAgent.runs++
  })
}

/** A follow-up, in full screen or in ComfyUI's panel: same chat. */
export function replyHomeAgent(text: string): void {
  const t = text.trim()
  if (!t || homeAgent.busy) return
  say({ role: 'user', text: t })
  if (homeAgent.messages.some((m) => m.setup && !m.setupDone)) {
    say({
      role: 'agent',
      text: "Got it, I've added that to the prompt. I'll start once you're set up."
    })
    return
  }
  const build = activeInstance.value
  const m = say({
    role: 'agent',
    text: homeAgent.handoff
      ? 'Done. I changed the Prompt node on the canvas and ran it again.'
      : "Here's the new version. The workflow is updated too.",
    steps: [
      'Changed the prompt',
      `Ran on ${build.name} · 9 s${isCloud(build) ? ' · 6 credits' : ''}`
    ],
    pending: true
  })
  think(m, () => {
    m.result = {
      title: homeAgent.title,
      thumbId: 'image_flux2',
      nodes: 9,
      model: 'Flux 2 dev',
      size: '1024 × 1024'
    }
    homeAgent.runs++
  })
}

/** Setup card › Sign in: the browser hand-off, then straight back. */
export function signInHomeAgent(): void {
  proto.signedIn = true
  toast('Signed in')
  const card = homeAgent.messages.find((m) => m.setup === 'signin' && !m.setupDone)
  if (card) card.setupDone = true
  setTimeout(next, 450)
}

/** Setup card › Run on Comfy Cloud. */
export function pickCloud(): void {
  proto.activeInstanceId = 'cloud'
  homeAgent.picked = true
  const card = homeAgent.messages.find((m) => m.setup === 'pick' && !m.setupDone)
  if (card) card.setupDone = true
  say({ role: 'user', text: 'Run it on Comfy Cloud' })
  setTimeout(next, 300)
}

/** Setup card › Set up this computer: the Builds setup; the chat waits. */
export function setUpLocal(): void {
  toast("Setting up this computer. The agent starts when it's ready.")
  hostActions.newInstance()
}

/** Result card › Open in ComfyUI: the selected build opens on the workflow,
 *  with its Agent panel open on this chat. */
export function openHomeAgentInComfy(): void {
  if (!homeAgent.handoff)
    say({
      role: 'agent',
      text: 'This is the workflow that made your image. To change the look, edit the text in the Prompt node and press Run. Or ask me here.'
    })
  homeAgent.handoff = true
  hostActions.launch(activeInstance.value, homeAgent.title)
}

/** ComfyUI's Agent panel › expand: back to this chat, full screen. */
export function homeAgentFullScreen(): void {
  goFullScreen()
}

export const latestResult = computed(
  () => [...homeAgent.messages].reverse().find((m) => m.result)?.result
)
