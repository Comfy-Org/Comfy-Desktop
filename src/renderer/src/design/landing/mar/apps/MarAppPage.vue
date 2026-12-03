<script setup lang="ts">
import { appExamplesAt } from './appPage'
import { computed, onBeforeUnmount, reactive, ref, watch, type Component } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import {
  Folder,
  ArrowRight,
  Check,
  ChevronLeft,
  Coins,
  Dices,
  Download,
  Ellipsis,
  Film,
  Image as ImageIcon,
  ImageUp,
  ImageUpscale,
  Link2,
  Loader2,
  Plus,
  RectangleHorizontal,
  Share2,
  ChevronDown,
  SquareArrowOutUpRight,
  Volume2,
  Workflow
} from 'lucide-vue-next'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '../../ui/DropdownMenuLabel.vue'
import Tooltip from '../../ui/Tooltip.vue'
import Badge from '../../ui/Badge.vue'
import MarSeg from '../pages/MarSeg.vue'
import MarSearchField from '../pages/MarSearchField.vue'
import Select from '../../ui/Select.vue'
import NumberField from '../../ui/NumberField.vue'
import Switch from '../../ui/Switch.vue'
import Input from '../../ui/Input.vue'
import CinematicPanel from './CinematicPanel.vue'
import MarEmpty from '../pages/MarEmpty.vue'
import ExampleTile from './ExampleTile.vue'
import ImageGlyph from './ImageGlyph.vue'
import StarsGlyph from './StarsGlyph.vue'
import Button from '../../ui/Button.vue'
import SegmentedControl from '../../ui/SegmentedControl.vue'
import { cn } from '../../ui/cn'
import { thumb } from '../../mock'
import { hostActions, instances, toast } from '../../useProto'
import AssetDetail from '../assets/AssetDetail.vue'
import ZoomControl from '../assets/ZoomControl.vue'
import CompareSplit from '../assets/CompareSplit.vue'
import { assets, type MarAsset } from '../pages/assetsStore'
import { appsProto, isAdded, libApp, toggleAdded, type Field } from '../../appFlow'
import { examplesOf, openOn, type AppExample } from './appExamples'
import { PROD_HOOKS, workflowIsPublic } from './prodApps'
import { errorText, extrasOn, newSeed, type AppGraph } from './appToComfy'
import {
  buildFor,
  buildLine,
  localBuilds,
  openAppInComfy,
  openOnBuild,
  opening,
  runPlaceOf,
  type OpenWhere
} from './openAppInComfy'
import { APP_RUNS } from './appsStage'
import { BUILD_NAME, flow, installingBehind, showInstall } from '../setup/setupFlow'
import { carried, carriedFor } from '../create/carriedText'
import MarBuildSelect from '../builds/MarBuildSelect.vue'
import { chosenBuild, placeOf } from '../builds/buildChoice'
import { can } from '../../milestones'

/**
 * An app opens straight into its editor, as in the Hub's full-screen apps
 * (the shared editor kit, ComfyUI_frontend #20630, previewed with every app
 * in #20663), laid out as two blocks of one height under a header: the
 * header has Back and the name, and Compare, Share and Download on the
 * right; the panel on the left holds what you give it, with Run and its
 * credits at its foot; the stage on the right frames the result, centred,
 * with a dock under it for your takes. No dot grid: that's the graph's.
 * An example opens loaded: its picture in the panel, its result on the
 * canvas, so you see what the app does before you run it.
 */
const {
  appId,
  name,
  thumbId,
  fields,
  cost,
  payer,
  gate,
  output = 'image',
  runsOn = 'cloud'
} = defineProps<{
  appId: string
  name: string
  thumbId: string
  fields: Field[]
  cost: number
  payer: string
  gate?: () => boolean
  output?: string
  runsOn?: OpenWhere
}>()
const emit = defineEmits<{ done: [] }>()
// The themed page's props (author, layout, theme) come along; they don't
// apply here.
defineOptions({ inheritAttrs: false })

// Its examples, to start from like templates: the one picked in Apps ›
// Examples, else its first. Picking one loads its picture, its words and
// its result.
const examples = computed(() => examplesOf(appId))
const exId = ref(openOn[appId] ?? examples.value[0]?.id)
const example = computed(() => examples.value.find((x) => x.id === exId.value))
/** Inspiration's wash: the example it opened on (picked in Inspiration or
 *  Home), else its first. Picking another only fills the panel. */
const heroPic = (example.value ?? examples.value[0])?.after
const kind = computed(() => example.value?.kind ?? (output === 'video' ? 'Video' : 'Image'))
const made = computed(() => kind.value.toLowerCase())
/** What goes in: the example's own picture, or the app's cover. */
const input = computed(() => example.value?.src ?? thumb(thumbId))
/** What comes out: only an example has one to show before a run. */
const sample = computed(() => example.value?.after)

// An example always starts from its picture; an app whose inputs are words
// alone gets it as the first, so Compare has a before.
const shown = computed<Field[]>(() => {
  const on = fields.filter((f) => f.on)
  if (!example.value || on.some((f) => f.kind === 'image')) return on
  const label = example.value.kind === 'Video' ? 'Your clip' : 'Your photo'
  return [{ id: 'source', label, kind: 'image', node: 'Load Image #1', on: true }, ...on]
})
// Only the first picture input has the example's picture; any other waits
// for yours.
const firstImage = computed(() => shown.value.find((f) => f.kind === 'image')?.id)
const values = reactive<Record<string, string>>({})
const firstText = computed(() => shown.value.find((f) => f.kind === 'text')?.id)
function load(x: AppExample | undefined): void {
  if (firstText.value) values[firstText.value] = x?.prompt ?? ''
}
load(example.value)
if (firstText.value && carriedFor('app', appId)) values[firstText.value] = carried.text
// The examples strip over the stage (UI Playground › App examples).
const onStage = computed(() => appExamplesAt.id === 'stage' && examples.value.length > 1)
function pickExample(x: AppExample): void {
  if (state.value === 'running') return
  exId.value = x.id
  state.value = 'idle'
  comparing.value = false
  load(x)
}
const pick = (f: Field): string => values[f.id] ?? f.value ?? f.options?.[0] ?? ''
const count = computed(() =>
  Number(pick(fields.find((f) => f.kind === 'count' && !f.control) ?? ({} as Field)) || 1)
)
/** The panel's sections: a field on its own, or a run of fields under one
 *  heading (Direction, New camera, Format), as the hub's panels group them. */
const blocks = computed(() =>
  shown.value.reduce<{ group?: string; fields: Field[] }[]>((all, f) => {
    const last = all[all.length - 1]
    if (f.group && last?.group === f.group) last.fields.push(f)
    else all.push({ group: f.group, fields: [f] })
    return all
  }, [])
)
/** A list, a number, a switch or a seed sits on one line, its label left;
 *  so does every setting under a heading. */
const inline = (f: Field): boolean =>
  Boolean(f.control) || (Boolean(f.group) && f.kind !== 'image' && f.kind !== 'text')

/** Format reads as one row of pills, as in Cinematic Studio: each opens its
 *  options above it. */
const PILL_ICON: Record<string, Component> = {
  aspect: RectangleHorizontal,
  size: ImageUpscale,
  sound: Volume2
}

const state = ref<'idle' | 'running' | 'done'>('idle')
const progress = ref(0)
const STEPS = ['Queued', 'Running on Comfy Cloud', 'Saving the result']
// Mock variations of the one result: each is a take you can pick.
const LOOKS = [
  'none',
  'contrast(1.12) saturate(1.15)',
  'sepia(0.3) saturate(1.3) hue-rotate(-12deg)',
  'brightness(1.08) saturate(0.85)'
]
const takes = computed(() => LOOKS.slice(0, count.value))
/** Everything you've made here, newest first: each run adds its takes,
 *  so earlier ones stay along the bottom to go back to. */
const outputs = ref<
  { src: string; filter: string; title: string; at: number; asset: MarAsset; graph: AppGraph }[]
>([])
let runs = 0
const take = ref(0)
const result = computed(
  () =>
    (state.value === 'done' ? outputs.value[take.value]?.src : undefined) ??
    sample.value ??
    input.value
)
/** What the stage shows: your take once you've run it, else the example's. */
const shownFilter = computed(() =>
  state.value === 'done' ? (outputs.value[take.value]?.filter ?? 'none') : 'none'
)
/** Zoom, as in the asset modal: `zoom` scales the fitted picture (100 =
 *  fit); the control reads in real size. */
const zoom = ref(100)
const pic = ref<HTMLImageElement>()
const fit = ref(1)
function measure(): void {
  const el = pic.value
  if (el?.naturalWidth) fit.value = el.clientWidth / el.naturalWidth
}
useResizeObserver(pic, measure)
watch(take, () => (zoom.value = 100))
const hasResult = computed(() => state.value === 'done' || Boolean(sample.value))
/** Compare sits beside the zoom, there only once there is a before. */
const compareModel = computed({
  get: () =>
    hasResult.value && state.value !== 'running' && showCanvas.value ? comparing.value : undefined,
  set: (v) => (comparing.value = Boolean(v))
})

// Comfy credits: 211 to the dollar. A run on this computer is free.
const CREDITS_PER_USD = 211
const credits = computed(() =>
  cost && place.value === 'cloud'
    ? Math.max(1, Math.round(cost * count.value * CREDITS_PER_USD))
    : 0
)

// Compare: the before over the result, split where you drag.
const comparing = ref(false)

// While it runs: how far along, and for how long.
const RUN_MS = 250 + (STEPS.length + 1) * 650
const pct = ref(0)
const secs = ref(0)
let clock: ReturnType<typeof setInterval> | undefined
onBeforeUnmount(() => clearInterval(clock))
function startClock(): void {
  const t0 = performance.now()
  clearInterval(clock)
  clock = setInterval(() => {
    const ms = performance.now() - t0
    pct.value = Math.min(99, Math.round((ms / RUN_MS) * 100))
    secs.value = Math.floor(ms / 1000)
    if (state.value !== 'running') clearInterval(clock)
  }, 80)
}
const stepNow = computed(() => STEPS[Math.max(0, progress.value - 1)])

// While ComfyUI installs behind the Home, an app that runs on this computer
// can't run yet: Run shows the install instead (the progress, the logs,
// Try Cloud free). Apps on Comfy Cloud run as usual.
const needsLocal = computed(() => {
  const r = APP_RUNS[appId]
  return Boolean(r && r.kind !== 'cloud')
})
const picksPlace = !APP_RUNS[appId]
const sharedBuild = computed(() => can.value.library)
const place = computed<OpenWhere>(() => {
  const chosen = sharedBuild.value ? placeOf(chosenBuild.value) : undefined
  return picksPlace ? (chosen ?? runPlaceOf(appId)) : runsOn
})
const NEW_BUILD_LABEL = 'Run ComfyUI on this computer'
const runsHere = computed(() => needsLocal.value || place.value === 'local')
const hasLocalBuild = computed(() => localBuilds().length > 0)
const installingName = computed(() =>
  flow.another && flow.buildName ? flow.buildName : BUILD_NAME
)
// Only while there is no local build yet: a second build installing
// doesn't stop the first from running.
const waitsForInstall = computed(
  () => installingBehind.value && runsHere.value && !hasLocalBuild.value
)
const noLocalBuild = computed(
  () => picksPlace && place.value === 'local' && !hasLocalBuild.value && !installingBehind.value
)
function run(): void {
  if (state.value === 'running' || waitsForInstall.value || noLocalBuild.value) return
  if (gate && !gate()) return
  comparing.value = false
  take.value = 0
  stageView.value = 'history'
  focused.value = false
  state.value = 'running'
  progress.value = 0
  pct.value = 0
  secs.value = 0
  startClock()
  const tick = (): void => {
    if (progress.value < STEPS.length) {
      progress.value++
      setTimeout(tick, 650)
    } else {
      const src = sample.value ?? input.value
      const seed = seedNow()
      outputs.value = [
        ...takes.value.map((_, i) => {
          const filter = LOOKS[(runs + i) % LOOKS.length] ?? 'none'
          return {
            src,
            filter,
            title: example.value?.title ?? name,
            at: Date.now(),
            asset: saveToAssets(src, runs + i + 1),
            graph: graphNow(seed + i, src, filter)
          }
        }),
        ...outputs.value
      ]
      runs += takes.value.length
      take.value = 0
      state.value = 'done'
      emit('done')
    }
  }
  setTimeout(tick, 250)
}
defineExpose({ run })

// UI Playground › App examples › Tabs: over the stage, your History (all
// you've made here, as a grid; one opens large) and its Inspiration. It
// opens on Inspiration until you've made something; picking one fills the
// panel and stays there.
const onTabs = computed(() => appExamplesAt.id === 'tabs' && examples.value.length > 1)
const stageView = ref<'history' | 'gallery'>(outputs.value.length ? 'history' : 'gallery')
const focused = ref(false)
watch(stageView, () => (focused.value = false))
const onGallery = computed(() => onTabs.value && stageView.value === 'gallery')
const onHistoryGrid = computed(
  () => onTabs.value && stageView.value === 'history' && !focused.value
)
/** The one picture, large: always without tabs, and in History once one is open. */
const showCanvas = computed(() => !onTabs.value || (stageView.value === 'history' && focused.value))
const VIEWS = computed(() => [
  {
    value: 'history' as const,
    label: 'History',
    count: outputs.value.length || undefined,
    icon: Folder
  },
  {
    value: 'gallery' as const,
    label: 'Inspiration',
    count: examples.value.length,
    icon: StarsGlyph
  }
])
/** Inspiration's head: the name, its last word apart. */
// The Inspiration banner's head: what the app is for, in one short line,
// never its name (the panel says that).
const HOOKS: Record<string, string> = {
  's-cine': 'Every frame, a film still.',
  's-image': 'Places only you can see.',
  'x-relight': 'Light it like a studio.',
  'x-reshoot': 'Same product, new place.',
  'x-poster': 'Design once, fit everywhere.',
  'x-i2v': 'Stills that start to move.',
  'x-h3': 'Your character, on the move.',
  'x-wan': 'Moments that keep moving.',
  'x-angles': 'Every side of your character.',
  'x-3d': 'From a photo to 3D.',
  'x-upscale': 'Bring out every detail.',
  'e-reshoot': 'Same product, new place.',
  'e-relight': 'New light, new hour.',
  's-reshoot': 'Same scene, a new angle.',
  's-jutsu': 'Anyone, into any scene.'
}
const hook = computed(
  () => HOOKS[appId] ?? PROD_HOOKS[appId] ?? lib.value?.blurb ?? 'Start from something that works.'
)
/** Inspiration's head: two rows of the app's pictures, each repeated so
 *  the drift loops. */
const driftRow = (r: number): AppExample[] => {
  const all = examples.value
  // Eight each, the same length, so both rows loop at one width.
  return Array.from({ length: 8 }, (_, i) => all[(i * 2 + r - 1) % all.length]!)
}
// History's tools: search by what you started from, newest or oldest
// first, grouped by month as Assets does.
const histQuery = ref('')
const histSort = ref('new')
const HIST_SORTS = [
  { value: 'new', label: 'Newest first' },
  { value: 'old', label: 'Oldest first' }
]
const month = (t: number): string =>
  new Date(t).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })
const histGroups = computed(() => {
  const q = histQuery.value.trim().toLowerCase()
  const items = outputs.value
    .map((o, i) => ({ o, i }))
    .filter(({ o }) => !q || o.title.toLowerCase().includes(q))
  if (histSort.value === 'old') items.reverse()
  const groups: { label: string; items: typeof items }[] = []
  for (const it of items) {
    const label = month(it.o.at)
    const g = groups.at(-1)
    if (g?.label === label) g.items.push(it)
    else groups.push({ label, items: [it] })
  }
  // The run in progress leads this month's group.
  if (state.value === 'running' && groups[0]?.label !== month(Date.now()))
    groups.unshift({ label: month(Date.now()), items: [] })
  return groups
})
// Every output is an asset from the moment it lands: it shows in Assets
// (Comfy Cloud) and opens in the same modal there and here.
function saveToAssets(src: string, n: number): MarAsset {
  const video = kind.value === 'Video'
  const a: MarAsset = {
    id: `app-${appId}-${Date.now()}-${n}`,
    name: `${slug.value.replace(/-/g, '_')}_${String(n).padStart(5, '0')}.${video ? 'mp4' : 'png'}`,
    type: video ? 'video' : 'image',
    source: 'cloud',
    src,
    before: input.value,
    envId: 'cloud',
    noWorkflow: !shared,
    size: video ? '8.4 MB' : '2.1 MB',
    sizeMb: video ? 8.4 : 2.1,
    age: 0,
    when: 'Today'
  }
  assets.items.unshift(a)
  return a
}
const detail = ref<MarAsset | null>(null)

const shared = workflowIsPublic(appId)
const seedField = computed(() => fields.find((f) => f.control === 'seed'))
function seedNow(): number {
  const typed = seedField.value && Number(values[seedField.value.id])
  return typed || newSeed()
}
function graphNow(seed: number, out?: string, filter?: string): AppGraph {
  return {
    appId,
    name,
    video: kind.value === 'Video',
    inputs: shown.value.map((f) => ({
      label: f.label,
      node: f.node,
      kind: f.kind,
      value: pick(f)
    })),
    image: firstImage.value ? input.value : undefined,
    prompt: firstText.value ? (values[firstText.value] ?? '') : undefined,
    seed,
    output: out,
    filter,
    badges: extrasOn()
  }
}
const PRIVATE_TIP = 'This app\u2019s workflow isn\u2019t public'
const showOpen = computed(() => shared || extrasOn())
const sharedChoice = computed(() => (sharedBuild.value ? chosenBuild.value : undefined))
const appBuild = computed(
  () => sharedChoice.value ?? buildFor({ where: picksPlace ? place.value : runsOn })
)
const buildName = computed(
  () => (sharedChoice.value ?? buildFor({ where: runsOn }))?.name ?? 'ComfyUI'
)
function openHere(graph: AppGraph, key: string): void {
  if (!shared) return
  const chosen = sharedChoice.value
  if (chosen) openOnBuild(graph, chosen, key)
  else openAppInComfy({ where: runsOn, graph }, key)
}
function openCurrent(): void {
  openHere(graphNow(seedNow()), 'header')
}
function openOutputWorkflow(i: number): void {
  const o = outputs.value[i]
  if (o) openHere(o.graph, `out-${i}`)
}
function openAssetWorkflow(a: MarAsset): void {
  const i = outputs.value.findIndex((o) => o.asset.id === a.id)
  if (i < 0) return
  detail.value = null
  openOutputWorkflow(i)
}
const openBuilds = computed(() => [
  ...instances.value.filter((i) => i.kind === 'cloud' && !i.deployment),
  ...localBuilds()
])
function openPicked(id: string): void {
  const inst = openBuilds.value.find((b) => b.id === id)
  if (inst) openOnBuild(graphNow(seedNow()), inst, 'header')
}
function openOutput(i: number): void {
  const o = outputs.value[i]
  if (o) detail.value = o.asset
}

// Share: the app's link, and once you've run it, your result with it.
const lib = computed(() => libApp(appId))
const slug = computed(() => lib.value?.slug ?? name.toLowerCase().replace(/[^a-z0-9]+/g, '-'))
const withResult = ref(true)
const link = computed(
  () => `comfy.org/a/${slug.value}${state.value === 'done' && withResult.value ? '?r=7f3k' : ''}`
)
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
function copy(): void {
  void navigator.clipboard?.writeText(`https://${link.value}`).catch(() => {})
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 1600)
}

// Who pays shows only when it isn't you at the price on Run: a team, a
// sponsor, or this computer.
const payerNote = computed(() => (/from your credits/i.test(payer) ? '' : payer))

// Back returns to the page the app opened from (Apps, Home, Explore),
// still under its tab.
function back(): void {
  appsProto.front = ''
}
</script>

<template>
  <div class="mar-app-editor mar-app-page text-base-foreground">
    <!-- Header: Back and the name; Compare, Share and Download on the
         right. No account: the title bar has it. -->

    <div class="mar-app-editor-body">
      <!-- Panel: what you give it, and Run at its foot -->
      <aside class="mar-app-editor-panel" aria-label="Input">
        <!-- The app's name heads its own column. -->
        <div class="mar-app-editor-title">
          <Button variant="ghost" size="icon-sm" aria-label="Back to Explore" @click="back"
            ><ChevronLeft :size="16"
          /></Button>
          <h1 class="shrink-0 text-base font-semibold">{{ name }}</h1>
        </div>
        <!-- What you give it and Run, on a lighter sheet under the name. -->
        <div class="mar-app-editor-sheet">
          <div class="mar-app-editor-fields">
            <!-- UI Playground › App examples › Panel: a field of its own at the
               top, like the ones under it: up to five, square, sharing the
               width. -->
            <section
              v-if="appExamplesAt.id === 'panel' && state === 'idle' && examples.length > 1"
              class="mar-app-editor-field"
            >
              <h2 class="mar-app-editor-label">Examples</h2>
              <div class="mar-app-editor-exs" role="group" aria-label="Examples">
                <button
                  v-for="x in examples.slice(0, 5)"
                  :key="x.id"
                  type="button"
                  :title="x.title"
                  :aria-label="x.title"
                  :aria-pressed="x.id === exId"
                  class="mar-app-editor-ex"
                  @click="pickExample(x)"
                >
                  <img :src="x.after" alt="" />
                </button>
              </div>
            </section>
            <!-- Cinematic Studio draws its own panel, as on the hub. -->
            <CinematicPanel v-if="appId === 's-cine'" v-model:values="values" :reference="input" />
            <section
              v-for="(b, i) in appId === 's-cine' ? [] : blocks"
              :key="b.group ?? `${b.fields[0]?.id}-${i}`"
              class="mar-app-editor-field"
            >
              <h2 v-if="b.group" class="mar-app-editor-group">{{ b.group }}</h2>
              <div v-if="b.group === 'Format'" class="mar-app-pills">
                <DropdownMenuRoot v-for="f in b.fields" :key="f.id">
                  <DropdownMenuTrigger as-child>
                    <button type="button" class="mar-app-pill" :aria-label="f.label">
                      <component :is="PILL_ICON[f.id]" v-if="PILL_ICON[f.id]" :size="14" />
                      <span class="truncate">{{ pick(f) }}</span>
                    </button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent side="top" align="end" :side-offset="8" class="mar-app-menu">
                    <DropdownMenuItem
                      v-for="o in f.options ?? []"
                      :key="o"
                      :class="o === pick(f) && 'bg-secondary-background font-medium'"
                      @select="values[f.id] = o"
                    >
                      {{ o }}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenuRoot>
              </div>
              <div
                v-for="f in b.group === 'Format' ? [] : b.fields"
                :key="f.id"
                :class="inline(f) ? 'mar-app-editor-row' : 'mar-app-editor-stack'"
              >
                <!-- The picture needs no title; a field on its own titles its
                     section, as Cinematic Studio's do. -->
                <h3
                  v-if="!(f.kind === 'image' && f.id === firstImage)"
                  :class="!b.group && !inline(f) ? 'mar-app-editor-group' : 'mar-app-editor-label'"
                >
                  {{ f.label
                  }}<span
                    v-if="f.kind === 'image' && f.hint === 'Optional'"
                    class="mar-app-editor-opt"
                  >
                    Optional</span
                  >
                </h3>
                <button
                  v-if="f.kind === 'image' && f.id === firstImage"
                  type="button"
                  class="mar-app-editor-source group"
                  :aria-label="`Replace ${f.label.toLowerCase()}`"
                  @click="toast(f.accept === 'video' ? 'Pick a video' : 'Pick an image')"
                >
                  <img :src="input" alt="" class="size-full object-cover" />
                  <span class="mar-app-editor-replace"><ImageUp :size="14" />Replace</span>
                </button>
                <button
                  v-else-if="f.kind === 'image'"
                  type="button"
                  class="mar-app-editor-drop"
                  @click="toast(f.accept === 'video' ? 'Pick a video' : 'Pick an image')"
                >
                  <Film v-if="f.accept === 'video'" :size="16" />
                  <ImageUp v-else :size="16" />
                  <span>Add {{ f.label.toLowerCase() }}</span>
                  <span v-if="f.hint && f.hint !== 'Optional'" class="mar-app-editor-hint">{{
                    f.hint
                  }}</span>
                </button>
                <textarea
                  v-else-if="f.kind === 'text'"
                  :value="values[f.id] ?? ''"
                  :placeholder="f.placeholder ?? ''"
                  rows="3"
                  class="mar-app-editor-text"
                  @input="values[f.id] = ($event.target as HTMLTextAreaElement).value"
                />
                <Select
                  v-else-if="f.control === 'select'"
                  :model-value="pick(f)"
                  class="mar-app-editor-select mar-app-editor-ctl"
                  :options="(f.options ?? []).map((o) => ({ value: o, label: o }))"
                  @update:model-value="(v: string) => (values[f.id] = v)"
                />
                <NumberField
                  v-else-if="f.control === 'number'"
                  :model-value="Number(pick(f))"
                  :min="f.min"
                  :max="f.max"
                  :step="f.step"
                  :unit="f.unit"
                  :aria-label="f.label"
                  class="mar-app-editor-ctl"
                  @update:model-value="(v: number) => (values[f.id] = String(v))"
                />
                <Switch
                  v-else-if="f.control === 'switch'"
                  :model-value="pick(f) === 'On'"
                  :aria-label="f.label"
                  @update:model-value="(v: boolean) => (values[f.id] = v ? 'On' : 'Off')"
                />
                <Input
                  v-else-if="f.control === 'seed'"
                  :model-value="values[f.id] ?? ''"
                  mono
                  placeholder="Random"
                  :aria-label="f.label"
                  class="mar-app-editor-ctl"
                  @update:model-value="(v: string) => (values[f.id] = v.replace(/\D/g, ''))"
                >
                  <template #trailing><Dices :size="13" class="text-subtle-foreground" /></template>
                </Input>
                <SegmentedControl
                  v-else
                  :model-value="pick(f)"
                  variant="contained"
                  size="sm"
                  :class="
                    inline(f) ? 'mar-app-editor-ctl mar-app-editor-seg' : 'mar-app-editor-seg'
                  "
                  :options="(f.options ?? []).map((o) => ({ value: o, label: o }))"
                  @update:model-value="(v: string) => (values[f.id] = v)"
                />
              </div>
            </section>
            <slot name="place" />
          </div>

          <!-- Run: the label, and what a run costs in credits -->
          <footer class="mar-app-editor-foot">
            <!-- ComfyUI still installing and no build yet: a strip above
                 Run says so and opens the install; Run waits, disabled. -->
            <button
              v-if="waitsForInstall"
              type="button"
              class="mar-app-editor-wait"
              data-testid="app-still-installing"
              @click="showInstall"
            >
              <Loader2 :size="13" class="shrink-0 animate-spin" />
              <span class="flex-1 text-left">{{
                errorText('stillInstalling', installingName)
              }}</span>
              <span class="mar-app-editor-wait-link">View progress</span>
            </button>
            <div v-else-if="noLocalBuild" class="mar-app-editor-nobuild" data-testid="app-no-build">
              <p>{{ errorText('noBuilds') }}</p>
              <Button variant="secondary" size="sm" block @click="hostActions.newInstance()">{{
                NEW_BUILD_LABEL
              }}</Button>
            </div>
            <Transition name="mar-app-editor-note">
              <div v-if="$slots.runNote" class="mar-app-editor-note">
                <div class="mar-app-editor-note-in"><slot name="runNote" /></div>
              </div>
            </Transition>
            <button
              type="button"
              class="mar-app-editor-run"
              :disabled="state === 'running' || waitsForInstall || noLocalBuild"
              :title="payer"
              @click="run"
            >
              <span class="flex items-center gap-2">
                <Loader2 v-if="state === 'running'" :size="15" class="animate-spin" />
                {{ state === 'running' ? 'Running' : 'Run' }}
              </span>
              <span class="mar-app-editor-cost">
                <template v-if="credits"><Coins :size="14" />{{ credits }}</template>
                <template v-else>Free</template>
              </span>
            </button>
            <p v-if="payerNote" class="mar-app-editor-payer">{{ payerNote }}</p>
          </footer>
        </div>
      </aside>
      <!-- Stage: the result, the example's until you run it (its examples
             over it), centred in its frame; your takes under it -->
      <main
        :class="cn('mar-app-editor-stage', appExamplesAt.id === 'panel' && 'is-examples-in-panel')"
        aria-label="Output"
      >
        <!-- Over the stage, one line: Creations and Gallery, then the
             actions on the right. -->
        <div class="mar-app-editor-stagebar">
          <Button
            v-if="onTabs && focused"
            variant="ghost"
            size="icon-sm"
            aria-label="Back to History"
            title="Back to History"
            class="mar-app-editor-icon"
            @click="focused = false"
            ><ChevronLeft :size="16"
          /></Button>
          <MarSeg v-if="onTabs" v-model="stageView" :options="VIEWS" label="Stage" />
          <span class="flex-1" />
          <!-- History's own tools, as on the other library pages: search
               what you made, newest or oldest first. -->
          <template v-if="onHistoryGrid && outputs.length">
            <MarSearchField v-model="histQuery" placeholder="Search history" />
            <Select v-model="histSort" :options="HIST_SORTS" label="Sort" class="w-40" />
          </template>
          <div class="mar-app-editor-actions">
            <MarBuildSelect v-if="sharedBuild" align="end" :selected-id="appBuild?.id" />
            <Tooltip v-if="showOpen && !shared" :content="PRIVATE_TIP" side="bottom" wrap>
              <Button variant="ghost" size="sm" disabled
                ><SquareArrowOutUpRight :size="14" />Open in ComfyUI</Button
              >
            </Tooltip>
            <div v-else-if="showOpen" class="mar-app-editor-open">
              <Button
                variant="ghost"
                size="sm"
                :disabled="opening.key === 'header'"
                :title="`Open this app's workflow in ${buildName}`"
                @click="openCurrent"
                ><Loader2
                  v-if="opening.key === 'header'"
                  :size="14"
                  class="animate-spin"
                /><SquareArrowOutUpRight v-else :size="14" />Open in ComfyUI</Button
              >
              <DropdownMenuRoot v-if="extrasOn() && !sharedBuild">
                <DropdownMenuTrigger as-child>
                  <Button variant="ghost" size="icon-sm" aria-label="Open on another build"
                    ><ChevronDown :size="14"
                  /></Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" class="w-72">
                  <DropdownMenuLabel>Open on</DropdownMenuLabel>
                  <DropdownMenuItem v-for="b in openBuilds" :key="b.id" @select="openPicked(b.id)">
                    <span class="min-w-0">
                      <span class="block">{{ b.name }}</span>
                      <span class="block text-subtle-foreground">{{
                        b.name === buildName ? 'Ran here' : buildLine(graphNow(0), b)
                      }}</span>
                    </span>
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenuRoot>
            </div>
            <!-- More: what you'd do now and then, out of the way. -->
            <DropdownMenuRoot>
              <DropdownMenuTrigger as-child>
                <Button variant="ghost" size="icon-sm" aria-label="More"
                  ><Ellipsis :size="16"
                /></Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" class="w-52">
                <DropdownMenuItem v-if="lib" @select="toggleAdded(lib)"
                  ><Check v-if="isAdded(appId)" :size="14" /><Plus v-else :size="14" />{{
                    isAdded(appId) ? 'In my apps' : 'Add to my apps'
                  }}</DropdownMenuItem
                >
                <DropdownMenuItem @select="copy"><Link2 :size="14" />Copy link</DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenuRoot>
          </div>
        </div>
        <!-- Gallery: the app's examples, as Home shows them, in aligned
             rows; one fills the panel with what it ran with. -->
        <div v-if="onGallery" class="mar-app-editor-grid is-gallery">
          <!-- What the app does, beside its pictures drifting by. -->
          <header class="mar-app-editor-hero">
            <!-- The example it opens on (the one picked in Inspiration, else
                 its first), blurred behind. -->
            <img class="mar-app-editor-hero-glow" :src="heroPic" alt="" aria-hidden="true" />
            <!-- The tab and the panel already name it: the head says what
                 it does, and what these are for. -->
            <div class="mar-app-editor-hero-text">
              <!-- A hook on what the app does; the panel already names it. -->
              <h2>{{ hook }}</h2>
              <p class="mar-app-editor-hero-count">
                {{ examples.length }} starting points. Use one, then change anything.
              </p>
            </div>
            <!-- Its pictures, two tilted rows drifting past each other. -->
            <div class="mar-app-editor-hero-drift" aria-hidden="true">
              <!-- One tilt for both rows, so they slide along it and keep
                   the same distance apart. -->
              <div class="mar-app-editor-hero-tilt">
                <div
                  v-for="r in 2"
                  :key="r"
                  :class="['mar-app-editor-hero-row', r === 2 && 'is-back']"
                >
                  <img
                    v-for="(x, i) in [...driftRow(r), ...driftRow(r)]"
                    :key="i"
                    :src="x.after"
                    alt=""
                    loading="lazy"
                  />
                </div>
              </div>
            </div>
          </header>
          <ExampleTile
            v-for="x in examples"
            :key="x.id"
            :x="x"
            ratio="4 / 5"
            go="Use"
            :badge="false"
            titled
            role="button"
            tabindex="0"
            :aria-label="`Start from ${x.title}`"
            @click="pickExample(x)"
            @keydown.enter="pickExample(x)"
          />
        </div>
        <!-- History: everything you've made here, newest first, the run
             in progress leading; one opens large. -->
        <div
          v-else-if="onHistoryGrid && (outputs.length || state === 'running')"
          class="mar-app-editor-grid is-gallery"
        >
          <template v-for="(g, gi) in histGroups" :key="g.label">
            <p class="mar-app-editor-when">{{ g.label }}</p>
            <div
              v-if="gi === 0 && state === 'running'"
              class="mar-app-editor-out is-running"
              role="status"
            >
              <img :src="input" alt="" />
              <span class="mar-app-editor-sweep" aria-hidden="true" />
              <span class="mar-app-editor-out-run"
                ><Loader2 :size="14" class="animate-spin" />{{ stepNow
                }}<span class="ml-auto tabular-nums">{{ pct }}%</span></span
              >
            </div>
            <!-- Each output opens as the asset it is; its Share and
                 Download sit on its cover, on hover. -->
            <div
              v-for="{ o, i } in g.items"
              :key="outputs.length - i"
              role="button"
              tabindex="0"
              class="mar-app-editor-out"
              :aria-label="`Open ${o.asset.name}`"
              @click="openOutput(i)"
              @keydown.enter="openOutput(i)"
            >
              <img :src="o.src" alt="" :style="{ filter: o.filter }" />
              <span class="mar-app-editor-out-acts">
                <button
                  type="button"
                  aria-label="Share"
                  title="Share"
                  @click.stop="toast('Link copied')"
                >
                  <Share2 :size="15" />
                </button>
                <button
                  v-if="shared"
                  type="button"
                  aria-label="Open workflow"
                  title="Open workflow"
                  @click.stop="openOutputWorkflow(i)"
                >
                  <Loader2 v-if="opening.key === `out-${i}`" :size="15" class="animate-spin" />
                  <Workflow v-else :size="15" />
                </button>
                <button
                  v-else-if="extrasOn()"
                  type="button"
                  aria-label="Open workflow"
                  :title="PRIVATE_TIP"
                  disabled
                  class="opacity-50"
                >
                  <Workflow :size="15" />
                </button>
                <button
                  type="button"
                  aria-label="Download"
                  title="Download"
                  @click.stop="toast('Downloading…')"
                >
                  <Download :size="15" />
                </button>
              </span>
            </div>
          </template>
          <p v-if="!histGroups.length" class="mar-app-editor-nohits">
            Nothing matches “{{ histQuery }}”.
          </p>
        </div>
        <!-- Nothing made yet: the empty state every page uses, its fan
             of three from this app's own examples. -->
        <MarEmpty
          v-else-if="onHistoryGrid"
          class="mar-app-editor-none"
          :icon="ImageGlyph"
          title="Nothing made here yet"
          text="Start from one in Inspiration, or fill in the panel and Run."
          action="Browse Inspiration"
          :pics="examples.slice(0, 3).map((x) => x.after)"
          @action="stageView = 'gallery'"
        />
        <div v-show="showCanvas" class="mar-app-editor-canvas">
          <!-- Examples, on the top line of the picture's room: up to five
               of what this app has made, to start from like templates.
               Picking one fills the panel and shows its result; once you
               run, they go. -->
          <div
            v-if="state === 'idle' && onStage"
            class="mar-app-editor-dock is-examples"
            role="group"
            aria-label="Examples"
          >
            <button
              v-for="x in examples.slice(0, 5)"
              :key="x.id"
              type="button"
              :title="x.title"
              :aria-label="x.title"
              :aria-pressed="x.id === exId"
              :class="cn('mar-app-editor-take', x.id === exId && 'is-on')"
              @click="pickExample(x)"
            >
              <img :src="x.after" alt="" />
            </button>
          </div>
          <figure
            v-if="hasResult"
            :class="cn('mar-app-editor-pic', state === 'running' && 'is-running')"
          >
            <img
              ref="pic"
              :key="state === 'done' ? `take-${take}` : 'example'"
              :src="result"
              alt=""
              :class="state === 'done' && 'mar-app-editor-rise'"
              :style="{ filter: shownFilter, scale: state === 'done' ? zoom / 100 : 1 }"
              @load="measure"
            />
            <CompareSplit v-if="comparing && state !== 'running'" :before="input" />
            <!-- No examples over it (one example, or they're in the panel):
                 the picture says it's an example. -->
            <Badge
              v-if="state === 'idle' && !onStage"
              variant="overlay"
              size="md"
              class="absolute top-3 left-3"
              >Example</Badge
            >
          </figure>

          <!-- Nothing yet -->
          <div v-else-if="state === 'idle'" class="mar-app-editor-empty">
            <span><ImageIcon :size="18" /></span>
            <p class="text-base font-medium">Your {{ made }} appears here</p>
            <p class="text-sm text-muted-foreground">Fill in the panel, then Run.</p>
          </div>

          <!-- Running: the steps over the blurred picture -->
          <!-- Running: a light sweeps the picture; one card says what's
               happening, for how long, and how far along. -->
          <span
            v-if="state === 'running' && hasResult"
            class="mar-app-editor-sweep"
            aria-hidden="true"
          />
          <div v-if="state === 'running'" class="mar-app-editor-gen" role="status">
            <span class="flex items-center justify-between gap-6">
              <span class="flex items-center gap-2 font-medium"
                ><Loader2 :size="14" class="animate-spin" />{{ stepNow }}</span
              >
              <span class="text-subtle-foreground tabular-nums">{{ secs }} s</span>
            </span>
            <span class="mar-app-editor-bar-track"><span :style="{ width: `${pct}%` }" /></span>
            <span class="text-xs text-subtle-foreground tabular-nums"
              >{{ pct }}% · {{ count }} {{ count === 1 ? made : `${made}s` }}</span
            >
          </div>
        </div>

        <!-- Once you've run it, along the bottom as in the asset modal:
             your takes from the left, how it went in the middle, the zoom
             on the right. -->
        <div v-if="state === 'done' && showCanvas" class="mar-app-editor-outbar">
          <nav class="mar-app-editor-takes" aria-label="Your takes">
            <template v-if="outputs.length > 1">
              <button
                v-for="(o, i) in outputs"
                :key="outputs.length - i"
                type="button"
                :aria-label="`Output ${outputs.length - i}`"
                :aria-current="take === i"
                class="mar-app-editor-thumb"
                @click="take = i"
              >
                <img :src="o.src" alt="" :style="{ filter: o.filter }" />
              </button>
            </template>
          </nav>
          <div class="mar-app-editor-dock">
            <span class="mar-app-editor-done"
              ><Check :size="14" />{{ takes.length }}
              {{ takes.length === 1 ? made : `${made}s` }} in 18 s</span
            >
            <Button
              v-if="shared"
              variant="ghost"
              size="sm"
              :disabled="opening.key === `out-${take}`"
              @click="openOutputWorkflow(take)"
              ><Workflow :size="14" />Open workflow</Button
            >
            <span v-if="$slots.saved" class="mar-app-editor-saved"
              ><slot name="saved" /><ArrowRight :size="13"
            /></span>
          </div>
          <!-- Zoom as on ComfyUI's canvas, with Compare beside it once
               there is a before. -->
          <ZoomControl
            v-model="zoom"
            v-model:compare="compareModel"
            :fit="fit"
            keys
            class="mar-app-editor-zoom"
          />
        </div>
      </main>
      <AssetDetail
        v-if="detail"
        :asset="detail"
        :list="outputs.map((o) => o.asset)"
        build="Comfy Cloud"
        :on-workflow="shared ? openAssetWorkflow : undefined"
        @go="detail = $event"
        @close="detail = null"
      />
    </div>
    <slot name="below" />
  </div>
</template>

<style scoped>
.mar-app-editor {
  --panel: clamp(300px, 30vw, 360px);
  --edge: 12px;
  display: grid;
  height: 100%;
  min-height: 560px;
  grid-template-rows: minmax(0, 1fr);
  padding: var(--edge);
  overflow: hidden;
  background: var(--color-app-background);
}

/* Header */
/* Two blocks of one height: the panel, and the stage beside it. */
.mar-app-editor-body {
  display: grid;
  min-height: 0;
  grid-template-columns: var(--panel) minmax(0, 1fr);
  gap: var(--edge);
}
.mar-app-editor-title,
.mar-app-editor-actions {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
}
.mar-app-editor-open {
  display: flex;
  align-items: center;
  gap: 2px;
}
.mar-app-editor-actions {
  flex-shrink: 0;
  gap: 10px;
}

/* Panel */
.mar-app-editor-panel {
  display: flex;
  min-height: 0;
  flex-direction: column;
  overflow: hidden;
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-panel);
  background: var(--color-card-background);
}
.mar-app-editor-sheet {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  border-radius: var(--radius-panel) var(--radius-panel) 0 0;
  background: color-mix(in oklch, var(--color-base-foreground) 4%, var(--color-card-background));
}
/* As Cinematic Studio: 20px between sections, 12px inside one. */
.mar-app-editor-fields {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 20px;
  padding: 20px 20px 12px;
  overflow-y: auto;
  overscroll-behavior: contain;
}
.mar-app-editor-field {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mar-app-editor-stack {
  display: flex;
  flex-direction: column;
  gap: 12px;
}
.mar-app-editor-row {
  display: flex;
  min-height: 36px;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
}
/* Section titles: the uppercase label (UI-RULES). */
.mar-app-editor-group {
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
  color: var(--color-subtle-foreground);
}
.mar-app-editor-opt {
  font-weight: 400;
  color: var(--color-subtle-foreground);
}
.mar-app-editor-hint {
  padding: 0 12px;
  text-align: center;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-select {
  height: 36px;
  padding-inline: 12px;
}
.mar-app-editor-label {
  font-size: var(--text-sm);
  line-height: 20px;
  font-weight: 500;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-source {
  position: relative;
  display: block;
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  outline: none;
}
.mar-app-editor-source:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.mar-app-editor-replace {
  position: absolute;
  inset: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: rgb(0 0 0 / 0.5);
  color: white;
  font-size: var(--text-sm);
  font-weight: 500;
  opacity: 0;
  transition: opacity 150ms;
}
.mar-app-editor-source:hover .mar-app-editor-replace,
.mar-app-editor-source:focus-visible .mar-app-editor-replace {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-drop {
  display: flex;
  aspect-ratio: 16 / 10;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 6px;
  border: 1px dashed var(--color-border-strong);
  border-radius: var(--radius-card);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  transition: color 150ms;
}
.mar-app-editor-drop:hover {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-text {
  width: 100%;
  resize: none;
  padding: 10px 12px;
  border: 1px solid transparent;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  font-size: var(--text-sm);
  line-height: 20px;
  outline: none;
  transition: border-color 150ms;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-text:focus {
  border-color: var(--color-border-strong);
}
.mar-app-editor-text::placeholder {
  color: var(--color-subtle-foreground);
}
.mar-app-editor-foot {
  flex-shrink: 0;
  margin-top: auto;
  padding: 12px 20px 20px;
}
.mar-app-editor-note {
  display: grid;
  grid-template-rows: 1fr;
}
.mar-app-editor-note-in {
  min-height: 0;
  overflow: hidden;
  padding-bottom: 8px;
}
.mar-app-editor-note-enter-active,
.mar-app-editor-note-leave-active {
  transition:
    grid-template-rows 240ms cubic-bezier(0.16, 1, 0.3, 1),
    opacity 180ms ease;
}
.mar-app-editor-note-enter-from,
.mar-app-editor-note-leave-to {
  grid-template-rows: 0fr;
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .mar-app-editor-note-enter-active,
  .mar-app-editor-note-leave-active {
    transition: opacity 120ms ease;
  }
  .mar-app-editor-note-enter-from,
  .mar-app-editor-note-leave-to {
    grid-template-rows: 1fr;
  }
}
/* Run: the one white button, its label left and the cost right. */
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-run {
  display: flex;
  width: 100%;
  height: 40px;
  align-items: center;
  justify-content: space-between;
  padding: 0 5px 0 14px;
  border-radius: var(--radius-card);
  background: var(--color-inverted-background);
  color: var(--color-inverted-foreground);
  font-size: var(--text-base);
  font-weight: 600;
  transition:
    background-color 150ms,
    transform 150ms;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-run:hover {
  background: var(--color-inverted-background-hover);
}
.mar-app-editor-run:active {
  transform: scale(0.99);
}
.mar-app-editor-run:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.mar-app-editor-run:disabled {
  opacity: 0.6;
  pointer-events: none;
}
/* The strip above Run while ComfyUI installs: a quiet tab that opens the
 * install's progress. */
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-nobuild {
  display: flex;
  flex-direction: column;
  gap: 8px;
  margin-bottom: 8px;
  padding: 10px 12px;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  text-wrap: pretty;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-wait {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 8px;
  margin-bottom: 8px;
  padding: 8px 12px;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  text-align: left;
  transition: background-color 0.15s;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-wait:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
.mar-app-editor-wait-link {
  color: var(--color-subtle-foreground);
  text-decoration: underline;
  text-underline-offset: 3px;
}
.mar-app-editor-cost {
  display: inline-flex;
  height: 30px;
  align-items: center;
  gap: 6px;
  padding: 0 10px;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-inverted-foreground) 10%, transparent);
  font-size: var(--text-sm);
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.mar-app-editor-payer {
  margin-top: 8px;
  text-align: center;
  font-size: var(--text-sm);
  line-height: 20px;
  color: var(--color-subtle-foreground);
}

/* Stage: a frame of its own, plain: apps don't wear the editor's dots. */
.mar-app-editor-stage {
  position: relative;
  display: flex;
  min-height: 0;
  flex-direction: column;
  align-items: center;
  gap: 16px;
  /* Room for the examples across the top line, and a margin all round so
     the picture never fills the panel. */
  padding: 88px 72px;
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-panel);
  background: var(--color-card-background);
}
/* In the panel: five square slots across the field, however many the
   app has; the picked one ringed, as in the asset modal's filmstrip. */
.mar-app-editor-exs {
  display: grid;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 6px;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-ex {
  aspect-ratio: 1;
  overflow: hidden;
  padding: 0;
  border-radius: 10px;
  background: var(--color-secondary-background);
  opacity: 0.6;
  outline: none;
  transition:
    opacity 0.12s ease,
    box-shadow 0.12s ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-ex:hover {
  opacity: 0.9;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-ex[aria-pressed='true'],
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-ex:focus-visible {
  box-shadow:
    0 0 0 2px var(--color-card-background),
    0 0 0 4px var(--color-base-foreground);
  opacity: 1;
}
.mar-app-editor-ex img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
/* No strip over the stage: the same margin all round. */
.mar-app-editor-stage.is-examples-in-panel {
  padding-block: 72px;
}
/* With your takes under the picture, they share the bottom margin. */
/* Share: the app, then its link with Copy beside it; no rules. */
:root .proto-ui .mar-app-share.mar-app-share {
  border: 0;
  padding: 6px;
  border-radius: 14px;
}
.mar-app-share-head {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 10px 12px;
}
.mar-app-share-head img {
  width: 40px;
  height: 40px;
  flex: none;
  border-radius: 10px;
  object-fit: cover;
}
.mar-app-share-opt {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 6px;
  padding: 8px 10px;
  border-radius: 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  cursor: pointer;
}
.mar-app-share-opt img {
  width: 28px;
  height: 28px;
  flex: none;
  border-radius: 6px;
  object-fit: cover;
}
.mar-app-share-link {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 4px;
  border-radius: 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-share-url {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 6px;
  padding: 0 6px;
  background: transparent;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  text-align: left;
}
.mar-app-share-url span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-share-url:hover {
  color: var(--color-base-foreground);
}
.mar-app-share-copy {
  flex: none;
}
/* Over the stage: Creations and Gallery on the left, the actions on the
   right, on one line. */
.mar-app-editor-stagebar {
  position: absolute;
  top: 16px;
  right: 20px;
  left: 24px;
  z-index: 3;
  display: flex;
  height: 32px;
  align-items: center;
  gap: 10px;
}
/* The panel's head: back and the app's name. */
.mar-app-editor-panel > .mar-app-editor-title {
  height: 64px;
  flex: none;
  padding: 0 16px 0 10px;
}
/* Gallery and History: the same aligned grid, under the tabs. */
.mar-app-editor-grid {
  position: absolute;
  inset: 64px 20px 20px 24px;
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));
  align-content: start;
  gap: 14px;
  overflow-y: auto;
  padding: 4px;
  margin: -4px;
  scrollbar-width: none;
}
/* Inspiration: fewer, bigger pictures. */
.mar-app-editor-grid.is-gallery {
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
}
/* History's month, over its outputs, as Assets dates them. */
.mar-app-editor-when {
  grid-column: 1 / -1;
  margin-top: 6px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
}
.mar-app-editor-when:not(:first-child) {
  margin-top: 18px;
}
.mar-app-editor-nohits {
  grid-column: 1 / -1;
  padding: 48px 0;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  text-align: center;
}
.mar-app-editor-grid > .mar-ex-tile {
  margin-bottom: 0;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-out {
  position: relative;
  aspect-ratio: 4 / 5;
  overflow: hidden;
  padding: 0;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  outline: none;
}
.mar-app-editor-out-acts {
  position: absolute;
  z-index: 1;
  top: 10px;
  right: 10px;
  display: flex;
  gap: 6px;
  opacity: 0;
  transition: opacity 160ms ease;
}
.mar-app-editor-out:is(:hover, :focus-visible, :focus-within) .mar-app-editor-out-acts {
  opacity: 1;
}
/* Dark glass, as the badges, so it reads on any picture. */
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-out-acts button {
  display: inline-flex;
  width: 30px;
  height: 30px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 999px;
  background: rgb(14 14 16 / 0.5);
  backdrop-filter: blur(16px) saturate(1.6);
  color: #fff;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-out-acts button:hover {
  background: rgb(14 14 16 / 0.7);
}
.mar-app-editor-out img {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: scale 500ms cubic-bezier(0.19, 1, 0.22, 1);
}
.mar-app-editor-out:hover img {
  scale: 1.03;
}
.mar-app-editor-out:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
/* The run in progress: your picture, blurred, a light crossing it. */
.mar-app-editor-out.is-running img {
  filter: blur(18px) brightness(0.6);
  scale: 1.15;
}
.mar-app-editor-out-run {
  position: absolute;
  inset: auto 14px 14px;
  display: flex;
  align-items: center;
  gap: 8px;
  color: #fff;
  font-size: var(--text-xs);
  font-weight: 500;
  white-space: nowrap;
}
/* Inspiration's head: the app and what it does, three of its pictures
   fanned on the right, over a soft wash of its first picture. */
.mar-app-editor-hero {
  position: relative;
  grid-column: 1 / -1;
  display: flex;
  min-height: 128px;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
  overflow: hidden;
  padding: 20px 32px 20px 28px;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
}
.mar-app-editor-hero-glow {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  opacity: 0.35;
  filter: blur(60px) saturate(1.4);
  scale: 1.3;
  pointer-events: none;
}
.mar-app-editor-hero-text {
  position: relative;
  min-width: 0;
  flex: 1;
}
.mar-app-editor-hero h2 {
  font-size: var(--text-3xl);
  font-weight: 650;
  line-height: 1.05;
  letter-spacing: -0.03em;
  text-wrap: balance;
}
.mar-app-editor-hero-count {
  margin-top: 8px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
.mar-app-editor-hero-blurb {
  margin-top: 6px;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  line-height: 1.45;
}
.mar-app-editor-hero-drift {
  position: relative;
  display: flex;
  width: min(46%, 440px);
  height: 128px;
  flex: none;
  flex-direction: column;
  justify-content: center;
  margin: -20px -32px -20px 0;
  overflow: hidden;
  mask-image: linear-gradient(to right, transparent, #000 22%, #000 85%, transparent);
}
.mar-app-editor-hero-tilt {
  display: flex;
  flex-direction: column;
  gap: 8px;
  rotate: -7deg;
}
.mar-app-editor-hero-row {
  display: flex;
  width: max-content;
  gap: 10px;
  animation: mar-hero-drift 48s linear infinite;
}
.mar-app-editor-hero-row.is-back {
  animation-direction: reverse;
  animation-duration: 60s;
}
.mar-app-editor-hero-row img {
  width: 84px;
  height: 56px;
  flex: none;
  border-radius: 10px;
  object-fit: cover;
}
@keyframes mar-hero-drift {
  from {
    translate: 0 0;
  }
  to {
    translate: calc(-50% - 5px) 0;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mar-app-editor-hero-row {
    animation: none;
  }
}
@container (max-width: 560px) {
  .mar-app-editor-hero-drift {
    display: none;
  }
}
/* History with nothing yet: the empty state, centred in the stage. */
.mar-app-editor-none {
  margin: auto;
}
/* Along the bottom, as in the asset modal. */
.mar-app-editor-outbar {
  position: absolute;
  right: 24px;
  bottom: 18px;
  left: 24px;
  z-index: 2;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto minmax(0, 1fr);
  align-items: center;
  gap: 16px;
}
.mar-app-editor-takes {
  display: flex;
  min-width: 0;
  gap: 6px;
  overflow-x: auto;
  padding: 4px;
  scrollbar-width: none;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-thumb {
  width: 44px;
  height: 44px;
  flex: none;
  overflow: hidden;
  padding: 0;
  border-radius: 8px;
  background: var(--color-secondary-background);
  opacity: 0.55;
  transition:
    opacity 0.12s ease,
    box-shadow 0.12s ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-thumb:hover {
  opacity: 0.9;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-thumb[aria-current='true'] {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-base-foreground);
  opacity: 1;
}
.mar-app-editor-thumb img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mar-app-editor-zoom {
  justify-self: end;
}
.mar-app-editor-canvas {
  position: relative;
  display: flex;
  width: 100%;
  min-height: 0;
  flex: 1;
  align-items: center;
  justify-content: center;
  container-type: size;
}
/* The picture sizes the frame, so tags and Compare sit on the picture. */
.mar-app-editor-pic {
  position: relative;
  margin: 0;
  overflow: hidden;
  border-radius: var(--radius-card);
  box-shadow:
    0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent),
    0 16px 40px rgb(0 0 0 / 0.22);
  transition: filter 500ms;
}
.mar-app-editor-pic > img:first-child {
  display: block;
  max-width: 100cqw;
  max-height: 100cqh;
}
.mar-app-editor-pic.is-running {
  filter: blur(14px) brightness(0.55);
}
.mar-app-editor-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 4px;
  text-align: center;
}
.mar-app-editor-empty > span {
  display: flex;
  width: 40px;
  height: 40px;
  margin-bottom: 8px;
  align-items: center;
  justify-content: center;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
}
/* Running: one card over the blurred picture. */
.mar-app-editor-gen {
  position: absolute;
  top: 50%;
  left: 50%;
  display: flex;
  width: 280px;
  translate: -50% -50%;
  flex-direction: column;
  gap: 10px;
  padding: 16px 18px;
  border-radius: 16px;
  background: oklch(0.2 0 0 / 0.62);
  backdrop-filter: blur(16px);
  font-size: var(--text-sm);
}
.mar-app-editor-bar-track {
  display: block;
  height: 4px;
  overflow: hidden;
  border-radius: 999px;
  background: oklch(1 0 0 / 0.12);
}
.mar-app-editor-bar-track > span {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-base-foreground);
  transition: width 120ms linear;
}
/* A soft band of light that crosses the picture, top to bottom. */
.mar-app-editor-sweep {
  pointer-events: none;
  position: absolute;
  inset: 0;
  background: linear-gradient(
    to bottom,
    transparent 0%,
    oklch(1 0 0 / 0.07) 45%,
    oklch(1 0 0 / 0.14) 50%,
    oklch(1 0 0 / 0.07) 55%,
    transparent 100%
  );
  background-size: 100% 220%;
  animation: mar-app-editor-sweep 1.8s ease-in-out infinite;
}
@keyframes mar-app-editor-sweep {
  from {
    background-position: 0 100%;
  }
  to {
    background-position: 0 -120%;
  }
}
/* Done: the takes, then what it made and where it went, as one quiet pill. */
.mar-app-editor-dock {
  display: flex;
  max-width: 100%;
  height: 38px;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 4px 6px 4px 4px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  white-space: nowrap;
}
/* Examples: centred on the canvas's top line (the most the picture can
   reach), on dark glass. */
.mar-app-editor-dock.is-examples {
  position: absolute;
  top: 0;
  left: 50%;
  z-index: 2;
  height: 56px;
  gap: 6px;
  padding: 6px;
  /* Squarer: the thumbnails' corners plus the padding. */
  border-radius: 16px;
  transform: translate(-50%, -50%);
  background: oklch(0.16 0.004 285 / 0.62);
  backdrop-filter: blur(16px) saturate(1.3);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-dock.is-examples .mar-app-editor-take {
  width: 44px;
  height: 44px;
  border-radius: 10px;
}
.mar-app-editor-dock.is-examples .mar-app-editor-dock-label {
  color: oklch(1 0 0 / 0.75);
}
.mar-app-editor-dock-label {
  flex-shrink: 0;
  margin-right: 4px;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
.mar-app-editor-done {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
.mar-app-editor-done > svg {
  color: var(--color-status-running, #3ccf7a);
}
.mar-app-editor-saved {
  display: inline-flex;
  height: 30px;
  align-items: center;
  gap: 2px;
  padding: 0 10px 0 2px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-base-foreground);
}
.mar-app-editor-saved :deep(button) {
  height: 30px;
  padding-inline: 10px 4px;
  color: inherit;
  text-decoration: none;
}
/* Header icons: white, never a fill; hover dims them. */
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-icon {
  background: transparent;
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-icon:hover {
  background: transparent;
  opacity: 0.7;
}
.mar-app-editor-rule {
  width: 1px;
  height: 16px;
  margin: 0 2px;
  background: var(--color-border-default);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-take {
  width: 30px;
  height: 30px;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: var(--radius-min);
  opacity: 0.55;
  transition: opacity 150ms;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-take.is-on {
  opacity: 1;
  box-shadow: 0 0 0 2px var(--color-base-foreground);
}
.mar-app-editor-take img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mar-app-editor-rise {
  animation: mar-app-editor-rise 500ms cubic-bezier(0.16, 1, 0.3, 1) both;
}
@keyframes mar-app-editor-rise {
  from {
    opacity: 0;
    transform: scale(0.98);
  }
}
@media (prefers-reduced-motion: reduce) {
  .mar-app-editor-rise {
    animation: none;
  }
  .mar-app-editor-pic {
    transition: none;
  }
  .mar-app-editor-sweep {
    animation: none;
  }
}
</style>

<style>
/* Every control on a row: one width and height, so the column lines up
   (scoped styles don't reach the controls' own buttons). */
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-ctl {
  width: 152px;
  height: 36px;
  flex-shrink: 0;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-seg > button {
  height: 30px;
  flex: 1;
  justify-content: center;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-editor-seg:not(.mar-app-editor-ctl) {
  width: 100%;
  height: 36px;
}
/* Format: one row of pills, as in Cinematic Studio */
.mar-app-pills {
  display: flex;
  gap: 6px;
}
:root .proto-ui.proto-ui.proto-ui .mar-app-pill {
  display: inline-flex;
  min-width: 0;
  flex: 1 1 auto;
  height: 32px;
  align-items: center;
  justify-content: center;
  gap: 7px;
  padding: 0 12px;
  border-radius: var(--radius-control);
  background: var(--color-secondary-background);
  font-size: var(--text-xs);
  font-weight: 500;
  color: var(--color-base-foreground);
  outline: none;
  transition: background-color 150ms;
}
.mar-app-pill > svg {
  flex-shrink: 0;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-app-pill:hover,
:root .proto-ui.proto-ui.proto-ui .mar-app-pill[data-state='open'] {
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
}
.mar-app-pill:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui.mar-app-menu {
  width: 208px;
}
</style>
