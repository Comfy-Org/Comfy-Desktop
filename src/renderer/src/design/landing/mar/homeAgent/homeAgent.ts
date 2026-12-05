import { computed, reactive, shallowRef, watch } from 'vue'
import { ArrowRight, ArrowUpRight } from 'lucide-vue-next'
import { onCloud } from '../shell/surface'
import { can } from '../../milestones'
import { INSTANCES, thumb, USER } from '../../mock'
import { assets, type MarAsset } from '../pages/assetsStore'
import { knownFacts } from '../assets/assetFacts'
import treeSrc from './tree.webp'
import { activeInstance, hostActions, instances, proto, requireLogin, toast } from '../../useProto'
import { creditBalance, creditsOut } from '../../account'
import type { ProtoInstance } from '../../mock'
import { firstTime } from '../userStates/userState'
import { chatTitles, numbered } from './names'
import { subCanvas, subagents } from './subagents'
import { LIB, flow, resetFlow, startFrom, type Field, type HomeAppDraft } from '../../appFlow'
import { createCanvas, createNode, type Link } from '../graph/canvasData'
import { mock } from '../assets/mock'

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
export type HomeApps = 'cards' | 'chips' | 'collapsed' | 'carousel'

/**
 * Prototype menu › Hand-off route (`_notes/homepage-agent.md`). Under Jo's
 * goal every route ends with the agent running in ComfyUI's Agent panel;
 * they differ in when Home lets go.
 *  - send:   ComfyUI opens on send; the panel holds the prompt and runs it.
 *  - result: full screen until the result; Open in ComfyUI hands over.
 *  - auto:   full screen while it builds; once wired, it moves itself.
 *  - split:  full screen with the graph growing beside it; Expand (or the
 *            run) zooms the graph into ComfyUI.
 */
export type HandoffRoute = 'send' | 'result' | 'promote' | 'auto' | 'split'

/** Route D › Expand (Alex 11-10): Manual keeps the split after wiring and
 *  runs there, Open in ComfyUI being the only way in; Auto zooms into
 *  ComfyUI once wired and runs in the panel. */
export type SplitExpand = 'manual' | 'auto'
export const HANDOFF_ROUTES: { value: HandoffRoute; label: string }[] = [
  // Alex 11-10: no graph beside the chat; ComfyUI promoted instead.
  { value: 'promote', label: 'Workflow in ComfyUI only' },
  // Route A (hand off on send) removed from the menu, Alex 11-11; a saved
  // 'send' falls back to B (saved() only takes listed routes).
  { value: 'result', label: 'Workflow beside chat, on click' },
  // Route C (auto hand-off) removed from the menu, Alex 11-11.
  { value: 'split', label: 'Workflow builds beside chat' }
]

/** Playground › Ask the agent opens: where the Home box's "Ask the agent"
 *  takes you. M1: ComfyUI, the prompt handed to its agent (Mar's M4). M2:
 *  our full-screen agent, on the Hand-off route below. */
export const ASK_OPENS = [
  { value: 'comfy', label: 'M1 · In ComfyUI' },
  { value: 'agent', label: 'M2 · Orchestrator' },
  { value: 'beside', label: 'M3 · M2 plus canvas' }
]

/** Ask the agent opens (Alex 12-04): M1 ComfyUI's own agent; M2 the
 *  Desktop chat as orchestrator, its workflow chats nested and synced with
 *  ComfyUI; M3 the same plus the canvas beside the chat. */
export function askOpensOf(): 'comfy' | 'agent' | 'beside' {
  if (homeAgent.m4Handoff) return 'comfy'
  return homeAgent.canvas ? 'beside' : 'agent'
}
export function setAskOpens(v: string): void {
  homeAgent.m4Handoff = v === 'comfy'
  homeAgent.canvas = v === 'beside'
}

/** Prototype menu › Agent state: what's missing before the agent can run. */
export type AgentBlock = 'ready' | 'signedOut' | 'noBuild' | 'noCredits'
export const AGENT_BLOCKS: { value: AgentBlock; label: string }[] = [
  { value: 'ready', label: 'Ready' },
  { value: 'signedOut', label: 'Signed out' },
  { value: 'noBuild', label: 'No build' },
  // The palette exploration (P3): what the router does at zero credits.
  { value: 'noCredits', label: 'Out of credits' }
]

/** A result is an asset (Alex 11-10): the picture, its variants from
 *  Regenerate (same workflow, new seed), and where it was made. */
/** Something the message points at (Alex 11-12, @ references and
 *  attachments): a workflow or app (this chat's, or the library's), an
 *  asset, a canvas node (ComfyUI's panel), or a file from the computer. */
export interface AgentRef {
  kind: 'workflow' | 'app' | 'asset' | 'node' | 'file'
  key: string
  label: string
  /** A picture: an asset's or file's thumbnail. */
  image?: string
  /** This chat's workflow entry, when it's one. */
  wf?: number
}

export interface HomeAgentResult {
  /** The chat workflow that made it (its graph). */
  wf?: number
  title: string
  /** Demo (Alex 11-10): "build …" prompts get a workflow card, anything
   *  else ("create …") an asset card. */
  kind: 'asset' | 'workflow'
  /** Pictures (their srcs), oldest first; Regenerate adds one. Empty
   *  while the first one generates. */
  variants: string[]
  /** Generating (or testing a workflow): how far, in %; null when done.
   *  The card shows MarItem's own "Generating · NN%" chip. */
  progress: number | null
  /** The prompt that made it, for the viewer's Generation details. */
  prompt: string
  /** Its real size, when known. */
  size?: [number, number]
  /** What it ran on (an @ or attached picture): "On Lighthouse at dusk". */
  on?: string
  /** The one shown large. */
  pick: number
  /** Variants saved to Assets (their indexes). */
  saved: number[]
  /** The build it ran on, by name and id. */
  madeOn: string
  envId: string
  cloud: boolean
}

/** One workflow this chat built: a change updates it in place; a
 *  different one (a "build", a new subject, photo vs text) is a new entry. */
export interface ChatWorkflow {
  id: number
  title: string
  kind: 'asset' | 'workflow'
  prompt: string
  subject: 'tree' | 'other'
  /** The picture it works on (a workflow built mid-chat: the chat's). */
  input?: string
  /** Node settings changed in place ("make it 4x": scale → 4×). */
  controls?: Record<string, string>
}

export interface HomeAgentMessage {
  id: number
  role: 'user' | 'agent'
  text: string
  /** Said before the steps ("On it. …"); `text` comes after them. */
  intro?: string
  /** Make an app (Alex 11-12, "Yes, merge them"): Mar's app builder's turns
   *  (appFlow's `flow.messages`) go here, in this chat. */
  app?: boolean
  /** The user's @ references and attachments, as chips. */
  refs?: AgentRef[]
  steps?: string[]
  shown?: number
  pending?: boolean
  result?: HomeAgentResult
  /** One setup card: sign in, pick where to run, or (free agent turns
   *  used up) OK the first paid turn. Done once resolved. */
  setup?: 'signin' | 'pick' | 'paid'
  setupDone?: boolean
  /** The paid-turn card's Cancel: the turn didn't run. */
  cancelled?: boolean
  /** The paid-turn card was shown out of credits: adding credits resumes
   *  the held turn by itself (Alex 11-11: "Yes, auto-resume"). */
  needCredits?: boolean
  /** The paid card shown partway through a turn (the free pot ran out). */
  midTurn?: boolean
  /** Where this turn pauses (the free pot runs out partway). */
  pauseAt?: number
  /** B2: a one-off "You can also change this directly in ComfyUI". */
  nudge?: boolean
}

const ROUTE_KEY = 'comfy.design.homeAgent.route.v2'
export function saved<T extends string>(key: string, options: { value: T }[], fallback: T): T {
  try {
    const v = localStorage.getItem(key)
    return options.some((o) => o.value === v) ? (v as T) : fallback
  } catch {
    return fallback
  }
}
export function store(key: string, v: string): void {
  try {
    localStorage.setItem(key, v)
  } catch {
    // Storage blocked: the pick lasts for this window only.
  }
}

/** Playground › Agent credits popover: a switch. */
export const CREDITS_POPOVER = [
  { value: 'off', label: 'Off' },
  { value: 'on', label: 'On' }
]

export const homeAgent = reactive({
  // Alex 11-11: carousel only; the other layouts stay in code, off the menu.
  apps: 'carousel' as HomeApps,
  route: saved<HandoffRoute>(ROUTE_KEY, HANDOFF_ROUTES, 'promote'),
  /** Playground › Agent credits popover: the prompt bar's ✦ Free chip and
   *  its usage popover. Off by default (Alex 12-03: likely to be removed);
   *  `?homeBox=ours` (our old Home, for the design scripts) has it on. */
  creditsPopover: new URLSearchParams(location.search).get('homeBox') === 'ours',
  /** Ask the agent opens › M1: a Home prompt opens ComfyUI with the prompt
   *  handed to the agent there (Mar's M4). Off (M2): our full-screen agent,
   *  on the `route` above. `?homeBox=ours` starts with it off. */
  m4Handoff: new URLSearchParams(location.search).get('homeBox') !== 'ours',
  /** M3: the orchestrator with the canvas beside its chat. */
  canvas: false,
  // Alex 11-11: Manual only; the Auto path stays in code, off the menu.
  splitExpand: 'manual' as SplitExpand,
  messages: [] as HomeAgentMessage[],
  /** The chat's name: in the sidebar, the header, ComfyUI's tab. */
  title: '',
  /** The first prompt, and what it asks for: a tree (Alex's test prompt,
   *  "Create an image of a tree") has its own pictures and steps. */
  prompt: '',
  subject: 'other' as 'tree' | 'other',
  kind: 'asset' as 'asset' | 'workflow',
  busy: false,
  /** Runs finished: the cost note shows before the first one only. */
  runs: 0,
  /** The workflow went to ComfyUI: its Agent panel opens on this chat. */
  handoff: false,
  /** No build: where to run was picked in the thread. */
  picked: false,
  /** Route A: the build is starting under ComfyUI's tab ("Starting …"). */
  starting: '',
  /** Routes C and D: Home is moving into ComfyUI (a fade, or the graph
   *  preview zooming to fill the window). */
  moving: null as null | 'fade' | 'zoom',
  /** Routes B and D: the graph beside the chat is showing (its ✕ closes
   *  it; Show workflow or the asset card's ⋯ › Open workflow brings it
   *  back). D starts open, B closed. */
  graphOpen: true,
  /** Bumped to pulse the graph when Open workflow finds it already open. */
  graphPulse: 0,
  /** Make an app (Alex 11-12, "Yes, merge them"): the app this chat is
   *  making (Mar's builder, appFlow.ts), from which workflow; one per chat. */
  app: null as null | { wf: number },
  /** The side panel shows the app's preview (not a workflow's graph). */
  showApp: false,
  /** A picture attached to the chat's first prompt: its Reference node. */
  startInput: '',
  /** The build this chat runs on (its first run's). */
  envId: '',
  /** B2's nudges already shown in this chat (each once at most). */
  nudged: [] as ('setting' | 'regen')[],
  /** The workflows built in this chat (Alex 11-11, "In-chat switcher"),
   *  oldest first, and the one shown (side panel, Open in ComfyUI). */
  workflows: [] as ChatWorkflow[],
  wf: 0,
  /** Credits this chat spent from the balance (paid turns, Cloud runs on
   *  paid credits); free use doesn't count (Alex 11-11, "Yes, brief it"). */
  spent: 0
})

watch(
  () => homeAgent.route,
  (v) => {
    store(ROUTE_KEY, v)
    homeAgent.graphOpen = v === 'split'
  },
  { immediate: true }
)

/** Prototype menu › Agent entry (Alex 11-11): where the way into the agent
 *  sits. Mar's milestone 11 top-bar button always; a sidebar row under Home
 *  (default) or after Learn. */

/** Prototype menu › Agent panel (Alex 11-11): ComfyUI's Agent panel as
 *  today's prod lays it out (docked right, default), or Mar's floating box. */
export type AgentPanelLayout = 'prod' | 'mar'
export const AGENT_PANELS: { value: AgentPanelLayout; label: string }[] = [
  { value: 'mar', label: 'Popover' },
  { value: 'prod', label: 'Side panel' }
]
export const agentPanel = reactive({ layout: 'prod' as AgentPanelLayout })

/** Prototype menu › Workflow card (Alex 11-11): a "build" chat's result as
 *  a row (default: Mar's list item, her workflow icon on its tile) or the
 *  card with her WorkflowCover. */
export type WorkflowCardStyle = 'row' | 'card'
export const WORKFLOW_CARDS: { value: WorkflowCardStyle; label: string }[] = [
  { value: 'card', label: 'Card' },
  { value: 'row', label: 'Row' }
]
export const workflowCard = reactive({ style: 'row' as WorkflowCardStyle })

/** ComfyUI's Agent panel is open (shared, so the title bar's ✦ Agent can
 *  toggle it; Alex 11-11: "let's have this button toggle the agent
 *  sidepanel" in a ComfyUI tab). */
export const comfyAgent = reactive({
  /** The ComfyUI tab whose panel is open (one tab's; the reviewer: one
   *  flag for all tabs opened it in every build's tab). */
  tab: ''
})
/** Its panel is open in the tab on screen. */
export const comfyAgentOpen = computed(() => !!comfyAgent.tab && comfyAgent.tab === proto.activeTab)
/** Title bar › ✦ Agent, in a ComfyUI tab: open or close the panel there,
 *  on this tab's chat if it has one, else a new one. */
export function toggleComfyAgent(): void {
  if (comfyAgentOpen.value) {
    comfyAgent.tab = ''
    return
  }
  const tab = proto.tabs.find((t) => t.id === proto.activeTab)
  const ours = homeAgent.handoff && !!tab && isChatWorkflow(tab.workflow)
  if (!ours) newPanelChat()
  comfyAgent.tab = proto.activeTab
}

/** Agent state, read from (and written to) the prototype's shared data, so
 *  the sidebar, Run on and Builds all agree. */
export const agentBlock = computed<AgentBlock>({
  get: () =>
    !proto.signedIn
      ? 'signedOut'
      : creditsOut.value
        ? 'noCredits'
        : proto.fresh && !firstTime.value
          ? 'noBuild'
          : 'ready',
  set: (v) => {
    proto.signedIn = v !== 'signedOut'
    // Out of credits is a zero balance (Add credits lands on 0); back to
    // Ready from it, the starting balance.
    if (v === 'noCredits') creditBalance.value = 0
    else if (creditsOut.value && creditBalance.value === 0)
      creditBalance.value = Number(USER.credits.replace(/,/g, ''))
    creditsOut.value = v === 'noCredits'
    homeAgent.picked = false
    // Zero credits is a Cloud story: run there.
    if (v === 'noCredits') {
      proto.activeInstanceId = 'cloud'
      return
    }
    // A new user has no local build whatever this says (User › New owns
    // that); only a returning user gains or loses theirs here.
    if (firstTime.value) return
    proto.fresh = v === 'noBuild'
    if (v === 'ready' && proto.activeInstanceId === 'cloud') proto.activeInstanceId = 'local-1'
  }
})

// Video Lab is stopped in this milestone, so a pick can need a start (Alex
// 12-04: "Stopped", not "Asleep"); leaving the milestone gives it back its
// mock state.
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
      } else {
        if (awakeState.has(id)) inst.state = awakeState.get(id)!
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

// ── Free agent credits (Alex 11-11) ──
// The free grant is an agent-scoped pot of credits, not a number of turns
// (repos/cloud common/analytics/agent_gratis_events.go), and a turn's price
// isn't known before it runs. So no counts anywhere: the composer says
// "Free" (a ring fills as the pot is used) or "Using credits". When the pot
// empties, the agent asks once, before the turn or, if it runs out partway,
// by pausing there (heard, unconfirmed: see notes). Mocked: Prototype menu
// › Agent credits.
export type AgentCredits = 'free' | 'almost' | 'paid'
export const AGENT_CREDITS: { value: AgentCredits; label: string }[] = [
  { value: 'free', label: 'Free' },
  { value: 'almost', label: 'Free, almost used' },
  { value: 'paid', label: 'Using credits' }
]
/** The free pot, as % used (internal; never shown as a number of turns). */
export const agentFree = reactive({
  used: 20,
  /** The one-time "this uses your credits" was OK'd. */
  paidOk: false
})
const USED: Record<AgentCredits, number> = { free: 20, almost: 90, paid: 100 }
/** Prototype menu › Agent credits. */
export const agentCredits = computed<AgentCredits>({
  get: () => (agentFree.used >= 100 ? 'paid' : agentFree.used >= ALMOST ? 'almost' : 'free'),
  set: (v) => {
    agentFree.used = USED[v]
    agentFree.paidOk = false
  }
})
/** Alex 11-11, "Ring only when low": from here the ✦ becomes the ring, in
 *  the warning tone. */
export const ALMOST = 75
/** On the free grant still. */
export const onFree = computed(() => agentFree.used < 100)
/** What one turn takes from the free pot (mock). */
const FREE_PER_TURN = 20
/** Mocked: what a paid agent turn takes off the balance (Alex 11-11: "Yes,
 *  deduct it"). Never shown as a per-turn cost; the balance just goes down. */
const PAID_TURN = 31
/** The palette's Ask agent row: free or paid, never a price. */
export const turnWord = computed(() => (onFree.value ? 'free' : 'uses credits'))

let pendingTurn: (() => void) | null = null
/** The pot runs out during the turn about to start: it pauses partway. */
let pauseNext = false
/** One agent turn: free, paid, or (once, at the switch) asks first. */
function takeTurn(go: () => void): void {
  if (!onFree.value && (!agentFree.paidOk || creditsOut.value)) {
    pendingTurn = go
    // In ComfyUI's panel the card shows there: don't pull you out.
    if (!homeAgent.handoff) goFullScreen()
    say({ role: 'agent', text: '', setup: 'paid', needCredits: creditsOut.value })
    return
  }
  if (onFree.value) {
    if (agentFree.used + FREE_PER_TURN >= 100) pauseNext = true
    else agentFree.used += FREE_PER_TURN
  } else spend(PAID_TURN)
  go()
}
/** What a Cloud run costs on paid credits (mock; the steps say ~6). */
const CLOUD_RUN = 6
/** Credits off the balance, on a chat's total (the open one, or the kept
 *  one a run set aside belongs to). */
function spend(n: number, c?: ChatCtx): void {
  creditBalance.value = Math.max(0, creditBalance.value - n)
  if (!c || isOpen(c)) homeAgent.spent += n
  else if (savedChat.value?.messages === c.messages)
    savedChat.value = { ...savedChat.value, spent: savedChat.value.spent + n }
}
/** A Cloud run, once agent use is on paid credits. */
function spendRun(cloud: boolean, c?: ChatCtx): void {
  if (cloud && !onFree.value) spend(CLOUD_RUN, c)
}
/** "1,234 credits used in this chat" (none: hidden). */
export const spentLine = computed(() =>
  homeAgent.spent
    ? `${homeAgent.spent.toLocaleString('en-US')} credit${homeAgent.spent === 1 ? '' : 's'} used in this chat`
    : ''
)
/** The pot ran out partway (think): stop here and ask; Continue goes on. */
let pausedMsg: HomeAgentMessage | null = null
let pausedCtx: ChatCtx | null = null
function pauseTurn(m: HomeAgentMessage, resume: () => void, c: ChatCtx): void {
  agentFree.used = 100
  pausedMsg = m
  pausedCtx = c
  pendingTurn = resume
  say({ role: 'agent', text: '', setup: 'paid', midTurn: true, needCredits: creditsOut.value }, c)
}
function paidCard(): HomeAgentMessage | undefined {
  return homeAgent.messages.find((m) => m.setup === 'paid' && !m.setupDone)
}
/** Paid card › Continue: OK'd once; the turn runs (or goes on). */
export function payForTurn(): void {
  const card = paidCard()
  if (card) card.setupDone = true
  agentFree.paidOk = true
  const go = pendingTurn
  pendingTurn = null
  if (!go) return
  if (card?.midTurn) {
    spend(PAID_TURN)
    pausedMsg = null
    go()
  } else takeTurn(go)
}
// Out of credits, the card held the turn: once credits are back (Add
// credits, or Agent state off Out of credits) it runs by itself, as soon
// as you're back in the chat (full screen or ComfyUI's panel).
watch(creditsOut, (out) => {
  const card = paidCard()
  if (out && card) card.needCredits = true
})
watch(
  () => [creditsOut.value, proto.page, homeAgent.handoff] as const,
  ([out, page, inComfy]) => {
    const card = paidCard()
    if (!out && card?.needCredits && pendingTurn && (page === 'agent' || inComfy)) payForTurn()
  }
)

/** Paid card › Cancel: nothing (more) runs, nothing (more) is spent. */
export function cancelPaidTurn(): void {
  const card = paidCard()
  if (card) {
    card.setupDone = true
    card.cancelled = true
  }
  pendingTurn = null
  // Paused partway: the turn stops where it was.
  if (card?.midTurn && pausedMsg) {
    pausedMsg.steps = pausedMsg.steps?.slice(0, pausedMsg.shown ?? 0)
    pausedMsg.text = ''
    pausedMsg.pending = false
    pausedMsg = null
    if (!pausedCtx || isOpen(pausedCtx)) homeAgent.busy = false
  }
  say({
    role: 'agent',
    text: card?.midTurn
      ? "OK, I stopped there. Send it again whenever you're ready."
      : "OK, I didn't run it. Send it again whenever you're ready."
  })
}

let nextId = 1
function say(m: Omit<HomeAgentMessage, 'id'>, c?: ChatCtx): HomeAgentMessage {
  const into = c?.messages ?? homeAgent.messages
  into.push({ id: nextId++, ...m })
  return into[into.length - 1]!
}

/** Reveal steps one by one, as Mar's agent does (agent.ts). */
/** The chat a run belongs to, taken when it starts: a chat set aside
 *  mid-run (New chat, Home send) finishes into itself, not the open one. */
interface ChatCtx {
  messages: HomeAgentMessage[]
  kind: typeof homeAgent.kind
  title: string
  prompt: string
  subject: typeof homeAgent.subject
  build: ProtoInstance
  /** The chat workflow this run makes or updates. */
  wf: number
}
function chatCtx(): ChatCtx {
  return {
    messages: homeAgent.messages,
    kind: homeAgent.kind,
    title: homeAgent.title,
    prompt: homeAgent.prompt,
    subject: homeAgent.subject,
    build: chatInst(),
    wf: homeAgent.wf
  }
}
const isOpen = (c: ChatCtx): boolean => homeAgent.messages === c.messages
/** A run landed: count it on its own chat, open or kept. */
function ranIn(c: ChatCtx): void {
  if (isOpen(c)) homeAgent.runs++
  else if (savedChat.value?.messages === c.messages) savedChat.value.runs++
}

function think(m: HomeAgentMessage, done: () => void, c: ChatCtx = chatCtx()): void {
  homeAgent.busy = true
  m.shown = 0
  // Pause before the run step (before anything generates), else at 2.
  if (pauseNext) {
    pauseNext = false
    const run = m.steps?.findIndex((s) => RUN_STEP.test(s)) ?? -1
    m.pauseAt = run > 0 ? run : 2
  }
  // The step now active: the run itself makes the card appear, generating,
  // and takes longer.
  const act = (): void => {
    const active = m.steps?.[m.shown ?? 0]
    const running = !!active && RUN_STEP.test(active)
    if (running && !m.result) m.result = newResult(undefined, c)
    if (running) animate(m.result!)
    setTimeout(tick, running ? 2400 : 520)
  }
  const tick = (): void => {
    if ((m.shown ?? 0) < (m.steps?.length ?? 0)) {
      m.shown = (m.shown ?? 0) + 1
      // The free pot runs out here: stop before this step, ask, go on.
      if (m.shown === m.pauseAt) {
        m.pauseAt = undefined
        return pauseTurn(m, act, c)
      }
      act()
    } else {
      m.pending = false
      // Only the open chat's composer: a kept chat's run doesn't unlock it.
      if (isOpen(c)) homeAgent.busy = false
      done()
    }
  }
  setTimeout(tick, 400)
}

const RUN_STEP = /^(Test run|Ran) on/

/** Fill the card's progress chip until the picture lands. */
const timers = new WeakMap<HomeAgentResult, ReturnType<typeof setInterval>>()
function animate(r: HomeAgentResult): void {
  r.progress = 0
  clearInterval(timers.get(r))
  timers.set(
    r,
    setInterval(() => {
      if (r.progress === null) return clearInterval(timers.get(r))
      r.progress = Math.min(96, r.progress + 3 + Math.round(Math.random() * 5))
    }, 110)
  )
}
/** The picture lands: the chip goes, the image fills in. */
function land(r: HomeAgentResult, picture: string): void {
  clearInterval(timers.get(r))
  r.variants.push(picture)
  r.pick = r.variants.length - 1
  r.progress = null
}

/** A short chat name from the prompt. */
const isTree = (prompt: string): boolean => /\b(trees?|oak|forest)\b/i.test(prompt)

const isBuild = (prompt: string): boolean => /\bbuild\b/i.test(prompt)

/** "Build me a workflow that upscales images" → "Upscale images". */
function workflowTitle(prompt: string): string {
  const what =
    /\b(?:that|to|which|for)\s+(.+)$/i.exec(prompt)?.[1] ??
    prompt.replace(/^\s*build\s+(me\s+)?(a\s+)?(workflow\s+)?/i, '')
  const words = what
    .replace(/[^\p{L}\p{N}\s'-]/gu, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4)
  if (!words.length || /^workflows?$/i.test(words.join(' '))) return 'Text to image workflow'
  // A pronoun or a stub ("for this") names nothing.
  if (
    !words.length ||
    /^(this|it|that|these|those|them)$/i.test(words.join(' ')) ||
    words.join('').length < 3
  )
    return 'New workflow'
  words[0] = words[0]!.replace(/(?<=\w{3})e?s$/i, (m) => (m.toLowerCase() === 'es' ? 'e' : ''))
  const t = words.join(' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

/** A chat's name from its first prompt ("Create an image of a lighthouse" → "Lighthouse"). */
export function titleFor(prompt: string): string {
  if (isBuild(prompt)) return workflowTitle(prompt)
  if (isTree(prompt)) return 'Oak at golden hour'
  if (/sneaker|shoe/i.test(prompt) && /marble/i.test(prompt)) return 'Sneaker on marble'
  // "Create an image of a lighthouse at dusk" → "Lighthouse at dusk".
  const subject = prompt.replace(
    /^\s*(please\s+)?(create|make|generate|draw|render|show me)\s+(me\s+)?(an?\s+|the\s+)?((image|picture|photo|video)\s+)?(of\s+|about\s+)?(an?\s+|the\s+)?/i,
    ''
  )
  const words = (subject.trim() || prompt)
    .replace(/[^\p{L}\p{N}\s'-]/gu, '')
    .split(/\s+/)
    .filter(Boolean)
  const t = words.slice(0, 5).join(' ')
  return t.charAt(0).toUpperCase() + t.slice(1)
}

// ── The previous chat, kept (Alex 11-11: "Yes, keep it") ──
// New chat used to discard the open chat with no way back. Now it's kept,
// one deep: a second New chat replaces it. Its messages are kept by
// reference, so a run still going lands in the kept chat, not the new one.
const CHAT_KEYS = [
  'messages',
  'title',
  'prompt',
  'subject',
  'kind',
  'runs',
  'handoff',
  'picked',
  'graphOpen',
  'envId',
  'nudged',
  'workflows',
  'wf',
  'spent',
  'app',
  'showApp'
] as const
// Its app's builder (Mar's `flow`, one at a time): kept with the chat.
const FLOW_KEYS = [
  'stage',
  'messages',
  'draft',
  'access',
  'checks',
  'appId',
  'split',
  'fieldsShown',
  'home',
  'homeRun',
  'homeNote',
  'describingLayout'
] as const
type FlowSnapshot = Pick<typeof flow, (typeof FLOW_KEYS)[number]>
type ChatSnapshot = Pick<typeof homeAgent, (typeof CHAT_KEYS)[number]> & {
  appFlow?: FlowSnapshot
}
export const savedChat = shallowRef<ChatSnapshot | null>(null)
function snapshot(): ChatSnapshot | null {
  if (!homeAgent.messages.length) return null
  const s = {} as Record<string, unknown>
  for (const k of CHAT_KEYS) s[k] = homeAgent[k]
  if (homeAgent.app) {
    const f = {} as Record<string, unknown>
    for (const k of FLOW_KEYS) f[k] = flow[k]
    s.appFlow = f
  }
  return s as ChatSnapshot
}
/** A chat back: its app's builder with it (or none). */
function restore(s: ChatSnapshot): void {
  const { appFlow, ...chat } = s
  Object.assign(homeAgent, chat)
  if (appFlow) Object.assign(flow, appFlow)
}

/** Every new chat goes through here (sidebar New chat, the palette's Chat
 *  with the agent, a prompt from Home): the open one goes to Recent. */
export function newHomeAgentChat(): void {
  const kept = snapshot()
  if (kept) savedChat.value = kept
  resetHomeAgent()
}

/** The Agent entry (sidebar row or top bar): the latest chat (the open
 *  one, else the kept one), else the empty New chat state. */
export function openAgent(): void {
  if (!homeAgent.messages.length && savedChat.value) return openSavedChat()
  goFullScreen()
}

/** Recent › ⋯ › Archive or Delete on the open chat: it goes (not to
 *  Recent); the empty New chat state takes its place. */
export function dropOpenChat(): ChatSnapshot | null {
  const s = snapshot()
  resetHomeAgent()
  goFullScreen()
  return s
}
/** Undo an archive: the chat comes back as the open one (the open one, if
 *  any, is kept in Recent). */
export function restoreChat(s: ChatSnapshot): void {
  const kept = snapshot()
  if (kept) savedChat.value = kept
  resetHomeAgent()
  restore(s)
  homeAgent.busy = homeAgent.messages.some((m) => m.pending)
  inComfyStill()
  goFullScreen()
}
/** A chat back from Recent was handed off, but its tab may belong to
 *  another chat now (the panel's + gave it a new one): then it isn't in
 *  ComfyUI any more, so Open in ComfyUI takes it there again. */
function inComfyStill(): void {
  if (homeAgent.handoff && !proto.tabs.some((t) => isChatWorkflow(t.workflow)))
    homeAgent.handoff = false
}
export type { ChatSnapshot }

/** Recent › the kept chat: back exactly as it was, full screen. The open
 *  chat (if any) takes its place in Recent. */
export function openSavedChat(): void {
  const s = savedChat.value
  if (!s) return
  savedChat.value = snapshot()
  resetHomeAgent()
  restore(s)
  // Set aside mid-run: it's still running.
  homeAgent.busy = homeAgent.messages.some((m) => m.pending)
  inComfyStill()
  goFullScreen()
}

/** The Agent page's New chat (its sidebar button): an empty chat. */
export function newAgentPageChat(): void {
  subagents.shown = false
  newHomeAgentChat()
  goFullScreen()
}

/** A chat stays on one build (Alex 12-04): another build is a new chat. */
export function newChatOnBuild(id: string): void {
  subagents.shown = false
  newHomeAgentChat()
  proto.activeInstanceId = id
  homeAgent.envId = ''
  goFullScreen()
}

export function resetHomeAgent(): void {
  pendingTurn = null
  homeAgent.messages = []
  homeAgent.title = ''
  homeAgent.busy = false
  homeAgent.handoff = false
  homeAgent.starting = ''
  homeAgent.moving = null
  homeAgent.graphOpen = homeAgent.route === 'split'
  homeAgent.app = null
  homeAgent.showApp = false
  homeAgent.startInput = ''
  // The app builder is this chat's: a new chat starts without one.
  if (flow.home) resetFlow()
  homeAgent.envId = ''
  homeAgent.nudged = []
  homeAgent.workflows = []
  homeAgent.wf = 0
  homeAgent.spent = 0
}

function goFullScreen(): void {
  proto.mode = 'agent'
  proto.page = 'agent'
  proto.activeTab = 'home'
}

/** The workflow the mock canvas shows (MarGraph's default): the step
 *  list, the result card and the graph agree on it. The tree and "build"
 *  workflows get their own three nodes (agentCanvas). */
const WORKFLOW = { nodes: 6, model: 'Nano Banana Pro' } as const
/** The agent's own graph, when it has one (else Mar's portrait canvas):
 *  the tree (an image), or a "build": an upscaler, or text to image. */
type AgentGraph = 'tree' | 'upscale' | 'generate' | 'photo' | 'text'
/** Alex 11-11 ("that middle ground is fine too"): every image chat's graph
 *  is its own. A prompt that works on a photo gets Mar's 6-node shape,
 *  filled with this chat; a text-only one the 3-node text-to-image. */
/** The workflow shown: the selected entry, else (before the first run)
 *  the chat itself. */
export const currentWorkflow = computed<ChatWorkflow>(
  () =>
    homeAgent.workflows.find((w) => w.id === homeAgent.wf) ?? {
      id: 0,
      title: homeAgent.title,
      kind: homeAgent.kind,
      prompt: homeAgent.prompt,
      subject: homeAgent.subject
    }
)
/** A tab's or graph's workflow name belongs to this chat. */
export const isChatWorkflow = (name: string | undefined): boolean =>
  !!name && (name === homeAgent.title || homeAgent.workflows.some((w) => w.title === name))
const agentGraph = (w: ChatWorkflow = currentWorkflow.value): AgentGraph | null =>
  w.kind === 'workflow'
    ? /upscal/i.test(w.prompt)
      ? 'upscale'
      : 'generate'
    : w.input
      ? 'photo'
      : w.subject === 'tree'
        ? 'tree'
        : w.prompt
          ? usesPhoto(w.prompt)
            ? 'photo'
            : 'text'
          : null
export const graphNodes = computed(() =>
  agentGraph() === 'photo' || !agentGraph() ? WORKFLOW.nodes : 3
)
/** What the result card and the steps name as its model. */
export const graphModel = computed(() =>
  agentGraph() === 'upscale' ? 'Upscale 2×' : WORKFLOW.model
)
const wiredStep = (): string => `Wired ${graphNodes.value} nodes`
const isWiredStep = (s: string): boolean => /^Wired \d+ nodes$/.test(s)

/** Home's composer: the agent takes it from here. Never blocked: what's
 *  missing becomes a card in a full-screen thread, before any hand-off,
 *  and the route carries on once it's sorted. */
export function startHomeAgent(prompt: string, inPanel = false, refs: AgentRef[] = []): void {
  const t = prompt.trim()
  if (!t) return
  // Alex 11-11 ("Yes, keep it too"): a new prompt from Home (any composer,
  // the palette's Ask agent too) keeps the open chat in Recent, as New chat.
  newHomeAgentChat()
  homeAgent.title = numbered(titleFor(t), chatTitles.taken())
  homeAgent.prompt = t
  homeAgent.subject = isTree(t) ? 'tree' : 'other'
  homeAgent.kind = isBuild(t) ? 'workflow' : 'asset'
  if (homeAgent.subject === 'tree') void treePictures()
  // Alex 11-11 ("lock and trim"): the chat runs on the build picked when
  // it starts (no build yet: once one is picked).
  if (!needsPick.value) homeAgent.envId = activeInstance.value.id
  // From ComfyUI's Agent panel (its empty state): the chat stays there, and
  // the open tab becomes this chat's workflow (its canvas rebuilds).
  if (inPanel) {
    homeAgent.handoff = true
    const tab = proto.tabs.find((x) => x.id === proto.activeTab)
    if (tab) tab.workflow = homeAgent.title
  }
  // An attached or @ picture: the graph's Reference (Mar's 6-node shape).
  homeAgent.startInput = refs.find((r) => r.image && r.kind !== 'node')?.image ?? ''
  say({ role: 'user', text: t, refs: refs.length ? refs : undefined })
  if (blocked() && !inPanel) goFullScreen()
  next()
}

/** ComfyUI's Agent panel › + (new chat): an empty chat, still in the panel. */
export function newPanelChat(): void {
  newHomeAgentChat()
  homeAgent.handoff = true
}

function blocked(): boolean {
  return !proto.signedIn || needsPick.value
}

/** What the agent does now: ask for what's missing, or go by the route. */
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
  takeTurn(() => {
    // Already in ComfyUI's panel: it runs there.
    if (homeAgent.handoff) run()
    else if (homeAgent.route === 'send') handOffOnSend()
    else {
      goFullScreen()
      run()
    }
  })
}

/** A build that has to start before it can take the job. */
function needsStart(i: ProtoInstance): boolean {
  return !isCloud(i) && i.state !== 'running'
}

/** Open the build's ComfyUI tab with the Agent panel on this chat. */
function handOffNow(): void {
  homeAgent.handoff = true
  homeAgent.moving = null
  hostActions.launch(chatInst(), homeAgent.title)
}

/** Route A: ComfyUI first. A stopped build shows "Starting …" over the
 *  canvas; the panel holds the prompt and the agent runs it there. */
function handOffOnSend(): void {
  const build = chatInst()
  handOffNow()
  if (!needsStart(build)) return run()
  homeAgent.starting = build.name
  homeAgent.busy = true
  setTimeout(() => {
    homeAgent.starting = ''
    homeAgent.busy = false
    run()
  }, 2200)
}

/**
 * The agent's turn. Routes C and D split it at the wiring: the build steps
 * play on Home, then Home moves into ComfyUI and the test run plays in the
 * panel. A and B play it in one go, where they are.
 */
function run(): void {
  // The chat's first workflow (a later run, after a pause or sign-in, reuses it).
  if (!homeAgent.workflows.length)
    addWorkflow({
      title: homeAgent.title,
      kind: homeAgent.kind,
      prompt: homeAgent.prompt,
      subject: homeAgent.subject,
      input: homeAgent.startInput || undefined
    })
  const c = chatCtx()
  const build = chatInst()
  homeAgent.envId = build.id
  const cloud = isCloud(build)
  const route = homeAgent.route
  const inComfy = homeAgent.handoff || route === 'send'
  const build1 = [
    'Read your prompt',
    // Full screen covers the start-up (route A shows it on the canvas).
    ...(!inComfy && needsStart(build) ? [`Started ${build.name}`] : []),
    'Searched 214 templates and your workflows',
    homeAgent.kind === 'workflow'
      ? agentGraph() === 'upscale'
        ? 'Picked an upscaler and the nodes it needs'
        : `Picked ${WORKFLOW.model} and the nodes it needs`
      : agentGraph() === 'photo'
        ? `Picked ${WORKFLOW.model} and a relight step`
        : `Picked text-to-image with ${WORKFLOW.model}`,
    wiredStep()
  ]
  const runSteps = [
    `Test run on ${build.name} · 14 s${cloud ? ' · 6 credits' : ''}`,
    'Checked the result'
  ]
  const finish = (m: HomeAgentMessage): void => {
    if (!m.result) m.result = newResult(undefined, c)
    land(m.result, firstPicture(c.subject, c.prompt))
    spendRun(isCloud(c.build), c)
    ranIn(c)
  }
  // Short, above the card; the card ends the reply.
  const noun = homeAgent.subject === 'tree' ? 'tree' : 'image'
  const splitStays0 = route === 'split' && homeAgent.splitExpand === 'manual'
  const RESULT_HERE =
    homeAgent.kind === 'workflow'
      ? `Here's your workflow, tested on ${build.name}. ${
          homeAgent.handoff ||
          route === 'send' ||
          route === 'auto' ||
          (route === 'split' && !splitStays0)
            ? "It's on the canvas, ready for your own inputs."
            : splitStays0
              ? 'Open it in ComfyUI from the graph beside it, or tell me what to change.'
              : route === 'promote'
                ? 'Continue in ComfyUI to use it, or tell me what to change.'
                : 'Open it in ComfyUI to use it, or tell me what to change.'
        }`
      : `Here's your ${noun}. Regenerate for another take, or tell me what to change.`

  // D, Manual: it all plays in the split; Open in ComfyUI is the way in.
  const splitStays = route === 'split' && homeAgent.splitExpand === 'manual'
  if (inComfy || route === 'result' || route === 'promote' || splitStays) {
    const m = say({
      role: 'agent',
      intro: inComfy
        ? "On it. I'll build the workflow right here on the canvas and test it."
        : `On it. I'll build a workflow for this and test it on ${build.name}.`,
      text: RESULT_HERE,
      steps: [...build1, ...runSteps],
      pending: true
    })
    think(m, () => finish(m), c)
    return
  }

  // C and D: build on Home, then move.
  const m1 = say({
    role: 'agent',
    intro: `On it. I'll build a workflow for this on ${build.name}, then run it in ComfyUI.`,
    text: '',
    steps: build1,
    pending: true
  })
  think(
    m1,
    () => {
      const runInComfy = (): void => {
        const m2 = say({ role: 'agent', text: RESULT_HERE, steps: runSteps, pending: true }, c)
        think(m2, () => finish(m2), c)
      }
      // Set aside before the move: it finishes where it is.
      if (!isOpen(c)) return runInComfy()
      // D's Expand may already have taken it there.
      if (homeAgent.handoff) return runInComfy()
      say({ role: 'agent', text: 'Moving to ComfyUI to run it.' })
      moveToComfy(route === 'split' ? 'zoom' : 'fade', runInComfy)
    },
    c
  )
}

/** C and D: a short, deliberate move into ComfyUI, then the panel goes on. */
function moveToComfy(how: 'fade' | 'zoom', then?: () => void): void {
  homeAgent.moving = how
  setTimeout(
    () => {
      handOffNow()
      then?.()
    },
    how === 'zoom' ? 700 : 1300
  )
}

/** Route D › Expand: zoom the growing graph into ComfyUI now; the steps
 *  carry on in the panel. */
export function expandHomeAgentGraph(): void {
  if (homeAgent.handoff || homeAgent.moving) return
  // After the result, say what's there, as the result card's button does.
  if (homeAgent.messages.some((m) => m.result)) return openHomeAgentInComfy()
  moveToComfy('zoom')
}

/** A follow-up, in full screen or in ComfyUI's panel: same chat. */
export function replyHomeAgent(text: string, refs: AgentRef[] = []): void {
  const t = text.trim()
  if ((!t && !refs.length) || homeAgent.busy) return
  say({ role: 'user', text: t, refs: refs.length ? refs : undefined })
  if (paidCard()) {
    say({ role: 'agent', text: "Got it. I'll include that once you OK this turn." })
    return
  }
  // A question: a short answer, no run, no credits. Only when nothing in
  // it asks for a change ("Can you make it 4:3?" is a request).
  if (isQuestion(t) && intentOf(t) === 'change') {
    say({
      role: 'agent',
      text: 'Short answer: everything I made is a workflow you can open in ComfyUI, and I can change any part of it for you.'
    })
    return
  }
  // "Make an app": the result card's Make an app.
  if (/\bmake (an? |it an? )?app\b/i.test(t) && homeAgent.messages.some((m) => m.result))
    return makeAppFromResult()
  if (homeAgent.messages.some((m) => m.setup && !m.setupDone)) {
    say({
      role: 'agent',
      text: "Got it, I've added that to the prompt. I'll start once you're set up."
    })
    return
  }
  takeTurn(() => (refs.some(usable) ? refTurn(t, refs) : replyTurn(t)))
}

// ── @ references and attachments (Alex 11-12) ──
// A workflow (or app) and a picture: it runs that workflow on it. A
// picture alone with words ("put this on a marble pedestal"): Mar's 6-node
// shape with it as the Reference. Nodes are context only (no run).
const usable = (r: AgentRef): boolean =>
  r.kind === 'workflow' || r.kind === 'app' || (r.kind !== 'node' && !!r.image)
function refTurn(t: string, refs: AgentRef[]): void {
  const build = chatInst()
  const ran = `Ran on ${build.name} · 9 s${isCloud(build) ? ' · 6 credits' : ''}`
  const wfRef = refs.find((r) => r.kind === 'workflow' || r.kind === 'app')
  const pic = refs.find(
    (r) => r.kind !== 'node' && r.kind !== 'workflow' && r.kind !== 'app' && r.image
  )
  let w: ChatWorkflow
  if (wfRef) {
    const id = wfRef.kind === 'app' ? homeAgent.app?.wf : wfRef.wf
    const found = homeAgent.workflows.find((x) => x.id === id)
    if (found) {
      selectWorkflow(found.id)
      if (pic) found.input = pic.image
      w = found
    } else
      // The library's: it joins this chat.
      w = addWorkflow({
        title: wfRef.label,
        kind: 'workflow',
        prompt: wfRef.label,
        subject: homeAgent.subject,
        input: pic?.image
      })
  } else
    w = addWorkflow({
      title: subjectTitle(t || 'Your picture'),
      kind: 'asset',
      prompt: t,
      subject: 'other',
      input: pic!.image
    })
  const g = agentGraph(w)
  const node = g === 'upscale' ? 'Image' : 'Reference'
  const c: ChatCtx = {
    ...chatCtx(),
    kind: 'asset',
    title: w.title,
    prompt: w.prompt,
    subject: w.subject,
    wf: w.id
  }
  const m = say(
    {
      role: 'agent',
      text: wfRef
        ? pic
          ? `Ran **${w.title}** on **${pic.label}**.`
          : `Ran **${w.title}**.`
        : `Here it is, with **${pic!.label}** as the reference.`,
      steps: wfRef
        ? [pic ? `Put ${pic.label} in the ${node} node` : `Opened ${w.title}`, ran]
        : [`Used ${pic!.label} as the Reference`, 'Wired 6 nodes', ran],
      pending: true
    },
    c
  )
  const before = homeAgent.messages.flatMap((x) => x.result?.variants ?? [])
  think(
    m,
    () => {
      if (!m.result) m.result = newResult(undefined, c)
      m.result.on = pic?.label
      // An upscaler gives the same picture back, sharper.
      land(
        m.result,
        g === 'upscale' && pic?.image ? pic.image : nextPicture(before, w.subject, w.prompt)
      )
      spendRun(isCloud(c.build), c)
      ranIn(c)
    },
    c
  )
}

/** Each follow-up picks its own intent (Alex 11-11: "I can't have the chat
 *  create a generation and build a workflow"). Keyword rules, as the first
 *  prompt's: a setting, a workflow, run the workflow, a new picture, or
 *  (anything else) a changed prompt. */
type Intent = 'setting' | 'workflow' | 'run' | 'asset' | 'change'
const hasWorkflow = (): boolean =>
  homeAgent.kind === 'workflow' || homeAgent.messages.some((m) => m.result?.kind === 'workflow')
function intentOf(t: string): Intent {
  if (settingIn(t)) return 'setting'
  if (/\b(build|workflow|reusable)\b/i.test(t)) return 'workflow'
  if (hasWorkflow() && /\b(run|try|test)\b/i.test(t)) return 'run'
  // A new picture: "make/create/generate a …", "another", "show me",
  // "what about …"; "make it warmer" changes this one.
  if (
    /\b(create|make|generate)\s+(me\s+)?(a|an|another|one|new|more|some|image|picture)\b/i.test(
      t
    ) ||
    /\banother\b|\bshow me\b|^what about\b/i.test(t)
  )
    return 'asset'
  return 'change'
}
/** A question, not a request: "can/could/would you …" asks for something. */
const isQuestion = (t: string): boolean =>
  !/^(can|could|would|will)\s+you\b/i.test(t.trim()) &&
  (/^(how|what|why|does|is|are)\b/i.test(t.trim()) || /\?\s*$/.test(t))

/** "Create an image of a lighthouse at dusk" → "Lighthouse at dusk". */
function subjectTitle(t: string): string {
  const what = (/\b(?:of|about)\s+(?:an?\s+|the\s+)?(.+)$/i.exec(t)?.[1] ?? t)
    .replace(/[.!?]+$/, '')
    .trim()
  return what.charAt(0).toUpperCase() + what.slice(1)
}

function replyTurn(t: string): void {
  const build = chatInst()
  const ran = `Ran on ${build.name} · 9 s${isCloud(build) ? ' · 6 credits' : ''}`
  const intent = intentOf(t)
  // B2's nudge (one setting is yours to change in ComfyUI), once a chat.
  const setting = intent === 'setting' ? settingIn(t) : null
  const nudge =
    !!setting &&
    homeAgent.route === 'promote' &&
    !homeAgent.handoff &&
    !homeAgent.nudged.includes('setting')
  if (nudge) homeAgent.nudged.push('setting')
  // A different workflow is a new entry (a "build", a new subject, photo vs
  // text); a change updates the one shown.
  const cur = currentWorkflow.value
  // A workflow's setting ("make it 4x"): the workflow changes in place, no
  // new picture (graph, side panel, the row's meta follow).
  if (setting && cur.kind === 'workflow') {
    const wc = chatCtx()
    if (setting.key && setting.value) {
      const w = homeAgent.workflows.find((x) => x.id === cur.id)
      if (w) w.controls = { ...w.controls, [setting.key]: setting.value }
    }
    const m = say(
      {
        role: 'agent',
        text: `Done: ${setting.done}. Same workflow.`,
        steps: [
          `Changed ${setting.what} on the ${setting.node ?? 'Generate'} node`,
          // Not a run step (that makes a result card): the workflow changes in place.
          `Tested on ${build.name} · 9 s${isCloud(build) ? ' · 6 credits' : ''}`
        ],
        pending: true
      },
      wc
    )
    think(m, () => (spendRun(isCloud(build), wc), ranIn(wc)), wc)
    return
  }
  const photoNow = usesPhoto(t)
  // "Build me a workflow for / from / of this" (driver 11-12): the picture
  // already came from a workflow, and that's the workflow for it. Show it:
  // no new entry, no new count, no run. Only a different workflow ("one
  // that upscales these") is a new entry.
  if (intent === 'workflow' && /\b(for|from|of)\s+(this|it|that)\b/i.test(t)) {
    const beside = homeAgent.handoff || (sidePanel.value && proto.page === 'agent')
    if (beside && !homeAgent.handoff) homeAgent.graphOpen = true
    const nodes = workflowMeta(cur.id).split(' · ')[0]
    const wc: ChatCtx = {
      ...chatCtx(),
      kind: 'workflow',
      title: cur.title,
      prompt: cur.prompt,
      subject: cur.subject
    }
    const m = say(
      {
        role: 'agent',
        text: beside
          ? `This is the workflow that made it: ${nodes}, on the canvas beside us.`
          : `This is the workflow that made it: ${nodes}. Open it in ComfyUI, or make an app from it.`,
        steps: ['Found the workflow that made this'],
        pending: true
      },
      wc
    )
    think(
      m,
      () => {
        // The picture it made; none yet: the card shows the workflow alone.
        m.result = newResult(outputOf(cur), wc)
        m.result.progress = null
      },
      wc
    )
    return
  }
  if (intent === 'workflow')
    addWorkflow({
      title: workflowTitle(t),
      kind: 'workflow',
      prompt: t,
      subject: cur.subject,
      input: outputOf(cur)
    })
  else if (
    intent === 'asset' &&
    (/\b(of|about)\s+(an?\s+)?\w+/i.test(t) || photoNow !== usesPhoto(cur.prompt))
  )
    addWorkflow({
      title: subjectTitle(t),
      kind: 'asset',
      prompt: t,
      subject: isTree(t) ? 'tree' : 'other'
    })
  // What this turn's card is: a workflow, or a picture (a new subject when
  // the text names one).
  // This turn works on the workflow shown (new or not): its prompt,
  // subject and title, not the chat's first.
  const shownW = currentWorkflow.value
  const base: ChatCtx = {
    ...chatCtx(),
    title: shownW.title,
    prompt: shownW.prompt,
    subject: shownW.subject
  }
  const named = intent === 'asset' && /\b(of|about)\s+(an?\s+)?\w+/i.test(t)
  const c: ChatCtx = { ...base, kind: intent === 'workflow' ? 'workflow' : 'asset' }
  const REPLY: Record<Intent, string> = {
    setting: setting ? `Done: ${setting.done}. Same prompt, same workflow.` : '',
    workflow: `Here's the workflow, tested on ${build.name}. Open it in ComfyUI, or make an app from it.`,
    run: "Here's what the workflow made.",
    asset: "Here's a new one.",
    change: homeAgent.handoff
      ? 'Done. I changed the Prompt node on the canvas and ran it again.'
      : "Here's the new version. The workflow is updated too."
  }
  const STEPS: Record<Intent, string[]> = {
    setting: [`Changed ${setting?.what ?? 'a setting'} on the Generate node`, ran],
    workflow: ['Turned this into a workflow', wiredStep(), `Test run on ${build.name} · 14 s`],
    run: ['Ran the workflow with your inputs', ran],
    asset: [named ? 'Changed the prompt to your new subject' : 'Kept the prompt, new seed', ran],
    change: ['Changed the prompt', ran]
  }
  const m = say(
    { role: 'agent', nudge, text: REPLY[intent], steps: STEPS[intent], pending: true },
    c
  )
  // A picture the chat hasn't shown yet.
  const before = homeAgent.messages.flatMap((x) => x.result?.variants ?? [])
  think(
    m,
    () => {
      if (!m.result) m.result = newResult(undefined, c)
      land(
        m.result,
        named ? firstPicture(c.subject, c.prompt) : nextPicture(before, c.subject, c.prompt)
      )
      spendRun(isCloud(c.build), c)
      ranIn(c)
    },
    c
  )
}

/** A follow-up that changes one setting, not the picture's idea. */
function settingIn(
  t: string
): { what: string; done: string; key?: string; value?: string; node?: string } | null {
  // An upscaler's scale ("4x", "make it 2×", "upscale more").
  const scale = /\b([24])\s*[x×]\b/i.exec(t)?.[1] ?? (/upscale more/i.test(t) ? '4' : undefined)
  if (scale)
    return {
      what: 'the scale',
      done: `it's ${scale}× now`,
      key: 'scale',
      value: `${scale}×`,
      node: 'Upscale'
    }
  const ratio = /\b(\d{1,2}:\d{1,2})\b/.exec(t)?.[1]
  if (ratio)
    return {
      what: 'the aspect',
      done: `it's ${ratio} now`,
      key: 'aspect',
      value: ratio,
      node: 'Generate'
    }
  if (/\bseed\b/i.test(t)) return { what: 'the seed', done: 'a new seed' }
  if (/resolution|\b[24]k\b|sharper|bigger|larger/i.test(t))
    return { what: 'the resolution', done: "it's 2K now" }
  if (/\b(square|portrait|landscape|wide|wider|taller)\b/i.test(t))
    return { what: 'the aspect', done: 'the new aspect is on' }
  return null
}

function newResult(first?: string, c: ChatCtx = chatCtx()): HomeAgentResult {
  const build = c.build
  return {
    wf: c.wf,
    kind: c.kind,
    title: c.title,
    variants: first ? [first] : [],
    progress: first ? null : 0,
    prompt: c.prompt,
    size: c.subject === 'tree' ? TREE_SIZE : undefined,
    pick: 0,
    saved: [],
    madeOn: build.name,
    envId: build.id,
    cloud: isCloud(build)
  }
}

/** Mock pictures for other prompts: the first, then Regenerate's. */
/** The picture the builder shows for this chat's workflow (a thumb id). */
function graphThumbId(): string {
  return agentGraph() === 'tree' ? 'image_flux2' : 'template_product_placement'
}
const PICTURES = [
  'template_product_placement',
  'image_flux2',
  'image_z_image_turbo',
  'image_krea2_turbo_t2i'
].map((id) => thumb(id))

/**
 * The tree (tree.webp, 1080×607, an oak on a hillside at golden hour) and
 * its "new seeds": the same picture flipped and cropped, drawn on a canvas
 * so the viewer and Download get real files. Made once, on the first tree
 * prompt.
 */
const TREE_SIZE: [number, number] = [1080, 607]
let treeVariants: string[] = []
let treeLoad: Promise<string[]> | undefined
function treePictures(): Promise<string[]> {
  treeLoad ??= new Promise((done) => {
    const img = new Image()
    img.onload = () => {
      const [w, h] = TREE_SIZE
      const draw = (flip: boolean, zoom: number, x: number, filter: string): string => {
        const c = document.createElement('canvas')
        c.width = w
        c.height = h
        const ctx = c.getContext('2d')!
        ctx.filter = filter
        if (flip) {
          ctx.translate(w, 0)
          ctx.scale(-1, 1)
        }
        const sw = w / zoom
        const sh = h / zoom
        ctx.drawImage(img, (w - sw) * x, (h - sh) * 0.55, sw, sh, 0, 0, w, h)
        return c.toDataURL('image/webp', 0.9)
      }
      treeVariants = [
        draw(true, 1, 0.5, 'none'),
        draw(false, 1.35, 0.15, 'saturate(1.12) brightness(1.04)'),
        draw(true, 1.25, 0.8, 'hue-rotate(-8deg) brightness(0.96)')
      ]
      done(treeVariants)
    }
    img.onerror = () => done([])
    img.src = treeSrc
  })
  return treeLoad
}

/** A prompt that works on your photo: "my / this …", "put my … on …",
 *  edit, a background, relight. */
export const usesPhoto = (p: string): boolean =>
  /\b(my|this)\s+\w+|\bput\s+my\b|\bedit\b|\bbackground\b|\brelight/i.test(p)
const PORTRAIT = /\b(portrait|woman|man|face|selfie|headshot)\b/i
/** What a chat's pictures are (mock, mar/assets/mock): the photo it works
 *  on (photo chats), and its results, first then Regenerate's. Portrait
 *  pictures only for portrait prompts. */
interface Look {
  ref?: string
  pool: string[]
}
const LOOKS: [RegExp, Look][] = [
  [
    /sneaker|shoe/i,
    { ref: 'ex-reshoot-sneaker', pool: ['ex-reshoot-sneaker-after', 'asset-sneaker-dust'] }
  ],
  [
    /perfume|fragrance|bottle/i,
    { ref: 'ex-reshoot-perfume', pool: ['ex-reshoot-perfume-after', 'asset-perfume-stone'] }
  ],
  [
    /\b(room|interior|living|bedroom|kitchen)\b/i,
    { ref: 'ex-relight-room', pool: ['ex-relight-room-after'] }
  ],
  [/\b(cafe|café|restaurant)\b/i, { ref: 'ex-relight-cafe', pool: ['ex-relight-cafe-after'] }],
  [/lighthouse/i, { pool: ['asset-lighthouse-storm'] }],
  [/\b(mug|coffee|tea)\b/i, { pool: ['asset-mug-morning'] }],
  [/\b(deer|forest|woods)\b/i, { pool: ['asset-forest-deer'] }],
  [/\b(lake|mountain|alps|fjord|hike)\b/i, { pool: ['asset-alpine-lake', 'asset-fjord-hiker'] }],
  [/astronaut|space/i, { pool: ['asset-astronaut-sunflowers'] }],
  [
    /\b(city|street|neon|night|market)\b/i,
    { pool: ['asset-neon-alley', 'asset-night-market', 'krea-street-00006'] }
  ],
  [/desert|dune/i, { pool: ['asset-desert-drone', 'asset-desert-motel'] }],
  [/\b(harbor|harbour|sea|boat|ocean|beach)\b/i, { pool: ['asset-harbor-dawn'] }],
  [
    /\b(food|dish|wok|plate|citrus|fruit)\b/i,
    { pool: ['asset-wok-fire', 'asset-rooftop-plate', 'asset-citrus-flatlay'] }
  ],
  [PORTRAIT, { ref: 'asset-actor-ref', pool: ['flux-portrait-00004'] }]
]
function lookFor(prompt: string): { ref: string; pool: string[] } {
  const hit = LOOKS.find(([re]) => re.test(prompt))?.[1]
  const photo = usesPhoto(prompt)
  const pool =
    hit?.pool ??
    (photo
      ? ['product-place-00009']
      : ['asset-alpine-lake', 'asset-harbor-dawn', 'asset-desert-drone'])
  return { ref: mock(hit?.ref ?? 'packshot-clean'), pool: pool.map(mock) }
}

/** A workflow chat's picture for its prompt (mock, the same pool). */
export const pictureFor = (prompt: string): string => lookFor(prompt).pool[0]!

function firstPicture(subject = homeAgent.subject, prompt = homeAgent.prompt): string {
  return subject === 'tree' ? treeSrc : lookFor(prompt).pool[0]!
}
/** The next "new seed": one the result doesn't have yet. */
function nextPicture(
  have: string[],
  subject = homeAgent.subject,
  prompt = homeAgent.prompt
): string {
  const pool = subject === 'tree' ? [treeSrc, ...treeVariants] : lookFor(prompt).pool
  return pool.find((p) => !have.includes(p)) ?? pool[have.length % pool.length]!
}

/**
 * The palette's quick run (P3, or an app row picked in P2): an app runs the
 * prompt as it is, no agent turn. The same result card, made here.
 */
export function quickRunResult(prompt: string, app: string, build: ProtoInstance): HomeAgentResult {
  const tree = isTree(prompt)
  homeAgent.subject = tree ? 'tree' : 'other'
  homeAgent.kind = 'asset'
  if (tree) void treePictures()
  const r = reactive<HomeAgentResult>({
    kind: 'asset',
    title: tree ? 'Oak at golden hour' : app,
    variants: [],
    progress: 0,
    prompt,
    size: tree ? TREE_SIZE : undefined,
    pick: 0,
    saved: [],
    madeOn: build.name,
    envId: build.id,
    cloud: isCloud(build)
  })
  animate(r)
  setTimeout(() => {
    land(r, firstPicture(tree ? 'tree' : 'other', prompt))
    homeAgent.runs++
  }, 2600)
  return r
}

/** Regenerate: the same workflow, a new seed. No agent turn, the workflow
 *  doesn't change; the new picture joins the result as a variant. */
export function regenerateResult(r: HomeAgentResult): void {
  if (r.progress !== null) return
  animate(r)
  setTimeout(() => {
    // The result's own subject (a tree has its size), whatever chat is open.
    land(r, nextPicture(r.variants, r.size ? 'tree' : 'other', r.prompt))
    // This chat's (an open chat's result) Cloud run on paid credits.
    if (homeAgent.messages.some((m) => m.result === r)) spendRun(r.cloud)
    homeAgent.runs++
  }, 1800)
}

const slug = (t: string): string =>
  t
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')

/** Show a variant large. */
export function pickVariant(r: HomeAgentResult, i: number): void {
  if (i >= 0 && i < r.variants.length) r.pick = i
}

/** A variant as one of Mar's assets (pages/assetsStore), for her viewer. */
export function resultAsset(r: HomeAgentResult, i = r.pick): MarAsset {
  const name = `${slug(r.title)}_${String(i + 1).padStart(5, '0')}.png`
  // The viewer's Generation details show this chat's prompt (and size).
  knownFacts.set(name, { prompt: r.prompt, size: r.size })
  return {
    id: `ha-${slug(r.title)}-${i + 1}`,
    name,
    type: 'image',
    source: r.cloud ? 'cloud' : 'local',
    src: r.variants[i],
    size: '2.4 MB',
    sizeMb: 2.4,
    age: 0,
    when: 'Just now',
    envId: r.envId
  }
}
export const resultAssets = (r: HomeAgentResult): MarAsset[] =>
  r.variants.map((_, i) => resultAsset(r, i))

/** Save to Assets: the variant joins Desktop's Assets. */
export function saveResult(r: HomeAgentResult, i = r.pick): void {
  if (r.saved.includes(i)) return
  r.saved.push(i)
  assets.items.unshift(resultAsset(r, i))
  toast('Saved to Assets')
}

/** The asset viewer's Open workflow: the way into ComfyUI from a result
 *  (D zooms its graph in). Already in ComfyUI, it's the canvas behind. */
export function openResultWorkflow(): void {
  if (homeAgent.handoff && proto.activeTab !== 'home') {
    toast('Its workflow is the one on this canvas')
    return
  }
  openHomeAgentInComfy()
}

/** Routes with the graph beside the chat: D (there from the start) and
 *  B (Alex 11-11: closed until Show workflow or ⋯ › Open workflow). */
export const sidePanel = computed(() => homeAgent.route === 'split' || homeAgent.route === 'result')

/** Route B's Show workflow / Hide workflow under the latest result. */
export function toggleResultWorkflow(): void {
  // The app showing: Show workflow brings the graph back, open.
  if (homeAgent.showApp && homeAgent.graphOpen) homeAgent.showApp = false
  else homeAgent.graphOpen = !homeAgent.graphOpen
}

/**
 * The asset card's ⋯ › Open workflow (and its viewer's). Routes B and D, full
 * screen: the graph beside the chat is the workflow, so it comes back if
 * closed, or pulses if it's already there. Elsewhere, as before.
 */
export function showResultWorkflow(): void {
  homeAgent.showApp = false
  if (sidePanel.value && !homeAgent.handoff && proto.page === 'agent') {
    if (homeAgent.graphOpen) homeAgent.graphPulse++
    else homeAgent.graphOpen = true
    return
  }
  openResultWorkflow()
}

const TREE_PROMPT =
  'An old oak alone on a hillside at golden hour, low sun through the leaves, soft haze over the valley, wide landscape, natural colour'

/** The agent's graph, for its own MarGraph (the route D preview and
 *  ComfyUI's tab of this chat) and the workflow card's cover: three nodes,
 *  the picture in Output once it has run. Undefined for anything else,
 *  which keeps Mar's canvas. */
export function agentCanvas(workflow: string): ReturnType<typeof createCanvas> | undefined {
  const sub = subCanvas(workflow)
  if (sub) return sub
  // The entry this graph is (the panel's or a tab's), else the chat's.
  const w =
    homeAgent.workflows.find((x) => x.title === workflow) ??
    (workflow === homeAgent.title ? currentWorkflow.value : undefined)
  if (!w) return undefined
  const kind = agentGraph(w)
  if (!kind) return undefined
  const output = outputOf(w)
  const g = canvasFor(w, kind, output)
  if (g) applyControls(g.nodes, w)
  return g
}
/** A chat workflow's settings, on its nodes. */
export function applyControls(nodes: { controls: unknown[] }[], w: ChatWorkflow): void {
  for (const n of nodes)
    for (const c of n.controls as { key?: string; value?: unknown; options?: string[] }[])
      if (c.key && w.controls?.[c.key] && (!c.options || c.options.includes(w.controls[c.key]!)))
        c.value = w.controls[c.key]
}
function canvasFor(
  w: ChatWorkflow,
  kind: AgentGraph,
  output: string | undefined
): ReturnType<typeof createCanvas> | undefined {
  const link = (from: string, to: string): Link => ({
    id: `${from}>${to}:0`,
    from,
    out: 0,
    to,
    in: 0
  })
  const out = createNode('output', 780, 60, 'out')
  out.chip = 'Last run'
  if (kind === 'upscale') {
    const src = createNode('image', 40, 60, 'src')
    src.image = w.input ?? PICTURES[0]
    src.chip = w.input ? 'your picture' : 'product.png'
    const up = createNode('upscale', 400, 60, 'up')
    // No picture of its own (as in Mar's): Output shows the result.
    up.image = undefined
    // Its own result, or empty before it runs (never another chat's).
    out.image = output
    return {
      nodes: [src, up, out],
      links: [link('src', 'up'), link('up', 'out')],
      groups: []
    }
  }
  // A photo chat: Mar's 6 nodes, filled with this chat (its prompt, its
  // photo, its picture); her Relight settings stay.
  if (kind === 'photo') {
    const g = createCanvas()
    const look = lookFor(w.prompt)
    for (const n of g.nodes) {
      if (n.id === 'prompt') n.text = w.prompt
      if (n.id === 'ref') {
        // The user's own picture (@ or attached), else the mock's.
        n.image = w.input ?? look.ref
        n.chip = 'your photo'
      }
      // No picture of its own (Output shows the result), as elsewhere.
      if (n.id === 'gen') n.image = undefined
      if (n.id === 'out') n.image = output ?? look.pool[0]
    }
    return g
  }
  const prompt = createNode('prompt', 40, 60, 'prompt')
  const gen = createNode('generate', 400, 60, 'gen')
  gen.title = 'Generate'
  // No picture of its own: the result twice reads as a mistake (as in Mar's).
  gen.image = undefined
  if (kind === 'tree') {
    prompt.text = TREE_PROMPT
    const aspect = gen.controls.find((c) => c.kind === 'seg' && c.key === 'aspect')
    if (aspect && aspect.kind === 'seg') aspect.value = '16:9'
    gen.chip = '16:9 · 1K'
    out.image = treeSrc
    out.w = 380
    out.body = 214
  } else {
    prompt.text = w.prompt
    // Never another chat's picture: a new workflow's Output is its own test
    // run's, or empty before it runs.
    out.image = kind === 'text' ? (output ?? lookFor(w.prompt).pool[0]) : output
  }
  return {
    nodes: [prompt, gen, out],
    links: [link('prompt', 'gen'), link('gen', 'out')],
    groups: []
  }
}

/** The picture the open chat's graph shows on Output: its latest picture's
 *  chosen variant (Regenerate moves it). */
/** A workflow's latest picture (its chosen variant): its Output node. */
function outputOf(w: ChatWorkflow): string | undefined {
  const r = [...homeAgent.messages]
    .reverse()
    .find((m) => !!m.result?.variants.length && (m.result.wf ?? 0) === w.id)?.result
  return r ? r.variants[r.pick] : undefined
}
/** The shown workflow's picture (Regenerate, a variant picked move it). */
export const agentOutput = computed<string | undefined>(() => outputOf(currentWorkflow.value))

/** "3 nodes · Upscale 2×": a workflow's size and what it does. */
export function workflowMeta(id?: number): string {
  const w = homeAgent.workflows.find((x) => x.id === id) ?? currentWorkflow.value
  const g = agentGraph(w)
  const does =
    g === 'upscale'
      ? `Upscale ${w.controls?.scale ?? '2×'}`
      : g === 'photo'
        ? 'Edit with relight'
        : 'Text to image'
  return `${g === 'photo' || !g ? WORKFLOW.nodes : 3} nodes · ${does}`
}

/** The switcher (header, side panel): show this workflow. */
export function selectWorkflow(id: number): void {
  homeAgent.wf = id
  homeAgent.showApp = false
}
let nextWf = 1
/** A new entry, shown at once. */
function addWorkflow(w: Omit<ChatWorkflow, 'id'>): ChatWorkflow {
  const e = {
    id: nextWf++,
    ...w,
    title: numbered(
      w.title,
      homeAgent.workflows.map((x) => x.title)
    )
  }
  homeAgent.workflows.push(e)
  homeAgent.wf = e.id
  return e
}

/** Make an app (the workflow card's button, "make an app" in the chat):
 *  Mar's app builder (appFlow.ts, her `startFrom`), in this chat (Alex
 *  11-12, "Yes, merge them"). Her turns land in one message here (`app`),
 *  her card and steps as she has them, and the side panel shows the app
 *  as it's built. One app per chat: asked again, the agent shows it. */
export function makeAppFromResult(wf?: number): void {
  if (homeAgent.busy || flow.busy) return
  // From ComfyUI's Agent panel: the builder needs the side preview.
  if (proto.page !== 'agent') goFullScreen()
  if (homeAgent.app) {
    showApp()
    const name = flow.draft?.name ?? 'the app'
    say({
      role: 'agent',
      text: `This chat already makes an app: **${name}**. It's in the panel beside us.`
    })
    return
  }
  if (wf !== undefined && homeAgent.workflows.some((w) => w.id === wf)) selectWorkflow(wf)
  const w = currentWorkflow.value
  startFrom(
    {
      name: w.title,
      // The chat's own picture: this workflow's last result, or what it works on.
      thumbId: outputOf(w) ?? w.input ?? graphThumbId(),
      nodes: graphNodes.value,
      settings: agentGraph() === 'upscale' ? 2 : 8,
      model: graphModel.value,
      lastRun: 'Just now'
    },
    // Its Make an app was the click: her builder skips its own card, and
    // the app is this workflow's.
    { home: appDraft() }
  )
  // Named after its workflow, so the switcher tells them apart.
  if (flow.draft)
    flow.draft.name = numbered(
      `${w.title} app`,
      LIB.map((a) => a.name)
    )
  // Her try and publish steps, about this workflow (not her relight mock).
  // An app runs on Comfy Cloud (her publish checks), whatever the chat's build.
  flow.homeRun = { nodes: graphNodes.value, build: 'Comfy Cloud', cost: '6 credits' }
  homeAgent.app = { wf: w.id }
  say({ role: 'agent', text: '', app: true })
  showApp()
}
/** The switcher (and Make an app): the side panel shows the app. B2 has
 *  no side panel but opens one for the app (driver 11-12). */
export function showApp(): void {
  if (!homeAgent.app) return
  homeAgent.showApp = true
  homeAgent.graphOpen = true
}
/** The app is being built (not live yet): the composer talks to it. */
export const appBuilding = computed(
  () => !!homeAgent.app && flow.home && flow.stage !== 'live' && flow.messages.length > 0
)

/** What people change in this chat's workflow, read off its nodes: an
 *  image input, the prompt, and each node's choices (not the model, the
 *  seed or the output's format). */
function appDraft(): HomeAppDraft {
  const nodes = agentCanvas(currentWorkflow.value.title)?.nodes ?? []
  const fields: Field[] = []
  nodes.forEach((n, i) => {
    if (n.kind === 'output') return
    const node = `${n.title} #${i + 1}`
    if (n.kind === 'image')
      fields.push({ id: 'image', label: 'Image', kind: 'image', node, on: true, accept: 'image' })
    if (n.kind === 'prompt')
      fields.push({
        id: 'prompt',
        label: 'Prompt',
        kind: 'text',
        node,
        on: true,
        placeholder: 'Describe the picture'
      })
    for (const c of n.controls)
      if ((c.kind === 'seg' || c.kind === 'combo') && c.key !== 'seed')
        fields.push({
          id: c.key,
          label: c.name,
          kind: 'choice',
          node,
          on: true,
          options: c.options,
          value: c.value,
          control: 'select'
        })
  })
  const names = fields.map((f) => `the ${f.label.toLowerCase()}`)
  const changes =
    names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names.at(-1)}` : (names[0] ?? '')
  return {
    blurb:
      agentGraph() === 'upscale'
        ? 'Drop an image, get it back sharper.'
        : 'Describe a picture, get it in a few seconds.',
    fields,
    changes
  }
}
// ── Workflow in ComfyUI only (Alex 11-10) ──

export const promoting = computed(() => homeAgent.route === 'promote')

/** Every way into ComfyUI ends with one arrow, by Mar's rule (CreateMenu's
 *  Open ComfyUI): → in the Desktop app, where ComfyUI opens as a tab of
 *  the same window; ↗ only in a browser, where it leaves for a new tab. */
export const comfyArrow = computed(() => (onCloud.value ? ArrowUpRight : ArrowRight))

/** The chat's build: where Continue in ComfyUI goes. */
export const chatBuild = computed(
  () => instances.value.find((i) => i.id === homeAgent.envId) ?? undefined
)
/** The build this chat runs on: locked when it started (Alex 11-11, "lock
 *  and trim"); before that, the picker's. Switching mid-chat: later. */
function chatInst(): ProtoInstance {
  return chatBuild.value ?? activeInstance.value
}
/** What Continue in ComfyUI says about that build: ready (Cloud, or a
 *  running build: the pre-warm idea), how long it takes to start, set up,
 *  or sign in first. */
export const continueStatus = computed(() => {
  if (!proto.signedIn) return 'Sign in first'
  const b = chatBuild.value
  if (!b) return 'Set up'
  if (b.kind === 'cloud' || b.state === 'running') return `Ready on ${b.name}`
  return `Starts ${b.name} · ~20 s`
})
export function continueInComfy(): void {
  if (!proto.signedIn)
    return requireLogin('Sign in to continue in ComfyUI', 'Your chat stays here.')
  if (!chatBuild.value) return hostActions.newInstance()
  openHomeAgentInComfy()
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
  homeAgent.envId = 'cloud'
  const card = homeAgent.messages.find((m) => m.setup === 'pick' && !m.setupDone)
  if (card) card.setupDone = true
  say({ role: 'user', text: 'Run it on Comfy Cloud' })
  setTimeout(next, 300)
}

/** A build picked in Runs on ("Choose where ▾"): picked; an open "Pick
 *  where to run" card resolves and the agent goes on. */
export function pickedBuild(): void {
  homeAgent.picked = true
  const card = homeAgent.messages.find((m) => m.setup === 'pick' && !m.setupDone)
  if (!card) return
  // Only a chat waiting on its pick takes it: a started chat stays locked
  // (Home's picker is for the next chat).
  homeAgent.envId = activeInstance.value.id
  card.setupDone = true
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
      text:
        homeAgent.kind === 'workflow'
          ? 'This is your workflow on the canvas. Press Run to try it, or ask me here.'
          : 'This is the workflow that made your image. To change the look, edit the text in the Prompt node and press Run. Or ask me here.'
    })
  // D: the graph beside the chat zooms into ComfyUI (the same thing, bigger).
  if (sidePanel.value && homeAgent.graphOpen && !homeAgent.handoff && proto.page === 'agent')
    return moveToComfy('zoom')
  homeAgent.handoff = true
  hostActions.launch(chatInst(), currentWorkflow.value.title)
}

/** ComfyUI's Agent panel › expand: back to this chat, full screen. */
export function homeAgentFullScreen(): void {
  goFullScreen()
}

/** How far the agent's workflow is on the canvas (reveal.css): nodes as
 *  it picks them, links once wired, pictures once it has run. Before the
 *  build starts (route A's start-up) the canvas is empty. */
export const buildProgress = computed(() => {
  const ran = homeAgent.messages.some((m) => m.result)
  const all = graphNodes.value
  const m = homeAgent.messages.find((x) => x.steps?.some(isWiredStep))
  if (!m) return { nodes: ran ? all : 0, wired: ran, ran }
  const done = m.pending ? (m.shown ?? 0) : m.steps!.length
  const at = m.steps!.findIndex(isWiredStep) + 1
  const wired = done >= at
  return { nodes: wired ? all : Math.floor((done / at) * all), wired, ran }
})
