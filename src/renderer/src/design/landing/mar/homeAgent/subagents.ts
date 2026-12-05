import { computed, reactive } from 'vue'
import { createNode, type Link } from '../graph/canvasData'
import { activeInstance, closeTab, go, hostActions, instances, proto, toast } from '../../useProto'
import { thumb } from '../../mock'
import { mock } from '../assets/mock'

/**
 * Homepage Agent (DES-1328) · M3 with subagents (Alex 12-04): a lead chat
 * splits a request into subchats, each an agent working on a workflow in
 * the ComfyUI pane beside the chat (DES-1270 round 30's actors, TapNow's
 * front desk). All mocked: two scripted scenarios on timers.
 */
export type SubScenario = 'off' | 'twoWorkflows' | 'twoAgents' | 'flowsUp' | 'custom'
export const SUB_SCENARIOS: { value: SubScenario; label: string }[] = [
  { value: 'off', label: 'Off' },
  { value: 'twoWorkflows', label: 'Two workflows' },
  { value: 'twoAgents', label: 'Two agents, one workflow' },
  { value: 'flowsUp', label: 'Request flows up' }
]

export type SubStatus = 'working' | 'needs' | 'done' | 'failed'
export interface SubChoice {
  label: string
  note?: string
  cost?: number
}
/** What a workflow chat made: its picture or video (mock). Generic chats
 *  take a picture for their prompt (HomeSubResult). */
export interface SubOutput {
  video?: boolean
  src?: string
  meta: string
}
export interface SubAgent {
  id: string
  /** The agent's hue (Mar's oklch(… var(--h)) pattern): no names (Alex
   *  12-04), the colour keeps two at work apart. */
  hue: number
  /** The chat's title: its workflow's topic ("Product shot"). */
  task: string
  workflow: string
  /** The node group it works on. */
  nodes: string[]
  steps: string[]
  after: string[]
  question?: { text: string; choices: SubChoice[] }
  result: string
  brief: string
  status: SubStatus
  step: string
  answer?: string
  undone?: boolean
  /** Steps it has finished, for its thread. */
  log: string[]
  replies: { from: 'you' | 'agent'; text: string; startedSub?: string }[]
  /** Context you added to its brief. */
  extra: string[]
  output?: SubOutput
  /** When it started and finished (ms), for the side panel's times. */
  startedAt: number
  finishedAt?: number
}
export interface LeadLine {
  /** done: a workflow chat finished; the main chat shows its cards. */
  kind: 'you' | 'agent' | 'started' | 'done' | 'summary'
  text: string
  sub?: string
}

type Script = Omit<
  SubAgent,
  'status' | 'step' | 'log' | 'replies' | 'extra' | 'startedAt' | 'finishedAt'
> & {
  /** When it asks (ms after it starts), if it asks. */
  asksAt?: number
  /** When it finishes (ms after it starts, or after your answer). */
  doneAt: number
}
interface Scenario {
  prompt: string
  title: string
  plan: string
  summary: string
  /** The workflows the pane can show, in switcher order. */
  workflows: string[]
  subs: Script[]
  /** One workflow: a short reply and its Started line; you stay in the
   *  orchestrator (Alex 12-04), and open the workflow chat by choice. */
  oneShot?: boolean
  /** Scripted: you ask a workflow chat for something else. */
  flowUp?: { sub: string; at: number; text: string }
}

export const SCENARIOS: Record<Exclude<SubScenario, 'off' | 'custom'>, Scenario> = {
  flowsUp: undefined as unknown as Scenario,
  twoWorkflows: {
    prompt: 'Make a product shot and a matching video',
    title: 'Product shot + video',
    plan: "On it. I'll split this into two tasks and run them side by side.",
    summary: 'Both are ready: the product shot on marble, and a 5 s video that matches it.',
    workflows: ['Product shot', 'Product video'],
    subs: [
      {
        id: 'ada',
        hue: 245,
        task: 'Product shot',
        workflow: 'Product shot',
        nodes: ['ps-bg', 'ps-gen'],
        steps: ['Cutting out the sneaker…', 'Setting up a marble pedestal…', 'Rendering the shot…'],
        after: [],
        result: 'Sneaker on marble, 4:5 · 2 nodes added',
        brief: 'Make a clean product shot of the sneaker on a marble pedestal, soft daylight.',
        output: { src: thumb('template_product_placement'), meta: '4:5 · just now' },
        doneAt: 6000
      },
      {
        id: 'milo',
        hue: 305,
        task: 'Matching video',
        workflow: 'Product video',
        nodes: ['pv-vid'],
        steps: ['Reading the product shot…', 'Choosing a camera move…'],
        after: ['Rendering 5 s of video…'],
        question: {
          text: 'Which camera move for the video?',
          choices: [
            { label: 'Slow orbit', note: 'Recommended', cost: 12 },
            { label: 'Push in', cost: 10 },
            { label: 'Keep it still', cost: 6 }
          ]
        },
        result: '5 s video, 16:9, matches the shot',
        brief: 'Make a 5 s video that matches the product shot: same sneaker, same light.',
        output: {
          video: true,
          src: thumb('template_product_placement'),
          meta: 'Video · 5 s · 16:9'
        },
        asksAt: 2600,
        doneAt: 2500
      }
    ]
  },
  twoAgents: {
    prompt: 'Fix the faces and upscale the result',
    title: 'Faces + upscale',
    plan: 'On it. Two agents will work on this workflow at once: one on the faces, one on the upscale.',
    summary: 'Both are done: the faces are fixed and the result is upscaled 4×.',
    workflows: ['Portrait fix'],
    subs: [
      {
        id: 'ada',
        hue: 245,
        task: 'Face fix',
        workflow: 'Portrait fix',
        nodes: ['pf-face'],
        steps: ['Finding the faces…', 'Adding a face detailer…', 'Matching skin tones…'],
        after: [],
        result: 'Face detailer added · 2 faces fixed',
        brief: 'Fix the faces in the generated portrait. Keep the pose and the light.',
        output: { src: mock('flux-portrait-00004'), meta: '2 faces fixed · just now' },
        doneAt: 6000
      },
      {
        id: 'milo',
        hue: 305,
        task: 'Upscale',
        workflow: 'Portrait fix',
        nodes: ['pf-up', 'pf-out'],
        steps: ['Checking the output size…'],
        after: ['Swapping the upscaler…'],
        question: {
          text: 'Which upscaler should I use?',
          choices: [
            { label: '4x-UltraSharp', note: 'Recommended', cost: 8 },
            { label: 'RealESRGAN 2×', cost: 4 },
            { label: 'Keep the current size' }
          ]
        },
        result: 'Upscaled 4× with 4x-UltraSharp',
        brief: 'Upscale the fixed portrait. Ask me before picking a model.',
        output: { src: mock('flux-portrait-00004'), meta: '4× · 4096 × 5120' },
        asksAt: 2400,
        doneAt: 2500
      }
    ]
  }
}
SCENARIOS.flowsUp = {
  prompt: 'Make a product shot of the sneaker on marble',
  title: 'Sneaker product shot',
  plan: '',
  summary: 'Both are ready: the product shot, and the matching video you asked for.',
  workflows: ['Product shot', 'Product video'],
  subs: [SCENARIOS.twoWorkflows.subs[0]!],
  oneShot: true,
  flowUp: { sub: 'ada', at: 3800, text: 'Also make a matching video' }
}

export const subagents = reactive({
  scenario: 'off' as SubScenario,
  /** A run from any prompt (one workflow chat). */
  custom: null as Scenario | null,
  lead: [] as LeadLine[],
  subs: [] as SubAgent[],
  /** The Agent page is showing the lead or a subchat (not another chat). */
  shown: false,
  /** The chat shown: the lead, or a subchat's id. */
  selected: 'lead',
  /** The workflow the pane shows while the lead is selected. */
  leadWorkflow: '',
  /** Workflows ⌄ picked one: the pane shows it, whichever chat is open. */
  paneOverride: '',
  /** The side panel (Workflows and Generated), closed by default. */
  panel: false,
  /** Arrivals (done or needs-you) when the panel last closed, for its
   *  count of what's new. */
  panelSeen: 0,
  /** Show in chat: the workflow chat whose result flashes. */
  flash: '',
  /** The lead chat's name (its header's Rename changes it). */
  title: '',
  /** The build the whole run stays on (Alex 12-04: one chat, one build):
   *  the lead, its subchats and every workflow they make. */
  buildId: ''
})

export const subScenario = computed(() =>
  subagents.scenario === 'off'
    ? undefined
    : subagents.scenario === 'custom'
      ? (subagents.custom ?? undefined)
      : SCENARIOS[subagents.scenario]
)
/** Each launched chat's script, for its answers. */
const scripts = new Map<string, Script>()
/** The run's build. */
export const subBuild = computed(
  () => instances.value.find((i) => i.id === subagents.buildId) ?? activeInstance.value
)
/** Opens a workflow (the pane's) as a tab in the run's build's ComfyUI. */
export function openSubWorkflow(workflow = paneWorkflow.value): void {
  hostActions.launch(subBuild.value, workflow)
}
export const selectedSub = computed(() => subagents.subs.find((s) => s.id === subagents.selected))
/** The workflow in the pane. */
export const paneWorkflow = computed(
  () => subagents.paneOverride || selectedSub.value?.workflow || subagents.leadWorkflow
)

const ORDER: Record<SubStatus, number> = { needs: 0, failed: 1, working: 2, done: 3 }
/** Subchats for the sidebar: needs-you first among siblings. */
export const sortedSubs = computed(() =>
  [...subagents.subs].sort((a, b) => ORDER[a.status] - ORDER[b.status])
)
/** "2 working · 1 needs you" under the lead. */
export const rollUp = computed(() => {
  const n = (s: SubStatus): number => subagents.subs.filter((x) => x.status === s).length
  return [
    n('needs') && `${n('needs')} needs you`,
    n('failed') && `${n('failed')} failed`,
    n('working') && `${n('working')} working`
  ]
    .filter(Boolean)
    .join(' · ')
})

let timers: ReturnType<typeof setTimeout>[] = []
const later = (ms: number, run: () => void): void => {
  timers.push(setTimeout(run, ms))
}
function clearTimers(): void {
  timers.forEach(clearTimeout)
  timers = []
}

function walk(sub: SubAgent, steps: string[], every: number): void {
  steps.forEach((step, i) => later(i * every, () => sub.status === 'working' && (sub.step = step)))
  steps.forEach((step, i) =>
    later((i + 1) * every, () => sub.status === 'working' && sub.log.push(step))
  )
}

function finish(sub: SubAgent): void {
  if (sub.status !== 'working') return
  sub.status = 'done'
  sub.step = ''
  sub.finishedAt = Date.now()
  if (sub.task === VAGUE) {
    sub.task = uniqueTask('Text to image', sub.id)
    sub.result = sub.result.replace(VAGUE, sub.task)
    if (subagents.title === VAGUE_LEAD)
      subagents.title = `${VAGUE_LEAD} for ${sub.task.toLowerCase()}`
  }
  subagents.lead.push({ kind: 'done', text: sub.task, sub: sub.id })
  if (subagents.subs.every((s) => s.status === 'done') && subScenario.value?.summary)
    subagents.lead.push({ kind: 'summary', text: subScenario.value.summary })
}

function launch(script: Script): void {
  if (scripts.has(script.id)) return
  scripts.set(script.id, script)
  subagents.subs.push({
    ...script,
    status: 'working',
    step: script.steps[0] ?? '',
    log: [],
    replies: [],
    extra: [],
    startedAt: Date.now()
  })
  const live = subagents.subs[subagents.subs.length - 1]!
  subagents.lead.push({ kind: 'started', text: script.task, sub: script.id })
  if (script.asksAt !== undefined) {
    walk(live, script.steps, Math.max(800, script.asksAt / Math.max(1, script.steps.length)))
    later(script.asksAt, () => {
      if (live.status === 'working') {
        live.status = 'needs'
        live.step = live.question?.text ?? ''
      }
    })
  } else {
    walk(live, script.steps, script.doneAt / (script.steps.length + 0.5))
    later(script.doneAt, () => finish(live))
  }
}

/** A new run is a new chat: the last run's workflow tabs close, so the
 *  title bar doesn't keep its workflow's name. */
function closeRunTabs(): void {
  const made = new Set(subagents.subs.map((s) => s.workflow))
  proto.tabs.filter((t) => made.has(t.workflow)).forEach((t) => closeTab(t.id))
}

/** Starts a scenario on the Agent page, its lead selected. */
export function startSubScenario(id: SubScenario): void {
  closeRunTabs()
  clearTimers()
  scripts.clear()
  subagents.scenario = id
  subagents.lead = []
  subagents.subs = []
  subagents.selected = 'lead'
  subagents.shown = true
  subagents.paneOverride = ''
  subagents.panelSeen = 0
  subagents.flash = ''
  const s = subScenario.value
  if (!s) return
  subagents.leadWorkflow = s.workflows[0] ?? ''
  subagents.title = s.title
  subagents.buildId = activeInstance.value.id
  subagents.lead.push({ kind: 'you', text: s.prompt })
  proto.mode = 'agent'
  go('agent')
  if (s.oneShot) {
    subagents.lead.push({ kind: 'agent', text: "On it. I've started a workflow chat for this." })
    launch(s.subs[0]!)
  } else {
    later(700, () => subagents.lead.push({ kind: 'agent', text: s.plan }))
    s.subs.forEach((script, i) => later(1100 + i * 300, () => launch(script)))
  }
  const up = s.flowUp
  if (up) later(up.at, () => replyToSub(up.sub, up.text))
}

/** M2/M3: a prompt to the orchestrator. A scripted request runs its
 *  scenario; anything else starts one workflow chat, and you stay here. */
export function orchestrate(prompt: string): void {
  const known = scenarioFor(prompt)
  if (known !== 'off') return startSubScenario(known)
  const title = taskTitle(prompt)
  subagents.custom = {
    prompt,
    title: title === VAGUE ? VAGUE_LEAD : title,
    plan: '',
    summary: '',
    workflows: [title],
    oneShot: true,
    subs: [genericScript('ada', 245, title, prompt)]
  }
  startSubScenario('custom')
}

function taskTitle(prompt: string): string {
  const t = prompt
    .replace(
      /^\s*(please\s+)?(also\s+)?(create|make|generate|build|render|do)\s+(me\s+)?(an?\s+|the\s+)?((image|picture|photo)\s+of\s+)?(an?\s+|the\s+)?/i,
      ''
    )
    .replace(/[^\p{L}\p{N}\s'-]/gu, '')
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 6)
    .join(' ')
  return t && !WEAK.test(t) ? t.charAt(0).toUpperCase() + t.slice(1) : VAGUE
}
/** Too vague to name ("build workflow"): New workflow, retitled once the
 *  agent knows what it made. */
const VAGUE = 'New workflow'
/** The orchestrator's title for a vague ask (Alex 12-04), completed with
 *  what it made ("Create a workflow for text to image"). */
const VAGUE_LEAD = 'Create a workflow'
const WEAK = /^(a |an |the )?(new )?(workflow|something|it|this|that|image|picture|one)s?$/i

const SLOTS = [
  ['milo', 305],
  ['juno', 20],
  ['rex', 160]
] as const
function genericScript(id: string, hue: number, task: string, brief: string): Script {
  return {
    id,
    hue,
    task,
    workflow: task,
    nodes: ['gen'],
    steps: ['Reading the brief…', 'Picking the nodes…', 'Wiring the workflow…', 'Test run…'],
    after: [],
    result: `${task} · ready`,
    brief,
    doneAt: 5200
  }
}

/** A title no other workflow chat has: "Name (2)" for a repeat. */
function uniqueTask(task: string, self?: string): string {
  const taken = (t: string): boolean => subagents.subs.some((s) => s.id !== self && s.task === t)
  if (!taken(task)) return task
  let n = 2
  while (taken(`${task} (${n})`)) n++
  return `${task} (${n})`
}

/** A message to the orchestrator: a new request starts a sibling workflow
 *  chat, as the first one did; anything else is noted for the agents. */
export function askOrchestrator(text: string): void {
  subagents.lead.push({ kind: 'you', text })
  const asks =
    /\b(create|make|generate|build|render|add|another|new)\b/i.test(text) && !/\?\s*$/.test(text)
  if (!asks) {
    later(600, () =>
      subagents.lead.push({ kind: 'agent', text: "Noted. I'll pass that to the agents." })
    )
    return
  }
  const pick = SLOTS.find(([id]) => !scripts.has(id))
  const title = taskTitle(text)
  const script = genericScript(
    pick?.[0] ?? `w${scripts.size}`,
    pick?.[1] ?? 90,
    title === VAGUE ? title : uniqueTask(title),
    text
  )
  later(600, () => {
    subagents.lead.push({
      kind: 'agent',
      text: "On it. I've started another workflow chat for this."
    })
    launch(script)
  })
}

/** A workflow chat asked for another workflow: it asks the orchestrator,
 *  which starts a sibling chat (requests flow up). */
function flowUp(from: SubAgent, text: string): void {
  const task = taskTitle(text)
  const known = SCENARIOS.twoWorkflows.subs.find(
    (x) => x.id !== from.id && /video/i.test(text) && /video/i.test(x.task)
  )
  const pick = SLOTS.find(([id]) => !scripts.has(id))
  const script =
    known && !scripts.has(known.id)
      ? known
      : genericScript(pick?.[0] ?? `w${scripts.size}`, pick?.[1] ?? 90, task, text)
  later(700, () => {
    from.replies.push({
      from: 'agent',
      text: 'Asked the orchestrator to start',
      startedSub: script.id
    })
    launch(script)
  })
}

/** Your answer to a subagent's question (canvas popover or its thread). */
export function answerSub(id: string, choice: string): void {
  const sub = subagents.subs.find((s) => s.id === id)
  const script = scripts.get(id)
  if (!sub || !script || sub.status !== 'needs') return
  sub.answer = choice
  sub.status = 'working'
  sub.log.push(`You picked: ${choice}`)
  sub.step = script.after[0] ?? 'Working…'
  walk(sub, script.after, script.doneAt / (script.after.length + 0.5))
  later(script.doneAt, () => finish(sub))
}

export function selectSubChat(id: string): void {
  subagents.paneOverride = ''
  subagents.selected = id
  subagents.shown = true
  proto.mode = 'agent'
  go('agent')
}

export function undoSub(id: string): void {
  const sub = subagents.subs.find((s) => s.id === id)
  if (!sub) return
  sub.undone = true
  toast(`Undid the change in ${sub.task}`)
}

/** A message typed into a subchat: noted, and folded into its work. */
export function replyToSub(id: string, text: string): void {
  const sub = subagents.subs.find((s) => s.id === id)
  if (!sub || !text.trim()) return
  sub.replies.push({ from: 'you', text })
  if (/\balso\b/i.test(text)) return flowUp(sub, text)
  later(600, () => sub.replies.push({ from: 'agent', text: "Got it. I'll fold that in." }))
}

/** Edit brief › Add context: a line under the brief, for this chat only. */
export function addBriefContext(id: string, text: string): void {
  const sub = subagents.subs.find((s) => s.id === id)
  if (sub && text.trim()) sub.extra.push(text.trim())
}
/** The workflow chat working on a ComfyUI tab's workflow (the selected
 *  one first), for that tab's Agent panel. */
export function subOfWorkflow(workflow: string): SubAgent | undefined {
  const on = subagents.subs.filter((s) => s.workflow === workflow)
  return on.find((s) => s.id === subagents.selected) ?? on[0]
}

/** A picture or video to show: a scripted output, or an ask for one.
 *  A workflow ask ("build / generate a workflow") shows only its workflow
 *  card (Alex 12-04). */
export const madeMedia = (s: SubAgent): boolean =>
  !!s.output || !/\b(build|workflow|pipeline)\b/i.test(s.brief)

/** Done or needs-you so far: the panel toggle counts what's new. */
export const arrivals = computed(
  () => subagents.subs.filter((s) => s.status === 'done' || s.status === 'needs').length
)
export function togglePanel(open = !subagents.panel): void {
  subagents.panel = open
  subagents.panelSeen = arrivals.value
}
/** Lightbox › Show in chat: that workflow chat, its result flashed. */
export function showInChat(id: string): void {
  selectSubChat(id)
  subagents.flash = ''
  void Promise.resolve().then(() => (subagents.flash = id))
}

export function stopSubScenario(): void {
  clearTimers()
  scripts.clear()
  subagents.scenario = 'off'
  subagents.lead = []
  subagents.subs = []
  subagents.selected = 'lead'
  subagents.shown = false
}

/** Which scenario a prompt asks for, if any. */
export function scenarioFor(prompt: string): SubScenario {
  const p = prompt.toLowerCase()
  if (/product shot/.test(p) && /video/.test(p)) return 'twoWorkflows'
  if (/face/.test(p) && /upscale/.test(p)) return 'twoAgents'
  return 'off'
}

const link = (from: string, to: string, inp = 0): Link => ({
  id: `${from}>${to}:${inp}`,
  from,
  out: 0,
  to,
  in: inp
})

/** The scenarios' graphs, by workflow title (MarGraph seeds from these). */
export function subCanvas(workflow: string): ReturnType<typeof productShot> | undefined {
  if (workflow === 'Product shot') return productShot()
  if (workflow === 'Product video') return productVideo()
  if (workflow === 'Portrait fix') return portraitFix()
  const sub = subagents.subs.find((s) => s.workflow === workflow)
  return sub ? promptGraph(sub) : undefined
}

/** Any other workflow chat's graph: its prompt into a generate node, so the
 *  canvas matches what was asked (video asks get a video node). */
function promptGraph(sub: SubAgent): ReturnType<typeof productShot> {
  const prompt = createNode('prompt', 40, 60, 'pg-prompt')
  prompt.text = sub.brief
  const video = /\b(video|clip|animat\w*)\b/i.test(sub.brief)
  const gen = createNode(video ? 'generateVideo' : 'generate', 420, 60, 'pg-gen')
  gen.title = sub.workflow
  if (!video) gen.chip = '4:5 · 1K'
  const out = createNode('output', 800, 60, 'pg-out')
  return {
    nodes: [prompt, gen, out],
    links: [link('pg-prompt', 'pg-gen'), link('pg-gen', 'pg-out')],
    groups: []
  }
}

function productShot(): { nodes: ReturnType<typeof createNode>[]; links: Link[]; groups: [] } {
  const src = createNode('image', 40, 60, 'ps-src')
  src.image = thumb('template_product_placement')
  src.chip = 'sneaker.png'
  const bg = createNode('removeBg', 430, 60, 'ps-bg')
  const prompt = createNode('prompt', 40, 420, 'ps-prompt')
  prompt.text = 'Sneaker on a marble pedestal, soft daylight, studio look'
  const gen = createNode('generate', 820, 60, 'ps-gen')
  gen.title = 'Product shot'
  gen.chip = '4:5 · 1K'
  const out = createNode('output', 430, 540, 'ps-out')
  return {
    nodes: [src, bg, prompt, gen, out],
    links: [
      link('ps-src', 'ps-bg'),
      link('ps-bg', 'ps-gen', 1),
      link('ps-prompt', 'ps-gen'),
      link('ps-gen', 'ps-out')
    ],
    groups: []
  }
}

function productVideo(): { nodes: ReturnType<typeof createNode>[]; links: Link[]; groups: [] } {
  const shot = createNode('image', 40, 60, 'pv-src')
  shot.title = 'Product shot'
  shot.image = thumb('template_product_placement')
  const prompt = createNode('prompt', 40, 380, 'pv-prompt')
  prompt.text = 'Slow orbit around the sneaker, same soft daylight'
  const vid = createNode('generateVideo', 420, 60, 'pv-vid')
  vid.title = 'Generate video'
  const out = createNode('output', 860, 60, 'pv-out')
  return {
    nodes: [shot, prompt, vid, out],
    links: [link('pv-src', 'pv-vid', 1), link('pv-prompt', 'pv-vid'), link('pv-vid', 'pv-out')],
    groups: []
  }
}

function portraitFix(): { nodes: ReturnType<typeof createNode>[]; links: Link[]; groups: [] } {
  const prompt = createNode('prompt', 40, 60, 'pf-prompt')
  prompt.text = 'Portrait of two friends laughing, golden hour, 85 mm'
  const gen = createNode('generate', 420, 60, 'pf-gen')
  gen.title = 'Generate'
  gen.chip = '4:5 · 1K'
  const face = createNode('workflow', 800, 60, 'pf-face')
  face.title = 'Face detailer'
  const up = createNode('upscale', 420, 860, 'pf-up')
  const out = createNode('output', 800, 860, 'pf-out')
  return {
    nodes: [prompt, gen, face, up, out],
    links: [
      link('pf-prompt', 'pf-gen'),
      link('pf-gen', 'pf-face'),
      link('pf-face', 'pf-up'),
      link('pf-up', 'pf-out')
    ],
    groups: []
  }
}

/** Workflows ⌄ (the header): each workflow this run made, with its agent
 *  and status, needs-you first. */
export const runWorkflows = computed(() =>
  (subScenario.value?.workflows ?? [])
    .concat(subagents.subs.map((s) => s.workflow))
    .filter((w, i, all) => all.indexOf(w) === i && subagents.subs.some((s) => s.workflow === w))
    .map((w) => {
      const on = subagents.subs.filter((s) => s.workflow === w)
      const top = [...on].sort((a, b) => ORDER[a.status] - ORDER[b.status])[0]
      return { title: w, agents: on, status: top?.status }
    })
    .sort((a, b) => (a.status ? ORDER[a.status] : 9) - (b.status ? ORDER[b.status] : 9))
)
export function showWorkflow(w: string): void {
  subagents.paneOverride = w
}
