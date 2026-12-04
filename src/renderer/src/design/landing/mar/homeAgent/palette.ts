import { computed, nextTick, reactive, watch, type Component } from 'vue'
import {
  BookOpen,
  Coins,
  ImagePlus,
  Laptop,
  MessageSquare,
  PenLine,
  SquareArrowOutUpRight,
  Video,
  Wand2,
  ZoomIn
} from 'lucide-vue-next'
import { ComfyAssets, ComfyTemplate, ComfyWorkflow } from '../icons/comfyIcons'
import { AgentChat } from '../icons/agentChat'
import { can } from '../../milestones'
import { creditsOut } from '../../account'
import { CLOUD_ASSETS, WORKFLOWS, thumb, type ProtoInstance } from '../../mock'
import {
  activeInstance,
  go,
  hostActions,
  instances,
  proto,
  requireLogin,
  toast
} from '../../useProto'
import { asleep } from './asleep'
import { goModeHome } from '../modes/home'
import {
  onFree,
  homeAgent,
  homeAgentFullScreen,
  newHomeAgentChat,
  quickRunResult,
  saved,
  startHomeAgent,
  turnWord,
  store,
  type HomeAgentResult
} from './homeAgent'

/**
 * Milestone 12 · the command palette exploration (Alex 11-10; Simon wants
 * the Home box to route people quickly and for free, Magnific's ⌘K is the
 * reference). Prototype menu › Composer:
 *  - Agent box: as built (the default).
 *  - P2 Hybrid typeahead: a dropdown of suggestions under the box; Enter
 *    with nothing highlighted still goes to the agent (the Hand-off route).
 *  - P3 Router decides: the top row is the router's best guess and is
 *    highlighted; Enter takes it (an app runs the prompt as it is, with a
 *    visible "Ask the agent instead").
 * Rows are mocked from keywords. Runnable rows say where they run and what
 * it costs or waits; Tab (or the row's chip) changes that row's build.
 */
export type Composer = 'm4' | 'agent' | 'hybrid' | 'router'
export const COMPOSERS: { value: Composer; label: string }[] = [
  { value: 'm4', label: 'M4 search box' },
  { value: 'agent', label: 'Agent box' },
  { value: 'hybrid', label: 'P2 · Hybrid typeahead' },
  { value: 'router', label: 'P3 · Router decides' }
]
const KEY = 'design.homeAgent.composer.v2'

/** `?homeBox=ours` opens on our Agent box and hand-off (the design scripts). */
export const OUR_HOME_BOX = new URLSearchParams(location.search).get('homeBox') === 'ours'

export interface QuickRun {
  app: string
  prompt: string
  build: ProtoInstance
  credits: number
  /** "Running … with your prompt" first, then the card. */
  phase: 'confirm' | 'result'
  result: HomeAgentResult | null
}

export const palette = reactive({
  composer: OUR_HOME_BOX ? 'agent' : saved<Composer>(KEY, COMPOSERS, 'm4'),
  /** The Home box's text (Home v-models PromptBox to it). */
  text: '',
  open: false,
  /** The highlighted row (-1: none). */
  active: -1,
  /** A row's own build, when changed from the composer's (row key → id). */
  rowBuild: {} as Record<string, string>,
  /** P3: an app running the prompt, instead of Home. */
  run: null as QuickRun | null
})
watch(
  () => palette.composer,
  (v) => {
    store(KEY, v)
    palette.run = null
  }
)
export const paletteOn = computed(
  () => can.value.homeAgent && palette.composer !== 'agent' && palette.composer !== 'm4'
)
/** Home shows Mar's M4 search box, with the build picker added. */
export const m4HomeBox = computed(() => can.value.homeAgent && palette.composer === 'm4')

export type Group = 'Best match' | 'Ask agent' | 'Apps & templates' | 'Yours' | 'Actions' | 'Help'
export interface Row {
  key: string
  group: Group | 'Quick actions' | 'Recent'
  label: string
  sub?: string
  icon: Component
  image?: string
  /** Runs something: where, and what it costs (Cloud credits). */
  credits?: number
  run: (text: string, build: ProtoInstance) => void
}

// ── Where a row runs ──

/** The builds a row can run on, in Tab's order: the composer's, Comfy
 *  Cloud, then your awake local builds (Video Lab sleeps this milestone). */
export const rowBuilds = computed(() => {
  const ok = instances.value.filter(
    (i) => !i.deployment && !asleep.has(i.id) && (i.kind === 'local' || i.id === 'cloud')
  )
  const first = [activeInstance.value, ok.find((i) => i.id === 'cloud')]
  return [...new Set([...first, ...ok].filter((i): i is ProtoInstance => !!i))].filter(
    (i, k, all) => all.findIndex((x) => x.id === i.id) === k
  )
})
export function buildFor(row: Row): ProtoInstance {
  const id = palette.rowBuild[row.key]
  return rowBuilds.value.find((i) => i.id === id) ?? activeInstance.value
}
const short = (i: ProtoInstance): string => (i.id === 'cloud' ? 'Cloud' : i.name)
/** "on Cloud · ~2 credits", "on My Local 1 · starts in ~20 s". */
export function whereText(row: Row): string {
  const b = buildFor(row)
  // Ask agent (Alex 11-11): an agent turn's price isn't known before it
  // runs; whether it's free is. Out of credits with the free pot used says so.
  if (row.key === 'agent' && proto.signedIn) {
    if (!onFree.value && creditsOut.value) return `on ${short(b)} · 0 credits left`
    return `on ${short(b)} · ${turnWord.value}`
  }
  if (b.kind === 'cloud') {
    if (!proto.signedIn) return 'on Cloud · sign in'
    if (creditsOut.value) return 'on Cloud · 0 credits left'
    return `on Cloud · ~${row.credits} credit${row.credits === 1 ? '' : 's'}`
  }
  if (b.state === 'running') return `on ${short(b)} · free, ready`
  if (asleep.has(b.id)) return `on ${short(b)} · starts when you send`
  return `on ${short(b)} · starts in ~20 s`
}
/** Tab: the row's next build. */
export function cycleBuild(row: Row): void {
  const all = rowBuilds.value
  if (all.length < 2) return toast('Only Comfy Cloud for now: set up this computer to run here')
  const at = all.findIndex((i) => i.id === buildFor(row).id)
  palette.rowBuild[row.key] = all[(at + 1) % all.length]!.id
}

// ── What the text reads as ──

const words = (t: string): string[] => t.trim().split(/\s+/).filter(Boolean)
export const isQuestion = (t: string): boolean =>
  /^(how|what|why)\b/i.test(t.trim()) || /\?\s*$/.test(t)
export const isBuild = (t: string): boolean => /\bbuild\b/i.test(t)
/** Long, or a description (several clauses): the agent's job. */
export const isLong = (t: string): boolean =>
  words(t).length >= 12 || (words(t).length >= 8 && /,|\bthen\b|\band then\b|\.\s+\S/i.test(t))
const has = (t: string, re: RegExp): boolean => re.test(t)
const quote = (t: string, n = 48): string => {
  const s = t.trim()
  return `“${s.length > n ? `${s.slice(0, n - 1)}…` : s}”`
}

// ── Choosing a row ──

/** Runnable rows need a sign-in (the text stays in the box); Cloud at zero
 *  credits goes to top up, keeping the prompt. */
function gate(build: ProtoInstance): boolean {
  if (build.kind === 'cloud' && !proto.signedIn) {
    requireLogin(
      'Sign in to run this',
      'Your prompt stays in the box. New accounts get free credits.'
    )
    return false
  }
  if (build.kind === 'cloud' && creditsOut.value) {
    topUp()
    return false
  }
  return true
}
function topUp(): void {
  go('billing')
  toast('Your prompt is kept on Home')
}
function runApp(app: string, credits: number) {
  return (text: string, build: ProtoInstance): void => {
    if (!gate(build)) return
    const run: QuickRun = {
      app,
      prompt: text.trim(),
      build,
      credits,
      phase: 'confirm',
      result: null
    }
    palette.run = run
    palette.open = false
    palette.text = ''
    // The store's copy (reactive): what the view watches.
    const live = palette.run
    setTimeout(() => {
      if (palette.run !== live) return
      live.phase = 'result'
      live.result = quickRunResult(live.prompt, app, build)
    }, 1300)
  }
}
const askAgent = (text: string): void => {
  palette.open = false
  palette.text = ''
  startHomeAgent(text)
}
function fillBox(text: string): void {
  proto.draft = { text, intent: 'workflow' }
}

// ── The rows ──

const RECENT_WORKFLOW = WORKFLOWS[0]!
const RECENT_ASSET = CLOUD_ASSETS[0]!

/** Empty focus: quick actions, then your recent things. */
function emptyRows(): Row[] {
  return [
    // Alex 11-11: the agent is one of the quick actions too, first (Jo's
    // goal is agent activation). It opens a new, empty agent chat.
    {
      key: 'qa-agent',
      group: 'Quick actions',
      label: 'Chat with the agent',
      sub: 'Builds and runs workflows for you',
      icon: AgentChat,
      run: () => {
        newHomeAgentChat()
        homeAgentFullScreen()
      }
    },
    {
      key: 'qa-image',
      group: 'Quick actions',
      label: 'Create image',
      icon: ImagePlus,
      run: () => fillBox('Create an image of ')
    },
    {
      key: 'qa-edit',
      group: 'Quick actions',
      label: 'Edit image',
      icon: PenLine,
      run: () => fillBox('Edit this image: ')
    },
    {
      key: 'qa-upscale',
      group: 'Quick actions',
      label: 'Upscale',
      icon: ZoomIn,
      run: () => fillBox('Upscale this image to 4K')
    },
    {
      key: 'qa-video',
      group: 'Quick actions',
      label: 'Create video',
      icon: Video,
      run: () => fillBox('Turn this into a 5 second video')
    },
    {
      key: 'qa-comfy',
      group: 'Quick actions',
      label: 'Open ComfyUI',
      sub: `on ${short(activeInstance.value)}`,
      icon: SquareArrowOutUpRight,
      run: () => hostActions.launch(activeInstance.value)
    },
    {
      key: 'rc-chat',
      group: 'Recent',
      label: 'Oak at golden hour',
      sub: 'Chat · just now',
      icon: MessageSquare,
      run: () =>
        homeAgent.messages.length ? homeAgentFullScreen() : toast('Open “Oak at golden hour”')
    },
    {
      key: 'rc-wf',
      group: 'Recent',
      label: RECENT_WORKFLOW.name,
      sub: `Workflow · ${RECENT_WORKFLOW.modified}`,
      icon: ComfyWorkflow,
      image: thumb(RECENT_WORKFLOW.thumbId),
      run: () => toast(`Open ${RECENT_WORKFLOW.name}`)
    },
    {
      key: 'rc-asset',
      group: 'Recent',
      label: RECENT_ASSET.name,
      sub: `Asset · ${RECENT_ASSET.when}`,
      icon: ComfyAssets,
      image: thumb(RECENT_ASSET.thumbId),
      run: () => go('assets')
    }
  ]
}

/** The app a prompt maps to (mock keywords). */
function appsFor(t: string): Row[] {
  const p = quote(t, 40)
  const apps: Row[] = []
  if (has(t, /\bvideo|animate|motion\b/i))
    apps.push({
      key: 'app-t2v',
      group: 'Apps & templates',
      label: 'Text to video · Wan 2.2',
      sub: p,
      icon: Video,
      credits: 20,
      run: runApp('Text to video', 20)
    })
  if (has(t, /upscale|4k|sharpen/i))
    apps.push({
      key: 'app-up',
      group: 'Apps & templates',
      label: 'Upscale image · 4×',
      sub: p,
      icon: ZoomIn,
      credits: 1,
      run: runApp('Upscale image', 1)
    })
  if (has(t, /background|cut ?out|remove/i))
    apps.push({
      key: 'app-bg',
      group: 'Apps & templates',
      label: 'Remove background',
      sub: p,
      icon: Wand2,
      credits: 1,
      run: runApp('Remove background', 1)
    })
  apps.push({
    key: 'app-t2i',
    group: 'Apps & templates',
    label: 'Text to image · Flux',
    sub: p,
    icon: ComfyTemplate,
    credits: 2,
    run: runApp('Text to image', 2)
  })
  return apps.slice(0, 2)
}
function yoursFor(t: string): Row[] {
  const toks = words(t.toLowerCase()).filter((w) => w.length > 2)
  const hit = (s: string): boolean => toks.some((w) => s.toLowerCase().includes(w))
  const out: Row[] = []
  if (homeAgent.messages.length ? hit(homeAgent.title) : hit('oak golden hour tree'))
    out.push({
      key: 'y-chat',
      group: 'Yours',
      label: 'Oak at golden hour',
      sub: 'Chat · just now',
      icon: MessageSquare,
      run: () =>
        homeAgent.messages.length ? homeAgentFullScreen() : toast('Open “Oak at golden hour”')
    })
  for (const w of WORKFLOWS.filter((x) => hit(x.name.replace(/[-_.]/g, ' '))).slice(0, 2))
    out.push({
      key: `y-wf-${w.name}`,
      group: 'Yours',
      label: w.name,
      sub: `Workflow · ${w.modified}`,
      icon: ComfyWorkflow,
      image: thumb(w.thumbId),
      run: () => toast(`Open ${w.name}`)
    })
  for (const a of CLOUD_ASSETS.filter((x) => hit(x.name.replace(/[-_.]/g, ' '))).slice(0, 1))
    out.push({
      key: `y-as-${a.id}`,
      group: 'Yours',
      label: a.name,
      sub: `Asset · ${a.when}`,
      icon: ComfyAssets,
      image: thumb(a.thumbId),
      run: () => go('assets')
    })
  return out.slice(0, 3)
}
function actionsFor(t: string): Row[] {
  const all: (Row & { re: RegExp })[] = [
    {
      key: 'ac-comfy',
      group: 'Actions',
      label: 'Open ComfyUI',
      sub: `on ${short(activeInstance.value)}`,
      icon: SquareArrowOutUpRight,
      re: /comfy|node|graph|canvas|open/i,
      run: () => hostActions.launch(activeInstance.value)
    },
    {
      key: 'ac-setup',
      group: 'Actions',
      label: 'Set up this computer',
      sub: 'Run on your GPU, offline',
      icon: Laptop,
      re: /set ?up|local|install|computer|gpu|offline/i,
      run: () => hostActions.newInstance()
    },
    {
      key: 'ac-topup',
      group: 'Actions',
      label: 'Top up credits',
      sub: 'Your prompt stays',
      icon: Coins,
      re: /credit|top ?up|buy|pay|plan|subscri/i,
      run: topUp
    }
  ]
  const hits = all.filter((a) => a.re.test(t))
  return hits.length ? hits : [all[0]!]
}
function helpFor(t: string): Row[] {
  if (!isQuestion(t)) return []
  const topic = t.replace(/\?+\s*$/, '').trim()
  return [
    {
      key: 'h-tut',
      group: 'Help',
      label: `Tutorial: ${topic}`,
      sub: 'docs.comfy.org · 4 min read',
      icon: BookOpen,
      run: () => toast('Opens the tutorial in your browser')
    },
    {
      key: 'h-docs',
      group: 'Help',
      label: `Search the docs for ${quote(t, 32)}`,
      icon: BookOpen,
      run: () => toast('Opens docs.comfy.org')
    }
  ]
}

/** The router's best guess (P3): agent for long, multi-step or "build";
 *  the docs for a question; else the app. Zero credits on Cloud: top up. */
function bestFor(t: string, apps: Row[], agent: Row, help: Row[]): Row {
  let best: Row = isLong(t) || isBuild(t) ? agent : isQuestion(t) ? help[0]! : apps[0]!
  if (creditsOut.value && proto.signedIn && best.key !== 'h-tut' && buildFor(best).kind === 'cloud')
    best = {
      key: 'best-topup',
      group: 'Best match',
      label: 'Top up credits to run this',
      sub: `You're out of credits · your prompt stays: ${quote(t, 32)}`,
      icon: Coins,
      run: topUp
    }
  return { ...best, group: 'Best match' }
}

/** Every row for the text, in order (P3's best match first). */
export function rowsFor(text: string, composer: Composer): Row[] {
  const t = text.trim()
  if (!t) return emptyRows()
  const agent: Row = {
    key: 'agent',
    group: 'Ask agent',
    label: `Ask agent: ${quote(t)}`,
    sub: isBuild(t)
      ? 'Builds the workflow and tests it'
      : 'Builds a workflow and makes the first result',
    icon: MessageSquare,
    credits: 6,
    run: askAgent
  }
  const apps = appsFor(t)
  const help = helpFor(t)
  const rest = (skip?: string): Row[] => {
    const g = [
      ...(isLong(t) || isBuild(t) ? [agent] : []),
      ...(isQuestion(t) ? help : []),
      ...(isLong(t) || isBuild(t) ? [] : [agent]),
      ...apps,
      ...yoursFor(t),
      ...actionsFor(t),
      ...(isQuestion(t) ? [] : help)
    ]
    return g.filter((r) => r.key !== skip)
  }
  if (composer === 'router') {
    const best = bestFor(t, apps, agent, help)
    return [best, ...rest(best.key)]
  }
  return rest()
}

// ── ⌘K: from anywhere, the Home box (Mar's search keeps ⌘K otherwise). ──
function onGlobalKey(e: KeyboardEvent): void {
  if (!paletteOn.value || !(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== 'k') return
  e.preventDefault()
  e.stopImmediatePropagation()
  palette.run = null
  const box = (): HTMLTextAreaElement | null =>
    document.querySelector<HTMLTextAreaElement>('.mar-prompt textarea')
  if (!box() || proto.activeTab !== 'home') goModeHome('create')
  void nextTick(() => {
    box()?.focus()
    palette.open = true
  })
}
window.addEventListener('keydown', onGlobalKey, { capture: true })
