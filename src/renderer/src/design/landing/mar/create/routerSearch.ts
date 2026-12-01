import { computed, onScopeDispose, ref, watch, type Ref } from 'vue'
import type { LibApp } from '../../appFlow'
import { thumb } from '../../mock'
import type { HubWorkflow } from '../explore/hubWorkflows'
import { hubCatalog } from '../explore/hubCatalog'
import { match } from '../search/match'
import { fmtGb, totalGb } from '../templateModal/templateData'
import { inputsFor } from '../templateModal/tplInputs'
import { readiness, starterOf, type Starter } from './createStarters'
import { ownWorkflows, searchableApps, type Found } from './smartSearch'
import { agentEntry } from './agentEntry'
import { SIMON_DELAY_MS, simonAgent, simonOn } from './simonSearch'

export const ROUTER_DELAY_MS = 120

export type HitTone = 'ready' | 'fetch' | 'off'

export interface RouterHit {
  id: string
  kind: 'template' | 'app'
  name: string
  does: string
  ready: string
  tone: HitTone
  image?: string
  score: number
  takesText: boolean
  starter?: Starter
  workflow?: HubWorkflow
  app?: LibApp
}

export type RouteKind = 'open' | 'prompt'

export interface Route {
  kind: RouteKind
  hit: RouterHit
}

export interface RouterAnswer {
  query: string
  route: Route | null
  workflows: Found[]
  templates: RouterHit[]
  apps: RouterHit[]
  agent: boolean
  task: string | null
}

export type RouterOption =
  | { id: string; kind: 'best'; route: Route }
  | { id: string; kind: 'hit'; hit: RouterHit }
  | { id: string; kind: 'found'; found: Found }
  | { id: string; kind: 'agent' }

const MOCK_RECENT = ['product shot on white marble', 'wan 2.2', 'upscale old family photo']
const RECENT_CAP = 4
const TEMPLATE_CAP = 5
const APP_CAP = 3
const STRONG_NAME = 200
const BEST_MIN_CHARS = 3
const PROMPT_WORDS = 5

export const recentSearches = ref<string[]>([...MOCK_RECENT])

export const RAN_CAP = 3

export const ranSearches = ref<string[]>([])

export function forget(text: string): void {
  ranSearches.value = ranSearches.value.filter((r) => r !== text)
}

export function remember(text: string): void {
  const t = text.trim()
  if (!t) return
  ranSearches.value = [t, ...ranSearches.value.filter((r) => r !== t)].slice(0, RAN_CAP)
  recentSearches.value = [t, ...recentSearches.value.filter((r) => r !== t)].slice(0, RECENT_CAP)
}

const STOP = new Set(
  'a an the my me i to of on in at for with and or from this that your our it into make want please some can you by'.split(
    ' '
  )
)

const ALIASES: [RegExp, string][] = [
  [/\bbg\b/g, 'background'],
  [/\b(i2v|img2vid)\b/g, 'image to video'],
  [/\b(i2i|img2img)\b/g, 'image to image'],
  [/\b(t2i|txt2img)\b/g, 'text to image'],
  [/\b(t2v|txt2vid)\b/g, 'text to video'],
  [/\b(tts)\b/g, 'text to speech']
]

interface Intent {
  id: string
  test: RegExp
  fits: (w: HubWorkflow) => boolean
  apps?: RegExp
  task?: string
}

const titled = (re: RegExp) => (w: HubWorkflow) => re.test(w.title)

const INTENTS: Intent[] = [
  {
    id: 'image-to-image',
    task: 'image → image',
    test: /\b(image|photo|picture) (to|into) (an? )?(image|photo|picture)\b/,
    fits: (w) => w.useCase === 'Image editing' && w.media === 'image',
    apps: /\b(edit|retouch|relight|restyle)\w*\b/i
  },
  {
    id: 'image-to-video',
    task: 'image → video',
    test: /\b(image|photo|picture|still|pic)s? (to|into) vid|\banimat(e|ed|ion)? (my|this|a|an|the)? ?(photo|image|picture)|\bbring .* to life/,
    fits: titled(/image to video/i),
    apps: /\b(animat\w*|image to video|bring .* to life)\b/i
  },
  {
    id: 'remove-background',
    test: /\b(remove|erase|delete|no|cut|transparent) ?(the )?(background|bg)|\bcut ?out\b/,
    fits: titled(/remove background/i),
    apps: /\bbackground\b/i
  },
  {
    id: 'upscale-video',
    test: /\b(upscal\w*|enhance|sharpen|4k|hi-?res)\b.*\b(video|clip|footage)\b|\b(video|clip|footage)\b.*\b(upscal\w*|enhance|sharpen|4k)\b/,
    fits: (w) => w.useCase === 'Upscale' && w.media === 'video'
  },
  {
    id: 'upscale',
    test: /\b(upscal\w*|enhance|sharpen\w*|enlarge|4k|8k|hi-?res|higher resolution|restore)\b/,
    fits: (w) => w.useCase === 'Upscale' && w.media === 'image',
    apps: /\b(upscal\w*|enhanc\w*|sharpen\w*)\b/i
  },
  {
    id: 'music',
    test: /\b(music|song|beat|soundtrack|jingle)\b/,
    fits: titled(/text to music/i),
    apps: /\b(music|song)\b/i
  },
  {
    id: 'speech',
    test: /\b(voice ?over|speech|narrat\w*|read aloud|text to speech)\b/,
    fits: titled(/text to speech/i)
  },
  {
    id: '3d',
    test: /\b(3d|mesh|gaussian|splat)\b/,
    fits: (w) => w.useCase === '3D'
  },
  {
    id: 'edit',
    test: /\b(edit|retouch|change the|replace the|swap the)\b/,
    fits: (w) => w.useCase === 'Image editing' && /image edit/i.test(w.title),
    apps: /\b(edit|retouch|relight)\w*\b/i
  },
  {
    id: 'text-to-video',
    task: 'text → video',
    test: /\b(text to vid\w*|video of|clip of)\b/,
    fits: titled(/text to video/i)
  },
  {
    id: 'text-to-image',
    task: 'text → image',
    test: /\b(text to im\w*|generate an? (image|picture|photo))\b/,
    fits: titled(/text to image/i)
  }
]

const MOTION =
  /\b(running|walking|flying|dancing|moving|swimming|falling|jumping|spinning|drifting|cinematic|camera|slow motion|timelapse|tracking shot|pan(s|ning)?|zoom(s|ing)?)\b/
const SCENE =
  /,|\b(cinematic|photo(graph)?|portrait|sunset|sunrise|golden hour|light(ing)?|style|realistic|render|scene|landscape|close-up|shot|watercolor|illustration|neon|moody|dreamy|vibrant)\b/
const TASKY =
  /\b(organi[sz]e|translate|summari[sz]e|write|code|email|spreadsheet|invoice|receipts?|calendar|schedule|debug)\b/

interface Parsed {
  raw: string
  lower: string
  phrase: string
  tokens: string[]
  words: number
}

function parse(raw: string): Parsed {
  const lower = raw
    .toLowerCase()
    .replace(/[‘’“”"]/g, '')
    .trim()
  const phrase = ALIASES.reduce((s, [re, to]) => s.replace(re, to), lower)
  const tokens = [
    ...new Set(
      phrase
        .split(/[^a-z0-9.]+/)
        .map((t) => t.replace(/^\.+|\.+$/g, ''))
        .filter((t) => t.length > 1 && !STOP.has(t))
    )
  ]
  return {
    raw: raw.trim(),
    lower,
    phrase,
    tokens,
    words: lower.split(/\s+/).filter(Boolean).length
  }
}

const startsWord = (text: string, t: string): boolean =>
  new RegExp(`(^|[^a-z0-9])${t.replace(/[.+]/g, '\\$&')}`).test(text)

function lexical(q: Parsed, name: string, tags: string): number {
  const lname = name.toLowerCase()
  const direct = q.words < PROMPT_WORDS ? (match(name, q.phrase)?.score ?? 0) : 0
  let inName = 0
  let inTags = 0
  for (const t of q.tokens) {
    if (startsWord(lname, t)) inName++
    else if (startsWord(tags, t)) inTags++
  }
  const n = q.tokens.length || 1
  if (!direct && (inName + inTags) / n < 0.5) return 0
  return Math.max(direct, 0) + inName * 40 + inTags * 12
}

const readsLikePrompt = (q: Parsed): boolean =>
  !TASKY.test(q.lower) &&
  (q.words >= PROMPT_WORDS || q.lower.includes(',')) &&
  (SCENE.test(q.lower) || MOTION.test(q.lower) || /^(a|an|the)\s/.test(q.lower))

const MEDIA_WORD: Record<HubWorkflow['media'], string> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  '3d': '3D'
}

function templateHit(w: HubWorkflow, score: number): RouterHit {
  const starter = starterOf(w)
  const inputs = inputsFor(starter.template)
  const given = inputs.find((x) => !x.optional && x.kind !== 'text')?.kind ?? 'text'
  const r = readiness(starter.template)
  const ready =
    r.tone === 'ready'
      ? 'Ready'
      : r.tone === 'fetch'
        ? `${fmtGb(totalGb(starter.template))} to download`
        : r.label
  return {
    id: `t:${w.id}`,
    kind: 'template',
    name: w.title,
    does: `${given} → ${MEDIA_WORD[w.media]}`,
    ready,
    tone: r.tone,
    image: starter.poster,
    score,
    takesText: inputs.some((x) => x.kind === 'text') && given === 'text',
    starter,
    workflow: w
  }
}

function appOut(app: LibApp): string {
  const name = app.name.toLowerCase()
  if (/\b(background|upscal\w*|relight|edit|portrait|headshot)\b/.test(name)) return 'image'
  const text = `${name} ${app.blurb}`.toLowerCase()
  if (/\b(video|clip|animate|motion)\b/.test(text)) return 'video'
  if (/\b3d\b/.test(text)) return '3D'
  if (/\b(voice|music|song|audio)\b/.test(text)) return 'audio'
  return 'image'
}

function appHit(app: LibApp, score: number): RouterHit {
  const takesImage = app.fields.some((f) => f.on && f.kind === 'image')
  const takesText = app.fields.some((f) => f.on && f.kind === 'text')
  return {
    id: `a:${app.id}`,
    kind: 'app',
    name: app.name,
    does: `${takesImage ? 'image' : 'text'} → ${appOut(app)}`,
    ready: 'Ready · Cloud',
    tone: 'ready',
    image: thumb(app.thumbId),
    score,
    takesText,
    app
  }
}

const TONE_RANK: Record<HitTone, number> = { ready: 2, fetch: 1, off: 0 }

const SCORE_BAND = 60

const byBandThenReady = (a: RouterHit, b: RouterHit): number =>
  Math.floor(b.score / SCORE_BAND) - Math.floor(a.score / SCORE_BAND) ||
  TONE_RANK[b.tone] - TONE_RANK[a.tone] ||
  b.score - a.score

const byReadyThenUse = (a: HubWorkflow, b: HubWorkflow): number =>
  TONE_RANK[readiness(starterOf(b).template).tone] -
    TONE_RANK[readiness(starterOf(a).template).tone] || b.usage - a.usage

function intentOf(q: Parsed): Intent | null {
  const said = INTENTS.find((i) => i.test.test(q.phrase))
  if (said) return said
  if (!readsLikePrompt(q)) return null
  const id = MOTION.test(q.lower) ? 'text-to-video' : 'text-to-image'
  return INTENTS.find((i) => i.id === id) ?? null
}

function templateHits(q: Parsed): RouterHit[] {
  return hubCatalog()
    .flatMap((w) => {
      const tags =
        `${w.useCase} ${w.family} ${w.media} ${w.media === '3d' ? '3d' : ''}`.toLowerCase()
      const s = lexical(q, w.title, tags)
      return s > 0 ? [templateHit(w, s + Math.log10(w.usage + 1) * 3)] : []
    })
    .sort(byBandThenReady)
}

function appHits(q: Parsed): RouterHit[] {
  const seen = new Set<string>()
  return searchableApps.value
    .flatMap(({ app, use }) => {
      if (seen.has(app.id)) return []
      seen.add(app.id)
      const s = lexical(q, app.name, `${app.blurb} ${use}`.toLowerCase())
      return s > 0 ? [appHit(app, s + Math.log10(app.runs + 1) * 3)] : []
    })
    .sort((a, b) => b.score - a.score)
}

function intentHits(intent: Intent, wantsText: boolean): RouterHit[] {
  return hubCatalog()
    .filter(intent.fits)
    .sort(byReadyThenUse)
    .map((w, i) => templateHit(w, 100 - i))
    .filter((h) => !wantsText || h.takesText)
}

function intentApps(intent: Intent): RouterHit[] {
  const re = intent.apps
  if (!re) return []
  return searchableApps.value
    .filter(({ app }) => re.test(app.name) || re.test(app.blurb))
    .map(({ app }) => appHit(app, app.runs))
    .sort((a, b) => b.score - a.score)
}

const agentFallsBack = (): boolean => agentEntry.id !== 'canvas'

/** Simon's engine searches by meaning and is never empty: the closest templates, scored low. */
const NEAREST_BASE = 10
const NEAREST_PER_WORD = 15
const NEAREST_MAX = 60

function nearestTemplates(q: Parsed): RouterHit[] {
  const stems = q.tokens.filter((t) => t.length >= 3).map((t) => t.slice(0, 4))
  return hubCatalog()
    .map((w) => {
      const text = `${w.title} ${w.useCase} ${w.family} ${w.description}`.toLowerCase()
      const shared = stems.filter((s) => text.includes(s)).length
      return { w, shared, s: Math.min(NEAREST_MAX, NEAREST_BASE + shared * NEAREST_PER_WORD) }
    })
    .sort((a, b) => b.shared - a.shared || b.w.usage - a.w.usage)
    .slice(0, TEMPLATE_CAP)
    .map(({ w, s }) => templateHit(w, s))
}

const uniqueBy = (hits: RouterHit[]): RouterHit[] => {
  const seen = new Set<string>()
  return hits.filter((h) => !seen.has(h.id) && !!seen.add(h.id))
}

export function route(raw: string): RouterAnswer {
  const q = parse(raw)
  const prompt = readsLikePrompt(q)
  const intent = intentOf(q)
  const named = templateHits(q)
  const namedApps = appHits(q)
  const nameable = q.raw.length >= BEST_MIN_CHARS && !prompt
  const strongName = nameable && named[0] && named[0].score >= STRONG_NAME ? named[0] : null
  const strongApp =
    nameable && namedApps[0] && namedApps[0].score >= STRONG_NAME ? namedApps[0] : null
  const fromIntent = intent ? intentHits(intent, prompt) : []
  const appsFromIntent = intent ? intentApps(intent) : []

  let best: Route | null = null
  if (strongApp && (!strongName || strongApp.score > strongName.score))
    best = { kind: 'open', hit: strongApp }
  else if (strongName) best = { kind: 'open', hit: strongName }
  else if (prompt && fromIntent[0]) best = { kind: 'prompt', hit: fromIntent[0] }

  const pickedId = best?.hit.id
  const simon = simonOn()
  const found = uniqueBy([...fromIntent, ...named])
  const apps = uniqueBy([...namedApps, ...appsFromIntent])
    .filter((h) => h.id !== pickedId)
    .slice(0, APP_CAP)
  const workflows = ownWorkflows(raw).filter((f) => lexical(q, f.name, '') > 0)
  const empty = !best && !found.length && !apps.length && !workflows.length
  const templates = (simon && empty ? nearestTemplates(q) : found)
    .filter((h) => h.id !== pickedId)
    .slice(0, TEMPLATE_CAP)
  const matched = !!best || !!templates.length || !!apps.length || !!workflows.length
  return {
    query: q.raw,
    route: best,
    workflows,
    templates,
    apps,
    // Simon's tweak: the agent is always offered, as the last row.
    agent: (simon ? simonAgent.id === 'on' : !matched) && agentFallsBack(),
    task: intent?.task ?? null
  }
}

export function routerOptions(answer: RouterAnswer): RouterOption[] {
  const best: RouterOption[] = answer.route
    ? [{ id: 'best', kind: 'best', route: answer.route }]
    : []
  const hits = [...answer.templates, ...answer.apps].map(
    (hit): RouterOption => ({
      id: hit.id,
      kind: 'hit',
      hit
    })
  )
  const own = answer.workflows.map(
    (found): RouterOption => ({
      id: found.id,
      kind: 'found',
      found
    })
  )
  const agent: RouterOption[] = answer.agent ? [{ id: 'agent', kind: 'agent' }] : []
  return [...best, ...agent, ...own, ...hits]
}

export const hitMeta = (hit: RouterHit, answer: RouterAnswer): string =>
  hit.does === answer.task ? hit.ready : `${hit.does} · ${hit.ready}`

export const routeLine = (r: Route): string =>
  r.kind === 'prompt' ? 'Use your text as the prompt' : 'Best match'

export function enterLabelOf(option: RouterOption | null): string {
  if (!option) return 'Search'
  if (option.kind === 'agent') return 'Ask agent'
  if (option.kind === 'best') return option.route.kind === 'prompt' ? 'Use as prompt' : 'Open'
  return 'Open'
}

export function useRouterSearch(query: Ref<string>) {
  const searched = ref('')
  const panelOpen = ref(false)
  const activeIndex = ref(0)
  /** A search is on its way (Simon's tweak shows "Finding templates…" meanwhile). */
  const waiting = ref(false)
  let pending: ReturnType<typeof setTimeout> | undefined

  const answer = computed(() => (searched.value ? route(searched.value) : null))
  const options = computed(() => (answer.value ? routerOptions(answer.value) : []))
  const shown = computed(() => panelOpen.value && !!answer.value)
  const active = computed(() => options.value[activeIndex.value] ?? null)

  function cancel(): void {
    if (pending !== undefined) clearTimeout(pending)
    pending = undefined
    waiting.value = false
  }

  function run(text: string): void {
    cancel()
    searched.value = text.trim()
    activeIndex.value = 0
  }

  watch(query, (text) => {
    cancel()
    if (!text.trim()) {
      searched.value = ''
      panelOpen.value = false
      return
    }
    const simon = simonOn()
    if (simon) {
      waiting.value = true
      panelOpen.value = true
    }
    pending = setTimeout(
      () => {
        panelOpen.value = true
        run(text)
      },
      simon ? SIMON_DELAY_MS : ROUTER_DELAY_MS
    )
  })

  onScopeDispose(cancel)

  function flush(): void {
    if (!query.value.trim()) return
    panelOpen.value = true
    if (searched.value !== query.value.trim()) run(query.value)
  }

  function close(): void {
    panelOpen.value = false
  }

  function moveTo(index: number): void {
    panelOpen.value = true
    activeIndex.value = index
  }

  function move(step: number): void {
    const n = options.value.length
    if (!n) return
    moveTo((activeIndex.value + step + n) % n)
  }

  const enterLabel = computed(() => {
    if (!query.value.trim()) return ''
    if (shown.value && searched.value === query.value.trim()) return enterLabelOf(active.value)
    return enterLabelOf(routerOptions(route(query.value))[0] ?? null)
  })

  return {
    answer,
    options,
    shown,
    active,
    activeIndex,
    waiting,
    enterLabel,
    flush,
    close,
    move,
    moveTo
  }
}
