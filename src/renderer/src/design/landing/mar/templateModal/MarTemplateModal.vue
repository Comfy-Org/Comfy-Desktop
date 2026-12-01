<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch } from 'vue'
import { createReusableTemplate, onClickOutside, useElementSize } from '@vueuse/core'
import {
  ArrowDownToLine,
  ArrowLeftRight,
  AudioLines,
  BadgeCheck,
  BookOpen,
  Check,
  ChevronDown,
  Coins,
  Copy,
  Cpu,
  CreditCard,
  Film,
  HardDrive,
  ImageOff,
  KeyRound,
  Link2,
  Plug,
  Puzzle,
  RefreshCw,
  Timer,
  TriangleAlert,
  UserRound,
  WifiOff,
  Wrench,
  X
} from 'lucide-vue-next'
import {
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogOverlay,
  DialogPortal,
  DialogRoot,
  DialogTitle
} from 'reka-ui'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import { PORTAL_TO } from '../../ui/portal'
import { hostActions, instanceById, proto, toast } from '../../useProto'
import { can } from '../../milestones'
import { browserSignIn, SIGN_IN_COPY } from '../signIn/browserSignIn'
import MarRunCreditsSheet from '../MarRunCreditsSheet.vue'
import { runBlock } from '../runCredits'
import { opensTemplate, openAction, openNote, openWithExample } from '../templateOpen/openTemplate'
import { installThenOpen } from '../templateOpen/installThenOpen'
import { isDownloaded, markDownloaded } from '../templateOpen/installed'
import { workflows } from '../pages/workflowsStore'
import { thumb } from '../../mock'
import { ComfyModel } from '../icons/comfyIcons'
import {
  CASE_STATE,
  MACHINE,
  SAVED_MISSING_MODELS,
  aboutFor,
  caseBuild,
  caseNeeds,
  fmtGb,
  hasPack,
  infoFor,
  managerHint,
  minComfyFor,
  missingPacks,
  packsFor,
  mediaFor,
  needsFor,
  reasonFor,
  tplById,
  totalGb,
  versionShort,
  type NeedKind,
  type Target
} from './templateData'
import { bestTarget, needsDownload, targetsFor } from './runReadiness'
import { graphFor } from './graphSpec'
import { examplesFor } from './tplExamples'
import { INPUT_ICONS, inputsFor } from './tplInputs'
import TplNeedsChips from './TplNeedsChips.vue'
import TplCarriedPrompt from './TplCarriedPrompt.vue'
import { carriedFor } from '../create/carriedText'
import { firstResultFor, fmtDuration } from './firstResult'
import TplGraph from './TplGraph.vue'
import TplMainPanel, { type SavedMeta } from './TplMainPanel.vue'
import TplM3Panel, { type M3Issue } from './TplM3Panel.vue'
import TplM3PanelPrevious from './TplM3PanelPrevious.vue'
import { tplM3Look } from './tplM3Look'
import { offline as connectionOffline } from '../offline/connection'
import { inputRowsFor, modelRowsFor, type ModelMark } from './tplRequirements'
import { openedWithMissing } from '../graph/missingModels'
import MarBuildSelect from '../builds/MarBuildSelect.vue'
import { chooseBuild, chosenBuild } from '../builds/buildChoice'
import type { ProtoInstance } from '../../mock'
import TplCheckRow from './TplCheckRow.vue'
import { CHECK_ICONS, type CheckTone } from './checkTone'
import Tooltip from '../../ui/Tooltip.vue'
import ZoomControl from '../assets/ZoomControl.vue'
import MarSeg from '../pages/MarSeg.vue'
import TplDownloadActions from '../downloads/TplDownloadActions.vue'
import TplDiskFull from '../downloads/TplDiskFull.vue'
import {
  cancel as cancelDownload,
  diskFull,
  downloadFor,
  modelDownloadFor,
  percentOf,
  resume as resumeDownload,
  retry as retryDownload,
  startDownload,
  startModelDownload
} from '../downloads/templateDownloads'
import { creditsState } from '../credits'
import { tplPick } from './tplPick'
import { START_COPY } from '../build/comfyStart'
import { LAYERED_DETAILS, tplDetails } from './tplDetails'
import { tplFeed } from './tplFeed'
import { keepForTuner } from '../keepForTuner'
import {
  FEED_SORTS,
  feedFor,
  fmtAgo,
  initialOf,
  sortFeed,
  type FeedItem,
  type FeedSort
} from './tplFeedData'
import Avatar from '../../ui/Avatar.vue'
// The asset view's frame, panel, sections and buttons (.mad-*): the modal
// wears them, so the two read as one view. Imported for its styles.
import '../assets/AssetDetail.vue'
import './templateModal.css'

/**
 * Mar's template modal, in the asset view's format: the output (or its
 * graph) on the left, the details on a panel a step lighter on the right.
 * The panel says where it opens (the best build, why in one line, the
 * others behind one quiet picker) and what it needs. At the bottom, one
 * line and one action: what happens, or what's in the way and the way
 * through it; More beside it.
 * Templates and saved workflows alike: a saved workflow wears the same
 * view, opens on the build it was saved in, and says what that build
 * still needs before it runs.
 */
const saved = computed(() => {
  const d = proto.detail
  if (d?.kind !== 'workflow') return undefined
  return workflows.items.find((w) => w.id === d.id || w.name === d.id)
})
const savedIn = computed(() => (saved.value?.envId ? instanceById(saved.value.envId) : undefined))
const template = computed(() => {
  if (proto.detail?.kind === 'template') return tplById(proto.detail.id)
  const w = saved.value
  if (!w) return undefined
  const base = startedFrom(w.thumbId)
  return base ? { ...base, title: w.name } : undefined
})
/** The example a saved workflow started from: its picture's id names it
 *  (template~workflow), else the default example. */
function startedFrom(thumbId: string): ReturnType<typeof tplById> {
  return tplById(thumbId.split('~')[0] ?? '') ?? tplById('image_z_image_turbo')
}
const basedOn = computed(() => (saved.value ? startedFrom(saved.value.thumbId)?.title : undefined))
const open = computed({
  get: () => Boolean(template.value),
  set: (v) => {
    if (!v) proto.detail = null
  }
})

const media = computed(() => {
  if (!template.value) return undefined
  const own = saved.value?.thumbId ? thumb(saved.value.thumbId) : undefined
  return own ? { hero: own, output: own } : mediaFor(template.value)
})
const info = computed(() => (template.value ? infoFor(template.value) : undefined))
const needs = computed(() => (template.value ? needsFor(template.value) : []))
const total = computed(() => (template.value ? totalGb(template.value) : 0))
const graph = computed(() =>
  template.value && media.value ? graphFor(template.value, media.value) : undefined
)
const mainLook = computed(() => tplDetails.id === 'main')
const m3 = computed(() => can.value.library && !saved.value && !mainLook.value)
const m3Previous = computed(() => m3.value && tplM3Look.id === 'previous')
const mainPanel = ref<InstanceType<typeof TplMainPanel>>()
const mainPrefer = ref<string>()
const examples = computed(() =>
  template.value && media.value && !saved.value && !mainLook.value
    ? examplesFor(template.value, media.value)
    : []
)
const exampleAt = ref(0)
const example = computed(() => examples.value[exampleAt.value])
const stagePic = computed(
  () => feedPick.value?.pic ?? example.value?.pic ?? media.value?.hero ?? ''
)
const stageClip = computed(() => feedPick.value?.clip ?? example.value?.clip)
function pickExample(i: number): void {
  if (i === exampleAt.value && !feedPick.value) return
  feedPick.value = undefined
  exampleAt.value = i
  zoom.value = 100
}
const stripOn = computed(() => tplFeed.id === 'strip')
const feedItems = computed(() =>
  tplFeed.id !== 'off' && template.value && !saved.value && !mainLook.value
    ? feedFor(template.value)
    : []
)
const seeAll = ref(false)
const hasFeed = computed(() => feedItems.value.length > 0 && (!stripOn.value || seeAll.value))
const stripFeed = computed(() => (stripOn.value ? feedItems.value : []))
const stripWrap = ref<HTMLElement>()
const stripHover = ref<{ item: FeedItem; x: number }>()
function hoverStrip(e: Event, x?: FeedItem): void {
  if (!x) {
    stripHover.value = undefined
    return
  }
  const r = (e.currentTarget as HTMLElement).getBoundingClientRect()
  const left = stripWrap.value?.getBoundingClientRect().left ?? 0
  stripHover.value = { item: x, x: r.left + r.width / 2 - left }
}
const stripFade = ref({ start: false, end: true })
function fadeStrip(e: Event): void {
  const el = e.currentTarget as HTMLElement
  stripFade.value = {
    start: el.scrollLeft > 1,
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  }
}
function pickStrip(x: FeedItem): void {
  stripHover.value = undefined
  if (feedPick.value?.id === x.id) return
  pickFeed(x)
  zoom.value = 100
}
function pickFromGrid(x: FeedItem): void {
  pickFeed(x)
  if (stripOn.value && feedPick.value) seeAll.value = false
}
const feedSort = ref<FeedSort>('recent')
const feedSorted = computed(() => sortFeed(feedItems.value, feedSort.value))
const feedPick = ref<FeedItem>()
const feedEl = ref<HTMLElement>()
const heroPic = computed(() => feedPick.value?.pic ?? media.value?.hero ?? '')
const heroClip = computed(() => feedPick.value?.clip)
const feedCopied = ref(false)
const feedReused = computed(() =>
  feedPick.value ? `Reused ${feedPick.value.reused.toLocaleString('en-US')} times` : ''
)
function pickFeed(x: FeedItem): void {
  feedPick.value = feedPick.value?.id === x.id ? undefined : x
  feedCopied.value = false
  ratio.value = 16 / 9
  natural.value = 0
  feedEl.value?.scrollTo({
    top: 0,
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth'
  })
}
function clearFeedPick(): void {
  feedPick.value = undefined
  ratio.value = 16 / 9
  natural.value = 0
}
function copyFeedPrompt(text: string): void {
  void navigator.clipboard?.writeText(text).catch(() => {})
  feedCopied.value = true
}
function playTile(e: MouseEvent, on: boolean): void {
  const v = (e.currentTarget as HTMLElement).querySelector('video')
  if (!v) return
  if (on && !matchMedia('(prefers-reduced-motion: reduce)').matches) void v.play().catch(() => {})
  else {
    v.pause()
    v.currentTime = 0
  }
}
const FEED_INPUT_ICONS: Record<'video' | 'audio', typeof Coins> = {
  video: Film,
  audio: AudioLines
}
function measureClip(e: Event): void {
  const v = e.target as HTMLVideoElement
  if (v.videoWidth && v.videoHeight) ratio.value = v.videoWidth / v.videoHeight
  natural.value = v.videoWidth
}
const inputs = computed(() => (template.value && !saved.value ? inputsFor(template.value) : []))

const targets = computed<Target[]>(() => {
  const t = template.value
  if (!t) return []
  const gone =
    saved.value &&
    SAVED_MISSING_MODELS.has(saved.value.name) &&
    !(savedIn.value && isDownloaded(t.id, savedIn.value.id))
  return targetsFor(t, {
    modelsGoneOn: gone ? savedIn.value?.id : undefined,
    prefer: saved.value ? null : undefined
  })
})
const best = computed(() => bestTarget(targets.value))
const reason = computed(() =>
  best.value && template.value ? reasonFor(best.value, targets.value, template.value) : ''
)

const selectedId = ref<string>()
/** The picture's own shape, so it fits the stage like an asset does. */
const ratio = ref(16 / 9)
const natural = ref(0)
function measure(e: Event): void {
  const img = e.target as HTMLImageElement
  if (img.naturalWidth && img.naturalHeight) ratio.value = img.naturalWidth / img.naturalHeight
  natural.value = img.naturalWidth
}
/** The fitted picture's width over the file's, so the zoom reads in real
 *  size as on an asset. */
const mediaEl = ref<HTMLElement>()
const { width: mediaW } = useElementSize(mediaEl)
const fitStyle = computed(() => ({
  '--r': ratio.value,
  '--natural-w': natural.value ? `${natural.value}px` : undefined
}))
const picFit = computed(() => (natural.value && mediaW.value ? mediaW.value / natural.value : 1))
/** What the section and the action show: the pick, or, when nothing can
 *  be picked (offline, Cloud only), the first build and why it can't. */
const shown = computed(() => selected.value ?? targets.value[0])
/** Why the default is the default, in one short line: the first sentence
 *  of the reason. Only while the default is the pick. */
const fit = computed(() =>
  !saved.value &&
  !bgDownload.value &&
  reason.value &&
  shown.value?.inst.id === best.value?.inst.id &&
  shown.value?.state !== 'running' &&
  shown.value?.state !== 'ready'
    ? reason.value.split(/(?<=\.) /)[0]!
    : ''
)
/** The one line over the action: what happens, or what's in the way. */
const line = computed(() => {
  const s = shown.value
  if (!s) return ''
  if (s.state === 'blocked' || s.state === 'platform')
    return `${s.status}. Pick another build to open it.`
  if (s.state === 'download' && keptGb.value)
    return `${fmtGb(keptGb.value)} of ${fmtGb(total.value)} is already here. Downloading picks up where it stopped.`
  if (exampleOn.value && template.value && opensTemplate(s)) return openNote(s, template.value)
  // The plain cases need no line: the button says it.
  return s.state === 'running' || s.state === 'ready' ? '' : s.note
})
const exampleOn = computed(() => can.value.onboarding && !saved.value)
const compact = computed(() => tplDetails.id === 'compact')
const WARNING_NOTES: Target['state'][] = [
  'blocked',
  'platform',
  'memory',
  'disk',
  'credits',
  'plan',
  'login',
  'media',
  'gated',
  'offline'
]
const footLine = computed(() => {
  const s = shown.value
  if (layered.value) return ''
  if (!compact.value || !s) return line.value
  if (s.state === 'download' && keptGb.value) return line.value
  return WARNING_NOTES.includes(s.state) ? line.value : ''
})
const metaLine = computed(() =>
  info.value
    ? [info.value.useCase, info.value.model, `${info.value.uses} uses`, info.value.license].filter(
        Boolean
      )
    : []
)
const detailRows = computed(() => {
  const i = info.value
  if (!i) return []
  const rows: [string, string | undefined][] = [
    ['Author', 'ComfyUI'],
    ['Model', i.model],
    ['Uses', i.uses],
    ['License', i.license],
    ['ComfyUI', minComfy.value ? `${minComfy.value}+` : undefined]
  ]
  return rows.filter((r): r is [string, string] => Boolean(r[1]))
})
const tutorialHost = computed(() => {
  const href = info.value?.tutorial
  if (!href) return ''
  try {
    return new URL(href).hostname.replace(/^www\./, '')
  } catch {
    return 'Tutorial'
  }
})
const primaryLabel = computed(() => {
  const s = shown.value
  if (!s) return 'Open'
  return (exampleOn.value ? openAction(s) : s.action) || 'Open'
})
const cloudTarget = computed(() =>
  targets.value.find((x) => x.inst.kind === 'cloud' && !x.inst.deployment)
)
const cloudOffer = computed(() => {
  const s = selected.value
  const c = cloudTarget.value
  if (!exampleOn.value || !s || !c || c.disabled || c.state === 'blocked') return false
  return s.inst.kind === 'local' && (s.state === 'download' || Boolean(s.fetch))
})
/** The cost's colour: a warning only for what may fail; a download stays
 *  quiet, even on a build short of memory. */
const tone = (x: Target): string =>
  (x.state === 'memory' && x.cost !== 'May fail') || x.state === 'gated' ? 'download' : x.state
const buildMenu = ref(false)
const buildBox = ref<HTMLElement>()
onClickOutside(buildBox, () => (buildMenu.value = false))
function pickBuild(x: Target): void {
  if (x.disabled) return
  if (bgDownload.value?.status === 'failed' && x.inst.id !== selectedId.value)
    cancelDownload(bgDownload.value.id)
  selectedId.value = x.inst.id
  buildMenu.value = false
  if (m3.value) chooseBuild(x.inst.id)
}
const selected = computed(() => targets.value.find((x) => x.inst.id === selectedId.value))
const tplDownload = computed(() =>
  proto.detail?.kind === 'template' && template.value ? downloadFor(template.value.id) : undefined
)
const bgDownload = computed(() =>
  tplDownload.value?.status === 'cancelled' ? undefined : tplDownload.value
)
const downloadBusy = computed(() => Boolean(bgDownload.value && bgDownload.value.status !== 'done'))
const keptGb = computed(() =>
  tplDownload.value?.status === 'cancelled' ? tplDownload.value.doneGb : 0
)
const DOWNLOAD_NEEDS: Record<string, string> = {
  paused: 'Paused',
  failed: 'Download failed',
  done: 'Installed'
}
const layered = computed(() => LAYERED_DETAILS.includes(tplDetails.id) && !saved.value)
const checklist = computed(() => layered.value && tplDetails.id === 'checklist')
const tabbed = computed(() => layered.value && tplDetails.id === 'tabs')
const metaHead = computed(() => compact.value || (layered.value && !tabbed.value))
const leanInputs = computed(() => compact.value || layered.value)
type PanelTab = 'about' | 'run'
const PANEL_TABS: { value: PanelTab; label: string }[] = [
  { value: 'about', label: 'About' },
  { value: 'run', label: 'Run' }
]
const RUNS_AS_IS: Target['state'][] = ['running', 'ready', 'cloud']
const panelTab = ref<PanelTab>('about')
function defaultTab(): PanelTab {
  const s = targets.value.find((x) => x.inst.id === selectedId.value) ?? targets.value[0]
  return s && RUNS_AS_IS.includes(s.state) && !bgDownload.value ? 'about' : 'run'
}
watch(
  () => tplDetails.id,
  () => (panelTab.value = defaultTab())
)
const showAbout = computed(() => !tabbed.value || panelTab.value === 'about')

type IssueTone = CheckTone
type IssueFix = 'retry' | 'cloud' | 'pick'
type IssueAt = 'build' | 'models'
interface RunIssue {
  at: IssueAt
  tone: IssueTone
  text: string
  hint?: string
  fix?: IssueFix
}
const ISSUE_ICONS = CHECK_ICONS
const FIX_LABEL: Record<IssueFix, string> = {
  retry: 'Try again',
  cloud: 'Use Comfy Cloud',
  pick: 'Pick another build'
}
const cloudAlt = (s: Target): boolean => {
  const c = cloudTarget.value
  return Boolean(c && c !== s && !c.disabled && c.state !== 'blocked')
}
const otherFix = (s: Target): IssueFix | undefined =>
  cloudAlt(s) ? 'cloud' : targets.value.some((x) => x !== s && !x.disabled) ? 'pick' : undefined
const firstSentence = (text: string): string => text.split(/(?<=\.) /)[0] ?? ''
function withPacks(lead: string): string {
  const n = missingCount.value
  if (!n) return lead
  const packs = `${missingPacks(n)}. ${managerHint(n)} once it opens.`
  return lead ? `${lead} ${packs.charAt(0).toUpperCase()}${packs.slice(1)}` : packs
}
const runIssue = computed<RunIssue | undefined>(() => {
  const s = shown.value
  const t = template.value
  if (!s || !t) return undefined
  const what = line.value || s.note
  switch (s.state) {
    case 'offline':
      return s.inst.kind === 'cloud'
        ? {
            at: 'build',
            tone: 'block',
            text: 'You’re offline. Comfy Cloud needs a connection.',
            fix: 'retry'
          }
        : {
            at: 'models',
            tone: 'block',
            text: `You’re offline, so its ${fmtGb(total.value)} of models can’t download. Connect, then try again.`,
            hint: 'Connect, then try again.',
            fix: 'retry'
          }
    case 'disk':
      return { at: 'models', tone: 'block', text: s.note, fix: otherFix(s) }
    case 'blocked':
    case 'platform':
      return {
        at: 'build',
        tone: 'block',
        text: `${s.status.replace(' · ', ', ')}.`,
        fix: otherFix(s)
      }
    case 'gated':
      return { at: 'models', tone: 'warn', text: s.note }
    case 'memory':
      return {
        at: 'build',
        tone: 'warn',
        text: `${s.status}. ${s.note}`,
        fix: cloudAlt(s) ? 'cloud' : undefined
      }
    case 'credits':
      return { at: 'build', tone: 'warn', text: `Out of credits. ${s.note}` }
    case 'plan':
      return {
        at: 'build',
        tone: 'warn',
        text: 'Your free plan can’t run workflows. Subscribe to run it on Comfy Cloud.'
      }
    case 'repair':
      return { at: 'build', tone: 'warn', text: `Didn’t start last time. ${s.note}` }
    case 'login':
    case 'media':
      return { at: 'build', tone: 'warn', text: s.note }
    case 'download':
      return {
        at: 'models',
        tone: 'info',
        text: what,
        hint: what.replace(
          /^Downloads [\d.]+ GB once \(about (\d+) min\), then /,
          'Once, about $1 min, then '
        )
      }
    case 'nodes':
    case 'update':
      return {
        at: 'build',
        tone: 'info',
        text: withPacks(s.state === 'nodes' && !s.fetch ? '' : what),
        hint: withPacks(
          s.state === 'update'
            ? `Updates ${s.inst.name} to ComfyUI ${versionShort(t, s.inst)} first.`
            : ''
        )
      }
    case 'new':
      return { at: 'build', tone: 'info', text: what }
    default:
      return {
        at: 'build',
        tone: 'ok',
        text: what || firstSentence(reasonFor(s, targets.value, t))
      }
  }
})
const primaryFix = computed<IssueFix | undefined>(() =>
  layered.value && (!selected.value || selected.value.disabled) ? runIssue.value?.fix : undefined
)
const cardFix = computed<IssueFix | undefined>(() =>
  primaryFix.value ? undefined : runIssue.value?.fix
)
function runFix(f: IssueFix): void {
  if (f === 'retry') toast('Still offline')
  else if (f === 'cloud' && cloudTarget.value) pickBuild(cloudTarget.value)
  else buildMenu.value = true
}
function primaryRun(): void {
  if (mainLook.value) mainPanel.value?.runFromKey()
  else if (m3.value) m3Primary()
  else if (primaryFix.value) runFix(primaryFix.value)
  else confirm()
}
function instSub(i: Target['inst']): string {
  if (i.id === 'new-build') return 'Sets up on this Mac'
  if (i.kind !== 'cloud') return 'This Mac'
  if (!i.deployment) return 'Cloud GPUs'
  return i.state === 'running' ? (i.gpu ?? 'Running') : 'Asleep'
}
const buildSub = computed(() => (shown.value ? instSub(shown.value.inst) : ''))
const menuSub = (x: Target): string => (x.disabled ? x.status : instSub(x.inst))
const pickIssue = computed(() => {
  const r = runIssue.value
  if (!r || r.at !== 'build' || r.tone === 'ok' || bgDownload.value) return ''
  return firstSentence(r.hint || r.text)
})
const pickStatus = computed(() => pickIssue.value || buildSub.value)
const cardNeedsLine = computed(() =>
  needs.value.length || template.value?.runs !== 'cloud' ? needsLine.value : 'Partner model API'
)
const modelsLine = computed(() => {
  const n = needs.value.length
  return n ? `${n} ${n === 1 ? 'model' : 'models'} · ${fmtGb(total.value)}` : cardNeedsLine.value
})
const cardCost = (x: Target): string => (x.cost.includes('credits') ? x.cost : '')
const modelsGet = computed(
  () =>
    modelState.value === 'get' || shown.value?.state === 'offline' || shown.value?.state === 'disk'
)
const modelsRow = computed<{ title: string; word: string; tone: IssueTone }>(() => {
  const d = bgDownload.value
  const s = shown.value?.state
  const title =
    needs.value.length &&
    modelsGet.value &&
    shown.value?.inst.kind !== 'cloud' &&
    shown.value?.state !== 'offline' &&
    shown.value?.state !== 'disk'
      ? `Downloads ${modelsLine.value}`
      : modelsLine.value
  if (d) {
    const word = d.status === 'done' ? 'installed' : ''
    const tone = d.status === 'done' ? 'ok' : d.status === 'failed' ? 'warn' : 'info'
    return { title, word, tone }
  }
  if (s === 'offline' && shown.value?.inst.kind !== 'cloud')
    return { title, word: 'needs a connection', tone: 'block' }
  if (s === 'disk') return { title, word: 'not enough space', tone: 'block' }
  if (s === 'gated') return { title, word: 'licence first', tone: 'warn' }
  if (!needs.value.length) return { title, word: '', tone: 'ok' }
  if (modelState.value === 'here') return { title, word: 'installed', tone: 'ok' }
  if (modelState.value === 'cloud') return { title, word: 'ready on Cloud', tone: 'ok' }
  if (modelState.value === 'get') return { title, word: '', tone: 'info' }
  return { title, word: '', tone: 'info' }
})
const modelsIcon = computed(() => (modelsRow.value.tone === 'info' ? ArrowDownToLine : undefined))
const buildTone = computed<IssueTone>(() =>
  runIssue.value?.at === 'build' ? runIssue.value.tone : 'ok'
)
const [DefineBuildMenu, BuildMenu] = createReusableTemplate<{ up?: boolean; bare?: boolean }>()
const [DefineNeedsList, NeedsList] = createReusableTemplate()
const [DefineRunCard, RunCard] = createReusableTemplate()
const view = ref<'result' | 'graph'>('result')
const phase = ref<'idle' | 'busy'>('idle')
const progress = ref(0)
let timer: ReturnType<typeof setInterval> | undefined

watch(
  () => proto.detail,
  () => {
    const home = targets.value.find((x) => x.inst.id === savedIn.value?.id && !x.disabled)
    const t = template.value
    const kase =
      t && !saved.value ? targets.value.find((x) => x.inst.id === caseBuild(t)) : undefined
    const pinned = targets.value.find((x) => x.inst.id === tplPick.build && !x.disabled)
    const shared = m3.value ? usableTarget(chosenBuild.value?.id) : undefined
    tplPick.build = ''
    mainPrefer.value = (pinned ?? home)?.inst.id
    selectedId.value = (
      pinned ??
      kase ??
      home ??
      shared ??
      (m3.value ? undefined : best.value) ??
      targets.value.find((x) => !x.disabled)
    )?.inst.id
    view.value = 'result'
    exampleAt.value = 0
    feedPick.value = undefined
    feedSort.value = 'recent'
    seeAll.value = false
    stripHover.value = undefined
    stripFade.value = { start: false, end: true }
    panelTab.value = defaultTab()
    buildMenu.value = false
    ratio.value = 16 / 9
    stop()
  },
  { immediate: true }
)
onBeforeUnmount(stop)

function stop(): void {
  clearInterval(timer)
  phase.value = 'idle'
  progress.value = 0
}

/** Per model, what the chosen build means for it. */
const modelState = computed<'here' | 'get' | 'cloud' | undefined>(() => {
  const s = selected.value?.state
  if (s === 'running' || s === 'ready' || s === 'repair' || s === 'media') return 'here'
  if (s === 'download' || s === 'disk' || s === 'gated') return 'get'
  if (s === 'credits' || s === 'plan') return 'cloud'
  if (s === 'offline') return selected.value!.inst.kind === 'cloud' ? undefined : 'get'
  if (s === 'update' || s === 'nodes' || s === 'new') return selected.value!.fetch ? 'get' : 'here'
  if (s === 'cloud') return 'cloud'
  if (s === 'memory') return selected.value!.cost === 'May fail' ? 'here' : 'get'
  return undefined
})
const memoryOk = computed(() => {
  const v = info.value?.vramGb
  if (!v) return true
  return selected.value?.inst.kind === 'cloud' || v <= MACHINE.memGb
})

/** The steps the one button runs, in order, each with its share of the bar. */
const steps = computed<{ label: string; share: number }[]>(() => {
  const s = selected.value
  const t = template.value
  if (!s || !t) return []
  const out: { label: string; share: number }[] = []
  if (s.state === 'new') out.push({ label: 'Installing ComfyUI', share: 2 })
  if (s.state === 'repair') out.push({ label: `Repairing ${s.inst.name}`, share: 2 })
  if (s.state === 'gated') out.push({ label: 'Waiting for the licence', share: 1 })
  if (versionShort(t, s.inst)) out.push({ label: `Updating ${s.inst.name}`, share: 2 })
  if (s.fetch && !m3.value) out.push({ label: 'download', share: 3 })
  return out
})
const busyLabel = computed(() => {
  const s = selected.value
  if (!s) return ''
  const list = steps.value
  if (list.length && s.state !== 'download') {
    const all = list.reduce((n, x) => n + x.share, 0)
    let at = 0
    for (const x of list) {
      const end = at + x.share / all
      if (progress.value < end || x === list.at(-1)) {
        if (x.label !== 'download') return x.label
        const part = Math.min(1, (progress.value - at) / (end - at))
        return `Downloading ${fmtGb(total.value * part)} of ${fmtGb(total.value)}`
      }
      at = end
    }
  }
  if (s.state === 'download')
    return `Downloading ${fmtGb(total.value * progress.value)} of ${fmtGb(total.value)}`
  if (s.state === 'update') return `Updating ${s.inst.name}`
  if (s.inst.kind === 'cloud') return `Opening ${s.inst.name}`
  return START_COPY.title
})
const goLabel = computed(() =>
  primaryFix.value
    ? FIX_LABEL[primaryFix.value]
    : phase.value === 'busy'
      ? busyLabel.value
      : browserSignIn.pending && shown.value?.state === 'login'
        ? SIGN_IN_COPY.waiting
        : primaryLabel.value
)
const goReady = computed(
  () =>
    phase.value === 'idle' &&
    Boolean(primaryFix.value || (selected.value && !selected.value.disabled))
)

const creditsSheet = ref(false)
const afterCredits = ref<'confirm' | 'cloud'>('confirm')
const creditsAdded = ref(false)
function getCredits(then: 'confirm' | 'cloud'): void {
  if (!runBlock.value) creditsState.id = 'out'
  afterCredits.value = then
  creditsSheet.value = true
}
function confirm(): void {
  const s = selected.value
  const t = template.value
  if (!s || !t || s.disabled || phase.value === 'busy' || bgDownload.value) return
  if (s.state === 'login') {
    hostActions.signIn(() => void nextTick(confirm))
    return
  }
  if (s.state === 'new') {
    if (exampleOn.value) installThenOpen(t)
    else hostActions.newInstance()
    return
  }
  if (s.inst.kind === 'cloud' && runBlock.value) {
    afterCredits.value = 'confirm'
    creditsSheet.value = true
    return
  }
  if (s.state === 'credits' && !creditsAdded.value) {
    getCredits('confirm')
    return
  }
  if (s.state === 'credits') {
    if (exampleOn.value) openWithExample(t, s.inst)
    else hostActions.launch(s.inst, t.title)
    return
  }
  if (s.state === 'plan') {
    toast('Plans open in your browser')
    return
  }
  if (s.state === 'download' && s.inst.kind === 'local' && !saved.value) {
    startDownload(t, s.inst, { opens: false })
    if (exampleOn.value) openWithExample(t, s.inst)
    else hostActions.launch(s.inst, t.title)
    return
  }
  if (s.inst.kind === 'local' && !steps.value.length && s.state !== 'download') {
    if (exampleOn.value && opensTemplate(s)) openWithExample(t, s.inst)
    else hostActions.launch(s.inst, t.title)
    return
  }
  phase.value = 'busy'
  const shares = steps.value.reduce((n, x) => n + x.share, 0)
  const ms =
    s.state !== 'download' && shares
      ? 600 * shares
      : s.state === 'download'
        ? 2600
        : s.state === 'running'
          ? 700
          : 1400
  const t0 = Date.now()
  timer = setInterval(() => {
    progress.value = Math.min(1, (Date.now() - t0) / ms)
    if (progress.value < 1) return
    stop()
    if (saved.value && s.state === 'download') markDownloaded(t.id, s.inst.id)
    if (exampleOn.value && opensTemplate(s)) openWithExample(t, s.inst)
    else hostActions.launch(s.inst, t.title)
  }, 40)
}

function tryCloud(): void {
  const c = cloudTarget.value
  const t = template.value
  if (!c || !t) return
  if (c.state === 'login') {
    hostActions.signIn(tryCloud)
    return
  }
  if (c.state === 'plan') {
    toast('Plans open in your browser')
    return
  }
  if (runBlock.value || (c.state === 'credits' && !creditsAdded.value)) {
    getCredits('cloud')
    return
  }
  stop()
  openWithExample(t, c.inst)
}
const failedDownload = computed(() => bgDownload.value?.status === 'failed')
const diskStuck = computed(() => Boolean(bgDownload.value && diskFull(bgDownload.value)))
type Fallback = 'login' | 'credits' | 'pick' | 'cloud'
const fallback = computed<Fallback | undefined>(() => {
  if (!exampleOn.value || !failedDownload.value || diskStuck.value) return undefined
  const c = cloudTarget.value
  if (!c || c.disabled || c.state === 'blocked' || c.state === 'plan')
    return targets.value.filter((x) => !x.disabled).length > 1 ? 'pick' : undefined
  if (c.state === 'login') return 'login'
  if (c.state === 'credits' || runBlock.value) return 'credits'
  return 'cloud'
})
const FALLBACK_LABEL: Record<Fallback, string> = {
  login: 'Log in to run on Cloud',
  credits: 'Get credits',
  pick: 'Pick another build',
  cloud: 'Try it now on Cloud'
}
function runFallback(): void {
  const f = fallback.value
  if (f === 'pick') {
    buildMenu.value = true
    void nextTick(() => buildBox.value?.scrollIntoView({ block: 'nearest' }))
  } else if (f === 'login') hostActions.signIn(tryCloud)
  else if (f === 'credits') getCredits('cloud')
  else tryCloud()
}
function creditsResolved(): void {
  creditsAdded.value = true
  if (afterCredits.value === 'cloud') tryCloud()
  else confirm()
}

function share(): void {
  void navigator.clipboard
    ?.writeText(`https://comfy.org/templates/${template.value?.id}`)
    .catch(() => {})
  toast('Link copied')
}

const content = ref<{ $el: HTMLElement }>()
function focusPicker(e: Event): void {
  e.preventDefault()
  void nextTick(() => {
    const el = content.value?.$el as HTMLElement | undefined
    const primary = mainLook.value
      ? null
      : el?.querySelector<HTMLElement>('[data-tpl-primary]:not(:disabled)')
    ;(primary ?? el)?.focus({
      preventScroll: true,
      // Enter runs it; no ring until the keyboard moves.
      focusVisible: false
    } as FocusOptions)
  })
}
/** Escape closes an open menu first, then the modal. */
function onEscape(e: KeyboardEvent): void {
  if (seeAll.value) {
    e.preventDefault()
    seeAll.value = false
    return
  }
  if (zoomCtl.value?.open) {
    e.preventDefault()
    zoomCtl.value.open = false
    return
  }
  if (!buildMenu.value) return
  e.preventDefault()
  buildMenu.value = false
}
/** Enter launches from nowhere in particular; on a control it keeps its
 *  own meaning (on the primary, it is the primary). */
function onKey(e: KeyboardEvent): void {
  if (e.key !== 'Enter' || e.isComposing) return
  const el = e.target as HTMLElement
  if (!el.closest('button, a, input, textarea, [role="tab"]')) {
    e.preventDefault()
    primaryRun()
  }
}

/** The needs, in one line, for the build picked: what it has, or what
 *  it downloads first. */
/** What it needs, closed: how much on the left, where it stands on the right. */
const needsLine = computed(() => {
  const n = needs.value.length
  if (!n)
    return template.value?.runs === 'cloud' ? 'Partner API on Comfy Cloud' : 'Nothing to download'
  const p = packs.value.length
  const extra = p ? ` · ${p} node ${p === 1 ? 'pack' : 'packs'}` : ''
  return `${n} ${n === 1 ? 'model' : 'models'} · ${fmtGb(total.value)}${extra}`
})
const packs = computed(() => (template.value ? packsFor(template.value) : []))
const minComfy = computed(() => (template.value ? minComfyFor(template.value) : ''))
/** Per pack or version line, what the chosen build means for it. */
const packMark = (pack: string): 'here' | 'get' | 'warn' =>
  !selected.value || hasPack(selected.value.inst, pack)
    ? 'here'
    : selected.value.inst.kind === 'cloud'
      ? 'warn'
      : 'get'
const PACK_TITLE = {
  here: 'Installed',
  get: 'Install it in ComfyUI with Manager',
  warn: 'Not on Cloud yet'
}
const missingCount = computed(() => packs.value.filter((p) => packMark(p) === 'get').length)
const caseRows = computed(() => (template.value ? caseNeeds(template.value, shown.value) : []))
const caseState = computed(() => {
  const s = shown.value
  if (!s || !can.value.onboarding) return undefined
  if (s.state === 'blocked' && packs.value.some((p) => packMark(p) === 'warn'))
    return { label: 'Not on Cloud yet', tone: 'warn' }
  return s.state === 'memory' && s.cost !== 'May fail' ? undefined : CASE_STATE[s.state]
})
const NEED_ICONS: Record<NeedKind, typeof Coins> = {
  disk: HardDrive,
  gpu: Cpu,
  licence: KeyRound,
  input: ImageOff,
  account: UserRound,
  credits: Coins,
  plan: CreditCard,
  repair: Wrench,
  network: WifiOff
}
const comfyMark = computed<'here' | 'get'>(() =>
  selected.value && template.value && versionShort(template.value, selected.value.inst)
    ? 'get'
    : 'here'
)
const needsState = computed(() =>
  caseState.value
    ? caseState.value.label
    : comfyMark.value === 'get'
      ? 'Updates first'
      : missingCount.value
        ? 'Install in ComfyUI'
        : !needs.value.length
          ? ''
          : modelState.value === 'cloud'
            ? 'Ready on Cloud'
            : modelState.value === 'here'
              ? 'Installed'
              : 'Downloads first'
)

const needsTone = computed(() =>
  caseState.value
    ? caseState.value.tone
    : needsState.value === 'Updates first' || needsState.value === 'Install in ComfyUI'
      ? 'get'
      : modelState.value
)

const needsPill = computed(() => {
  const d = bgDownload.value
  if (!d) return { label: needsState.value, tone: needsTone.value }
  if (d.status === 'downloading') return { label: '', tone: 'get' }
  const tone = d.status === 'done' ? 'here' : d.status === 'paused' ? 'get' : 'warn'
  return { label: DOWNLOAD_NEEDS[d.status] ?? '', tone }
})

const firstResult = computed(() =>
  template.value ? firstResultFor(template.value, shown.value, bgDownload.value) : undefined
)
const firstResultShort = computed(() =>
  firstResult.value ? `First result ~${fmtDuration(firstResult.value.secs)}` : ''
)
const firstResultParts = computed(() =>
  (firstResult.value?.parts ?? []).map((p) => `${p.label} ${fmtDuration(p.secs)}`).join(' · ')
)

const aboutEl = ref<HTMLElement>()
const aboutOpen = ref(false)
const aboutLong = ref(false)
watch(
  [() => proto.detail, aboutEl],
  () => {
    aboutOpen.value = false
    void nextTick(() => {
      const el = aboutEl.value
      aboutLong.value = Boolean(el && el.scrollHeight > el.clientHeight + 1)
    })
  },
  { immediate: true }
)

// The graph's zoom: a percentage of the fitted size, read in real size.
const zoom = ref(100)
const graphFit = ref(1)
const zoomCtl = ref<InstanceType<typeof ZoomControl>>()
watch(view, () => (zoom.value = 100))

const VIEWS: { value: 'result' | 'graph'; label: string }[] = [
  { value: 'result', label: 'Result' },
  { value: 'graph', label: 'Graph' }
]
// The graph takes the whole stage so zoomed in it runs to the edges; it
// fits inside the room the picture has (under the bar, over the zoom).
const GRAPH_PAD = { t: 64, r: 32, b: 72, l: 32 }
const full = computed(() => can.value.onboarding)
const mainAbout = computed(() =>
  template.value && !saved.value ? (aboutFor(template.value)[0] ?? '') : ''
)
const m3Inputs = computed(() =>
  template.value && !saved.value ? inputRowsFor(template.value, media.value) : []
)
const m3Mark = computed<Exclude<ModelMark, 'downloading' | 'paused' | 'stopped'>>(() => {
  const m = modelState.value
  if (m === 'here') return 'installed'
  if (m === 'cloud') return 'cloud'
  if (m === 'get') return selected.value?.inst.kind === 'cloud' ? 'none' : 'missing'
  return 'none'
})
const m3Download = computed(() =>
  bgDownload.value && bgDownload.value.instId === selected.value?.inst.id
    ? bgDownload.value
    : undefined
)
const m3Models = computed(() => {
  const t = template.value
  const inst = selected.value?.inst
  const at = t && inst ? { templateId: t.id, instId: inst.id } : undefined
  return modelRowsFor(needs.value, m3Mark.value, m3Download.value, at)
})
const m3Note = computed(() => {
  const rows = m3Models.value
  const d = m3Download.value
  if (rows.some((r) => r.mark === 'downloading') && d)
    return d.status === 'downloading'
      ? `Downloading, ${percentOf(d)}% done. You can open it now.`
      : 'The download stopped. Open it and finish from the canvas.'
  if (rows.some((r) => r.mark === 'missing' || r.mark === 'downloading'))
    return 'Opens now. Missing models download from the canvas.'
  if (m3Previous.value && rows.length && m3Mark.value === 'cloud')
    return 'Ready on Comfy Cloud. Nothing to download.'
  return ''
})
const M3_SHORT_MAX = 110
const M3_FIX_SHORT: Record<IssueFix, string> = {
  retry: 'Try again',
  cloud: 'Use Cloud',
  pick: 'Pick another'
}
function m3IssueShort(s: Target, text: string): string {
  if (s.state === 'memory') return `${s.status.replace(/^Only /, '')} · may run out`
  return text.length <= M3_SHORT_MAX ? text : firstSentence(text)
}
const M3_QUIET: Target['state'][] = ['download', 'gated', 'running', 'ready', 'cloud']
function m3StoppedIssue(): M3Issue | undefined {
  const d = m3Download.value
  if (!d || (d.status !== 'failed' && d.status !== 'paused')) return undefined
  const paused = d.status === 'paused'
  const disk = d.status === 'failed' && Boolean(d.disk)
  return {
    tone: 'warn',
    text: d.error || (paused ? 'The download is paused.' : 'The download stopped.'),
    short: [
      disk ? 'Not enough disk space' : `Download ${paused ? 'paused' : 'stopped'}`,
      percentOf(d) > 0 ? `at ${percentOf(d)}%` : ''
    ]
      .filter(Boolean)
      .join(disk ? ' · stopped ' : ' '),
    fix: paused ? 'Resume download' : 'Try the download again',
    fixShort: paused ? 'Resume' : 'Try again'
  }
}
const m3Issue = computed<M3Issue | undefined>(() => {
  const stopped = m3StoppedIssue()
  if (stopped) return stopped
  const r = runIssue.value
  const s = shown.value
  if (!r || !s || r.tone === 'ok' || M3_QUIET.includes(s.state)) return undefined
  const fix = primaryFix.value ? undefined : cardFix.value
  return {
    tone: s.state === 'login' ? 'info' : r.tone,
    text: r.text,
    short: m3IssueShort(s, r.text),
    fix: fix ? FIX_LABEL[fix] : undefined,
    fixShort: fix ? M3_FIX_SHORT[fix] : undefined
  }
})
const M3_OPENS: Target['state'][] = [
  'download',
  'running',
  'ready',
  'cloud',
  'nodes',
  'gated',
  'media',
  'memory'
]
const m3Label = computed(() => {
  const s = shown.value
  if (primaryFix.value || phase.value === 'busy' || !s) return goLabel.value
  if (browserSignIn.pending && s.state === 'login') return goLabel.value
  return M3_OPENS.includes(s.state) ? 'Open' : goLabel.value
})
const m3Offline = computed(() => m3.value && !m3Previous.value && connectionOffline.value)
const m3OfflineLocal = computed(() =>
  m3Offline.value
    ? [best.value, ...targets.value].find((x) => x && x.inst.kind === 'local' && !x.disabled)
    : undefined
)
const m3OfflineStuck = computed(
  () => m3Offline.value && shown.value?.inst.kind === 'cloud' && !m3OfflineLocal.value
)
watch(
  [m3Offline, () => shown.value?.inst.kind, m3OfflineLocal],
  () => {
    const local = m3OfflineLocal.value
    if (m3Offline.value && shown.value?.inst.kind === 'cloud' && local)
      selectedId.value = local.inst.id
  },
  { immediate: true }
)
function usableTarget(id: string | undefined): Target | undefined {
  return targets.value.find((x) => x.inst.id === id && !x.disabled)
}
watch(
  () => chosenBuild.value?.id,
  (id) => {
    const x = m3.value && id !== selectedId.value ? usableTarget(id) : undefined
    if (x && phase.value === 'idle') selectedId.value = x.inst.id
  }
)
const targetOfInst = (i: ProtoInstance): Target | undefined =>
  targets.value.find((x) => x.inst.id === i.id)
function m3Blocked(i: ProtoInstance): string | undefined {
  if (m3Offline.value && i.kind === 'cloud') return 'Offline'
  const x = targetOfInst(i)
  if (!x) return 'Not available'
  return x.disabled ? x.status.split(' · ')[0] : undefined
}
const M3_HINT: Partial<Record<Target['state'], string>> = {
  login: 'Log in',
  credits: 'Out of credits',
  plan: 'Needs a plan',
  update: 'Updates first',
  repair: 'Repairs first',
  new: 'Sets up first'
}
function m3Hint(i: ProtoInstance): string {
  const x = targetOfInst(i)
  if (!x || x.disabled) return ''
  const own = M3_HINT[x.state]
  if (own) return own
  if (x.inst.kind === 'cloud') return 'Nothing to download'
  return needsDownload(x) || x.state === 'gated' ? 'Models missing' : 'Installed'
}
function m3Pick(i: ProtoInstance): void {
  const x = targetOfInst(i)
  if (x) pickBuild(x)
}
function landTemplate(t: NonNullable<typeof template.value>, s: Target): void {
  if (exampleOn.value && opensTemplate(s)) openWithExample(t, s.inst)
  else hostActions.launch(s.inst, t.title)
}
function m3Open(): void {
  const s = selected.value
  const t = template.value
  if (!s || !t || s.disabled || phase.value === 'busy') return
  const local = s.inst.kind === 'local'
  if (local && (needsDownload(s) || s.state === 'gated') && !isDownloaded(t.id, s.inst.id))
    openedWithMissing(t)
  if (local && (s.state === 'download' || s.state === 'gated' || bgDownload.value)) {
    landTemplate(t, s)
    return
  }
  confirm()
}
function m3Primary(): void {
  if (primaryFix.value) runFix(primaryFix.value)
  else m3Open()
}
function m3Fix(): void {
  const d = m3Download.value
  if (d && (d.status === 'failed' || d.status === 'paused')) retryDownload(d.id)
  else if (cardFix.value) runFix(cardFix.value)
}
function m3Retry(model: string): void {
  const t = template.value
  const own = t ? modelDownloadFor(t.id, model) : undefined
  const d = own ?? m3Download.value
  if (d) retryDownload(d.id)
}
function m3Resume(model: string): void {
  const t = template.value
  const own = t ? modelDownloadFor(t.id, model) : undefined
  const d = own ?? m3Download.value
  if (d) resumeDownload(d.id)
}
function m3DownloadNow(model: string): void {
  if (m3Offline.value) return
  const s = selected.value
  const t = template.value
  const file = needs.value.find((m) => m.name === model)
  if (!s || !t || !file || s.inst.kind !== 'local') return
  startModelDownload(t, s.inst, file)
}
function m3DownloadMissing(): void {
  for (const m of m3Models.value) if (m.mark === 'missing') m3DownloadNow(m.name)
}
const savedMeta = computed<SavedMeta | undefined>(() => {
  const w = saved.value
  if (!w) return undefined
  const rows: [string, string | undefined][] = [
    ['Saved in', savedIn.value?.name ?? 'This computer'],
    ['Edited', w.modified],
    ['Project', w.project],
    ['Started from', basedOn.value]
  ]
  return {
    where: w.source === 'cloud' ? 'cloud' : 'local',
    place: savedIn.value?.name ?? (w.source === 'cloud' ? 'Comfy Cloud' : 'This computer'),
    edited: w.modified,
    rows: rows.filter((r): r is [string, string] => Boolean(r[1]))
  }
})
</script>

<template>
  <DialogRoot v-model:open="open">
    <DialogPortal :to="PORTAL_TO" defer>
      <DialogOverlay class="proto-ui mad-scrim mar-tpl-dim" />
      <DialogContent
        v-if="template && info && media"
        ref="content"
        class="proto-ui mad mar-tpl"
        :class="full && 'is-full'"
        :data-busy="phase === 'busy' || undefined"
        @open-auto-focus="focusPicker"
        @escape-key-down="onEscape"
        @interact-outside="keepForTuner"
        @keydown="onKey"
      >
        <DefineBuildMenu v-slot="{ up, bare }">
          <div class="mad-menu mar-tpl-builds" :class="up ? 'is-up' : 'is-down'" role="menu">
            <button
              v-for="x in targets"
              :key="x.inst.id"
              type="button"
              role="menuitemradio"
              :aria-checked="x.inst.id === selectedId"
              :class="x.inst.id === selectedId && 'is-on'"
              :disabled="x.disabled"
              :data-s="x.state"
              @click="pickBuild(x)"
            >
              <LocationIcon :kind="x.inst.kind === 'cloud' ? 'cloud' : 'local'" :size="15" />
              <span class="mar-tpl-row-text">
                <span class="mar-tpl-row-name">{{ x.inst.name }}</span>
                <span class="mar-tpl-row-status">{{ bare ? menuSub(x) : x.status }}</span>
              </span>
              <span v-if="!bare" class="mar-tpl-cost" :data-s="tone(x)">{{ x.cost }}</span>
            </button>
          </div>
        </DefineBuildMenu>
        <DefineNeedsList>
          <ul class="mar-tpl-needs">
            <li v-for="m in needs" :key="m.name">
              <ComfyModel :size="14" />
              <span class="mar-tpl-file">{{ m.name.replace('.safetensors', '') }}</span>
              <span class="mar-tpl-size">{{ m.size }}</span>
              <span
                class="mar-tpl-mark"
                :data-m="modelState"
                :title="
                  modelState === 'here'
                    ? 'Installed'
                    : modelState === 'get'
                      ? 'Downloads first'
                      : modelState === 'cloud'
                        ? 'Ready on Cloud'
                        : ''
                "
              >
                <Check v-if="modelState === 'here' || modelState === 'cloud'" :size="12" />
                <ArrowDownToLine v-else-if="modelState === 'get'" :size="12" />
              </span>
            </li>
            <li v-for="p in packs" :key="p">
              <Puzzle :size="14" />
              <span class="mar-tpl-file">{{ p }}</span>
              <span class="mar-tpl-size">{{
                packMark(p) === 'get' ? 'Missing' : 'Node pack'
              }}</span>
              <span class="mar-tpl-mark" :data-m="packMark(p)" :title="PACK_TITLE[packMark(p)]">
                <Check v-if="packMark(p) === 'here'" :size="12" />
                <TriangleAlert v-else :size="11" />
              </span>
            </li>
            <li v-if="minComfy">
              <RefreshCw :size="14" />
              <span class="mar-tpl-file">ComfyUI {{ minComfy }} or newer</span>
              <span class="mar-tpl-size">{{
                comfyMark === 'get' ? `has ${selected?.inst.version}` : ''
              }}</span>
              <span
                class="mar-tpl-mark"
                :data-m="comfyMark"
                :title="comfyMark === 'here' ? 'Up to date' : 'Updates first'"
              >
                <Check v-if="comfyMark === 'here'" :size="12" />
                <ArrowDownToLine v-else :size="12" />
              </span>
            </li>
            <li v-for="r in caseRows" :key="r.kind" :data-need="r.kind">
              <component :is="NEED_ICONS[r.kind]" :size="14" />
              <span class="mar-tpl-file is-ui">{{ r.label }}</span>
              <span class="mar-tpl-size">{{ r.size }}</span>
              <span class="mar-tpl-mark" :data-m="r.mark" :title="r.title">
                <Check v-if="r.mark === 'here'" :size="12" />
                <TriangleAlert v-else-if="r.mark === 'warn'" :size="11" />
                <ArrowDownToLine v-else :size="12" />
              </span>
            </li>
            <li v-if="template.runs === 'cloud'">
              <Plug :size="14" />
              <span class="mar-tpl-file">Partner model API</span>
              <span class="mar-tpl-size">Comfy Cloud</span>
              <span class="mar-tpl-mark" />
            </li>
            <li v-if="info.vramGb">
              <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden="true">
                <rect
                  x="2.5"
                  y="4"
                  width="11"
                  height="8"
                  rx="1.5"
                  stroke="currentColor"
                  stroke-width="1.3"
                />
                <path
                  d="M5 4V2.5M8 4V2.5M11 4V2.5M5 13.5V12M8 13.5V12M11 13.5V12"
                  stroke="currentColor"
                  stroke-width="1.3"
                  stroke-linecap="round"
                />
              </svg>
              <span class="mar-tpl-file is-ui">GPU memory</span>
              <span class="mar-tpl-size">{{ info.vramGb }} GB</span>
              <span class="mar-tpl-mark" :data-m="memoryOk ? 'here' : 'warn'">
                <Check v-if="memoryOk" :size="12" />
                <TriangleAlert v-else :size="11" />
              </span>
            </li>
          </ul>
        </DefineNeedsList>
        <DefineRunCard>
          <div
            v-if="checklist"
            class="mar-tpl-runcard mar-tpl-check is-picker"
            :data-busy="Boolean(bgDownload) || undefined"
            data-tpl-runcard
          >
            <div v-if="shown" ref="buildBox" class="mad-pick mar-tpl-check-picker">
              <button
                type="button"
                class="mar-tpl-on"
                :data-s="shown.state"
                :aria-label="`Runs on ${shown.inst.name}. Change build`"
                aria-haspopup="menu"
                :aria-expanded="buildMenu"
                :disabled="
                  phase === 'busy' || (downloadBusy && !failedDownload) || targets.length < 2
                "
                data-tpl-check="build"
                @click="buildMenu = !buildMenu"
              >
                <span class="mar-tpl-glyph">
                  <LocationIcon
                    :kind="shown.inst.kind === 'cloud' ? 'cloud' : 'local'"
                    :size="18"
                  />
                  <i v-if="shown.inst.state === 'running' && !shown.disabled" />
                </span>
                <span class="mar-tpl-row-text">
                  <span class="mar-tpl-row-name">{{ shown.inst.name }}</span>
                  <span
                    class="mar-tpl-row-status"
                    :data-tone="pickIssue ? buildTone : undefined"
                    :data-tpl-status="pickIssue ? '' : undefined"
                    >{{ pickStatus }}</span
                  >
                </span>
                <ChevronDown v-if="targets.length > 1" :size="14" class="mar-tpl-chev" />
              </button>
              <button
                v-if="cardFix && pickIssue"
                type="button"
                class="mar-tpl-fix mar-tpl-pick-fix"
                data-tpl-fix
                @click="runFix(cardFix)"
              >
                {{ FIX_LABEL[cardFix] }}
              </button>
              <BuildMenu v-if="buildMenu" :up="true" :bare="true" />
            </div>
            <TplCheckRow fold :tone="modelsRow.tone" :icon="modelsIcon" data-tpl-check="models">
              <span class="mar-tpl-total">{{ modelsRow.title }}</span><span
                v-if="modelsRow.word"
                class="mar-tpl-check-word"
                >· {{ modelsRow.word }}</span
              >
              <template #sub>
                <span
                  v-if="runIssue?.at === 'models' && !bgDownload"
                  class="mar-tpl-check-sub"
                  data-tpl-status
                  >{{ runIssue.hint ?? runIssue.text }}</span
                >
              </template>
              <template #action>
                <button
                  v-if="cardFix && runIssue?.at === 'models' && !bgDownload"
                  type="button"
                  class="mar-tpl-fix"
                  data-tpl-fix
                  @click.prevent="runFix(cardFix)"
                >
                  {{ FIX_LABEL[cardFix] }}
                </button>
              </template>
              <template #body><NeedsList /></template>
            </TplCheckRow>
          </div>
          <div v-else class="mar-tpl-runcard" data-tpl-runcard>
            <div v-if="shown" ref="buildBox" class="mad-pick">
              <button
                type="button"
                class="mar-tpl-on"
                :data-s="shown.state"
                :aria-label="`Open in ${shown.inst.name}. Change build`"
                aria-haspopup="menu"
                :aria-expanded="buildMenu"
                :disabled="
                  phase === 'busy' || (downloadBusy && !failedDownload) || targets.length < 2
                "
                @click="buildMenu = !buildMenu"
              >
                <span class="mar-tpl-glyph">
                  <LocationIcon
                    :kind="shown.inst.kind === 'cloud' ? 'cloud' : 'local'"
                    :size="18"
                  />
                  <i v-if="shown.inst.state === 'running' && !shown.disabled" />
                </span>
                <span class="mar-tpl-row-text">
                  <span class="mar-tpl-row-name">{{ shown.inst.name }}</span>
                  <span class="mar-tpl-row-status">{{ buildSub }}</span>
                </span>
                <span v-if="cardCost(shown)" class="mar-tpl-cost">{{ cardCost(shown) }}</span>
                <ChevronDown v-if="targets.length > 1" :size="14" class="mar-tpl-chev" />
              </button>
              <BuildMenu v-if="buildMenu" :up="!tabbed" />
            </div>
            <details class="mar-tpl-runcard-needs">
              <summary>
                <ComfyModel :size="14" class="mar-tpl-runcard-icon" />
                <span class="mar-tpl-total">{{ cardNeedsLine }}</span>
                <span class="mar-tpl-runs-end">
                  <Tooltip v-if="firstResult" :content="firstResultParts">
                    <span class="mar-tpl-runs-eta" data-tpl-eta
                      ><Timer :size="12" />{{ firstResultShort }}</span
                    >
                  </Tooltip>
                  <ChevronDown :size="14" class="mar-tpl-fold" />
                </span>
              </summary>
              <NeedsList />
            </details>
            <div
              v-if="runIssue && !bgDownload"
              class="mar-tpl-status"
              :data-tone="runIssue.tone"
              role="status"
              data-tpl-status
            >
              <component :is="ISSUE_ICONS[runIssue.tone]" :size="14" class="mar-tpl-status-icon" />
              <span class="mar-tpl-status-text">{{ runIssue.text }}</span>
              <button
                v-if="cardFix"
                type="button"
                class="mar-tpl-fix"
                data-tpl-fix
                @click="runFix(cardFix)"
              >
                {{ FIX_LABEL[cardFix] }}
              </button>
            </div>
          </div>
        </DefineRunCard>
        <section class="mad-stage" @pointerdown.self="open = false">
          <header class="mad-bar">
            <MarSeg v-model="view" :options="VIEWS" label="Preview" class="mar-tpl-views" />
            <span
              v-if="view === 'result' && !hasFeed && !feedPick && example?.madeWith"
              class="mar-tpl-made-with"
              >Made with {{ example.madeWith }}</span
            >
          </header>
          <div
            v-if="view === 'result' && !hasFeed"
            class="mad-view"
            :class="(examples.length > 0 || stripFeed.length > 0) && 'has-strip'"
          >
            <div class="mad-fit" :class="natural > 0 && 'is-natural'" :style="fitStyle">
              <div ref="mediaEl" class="mad-media" :style="{ scale: zoom / 100 }">
                <video
                  v-if="stageClip"
                  :key="feedPick?.id ?? example?.id"
                  :src="stageClip"
                  :poster="stagePic"
                  autoplay
                  muted
                  loop
                  playsinline
                  @loadedmetadata="measureClip"
                />
                <img
                  v-else
                  :key="stagePic"
                  :src="stagePic"
                  alt=""
                  draggable="false"
                  @load="measure"
                />
                <template v-if="media.quadrants && exampleAt === 0 && !feedPick">
                  <span
                    v-for="(q, i) in media.quadrants"
                    :key="q"
                    class="mar-tpl-quad"
                    :data-q="i"
                    >{{ q }}</span
                  >
                </template>
              </div>
            </div>
          </div>
          <div v-else-if="view === 'result'" ref="feedEl" class="mar-tpl-feed" data-tpl-feed>
            <div v-if="!stripOn" class="mar-tpl-feed-hero">
              <div class="mad-fit" :class="natural > 0 && 'is-natural'" :style="fitStyle">
                <div class="mad-media">
                  <video
                    v-if="heroClip"
                    :key="heroClip"
                    :src="heroClip"
                    :poster="heroPic"
                    autoplay
                    muted
                    loop
                    playsinline
                    @loadedmetadata="measureClip"
                  />
                  <img
                    v-else
                    :key="heroPic"
                    :src="heroPic"
                    alt=""
                    draggable="false"
                    @load="measure"
                  />
                  <template v-if="media.quadrants && !feedPick">
                    <span
                      v-for="(q, i) in media.quadrants"
                      :key="q"
                      class="mar-tpl-quad"
                      :data-q="i"
                      >{{ q }}</span
                    >
                  </template>
                  <span v-if="feedPick" class="mar-tpl-feed-by"
                    ><Avatar size="xs" class="mar-tpl-feed-avatar">{{
                      initialOf(feedPick.creator)
                    }}</Avatar
                    >@{{ feedPick.creator.handle }}</span
                  >
                </div>
              </div>
            </div>
            <section
              class="mar-tpl-feed-sec"
              :class="stripOn && 'is-all'"
              aria-label="Made with this workflow"
            >
              <header class="mar-tpl-feed-head">
                <h3 class="mad-label">Made with this workflow · {{ feedItems.length }} results</h3>
                <span class="mar-tpl-feed-tools">
                  <MarSeg v-model="feedSort" :options="FEED_SORTS" label="Sort by" tone="text" />
                  <Tooltip v-if="stripOn" content="Back to the preview">
                    <button
                      type="button"
                      class="mad-icon mar-tpl-feed-clear"
                      aria-label="Back to the preview"
                      data-tpl-see-all-close
                      @click="seeAll = false"
                    >
                      <X :size="14" />
                    </button>
                  </Tooltip>
                </span>
              </header>
              <div class="mar-tpl-feed-grid">
                <button
                  v-for="x in feedSorted"
                  :key="x.id"
                  type="button"
                  class="mar-tpl-feed-tile"
                  :aria-current="feedPick?.id === x.id"
                  :aria-label="`${x.prompt}, by @${x.creator.handle}`"
                  data-tpl-feed-item
                  @click="pickFromGrid(x)"
                  @mouseenter="playTile($event, true)"
                  @mouseleave="playTile($event, false)"
                >
                  <img :src="x.pic" alt="" loading="lazy" draggable="false" />
                  <video
                    v-if="x.clip"
                    :src="x.clip"
                    muted
                    loop
                    playsinline
                    preload="none"
                    class="mar-tpl-feed-video"
                  />
                  <span v-if="x.clip" class="mar-tpl-feed-kind" aria-label="Video"
                    ><Film :size="12" />0:05</span
                  >
                  <span class="mar-tpl-feed-text">
                    <span class="mar-tpl-feed-who"
                      ><Avatar size="sm" class="mar-tpl-feed-avatar">{{
                        initialOf(x.creator)
                      }}</Avatar
                      ><span class="mar-tpl-feed-name">{{ x.creator.name }}</span></span
                    >
                    <span class="mar-tpl-feed-prompt">{{ x.prompt }}</span>
                  </span>
                </button>
              </div>
            </section>
          </div>
          <!-- The graph takes the picture's place, fitted to the same area. -->
          <div v-else-if="graph" class="mar-tpl-gview">
            <TplGraph v-model:zoom="zoom" v-model:fit="graphFit" :spec="graph" :pad="GRAPH_PAD" />
          </div>
          <!-- Zoom, where the asset view keeps it, bottom right, for the
               picture and the graph alike. -->
          <footer v-if="!hasFeed || view !== 'result'" class="mad-foot">
            <div
              v-if="view === 'result' && stripFeed.length"
              ref="stripWrap"
              class="mar-tpl-strip"
              :class="stripHover && 'is-hover'"
              data-tpl-strip
            >
              <h3 class="mad-label mar-tpl-strip-label">Made with this workflow</h3>
              <nav
                class="mad-strip mar-tpl-examples"
                :class="[stripFade.start && 'is-fade-start', stripFade.end && 'is-fade-end']"
                aria-label="Made with this workflow"
                @scroll.passive="fadeStrip"
              >
                <button
                  v-for="(x, i) in examples"
                  :key="x.id"
                  type="button"
                  class="mad-thumb"
                  :aria-current="i === exampleAt && !feedPick"
                  :aria-label="`Example ${i + 1} of ${examples.length}`"
                  :title="x.madeWith ? `Made with ${x.madeWith}` : `Example ${i + 1}`"
                  data-tpl-example
                  @click="pickExample(i)"
                >
                  <img :src="x.pic" alt="" loading="lazy" draggable="false" />
                  <Film v-if="x.clip" :size="11" class="mar-tpl-example-clip" />
                </button>
                <button
                  v-for="x in stripFeed"
                  :key="x.id"
                  type="button"
                  class="mad-thumb"
                  :aria-current="feedPick?.id === x.id"
                  :aria-label="`${x.prompt}, by @${x.creator.handle}`"
                  data-tpl-strip-item
                  @click="pickStrip(x)"
                  @mouseenter="hoverStrip($event, x)"
                  @mouseleave="hoverStrip($event)"
                  @focus="hoverStrip($event, x)"
                  @blur="hoverStrip($event)"
                >
                  <img :src="x.pic" alt="" loading="lazy" draggable="false" />
                  <Film v-if="x.clip" :size="11" class="mar-tpl-example-clip" />
                </button>
                <button
                  type="button"
                  class="mad-thumb mar-tpl-see-all"
                  :aria-label="`See all ${feedItems.length}`"
                  data-tpl-see-all
                  @click="seeAll = true"
                >
                  <span>See all</span><b>{{ feedItems.length }}</b>
                </button>
              </nav>
              <span
                v-if="stripHover"
                class="mar-tpl-strip-who"
                :style="{ left: `${stripHover.x}px` }"
                aria-hidden="true"
                ><Avatar size="xs" class="mar-tpl-feed-avatar">{{
                  initialOf(stripHover.item.creator)
                }}</Avatar
                >{{ stripHover.item.creator.name }}</span
              >
            </div>
            <nav
              v-else-if="view === 'result' && examples.length"
              class="mad-strip mar-tpl-examples"
              aria-label="Example results"
            >
              <button
                v-for="(x, i) in examples"
                :key="x.id"
                type="button"
                class="mad-thumb"
                :aria-current="i === exampleAt"
                :aria-label="`Example ${i + 1} of ${examples.length}`"
                :title="x.madeWith ? `Made with ${x.madeWith}` : `Example ${i + 1}`"
                data-tpl-example
                @click="pickExample(i)"
              >
                <img :src="x.pic" alt="" loading="lazy" draggable="false" />
                <Film v-if="x.clip" :size="11" class="mar-tpl-example-clip" />
              </button>
            </nav>
            <span v-else />
            <ZoomControl
              ref="zoomCtl"
              v-model="zoom"
              :fit="view === 'graph' ? graphFit : picFit"
              keys
            />
          </footer>
        </section>

        <TplMainPanel
          v-if="mainLook"
          ref="mainPanel"
          :template="template"
          :info="info"
          :about="mainAbout"
          :needs="needs"
          :total="total"
          :targets="targets"
          :min-comfy="minComfy"
          :prefer="mainPrefer"
          :saved="savedMeta"
        />
        <TplM3PanelPrevious
          v-else-if="m3Previous"
          :template="template"
          :info="info"
          :about="mainAbout"
          :models="m3Models"
          :total="fmtGb(total)"
          :inputs="m3Inputs"
          :models-note="m3Note"
          :partner="template.runs === 'cloud'"
          :issue="m3Issue"
          :primary-label="m3Label"
          :primary-disabled="!primaryFix && (!selected || selected.disabled)"
          :progress="progress"
          @open="m3Primary"
          @download="m3DownloadNow"
          @fix="m3Fix"
          @share="share"
        >
          <template #picker>
            <div v-if="shown" class="mad-pick mar-tpl3p-picker" data-tpl-m3-picker>
              <MarBuildSelect
                :selected-id="shown.inst.id"
                :hint="m3Hint"
                :blocked="m3Blocked"
                :disabled="phase === 'busy'"
                side="top"
                @pick="m3Pick"
              >
                <template #trigger="{ open: menuOpen }">
                  <button
                    type="button"
                    class="mar-tpl-on"
                    :data-s="shown.state"
                    :aria-label="`Opens in ${shown.inst.name}. Change build`"
                    :aria-expanded="menuOpen"
                    data-tpl-check="build"
                  >
                    <span class="mar-tpl-glyph">
                      <LocationIcon
                        :kind="shown.inst.kind === 'cloud' ? 'cloud' : 'local'"
                        :size="18"
                      />
                      <i v-if="shown.inst.state === 'running' && !shown.disabled" />
                    </span>
                    <span class="mar-tpl-row-text">
                      <span class="mar-tpl-row-name">{{ shown.inst.name }}</span>
                      <span class="mar-tpl-row-status">{{ buildSub }}</span>
                    </span>
                    <ChevronDown :size="14" class="mar-tpl-chev" />
                  </button>
                </template>
              </MarBuildSelect>
            </div>
          </template>
        </TplM3PanelPrevious>
        <TplM3Panel
          v-else-if="m3"
          :template="template"
          :info="info"
          :about="mainAbout"
          :models="m3Models"
          :total="fmtGb(total)"
          :inputs="m3Inputs"
          :models-note="m3Note"
          :partner="template.runs === 'cloud'"
          :issue="m3Issue"
          :primary-label="m3Label"
          :primary-disabled="m3OfflineStuck || (!primaryFix && (!selected || selected.disabled))"
          :progress="progress"
          :build="shown?.inst"
          :offline="m3Offline"
          :open-tooltip="m3OfflineStuck ? 'Needs a connection' : undefined"
          @open="m3Primary"
          @download="m3DownloadNow"
          @download-all="m3DownloadMissing"
          @retry="m3Retry"
          @resume="m3Resume"
          @fix="m3Fix"
        >
          <template #picker>
            <MarBuildSelect
              v-if="shown"
              :selected-id="shown.inst.id"
              :hint="m3Hint"
              :blocked="m3Blocked"
              :disabled="phase === 'busy'"
              side="top"
              align="end"
              @pick="m3Pick"
            >
              <template #trigger>
                <button
                  type="button"
                  class="mar-split-more"
                  :aria-label="`Opens in ${shown.inst.name}. Change build`"
                  data-tpl-check="build"
                  data-tpl-m3-picker
                >
                  <ChevronDown :size="14" />
                </button>
              </template>
            </MarBuildSelect>
          </template>
        </TplM3Panel>
        <aside v-else class="mad-side" aria-label="Workflow details">
          <div class="mad-body">
            <header class="mad-head">
              <div class="mad-head-text">
                <DialogTitle class="mad-name" :class="full && 'is-clamped'">{{
                  template.title
                }}</DialogTitle>
                <DialogDescription v-if="saved" class="mar-tpl-by">
                  <LocationIcon :kind="saved.source === 'cloud' ? 'cloud' : 'local'" :size="12" />{{
                    savedIn?.name ?? (saved.source === 'cloud' ? 'Comfy Cloud' : 'This computer')
                  }}<i />Edited {{ saved.modified }}
                </DialogDescription>
                <DialogDescription v-else-if="checklist" class="mar-tpl-by mar-tpl-meta">
                  <span class="mar-tpl-meta-item"
                    ><span class="mar-tpl-author"><ComfyCLogo :size="10" /></span>ComfyUI</span
                  >
                  <span class="mar-tpl-meta-item"><i />{{ info.useCase }}</span>
                </DialogDescription>
                <DialogDescription v-else-if="metaHead" class="mar-tpl-by mar-tpl-meta">
                  <span class="mar-tpl-meta-item"
                    ><span class="mar-tpl-author"><ComfyCLogo :size="10" /></span>ComfyUI</span
                  >
                  <span v-for="m in metaLine" :key="m" class="mar-tpl-meta-item"><i />{{ m }}</span>
                  <span v-if="info.tutorial" class="mar-tpl-meta-item"
                    ><i /><a
                      class="mar-tpl-tutorial"
                      :href="info.tutorial"
                      target="_blank"
                      rel="noreferrer"
                      ><BookOpen :size="12" />Tutorial</a
                    ></span
                  >
                </DialogDescription>
                <DialogDescription v-else class="mar-tpl-by">
                  <span class="mar-tpl-author"><ComfyCLogo :size="10" /></span>ComfyUI<i />{{
                    info.useCase
                  }}
                </DialogDescription>
              </div>
              <Tooltip v-if="!saved" content="Copy link">
                <button
                  type="button"
                  class="mad-icon mar-tpl-head-btn"
                  aria-label="Copy link"
                  @click="share"
                >
                  <Link2 :size="15" />
                </button>
              </Tooltip>
              <DialogClose
                v-if="full"
                class="mad-icon mad-head-close"
                aria-label="Close"
                title="Close"
                ><X :size="16"
              /></DialogClose>
            </header>
            <div v-if="tabbed" class="mar-tpl-tabs">
              <MarSeg v-model="panelTab" :options="PANEL_TABS" label="Details" />
            </div>

            <section v-if="feedPick" class="mad-sec" data-tpl-feed-pick>
              <div class="mar-tpl-feed-pick-head">
                <h3 class="mad-label">Made with this workflow</h3>
                <Tooltip content="Back to the template preview">
                  <button
                    type="button"
                    class="mad-icon mar-tpl-feed-clear"
                    aria-label="Back to the template preview"
                    @click="clearFeedPick"
                  >
                    <X :size="14" />
                  </button>
                </Tooltip>
              </div>
              <p class="mar-tpl-by mar-tpl-feed-credit">
                <Avatar size="sm">{{ initialOf(feedPick.creator) }}</Avatar><span
                  class="mar-tpl-feed-credit-name"
                  >by @{{ feedPick.creator.handle }}</span
                ><i />{{ fmtAgo(feedPick.minutesAgo) }}<i />{{ feedReused }}
              </p>
              <div class="mad-prompt">
                <p>{{ feedPick.prompt }}</p>
                <button
                  type="button"
                  class="mad-prompt-copy"
                  :aria-label="feedCopied ? 'Copied' : 'Copy prompt'"
                  :title="feedCopied ? 'Copied' : 'Copy prompt'"
                  @click="copyFeedPrompt(feedPick.prompt)"
                >
                  <Check v-if="feedCopied" :size="13" /><Copy v-else :size="13" />
                </button>
              </div>
              <div v-if="feedPick.inputs.length" class="mad-tags" data-tpl-feed-inputs>
                <span
                  v-for="x in feedPick.inputs"
                  :key="x.label"
                  class="mad-tag mar-tpl-feed-input"
                  :title="x.label"
                >
                  <img v-if="x.pic" :src="x.pic" alt="" draggable="false" />
                  <component
                    :is="FEED_INPUT_ICONS[x.kind === 'video' ? 'video' : 'audio']"
                    v-else
                    :size="12"
                  />
                  <span class="mad-tag-t">{{ x.label }}</span>
                </span>
              </div>
            </section>

            <!-- What it does, short: the first paragraph. -->
            <section v-if="!saved && showAbout" class="mad-sec">
              <!-- Four lines at most; More opens the rest in place. -->
              <div class="mar-tpl-about" :class="layered && 'is-plain'">
                <p ref="aboutEl" :class="!aboutOpen && 'is-clamped'">
                  {{ aboutFor(template)[0] }}
                </p>
                <button
                  v-if="aboutLong"
                  type="button"
                  class="mar-tpl-more"
                  :aria-expanded="aboutOpen"
                  @click="aboutOpen = !aboutOpen"
                >
                  {{ aboutOpen ? 'Less' : 'More' }}
                </button>
              </div>
              <TplNeedsChips
                v-if="leanInputs && inputs.length"
                class="mar-tpl-needs-sec"
                :inputs="inputs"
              />
            </section>

            <TplCarriedPrompt v-if="!saved && carriedFor('template', template?.id)" />

            <section v-if="checklist && showAbout" class="mad-sec" data-tpl-details>
              <h3 class="mad-label">Details</h3>
              <dl class="mad-rows">
                <div v-for="[k, v] in detailRows" :key="k">
                  <dt>{{ k }}</dt>
                  <dd :title="v">{{ v }}</dd>
                </div>
                <div v-if="info.tutorial">
                  <dt>Tutorial</dt>
                  <dd>
                    <a
                      class="mar-tpl-tutorial"
                      :href="info.tutorial"
                      target="_blank"
                      rel="noreferrer"
                      ><BookOpen :size="12" />{{ tutorialHost }}</a
                    >
                  </dd>
                </div>
              </dl>
            </section>

            <!-- Open in, with What it needs right under it (it follows the pick): the build it opens on, as one filled row that is
                 the picker (the other builds open under it), then why in
                 one line. What blocks it is one line and one action at the
                 bottom, in place of the primary. -->
            <section v-if="inputs.length && !leanInputs" class="mad-sec" data-tpl-inputs>
              <h3 class="mad-label">What you give it</h3>
              <ul class="mar-tpl-inputs">
                <li v-for="x in inputs" :key="x.label">
                  <component :is="INPUT_ICONS[x.kind]" :size="14" />
                  <span class="mar-tpl-file is-ui">{{ x.label }}</span>
                  <span v-if="x.optional" class="mar-tpl-size">Optional</span>
                </li>
              </ul>
            </section>

            <section v-if="tabbed && panelTab === 'run'" class="mad-sec" data-tpl-run-tab>
              <RunCard />
            </section>

            <section v-if="!layered" class="mad-sec" :class="compact && 'mar-tpl-runs-top'">
              <h3 class="mad-label">{{ compact ? 'Runs on' : 'Open in' }}</h3>
              <div v-if="shown" ref="buildBox" class="mad-pick">
                <button
                  type="button"
                  class="mar-tpl-on"
                  :data-s="shown.state"
                  :aria-label="`Open in ${shown.inst.name}. Change build`"
                  aria-haspopup="menu"
                  :aria-expanded="buildMenu"
                  :disabled="
                    phase === 'busy' || (downloadBusy && !failedDownload) || targets.length < 2
                  "
                  @click="buildMenu = !buildMenu"
                >
                  <span class="mar-tpl-glyph">
                    <LocationIcon
                      :kind="shown.inst.kind === 'cloud' ? 'cloud' : 'local'"
                      :size="18"
                    />
                    <i v-if="shown.inst.state === 'running' && !shown.disabled" />
                  </span>
                  <span class="mar-tpl-row-text">
                    <span class="mar-tpl-row-name">{{ shown.inst.name }}</span>
                    <span class="mar-tpl-row-status">{{ shown.status }}</span>
                  </span>
                  <span v-if="shown.cost" class="mar-tpl-cost" :data-s="tone(shown)">{{
                    shown.cost
                  }}</span>
                  <ChevronDown v-if="targets.length > 1" :size="14" class="mar-tpl-chev" />
                </button>
                <BuildMenu v-if="buildMenu" />
              </div>
              <p v-if="fit && !compact" class="mar-tpl-fit"><BadgeCheck :size="13" />{{ fit }}</p>
            </section>

            <!-- What it needs, on the build picked above: one box like Open
                 in's, its line folding the files open inside it. -->
            <section v-if="!layered" class="mad-sec" :class="compact && 'mar-tpl-runs-bottom'">
              <h3 v-if="!compact" class="mad-label">What it needs</h3>
              <details
                class="mar-tpl-needs-box"
                :data-tpl-joined="compact || undefined"
                @toggle="
                  ($event.target as HTMLDetailsElement).open &&
                  ($event.target as HTMLElement).scrollIntoView({ block: 'nearest' })
                "
              >
                <summary v-if="compact">
                  <span class="mar-tpl-total"
                    >{{ needsLine
                    }}<template v-if="needsPill.label">
                      ·
                      <span class="mar-tpl-state" :data-m="needsPill.tone">{{
                        needsPill.label
                      }}</span></template
                    ></span
                  >
                  <span class="mar-tpl-runs-end">
                    <Tooltip v-if="firstResult" :content="firstResultParts">
                      <span class="mar-tpl-runs-eta" data-tpl-eta
                        ><Timer :size="12" />{{ firstResultShort }}</span
                      >
                    </Tooltip>
                    <ChevronDown :size="14" class="mar-tpl-fold" />
                  </span>
                </summary>
                <summary v-else>
                  <span class="mar-tpl-total">{{ needsLine }}</span>
                  <span v-if="needsPill.label" class="mar-tpl-state" :data-m="needsPill.tone">{{
                    needsPill.label
                  }}</span>
                  <ChevronDown :size="14" class="mar-tpl-fold" />
                </summary>
                <NeedsList />
              </details>
              <p v-if="fit && compact" class="mar-tpl-fit"><BadgeCheck :size="13" />{{ fit }}</p>
              <p v-if="missingCount" class="mar-tpl-fit" data-tpl-packs>
                <Puzzle :size="13" />{{ missingPacks(missingCount) }} ·
                {{ managerHint(missingCount) }}
              </p>
              <div v-if="firstResult && !compact" class="mar-tpl-eta" data-tpl-eta>
                <Timer :size="14" class="mar-tpl-eta-icon" />
                <span class="mar-tpl-eta-label">First result in</span>
                <span class="mar-tpl-eta-time">{{ firstResult.label }}</span>
                <span class="mar-tpl-eta-parts">{{ firstResultParts }}</span>
              </div>
            </section>

            <section v-if="saved" class="mad-sec">
              <h3 class="mad-label">Details</h3>
              <dl class="mad-rows">
                <div>
                  <dt>Saved in</dt>
                  <dd>{{ savedIn?.name ?? 'This computer' }}</dd>
                </div>
                <div>
                  <dt>Edited</dt>
                  <dd>{{ saved.modified }}</dd>
                </div>
                <div v-if="saved.project">
                  <dt>Project</dt>
                  <dd>{{ saved.project }}</dd>
                </div>
                <div v-if="basedOn">
                  <dt>Started from</dt>
                  <dd :title="basedOn">{{ basedOn }}</dd>
                </div>
              </dl>
            </section>
            <section
              v-else-if="!compact && (!layered || (tabbed && panelTab === 'about'))"
              class="mad-sec"
            >
              <h3 class="mad-label">Details</h3>
              <dl class="mad-rows">
                <div>
                  <dt>Author</dt>
                  <dd>ComfyUI</dd>
                </div>
                <div v-if="info.model">
                  <dt>Model</dt>
                  <dd>{{ info.model }}</dd>
                </div>
                <div>
                  <dt>Uses</dt>
                  <dd>{{ info.uses }}</dd>
                </div>
                <div>
                  <dt>License</dt>
                  <dd :title="info.license">{{ info.license }}</dd>
                </div>
                <!-- Only when the catalog has one: no row pointing nowhere. -->
                <div v-if="info.tutorial">
                  <dt>Tutorial</dt>
                  <dd>
                    <a
                      class="mar-tpl-tutorial"
                      :href="info.tutorial"
                      target="_blank"
                      rel="noreferrer"
                      ><BookOpen :size="13" />docs.comfy.org</a
                    >
                  </dd>
                </div>
              </dl>
            </section>
          </div>

          <!-- At the bottom: what happens, then the one action. -->
          <footer v-if="bgDownload" class="mad-actions">
            <RunCard v-if="layered && !tabbed" />
            <TplDiskFull
              v-if="diskStuck"
              :download="bgDownload"
              :build-id="selected?.inst.id ?? ''"
            />
            <TplDownloadActions v-else :download="bgDownload" />
            <button
              v-if="!diskStuck && fallback"
              type="button"
              class="mad-btn"
              data-tpl-cloud
              :data-fallback="fallback"
              :disabled="browserSignIn.pending"
              @click="runFallback"
            >
              <ArrowLeftRight v-if="fallback === 'pick'" :size="15" />
              <Coins v-else-if="fallback === 'credits'" :size="15" />
              <LocationIcon v-else kind="cloud" :size="15" />
              <span>{{
                browserSignIn.pending && fallback === 'login'
                  ? SIGN_IN_COPY.waiting
                  : FALLBACK_LABEL[fallback]
              }}</span>
            </button>
            <button
              v-else-if="!diskStuck && cloudOffer && bgDownload.status !== 'done'"
              type="button"
              class="mad-btn"
              data-tpl-cloud
              :disabled="browserSignIn.pending"
              @click="tryCloud"
            >
              <LocationIcon kind="cloud" :size="15" />
              <span>{{
                browserSignIn.pending && cloudTarget?.state === 'login'
                  ? SIGN_IN_COPY.waiting
                  : 'Try it now on Cloud'
              }}</span>
            </button>
          </footer>
          <footer v-else class="mad-actions">
            <RunCard v-if="layered && !tabbed" />
            <p v-if="footLine" class="mar-tpl-note">{{ footLine }}</p>
            <button
              v-if="cloudOffer"
              type="button"
              class="mad-btn"
              data-tpl-cloud
              :disabled="browserSignIn.pending"
              @click="tryCloud"
            >
              <LocationIcon kind="cloud" :size="15" />
              <span>{{
                browserSignIn.pending && cloudTarget?.state === 'login'
                  ? SIGN_IN_COPY.waiting
                  : 'Try it now on Cloud'
              }}</span>
            </button>
            <button
              type="button"
              class="mad-btn is-primary mar-tpl-go"
              data-tpl-primary
              :disabled="!primaryFix && (!selected || selected.disabled)"
              :data-s="shown?.state"
              :data-fix="primaryFix"
              :style="{ '--p': progress }"
              :title="goReady ? `${goLabel} (Enter)` : undefined"
              :aria-keyshortcuts="goReady ? 'Enter' : undefined"
              @click="primaryRun"
            >
              <span>{{ goLabel }}</span>
            </button>
          </footer>
        </aside>

        <DialogClose v-if="!full && !mainLook && !m3" class="mad-x" aria-label="Close"
          ><X :size="18"
        /></DialogClose>
        <MarRunCreditsSheet v-model:open="creditsSheet" @resolved="creditsResolved" />
      </DialogContent>
    </DialogPortal>
  </DialogRoot>
</template>
