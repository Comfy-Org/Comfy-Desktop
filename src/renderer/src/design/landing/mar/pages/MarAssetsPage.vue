<script setup lang="ts">
import { computed, h, onBeforeUnmount, ref, watch, type FunctionalComponent } from 'vue'
import { useElementSize, useEventListener } from '@vueuse/core'
import {
  Box,
  Check,
  ChevronRight,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  File as FileIcon,
  FileOutput,
  FileText,
  Folder,
  FolderInput,
  FolderMinus,
  FolderOpen,
  FolderPlus,
  FolderSearch,
  FolderX,
  ImagePlus,
  Pencil,
  Plus,
  Music,
  Minimize2,
  MoreHorizontal,
  Palette,
  Pause,
  PanelRight,
  Play,
  Search,
  Sparkles,
  Star,
  Tag,
  ArrowDownToLine,
  ArrowUpDown,
  RefreshCw,
  RotateCw,
  Trash2,
  Upload,
  Video,
  Workflow,
  X
} from 'lucide-vue-next'
import {
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuPortal,
  ContextMenuRoot,
  ContextMenuSeparator,
  ContextMenuSub,
  ContextMenuSubContent,
  ContextMenuSubTrigger,
  ContextMenuTrigger
} from 'reka-ui'
import Button from '../../ui/Button.vue'
import { cn } from '../../ui/cn'
import { floatingSurface, menuItem } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'
import Select from '../../ui/Select.vue'
import { ComfyAssets } from '../icons/comfyIcons'
import { thumb } from '../../mock'
import { go, hostActions, instances, proto, toast } from '../../useProto'
import { titleBarPicksBuild } from '../shell/titleTabs'
import { graphOpen } from '../graph/graphOpen'
import { graphLibrary } from '../graph/comfyLook'
import {
  LABELS,
  addLabel,
  clearLabel,
  moveLabel,
  labelColor,
  labelName,
  labelOf,
  setLabel,
  type AssetLabel
} from '../assets/assetLabels'
import {
  addFolder,
  folderName,
  folders,
  folderOf,
  moveToFolder,
  removeFolder,
  renameFolder,
  tree,
  within
} from '../assets/assetFolders'
import type { AssetFolder } from '../assets/assetFolders'
import { folderPicker } from '../assets/folderPicker'
import {
  addTag,
  allTagged,
  deleteTag,
  flipTag,
  makeTag,
  newTags,
  renameTag,
  tagsOf
} from '../assets/assetTags'
import { isStarred, toggleStar } from '../assets/assetFavorites'
import { MAX_STARS, ratingOf, setRating } from '../assets/assetRating'
import { ratingStyle } from '../assets/ratingStyle'
import CardStarRating from '../assets/CardStarRating.vue'
// Favorites in Assets (the star and its sidebar row) arrive with Milestone 3.
import { can } from '../../milestones'
import { BROKEN_PREVIEWS, edgeCase } from '../edge/edgeStore'
import { GROUPS, groupAssets } from '../assets/assetGroups'
import { assetView } from '../assets/assetView'
import BulkTagMenu from '../graph/BulkTagMenu.vue'
import Tooltip from '../../ui/Tooltip.vue'
import MarItemMenu from './MarItemMenu.vue'
import { saveFile } from '../assets/saveFile'
import AssetBuildPicker from '../assets/AssetBuildPicker.vue'
import MarBuildSelect from '../builds/MarBuildSelect.vue'
import { chooseBuild, chosenBuild } from '../builds/buildChoice'
import WorkflowWherePicker from '../workflows/WorkflowWherePicker.vue'
import { assetsEverywhere } from '../assets/assetsEverywhere'
import { assetFoldersShown } from '../assets/assetFolderSwitch'
import { assetFolderLayout, railBeforeTree } from '../assets/assetFolderLayout'
import AssetFolderTree from '../assets/AssetFolderTree.vue'
import { marNav } from '../shell/marShell'
import { assetLink, dropAssetLink, holdAssetLink, linkedAsset } from '../assets/assetLink'
import AssetDetail from '../assets/AssetDetail.vue'
import AssetFilterMenu from '../graph/AssetFilterMenu.vue'
import AssetFolderPicker from '../assets/AssetFolderPicker.vue'
import { factsFor } from '../assets/assetFacts'
import { activeFilters, metaIn, noFilter, passes, tagsIn } from '../assets/assetFilters'
import {
  assetBuildRows,
  assetBuilds,
  buildStatus,
  CLOUD_SIGNED_OUT,
  defaultBuild,
  needsLogIn,
  rememberBuild,
  startBuild,
  suggestedBuild
} from '../assets/assetBuilds'
import MarPage from './MarPage.vue'
import { EMPTY_PICS } from './emptyArt'
import MarEmpty from './MarEmpty.vue'
import MarItem from './MarItem.vue'
import MarSeg from './MarSeg.vue'
import AssetSearch from '../assets/AssetSearch.vue'
import MarSelectBar from './MarSelectBar.vue'
import AssetLayoutMenu from '../assets/AssetLayoutMenu.vue'
import { assets, type MarAsset } from './assetsStore'
import { useLibrary } from './library'
import { pageState } from './pageState'
import { notify } from './undo'
import type { MenuAction, MenuLine } from './menu'

/**
 * Assets (Mar's proposal): everything your runs made and everything you
 * brought in. One build at a time (Better Asset Management PRD, Phase 2):
 * the picker says whose catalog this is and whether that build is
 * running; a stopped build offers to start, nothing starts on its own.
 * Runs still going sit first (generating, queued), a failed one says so
 * and offers a retry. Masonry by default, each picture in its shape;
 * grid or list like the other library pages. A picture opens its
 * details (AssetDetail), tags read-only. Inside a project the page keeps
 * the project's own scope.
 */
const { project: fixedProject, inGraph = false } = defineProps<{
  project?: string
  /** ComfyUI: Assets expanded into a tab; it can go back to its panel. */
  inGraph?: boolean
}>()
const emit = defineEmits<{ collapse: [] }>()

type Kind = 'all' | MarAsset['type']
const kind = ref<Kind>('all')
const where = ref<'all' | 'local' | 'cloud'>('all')
const followsTitleBar = computed(
  () => titleBarPicksBuild.value && !fixedProject && !inGraph && assetsEverywhere.id === 'off'
)
const titleBarBuild = (): string =>
  assetBuilds.value.some((b) => b.id === proto.activeInstanceId) ? proto.activeInstanceId : ''
const treeOn = computed(
  () => !inGraph && !fixedProject && can.value.onboarding && assetFolderLayout.id === 'tree'
)
const linkedBuild = assetLink.at === 'desktop' ? assetLink.build : ''
const sharedBuild = computed(
  () =>
    can.value.library &&
    assetsEverywhere.id === 'off' &&
    !fixedProject &&
    !inGraph &&
    !followsTitleBar.value &&
    !treeOn.value
)
const sharedPick = (): string => {
  const id = chosenBuild.value?.id
  return sharedBuild.value && assetBuilds.value.some((b) => b.id === id) ? (id ?? '') : ''
}
if (followsTitleBar.value && linkedBuild) proto.activeInstanceId = linkedBuild
const build = ref(
  treeOn.value
    ? linkedBuild || 'all'
    : linkedBuild ||
        (followsTitleBar.value ? titleBarBuild() : '') ||
        sharedPick() ||
        defaultBuild()
)
watch(build, (id) => {
  if (sharedBuild.value && id && id !== 'all') chooseBuild(id)
})
watch(
  () => chosenBuild.value?.id,
  () => {
    const id = sharedPick()
    if (id && id !== build.value) build.value = id
  }
)
const assetMeta = (i: { id: string }): string =>
  assetBuildRows.value.find((r) => r.id === i.id)?.sub ?? ''
const noHint = (): string => ''
watch(treeOn, (on) => (build.value = on ? 'all' : sharedPick() || defaultBuild()))
watch(
  () => [followsTitleBar.value, proto.activeInstanceId] as const,
  ([follows]) => {
    if (follows) build.value = titleBarBuild()
  }
)
const filter = ref(noFilter())
const project = ref('all')
const sort = ref('newest')
const query = ref('')
/** ComfyUI's tab: one color label at a time narrows the wall. */
const label = ref<AssetLabel | ''>('')
/** And a folder, with every folder inside it. */
const folder = ref('')
const foldersOn = computed(() => assetFoldersShown.id === 'on' || treeOn.value)
function railForTree(on: boolean): void {
  const before = railBeforeTree.get()
  if (on) {
    if (before === null) railBeforeTree.set(marNav.collapsed)
    marNav.collapsed = true
  } else if (before !== null) {
    marNav.collapsed = before
    railBeforeTree.set(null)
  }
}
watch(treeOn, railForTree, { immediate: true })
onBeforeUnmount(() => railForTree(false))
const treeSource = computed({
  get: () => filter.value.source,
  set: (source: (typeof filter.value)['source']) => (filter.value = { ...filter.value, source })
})
watch(foldersOn, (on) => !on && (folder.value = ''))
/** And only the starred ones (the sidebar's Favorites). */
const favOnly = ref(false)
// Rating › Five stars: the star a file is kept by becomes its rating,
// so Favorites holds whatever has stars at all.
const stars = computed(() => ratingStyle.id === 'stars')
const kept = (id: string): boolean => (stars.value ? ratingOf(id) > 0 : isStarred(id))
const minStars = ref('')
const NOT_RATED = 'none'
const passesRating = (id: string, pick: string): boolean =>
  !pick || (pick === NOT_RATED ? ratingOf(id) === 0 : ratingOf(id) >= Number(pick))
const starsLabel = (n: number): string =>
  `${n} star${n > 1 ? 's' : ''}${n < MAX_STARS ? ' & up' : ''}`
// In ComfyUI the tab browses the panel's own files; Desktop, the builds'.
const store = inGraph ? graphLibrary : assets

// Everywhere (a UI Playground tweak) reads every running build at once;
// each card names its own.
const allBuildIds = computed(() =>
  assetBuilds.value
    .filter((b) => !needsLogIn(b) && (treeOn.value || buildStatus(b) === 'running'))
    .map((b) => b.id)
)
const base = computed(() =>
  store.items.filter(
    (a) =>
      inGraph ||
      (fixedProject
        ? a.project === fixedProject
        : build.value === 'all'
          ? allBuildIds.value.includes(a.envId ?? '')
          : a.envId === build.value)
  )
)
// The tweak off, Everywhere goes back to a build.
watch(
  () => assetsEverywhere.id,
  (id) =>
    id === 'off' &&
    !treeOn.value &&
    build.value === 'all' &&
    (build.value = sharedPick() || defaultBuild())
)
const current = computed(() => assetBuilds.value.find((b) => b.id === build.value))
const buildName = (a: MarAsset): string =>
  assetBuilds.value.find((b) => b.id === a.envId)?.name ?? ''
const status = computed(() => (current.value ? buildStatus(current.value) : 'running'))
const cloudSignedOut = computed(() => !!current.value && needsLogIn(current.value))
const browsable = computed(
  () =>
    inGraph ||
    !!fixedProject ||
    (build.value !== '' && status.value === 'running' && !cloudSignedOut.value)
)
const unpicked = computed(() => !inGraph && !fixedProject && build.value === '')
const KINDS = computed(() =>
  (
    [
      ['all', 'All'],
      ['image', 'Images'],
      ['video', 'Videos'],
      ['3d', '3D'],
      ['audio', 'Audio']
    ] as const
  )
    // Every type keeps its tab, empty or not: the bar never shifts, and it
    // says what a library can hold; an empty one says so (scopeEmpty).
    .map(([value, label]) => ({ value: value as Kind, label }))
)
const WHERE_COUNTS = computed(() => ({
  all: base.value.length,
  local: base.value.filter((a) => a.source === 'local').length,
  cloud: base.value.filter((a) => a.source === 'cloud').length
}))
// ComfyUI's sidebar can make a tag before any file has it (TAGS › +).
const TAGS = computed(() =>
  inGraph ? [...new Set([...tagsIn(base.value), ...newTags])] : tagsIn(base.value)
)
/** Type's tabs cover the main kinds; Filters adds the rest. */
const MORE_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'other', label: 'Other' }
] as const
const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'oldest', label: 'Oldest first' },
  { value: 'largest', label: 'Largest first' },
  { value: 'name', label: 'Name (A → Z)' },
  { value: 'name-desc', label: 'Name (Z → A)' }
]
// Layout (AssetLayoutMenu): how big the cards are, and what they carry.
const size = ref(2)
const showName = ref(true)
const showDetails = ref(true)
/** The narrowest a card gets at each size. */
const CARD = [0, 200, 264, 340]

/** Everything picked but the type: the tabs count this, so a folder or a
 *  filter shows its own numbers in them. */
const scopedAnyRating = computed(() => {
  const q = query.value.trim().toLowerCase()
  return base.value.filter(
    (a) =>
      (!fixedProject || where.value === 'all' || a.source === where.value) &&
      passes(a, filter.value) &&
      (!label.value || labelOf(a.id) === label.value) &&
      (!folder.value || within(folder.value).has(folderOf(a.id) ?? '')) &&
      (!favOnly.value || kept(a.id)) &&
      (fixedProject ||
        project.value === 'all' ||
        (project.value === 'none' ? !a.project : a.project === project.value)) &&
      (!q || a.name.toLowerCase().includes(q))
  )
})
const scoped = computed(() =>
  scopedAnyRating.value.filter((a) => passesRating(a.id, minStars.value))
)
const ofKind = (a: MarAsset): boolean =>
  (kind.value === 'all' && !filter.value.types.length) ||
  a.type === kind.value ||
  filter.value.types.includes(a.type)
const ratingRows = computed(() => {
  const pool = scopedAnyRating.value.filter(ofKind)
  const countOf = (pick: string): number => pool.filter((a) => passesRating(a.id, pick)).length
  const starRows = Array.from({ length: MAX_STARS }, (_, i) => MAX_STARS - i).map((n) => ({
    value: String(n),
    label: starsLabel(n),
    stars: n,
    count: countOf(String(n))
  }))
  return [
    { value: '', label: 'Any rating', count: pool.length },
    ...starRows,
    { value: NOT_RATED, label: 'Not rated', count: countOf(NOT_RATED) }
  ]
})
const shown = computed(() => {
  const list = scoped.value.filter(ofKind)
  const by: Record<string, (a: MarAsset, b: MarAsset) => number> = {
    newest: (a, b) => a.age - b.age,
    oldest: (a, b) => b.age - a.age,
    largest: (a, b) => b.sizeMb - a.sizeMb,
    name: (a, b) => a.name.localeCompare(b.name),
    'name-desc': (a, b) => b.name.localeCompare(a.name)
  }
  return [...list].sort(by[sortShown.value])
})
/** A search or a filter is on: only then does an empty wall say Nothing
 *  matches. A type tab, or a folder, label, tag or Favorites picked in the
 *  sidebar, is a place, not a search; empty, it says so (scopeEmpty). */
const searchOn = computed(
  () =>
    where.value !== 'all' ||
    activeFilters({ ...filter.value, source: 'all', tags: [] }) > 0 ||
    project.value !== 'all' ||
    !!minStars.value ||
    !!query.value.trim()
)
/** An empty type tab: what lands there, in its own words. */
const TYPE_EMPTY = {
  image: { icon: ImagePlus, title: 'No images yet', text: 'Pictures your runs make land here.' },
  video: { icon: Video, title: 'No videos yet', text: 'Clips your runs make land here.' },
  '3d': { icon: Box, title: 'No 3D files yet', text: 'Models your runs make land here.' },
  audio: { icon: Music, title: 'No audio yet', text: 'Sounds your runs make land here.' }
}
const LOAD_FAILED = "Couldn't load assets"
const appPage = computed(() => can.value.appAssets && !fixedProject && !inGraph)
const extras = computed(() => can.value.assetsExtras || !!fixedProject || inGraph)
const APP_SORTS = ['newest', 'oldest']
const sortsShown = computed(() =>
  extras.value ? SORTS : SORTS.filter((x) => APP_SORTS.includes(x.value))
)
const sortShown = computed(() =>
  extras.value || APP_SORTS.includes(sort.value) ? sort.value : 'newest'
)
const wallShown = computed(() =>
  !extras.value && assetView.wall === 'rows' ? 'masonry' : assetView.wall
)
const groupShown = computed(() => (extras.value ? assetView.group : 'none'))
const otherFiltersOn = computed(
  () =>
    where.value !== 'all' ||
    activeFilters({ ...filter.value, source: 'all', tags: [] }) > 0 ||
    project.value !== 'all' ||
    !!minStars.value
)
const noMatchText = computed(() => {
  const q = query.value.trim()
  if (q) return `No assets match “${q}”.`
  if (kind.value !== 'all') return 'Try another type, or show all types.'
  return 'Try another word, or clear the filters to see everything.'
})
const scopeEmpty = computed(() => {
  if (!browsable.value || shown.value.length || searchOn.value) return null
  if (kind.value !== 'all' && !folder.value && !label.value && !favOnly.value && !appPage.value) {
    const t = TYPE_EMPTY[kind.value as keyof typeof TYPE_EMPTY]
    if (t)
      return {
        ...t,
        text: uploadable.value || inGraph ? `${t.text} Upload one to start.` : t.text
      }
  }
  if (folder.value)
    return {
      icon: FolderOpen,
      title: 'This folder is empty',
      text: 'Drag assets here, or use Move to folder from an asset’s menu.'
    }
  if (label.value)
    return {
      icon: Palette,
      title: `No assets labeled ${labelName(label.value)} yet`,
      text: 'Use Label as from an asset’s menu, or Label in the selection bar.'
    }
  if (filter.value.tags.length)
    return {
      icon: Tag,
      title: `No assets tagged ${filter.value.tags.join(', ')} yet`,
      text: inGraph
        ? 'Use Add tags from an asset’s menu, or Tag in the selection bar.'
        : 'Tags are added in ComfyUI’s Assets tab.'
    }
  if (favOnly.value)
    return {
      icon: Star,
      title: stars.value ? 'Nothing rated yet' : 'No favorites yet',
      text: stars.value
        ? 'Tap the star in an asset’s corner and pick how many.'
        : 'Star an asset from its corner to keep it here.'
    }
  if (filter.value.source !== 'all')
    return {
      icon: filter.value.source === 'generated' ? Sparkles : ArrowDownToLine,
      title: `Nothing ${filter.value.source} yet`,
      text:
        filter.value.source === 'generated'
          ? 'What your runs make lands here.'
          : 'Upload files to see them here.'
    }
  return null
})
function clear(): void {
  kind.value = 'all'
  where.value = 'all'
  label.value = ''
  folder.value = ''
  favOnly.value = false
  minStars.value = ''
  filter.value = noFilter()
  project.value = 'all'
  query.value = ''
}

/** Copy: the menu's and ⌘C's, for one file or the selection. */
function copyAssets(ids: string[]): void {
  if (ids.length) toast('Copied to the clipboard')
}
/** Number keys on the selection. Labels take them as Finder does: 1 to
 *  6 the first six colors, 0 none. With Five stars on, the stars take 1
 *  to 5 instead — rating a run is what the keys are for — and 0 clears
 *  them; the labels keep their own menu. */
function labelKey(n: number, ids: string[]): void {
  if (stars.value) {
    if (n <= MAX_STARS) setRating(ids, n)
    return
  }
  if (n === 0) clearLabel(ids)
  else if (n <= 6 && LABELS[n - 1]) setLabel(ids, LABELS[n - 1]!.value)
}
/** Desktop's Filters › Folder: the build's folders, in tree order. */
const FOLDER_LIST = computed(() =>
  foldersOn.value && !treeOn.value ? tree().map(({ folder: f, depth }) => ({ ...f, depth })) : []
)
/** Any filter on (the folder too, on Desktop): what ⌘⌫ clears. */
const filtered = computed(
  () =>
    activeFilters(filter.value) > 0 ||
    (treeOn.value && build.value !== 'all') ||
    (!inGraph && !treeOn.value && !!folder.value)
)
function clearFilters(): void {
  filter.value = noFilter()
  if (treeOn.value) build.value = 'all'
  if (!inGraph && !treeOn.value) folder.value = ''
}
// ⌘⌫ / Ctrl+Backspace clears every filter, ahead of the selection's own
// Backspace (useLibrary), unless you're typing.
useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (e.key !== 'Backspace' || !(e.metaKey || e.ctrlKey) || !filtered.value) return
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  e.preventDefault()
  e.stopImmediatePropagation()
  clearFilters()
})

/** The title reads the view in ComfyUI's tab: the folder, label, Favorites
 *  or tags picked in its sidebar, else where files came from, else All. */
const title = computed(() => {
  if (!inGraph) return can.value.library ? 'My assets' : 'Assets'
  if (folder.value) return folderName(folder.value) ?? 'Assets'
  if (label.value) return labelName(label.value) ?? 'Assets'
  if (favOnly.value) return 'Favorites'
  if (filter.value.tags.length) return filter.value.tags.join(', ')
  if (filter.value.source !== 'all')
    return filter.value.source === 'generated' ? 'Generated' : 'Imported'
  return 'All'
})

const lib = useLibrary(store, shown, { copy: copyAssets, digit: labelKey })

/** The tab's sidebar (Alex Tov's media-assets proto): where files came
 *  from, then tags and color labels, each with how many it holds. Every
 *  row narrows the same wall the toolbar does. */
const done = computed(() => base.value.filter((a) => !a.status))
const SOURCES = computed(() =>
  (
    [
      ['all', 'All', ComfyAssets],
      ['generated', 'Generated', Sparkles],
      ['imported', 'Imported', ArrowDownToLine]
    ] as const
  ).map(([value, name, icon]) => ({
    value,
    label: name,
    icon,
    count:
      value === 'all'
        ? done.value.length
        : done.value.filter((a) => factsFor(a).imported === (value === 'imported')).length
  }))
)
const FAV_COUNT = computed(() => done.value.filter((a) => kept(a.id)).length)
/** TAGS and LABELS in the order picked from their ⋯: tags A to Z or by
 *  how many hold them, labels as made or around the color wheel. */
const TAG_ROWS = computed(() => {
  const rows = TAGS.value.map((t) => ({
    tag: t,
    count: done.value.filter((a) => tagsOf(a).includes(t)).length
  }))
  return assetView.tagSort === 'count'
    ? rows.sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag))
    : rows
})
const LABEL_ROWS = computed(() => {
  const rows = LABELS.map((l) => ({
    ...l,
    count: done.value.filter((a) => labelOf(a.id) === l.value).length
  }))
  // In their own order, which a drag changes; the + is their only tool.
  return rows
})
/** Custom order: a label row dragged onto another takes its place. */
const labelDrag = ref('')
const labelOver = ref('')
function dropLabel(on: string): void {
  if (labelDrag.value) moveLabel(labelDrag.value, on)
  labelDrag.value = ''
  labelOver.value = ''
}
const tagMenu = ref(false)
const TAG_SORT_LINES = computed<MenuLine[]>(() => [
  {
    label: 'New tag',
    icon: Plus,
    // After the menu has handed the focus back, so the field keeps it.
    run: () => setTimeout(() => (tagAdding.value = ''), 50)
  },
  'sep',
  {
    label: 'Sort by',
    icon: ArrowUpDown,
    sub: [
      {
        label: 'Name (A → Z)',
        checked: assetView.tagSort === 'name',
        run: () => (assetView.tagSort = 'name')
      },
      {
        label: 'Most used first',
        checked: assetView.tagSort === 'count',
        run: () => (assetView.tagSort = 'count')
      }
    ]
  }
])
/** Add label: typed in place under LABELS, like a new folder. */
const labelNaming = ref<string | null>(null)
function endLabel(keep: boolean): void {
  const n = labelNaming.value
  labelNaming.value = null
  if (!keep || !n?.trim()) return
  const made = addLabel(n)
  if (made) label.value = made.value
}
/** All is everything: a folder, a label or Favorites picked, it isn't
 *  lit, and a click on it lets them go. */
const sourceOn = (v: string): boolean =>
  filter.value.source === v && (v !== 'all' || (!folder.value && !label.value && !favOnly.value))
function pickSource(v: (typeof filter.value)['source']): void {
  filter.value = { ...filter.value, source: v }
  if (v === 'all') {
    folder.value = ''
    label.value = ''
    favOnly.value = false
  }
}
function toggleTag(t: string): void {
  const on = filter.value.tags.includes(t)
  filter.value = {
    ...filter.value,
    tags: on ? filter.value.tags.filter((x) => x !== t) : [...filter.value.tags, t]
  }
}
/** A label's color as a menu icon. */
const dotOf =
  (color: string): FunctionalComponent =>
  () =>
    h('i', { class: 'mar-anav-dot', style: { background: color } })
/** No label's icon: an empty ring where the color would be. */
const noDot: FunctionalComponent = () => h('i', { class: 'mar-anav-dot is-none' })
/** Label ›, for one file or the selection; Label as › in its menu. */
function labelLine(ids: () => string[], name = 'Label'): MenuAction {
  return {
    label: name,
    icon: Palette,
    sub: [
      {
        label: 'No label',
        icon: noDot,
        hint: '0',
        checked: ids().length > 0 && ids().every((id) => !labelOf(id)),
        run: () => clearLabel(ids())
      },
      ...LABELS.map((l, i) => ({
        label: l.label,
        icon: dotOf(l.color),
        hint: i < 6 ? String(i + 1) : undefined,
        checked: ids().length > 0 && ids().every((id) => labelOf(id) === l.value),
        run: () => setLabel(ids(), l.value)
      }))
    ]
  }
}
/** Folders beside tags (Better Asset Management): each row counts what
 *  it holds, folders inside it included. */
const FOLDER_ROWS = computed(() =>
  tree()
    .filter(({ folder: f }) => folderPath(f.id).every((p) => unfolded.value.has(p.id)))
    .map(({ folder: f, depth }) => {
      const inside = within(f.id)
      return {
        ...f,
        depth,
        // The indent stops growing at the fourth level, so a deep name
        // keeps its room; the chevron still says where it sits.
        indent: Math.min(depth, 4) * 12,
        kids: folders.some((x) => x.parent === f.id),
        count: done.value.filter((a) => inside.has(folderOf(a.id) ?? '')).length
      }
    })
)
/** UI Playground › Folder picker › Its own pill (Better Asset
 *  Management): the folders as one flat list, each with its full path
 *  and what it holds, for the picker beside the build. */
const folderPill = computed(() => folderPicker.id === 'pill' && !inGraph && !fixedProject)
const FOLDER_PATHS = computed(() =>
  tree().map(({ folder: f }) => {
    const inside = within(f.id)
    const up = folderPath(f.id)
    return {
      id: f.id,
      name: f.name,
      // Where it sits: the indent says it while the list is the tree,
      // and the path says it once a search has broken the tree up.
      above: up.map((x) => x.name).join(' / '),
      depth: up.length,
      count: done.value.filter((a) => inside.has(folderOf(a.id) ?? '')).length
    }
  })
)
/** The tree folds: top-level folders show, a chevron opens one, and the
 *  way down to the folder you're in always stays open. */
const unfolded = ref(new Set<string>())
function unfold(id: string, open = !unfolded.value.has(id)): void {
  const next = new Set(unfolded.value)
  if (open) next.add(id)
  else next.delete(id)
  unfolded.value = next
}
watch(folder, (id) => id && folderPath(id).forEach((p) => unfold(p.id, true)), {
  immediate: true
})
/** The folders above this one, from the top. */
function folderPath(id: string): AssetFolder[] {
  const out: AssetFolder[] = []
  for (let f = folders.find((x) => x.id === id); f?.parent;) {
    const up = folders.find((x) => x.id === f!.parent)
    if (!up) break
    out.unshift(up)
    f = up
  }
  return out
}
/** The title's breadcrumb in a nested folder: the top folder, the one
 *  above, and an ellipsis for the levels between (named in its tooltip). */
const crumbs = computed(() => {
  if (!inGraph || !foldersOn.value || !folder.value) return null
  const path = folderPath(folder.value)
  if (!path.length) return null
  const first = path[0]!
  const last = path.length > 1 ? path[path.length - 1]! : null
  const between = path.slice(1, -1)
  return { first, between, last }
})
/** A new folder, or a renamed one, is typed in place in the sidebar. */
const naming = ref<{ id?: string; parent?: string; name: string } | null>(null)
const vFocus = {
  mounted: (el: HTMLElement) =>
    requestAnimationFrame(() => {
      el.focus()
      if (el instanceof HTMLInputElement) el.select()
    })
}
function startNaming(n: { id?: string; parent?: string; name: string }): void {
  naming.value = n
}
function endNaming(keep: boolean): void {
  const n = naming.value
  naming.value = null
  if (!n || !keep) return
  if (n.id) renameFolder(n.id, n.name)
  else if (n.name.trim()) folder.value = addFolder(n.name, n.parent).id
}
/** A tag's ⋯ and right-click in ComfyUI's sidebar: Rename tag, typed in
 *  place, and Delete tag, asked first in place. Both reach every file. */
const tagRowMenu = ref('')
const tagNaming = ref<{ from: string; name: string } | null>(null)
function tagLines(tag: string): MenuLine[] {
  const n = TAG_ROWS.value.find((r) => r.tag === tag)?.count ?? 0
  return [
    {
      label: 'Rename tag',
      icon: Pencil,
      run: () => (tagNaming.value = { from: tag, name: tag })
    },
    'sep',
    {
      label: 'Delete tag',
      icon: Trash2,
      danger: true,
      // A tag no file has goes at once; one in use asks, in the menu.
      confirm: n
        ? {
            text: `Remove “${tag}” from ${n === 1 ? '1 asset' : `${n} assets`}?`,
            yes: 'Delete tag'
          }
        : undefined,
      run: () => dropTag(tag)
    }
  ]
}
/** TAGS › ⋯ › New tag: typed in place; the selected files take it. */
const tagAdding = ref<string | null>(null)
function endTagAdd(keep: boolean): void {
  const n = tagAdding.value
  tagAdding.value = null
  if (!keep || !n) return
  const t = makeTag(n)
  if (!t) return
  for (const a of store.items) if (lib.sel.has(a.id)) addTag(a, t)
}
function endTagNaming(keep: boolean): void {
  const n = tagNaming.value
  tagNaming.value = null
  if (!n || !keep) return
  const to = renameTag(store.items, n.from, n.name)
  if (to && filter.value.tags.includes(n.from))
    filter.value = {
      ...filter.value,
      tags: [...new Set(filter.value.tags.map((x) => (x === n.from ? to : x)))]
    }
}
function dropTag(tag: string): void {
  deleteTag(store.items, tag)
  if (filter.value.tags.includes(tag))
    filter.value = { ...filter.value, tags: filter.value.tags.filter((x) => x !== tag) }
}
const folderMenu = ref('')
function folderLines(id: string): MenuLine[] {
  return [
    {
      label: 'New subfolder',
      icon: FolderPlus,
      run: () => startNaming({ parent: id, name: 'New folder' })
    },
    {
      label: 'Rename',
      icon: Pencil,
      run: () => startNaming({ id, name: folderName(id) ?? '' })
    },
    'sep',
    {
      label: 'Delete folder',
      icon: Trash2,
      danger: true,
      run: () => {
        if (within(id).has(folder.value)) folder.value = ''
        removeFolder(id)
      }
    }
  ]
}
/** Move to folder ›, for one file or the selection; a new folder takes
 *  them right away. */
function folderLine(ids: () => string[]): MenuAction {
  const into = (f?: string): void => {
    moveToFolder(ids(), f)
    lib.sel.clear()
  }
  return {
    label: 'Move to folder',
    icon: FolderInput,
    sub: [
      ...tree().map(({ folder: f, depth }) => ({
        label: `${'\u00a0\u00a0\u00a0'.repeat(depth)}${f.name}`,
        icon: Folder,
        checked: ids().length > 0 && ids().every((id) => folderOf(id) === f.id),
        run: () => into(f.id)
      })),
      {
        label: 'No folder',
        icon: FolderMinus,
        disabled: ids().every((id) => !folderOf(id)),
        run: () => into()
      },
      {
        label: 'New folder…',
        icon: FolderPlus,
        run: () => {
          const f = addFolder('New folder')
          into(f.id)
          startNaming({ id: f.id, name: f.name })
        }
      }
    ]
  }
}
// Cards drag onto a folder row: the selection when the card is in it.
const dragged = ref<string[]>([])
const dropOn = ref('')
function dragCard(e: DragEvent, a: MarAsset): void {
  dragged.value = lib.sel.has(a.id) ? [...lib.selected.value] : [a.id]
  e.dataTransfer?.setData('text/plain', a.name)
  if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move'
}
function dropCards(id: string): void {
  dropOn.value = ''
  const n = dragged.value.length
  if (!n) return
  moveToFolder(dragged.value, id)
  dragged.value = []
  lib.sel.clear()
  toast(`Moved ${n === 1 ? '1 file' : `${n} files`} to ${folderName(id)}`)
}

// Its own view (assetView, remembered per viewer): masonry in columns
// first, masonry in rows, or the grid; Group by job and Labels beside.
/** Masonry: as many columns as fit, each picture to the shortest one, so
 *  reading order stays left to right, top to bottom. */
const wall = ref<HTMLElement>()
const { width: wallWidth } = useElementSize(wall)
// At the default size the columns follow the Apps wall (MarExplore.vue:
// at least 220px each, six at most), so the two walls match; another
// size is the viewer's own.
function pack(items: MarAsset[]): { items: MarAsset[] }[] {
  const tile = size.value === 2 ? 220 : CARD[size.value]!
  const fit = Math.floor((wallWidth.value + 14) / (tile + 14))
  const n = Math.max(1, size.value === 2 ? Math.min(6, fit) : fit)
  const cols = Array.from({ length: n }, () => ({ h: 0, items: [] as MarAsset[] }))
  for (const a of items) {
    const col = cols.reduce((low, c) => (c.h < low.h ? c : low))
    col.items.push(a)
    col.h += 1 / factsFor(a).ratio + 0.2
  }
  return cols
}
/** Masonry rows: each row one height, set by the size. */
const ROW = [0, 150, 200, 280]
const ratioOf = (a: MarAsset): string =>
  wallShown.value === 'grid' ? '4 / 3' : String(factsFor(a).ratio)
const sections = computed(() => {
  const groups = groupAssets(shown.value, groupShown.value)
  return groups.map((g) => ({
    ...g,
    cols: wallShown.value === 'masonry' ? pack(g.items) : [{ items: g.items }]
  }))
})

// Another build is another catalog: nothing of the last one stays, not
// the search or the filters either.
const detail = ref<MarAsset | null>(null)
watch(build, (id) => {
  detail.value = null
  lib.sel.clear()
  if (treeOn.value) return
  rememberBuild(id)
  filter.value = noFilter()
  folder.value = ''
  query.value = ''
  kind.value = 'all'
})
const suggested = computed(() => suggestedBuild())
const finished = computed(() => shown.value.filter((a) => !a.status))

// Share link: the asset a link names opens full screen; after that the
// link follows what's open here, and forgets it when this view closes.
const at = inGraph ? 'tab' : 'desktop'
const linked = linkedAsset(at)
if (linked) detail.value = base.value.find((a) => a.id === linked) ?? null
watch([detail, build], ([a, b]) => holdAssetLink(at, a?.id ?? '', inGraph ? '' : b), {
  immediate: true
})
onBeforeUnmount(() => dropAssetLink(at))

const meta = (a: MarAsset): string =>
  a.status && a.status !== 'failed'
    ? [
        a.source === 'cloud' ? 'Cloud' : 'This computer',
        !fixedProject && can.value.showsProjects && a.project
      ]
        .filter(Boolean)
        .join(' · ')
    : [
        a.when,
        a.size,
        build.value === 'all' ? buildName(a) : !fixedProject && can.value.showsProjects && a.project
      ]
        .filter((x) => x && x !== '—')
        .join(' · ')
const iconOf = (a: MarAsset) =>
  ({ audio: Music, '3d': Box, text: FileText, other: FileIcon })[a.type as string] ?? ImagePlus
const previewMissing = (a: MarAsset): boolean =>
  can.value.appAssets && edgeCase.id === 'e17' && BROKEN_PREVIEWS.includes(a.name)
const picOf = (a: MarAsset): string | undefined =>
  previewMissing(a)
    ? 'images/preview-missing.png'
    : (a.src ?? (a.thumbId ? thumb(a.thumbId) : undefined))

/** Play on a card: a video plays in place while the pointer is on it,
 *  muted and looping, as the example tiles do; a sound waits for its
 *  play button, since sound on hover would startle. One at a time; a
 *  click on the card still opens it. The mock's videos borrow the stock clips
 *  (assets/examples/gv-*.mp4), matched by what's in the name, else by a
 *  hash so each card keeps its own. The mock has no sound files, so a
 *  sound plays a soft synthesized loop. */
const CLIPS = import.meta.glob<string>('../assets/examples/gv-*.mp4', {
  eager: true,
  import: 'default'
})
const CLIP_LIST = Object.keys(CLIPS)
  .sort()
  .map((k) => CLIPS[k]!)
const CLIP_BY_WORD: [RegExp, string][] = [
  [/desert|dune|drone/, 'dunes'],
  [/smoke|dancer/, 'smoke'],
  [/surf|wave|lighthouse|storm|sea/, 'waves'],
  [/lake|fjord|terrace/, 'lake'],
  [/horse/, 'horse'],
  [/fire|wok|barrel/, 'barrel']
]
function clipOf(a: MarAsset): string | undefined {
  const name = a.name.toLowerCase()
  const word = CLIP_BY_WORD.find(([re]) => re.test(name))?.[1]
  const hit = word && CLIPS[`../assets/examples/gv-${word}.mp4`]
  if (hit) return hit
  const n = [...a.name].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7)
  return CLIP_LIST[n % CLIP_LIST.length]
}
const playing = ref('')
let sound: { ctx: AudioContext; stop: () => void } | null = null
function stopSound(): void {
  sound?.stop()
  sound = null
}
function playSound(a: MarAsset): void {
  const ctx = new AudioContext()
  // Rain for a loop of ambience, a low hum for anything else.
  const len = ctx.sampleRate * 2
  const buf = ctx.createBuffer(1, len, ctx.sampleRate)
  const data = buf.getChannelData(0)
  const rain = /rain|ambien|loop/i.test(a.name)
  for (let i = 0; i < len; i++)
    data[i] = rain
      ? (Math.random() * 2 - 1) * 0.5
      : Math.sin((i / ctx.sampleRate) * 2 * Math.PI * 196) *
        0.35 *
        (0.6 + 0.4 * Math.sin((i / len) * 2 * Math.PI))
  const src = ctx.createBufferSource()
  src.buffer = buf
  src.loop = true
  const lp = ctx.createBiquadFilter()
  lp.type = 'lowpass'
  lp.frequency.value = rain ? 1800 : 900
  const vol = ctx.createGain()
  vol.gain.value = 0.12
  src.connect(lp).connect(vol).connect(ctx.destination)
  src.start()
  sound = { ctx, stop: () => (src.stop(), void ctx.close()) }
}
function togglePlay(a: MarAsset): void {
  stopSound()
  if (playing.value === a.id) return void (playing.value = '')
  playing.value = a.id
  if (a.type === 'audio') playSound(a)
}
function hoverPlay(a: MarAsset, on: boolean): void {
  if (a.type !== 'video' || !playable(a) || previewMissing(a)) return
  clip.value = { at: 0, of: 0 }
  if (on && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    stopSound()
    playing.value = a.id
  } else if (playing.value === a.id) playing.value = ''
}
/** While a clip plays, its badge counts the time and a bar along the
 *  bottom edge follows it; off the card, the badge says the length again. */
const clip = ref({ at: 0, of: 0 })
function onClipTime(e: Event): void {
  const v = e.target as HTMLVideoElement
  clip.value = { at: v.currentTime, of: v.duration || 0 }
}
// The bar is a scrubber: a press or a drag along it moves the clip there.
const seeking = ref(false)
function seekTo(e: PointerEvent): void {
  const bar = e.currentTarget as HTMLElement
  const v = bar.parentElement?.querySelector<HTMLVideoElement>('video.mar-asset-clip')
  if (!v?.duration) return
  const r = bar.getBoundingClientRect()
  const x = Math.min(1, Math.max(0, (e.clientX - r.left) / r.width))
  v.currentTime = x * v.duration
  clip.value = { at: v.currentTime, of: v.duration }
}
function seekStart(e: PointerEvent): void {
  seeking.value = true
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  seekTo(e)
}
function seekMove(e: PointerEvent): void {
  if (seeking.value) seekTo(e)
}
const clock = (t: number): string =>
  `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`
const playable = (a: MarAsset): boolean =>
  !a.status && (a.type === 'audio' || (a.type === 'video' && !!clipOf(a)))
// Gone from the wall, or the page left: it stops.
watch(shown, (list) => {
  if (playing.value && !list.some((a) => a.id === playing.value)) {
    playing.value = ''
    stopSound()
  }
})
onBeforeUnmount(stopSound)

/** Refresh re-reads the build, and reads as a reload: the button spins,
 *  the cards dim to a soft pulse in their own shapes, then come back with
 *  a short stagger (none with reduced motion). */
const refreshing = ref(false)
const reload = ref<'' | 'pulse' | 'back'>('')
function refresh(): void {
  if (refreshing.value) return
  refreshing.value = true
  reload.value = 'pulse'
  setTimeout(() => {
    refreshing.value = false
    reload.value = 'back'
    setTimeout(() => reload.value === 'back' && (reload.value = ''), 700)
  }, 700)
}
/** Each card's place on the wall, for the stagger. */
const place = computed(() => new Map(shown.value.map((a, i) => [a.id, i])))

/** Upload: into the picked build's inputs. Always on once a build is
 *  picked: a local build's inputs are a folder on disk, so it doesn't need
 *  to be running; a cloud build takes them through the account. */
const uploadable = computed(() => inGraph || !!fixedProject || !!current.value)
const uploadTitle = computed(() =>
  inGraph
    ? 'Upload files'
    : uploadable.value
      ? `Add files to ${fixedProject ?? current.value?.name} inputs`
      : 'Pick a build to add files to'
)
const picker = ref<HTMLInputElement>()
let uploads = 0
function upload(files: FileList | null | undefined): void {
  if (!files?.length || !uploadable.value) return
  const added = [...files].map((file) => {
    const n = ++uploads
    const type: MarAsset['type'] = file.type.startsWith('image')
      ? 'image'
      : file.type.startsWith('video')
        ? 'video'
        : file.type.startsWith('audio')
          ? 'audio'
          : /\.(md|txt|json|csv)$/i.test(file.name)
            ? 'text'
            : 'other'
    const a: MarAsset = {
      id: `up-${n}-in-${n}`,
      name: file.name,
      type,
      source: 'local',
      src: type === 'image' ? URL.createObjectURL(file) : undefined,
      envId: current.value?.id,
      project: fixedProject,
      size:
        file.size > 1e6 ? `${(file.size / 1e6).toFixed(1)} MB` : `${Math.ceil(file.size / 1e3)} KB`,
      sizeMb: file.size / 1e6,
      age: -5,
      when: 'Just now',
      status: 'running',
      statusLabel: 'Uploading'
    }
    store.items.unshift(a)
    return a
  })
  setTimeout(() => {
    for (const a of added) {
      const live = store.items.find((x) => x.id === a.id)
      if (live) Object.assign(live, { status: undefined, statusLabel: undefined, age: 0 })
    }
    const hidden = added.filter((a) => !shown.value.some((s) => s.id === a.id)).length
    const n = added.length
    toast(`${n} file${n === 1 ? '' : 's'} added${hidden ? `, ${hidden} hidden by filters` : ''}`)
  }, 1200)
}
function pick(): void {
  if (uploadable.value) picker.value?.click()
}

function open(a: MarAsset): void {
  if (a.status === 'running' || a.status === 'queued')
    toast(`${a.name} is still ${a.status === 'running' ? 'generating' : 'in the queue'}`)
  else if (a.status === 'failed') retry(a)
  else detail.value = a
}
/** Open workflow: ComfyUI on the build that made it, its workflow loaded
 *  with this asset on the canvas, Media Assets open beside it. */
function openWorkflow(a: MarAsset): void {
  const inst =
    instances.value.find((i) => i.id === a.envId) ??
    instances.value.find((i) => i.kind === 'local') ??
    instances.value[0]
  if (!inst) return
  detail.value = null
  graphOpen.select = { id: a.id, name: a.name, src: picOf(a), clip: clipOf(a), type: a.type }
  graphOpen.assets = true
  hostActions.launch(inst, a.name.replace(/_\d+\.[^.]+$/, ''))
}
/** In ComfyUI the workflow opens in a new tab beside this one. */
function workflowOf(a: MarAsset): void {
  if (!inGraph) return openWorkflow(a)
  detail.value = null
  toast(`Opened ${a.name} as a workflow`)
}
function retry(a: MarAsset): void {
  const before = { status: a.status, statusLabel: a.statusLabel }
  a.status = 'queued'
  a.statusLabel = 'Queued · 1st'
  notify(`Queued “${a.name}” again`, () => Object.assign(a, before))
}
function cancel(a: MarAsset): void {
  store.remove([a.id])
}

function openWorkflowLines(): MenuLine[] {
  if (can.value.catalogPages) return []
  return [{ label: 'Open workflow', icon: Workflow, run: () => go('workflows') }]
}

const opensInApp = (a: MarAsset): boolean =>
  a.source !== 'cloud' && ['image', 'video', 'audio'].includes(a.type)
function cardTool(a: MarAsset): { label: string; icon: typeof Download; run: () => void } {
  if (a.source === 'cloud')
    return { label: 'Download', icon: Download, run: () => saveFile(picOf(a), a.name) }
  if (opensInApp(a))
    return { label: 'Open', icon: ExternalLink, run: () => toast(`Opened ${a.name}`) }
  return { label: 'Show in Finder', icon: FolderSearch, run: () => toast(`Revealed ${a.name}`) }
}
function appLines(a: MarAsset): MenuLine[] {
  const local = a.source !== 'cloud'
  const head: MenuLine[] = [
    ...(opensInApp(a)
      ? [{ label: 'Open', icon: ExternalLink, run: () => toast(`Opened ${a.name}`) }]
      : []),
    ...(local
      ? []
      : [{ label: 'Download', icon: Download, run: () => saveFile(picOf(a), a.name) }]),
    ...(local
      ? [{ label: 'Show in Finder', icon: FolderSearch, run: () => toast(`Revealed ${a.name}`) }]
      : []),
    ...(a.type === 'image' ? [{ label: 'Copy', icon: Copy, run: () => copyAssets([a.id]) }] : [])
  ]
  if (!local) return head
  return [
    ...head,
    'sep',
    { label: 'Delete', icon: Trash2, danger: true, run: () => store.remove([a.id]) }
  ]
}
function lines(a: MarAsset): MenuLine[] {
  if (!extras.value && !a.status) return appLines(a)
  if (a.status === 'running' || a.status === 'queued')
    return [
      ...openWorkflowLines(),
      'sep',
      {
        label: a.status === 'running' ? 'Stop' : 'Remove from queue',
        icon: X,
        danger: true,
        run: () => cancel(a)
      }
    ]
  if (a.status === 'failed')
    return [
      { label: 'Run again', icon: RotateCw, run: () => retry(a) },
      ...openWorkflowLines(),
      { label: 'Copy error', icon: Copy, run: () => toast('Error copied') },
      'sep',
      { label: 'Dismiss', icon: Trash2, danger: true, run: () => store.remove([a.id]) }
    ]
  return [
    // A click opens it and Download sits on the card, so neither is here.
    { label: 'Inspect asset', icon: PanelRight, run: () => (detail.value = a) },
    labelLine(() => [a.id], 'Label as'),
    // Tags are read-only in Desktop: ComfyUI is where they're edited.
    ...(inGraph ? [tagLine(() => [a])] : []),
    'sep',
    ...(a.source === 'cloud'
      ? []
      : [{ label: 'Show in Finder', icon: FolderOpen, run: () => toast(`Revealed ${a.name}`) }]),
    // Desktop has no workflow open to insert into.
    ...(inGraph ? [insertLine(a)] : []),
    // Only when the file kept its workflow: an import or a sound has none.
    ...(factsFor(a).workflow === 'available'
      ? [
          { label: 'Open as workflow in new tab', icon: Workflow, run: () => workflowOf(a) },
          { label: 'Export workflow', icon: FileOutput, run: () => exportWorkflow(a) }
        ]
      : []),
    ...(foldersOn.value ? [folderLine(() => [a.id])] : []),
    { label: 'Copy', icon: Copy, hint: '⌘C', run: () => copyAssets([a.id]) },
    // Projects are Desktop's; in ComfyUI a file takes a color label.
    ...(inGraph || !can.value.showsProjects ? [] : [lib.moveLine(() => [a.id], a.project)]),
    'sep',
    { label: 'Delete', icon: Trash2, danger: true, hint: '⌫', run: () => store.remove([a.id]) }
  ]
}

/** Insert into workflow › (Media Assets' Insert as node): a loader node
 *  for its type, on the workflow you're on. */
const LOADER: Partial<Record<MarAsset['type'], string>> = {
  image: 'Load Image',
  video: 'Load Video',
  audio: 'Load Audio',
  '3d': 'Load 3D'
}
function insertLine(a: MarAsset): MenuAction {
  const node = LOADER[a.type] ?? 'Load File'
  return {
    label: 'Insert into workflow',
    icon: Plus,
    sub: [
      {
        label: `As a new ${node} node`,
        icon: Plus,
        run: () => toast(`Added ${a.name} as a ${node} node`)
      },
      {
        label: 'Into the selected node',
        icon: ImagePlus,
        run: () => toast(`${a.name} is in the selected node`)
      }
    ]
  }
}
/** Export workflow: the run's workflow as a file, saved by the browser. */
function exportWorkflow(a: MarAsset): void {
  const f = factsFor(a)
  const json = f.json ?? JSON.stringify({ workflow: f.workflowName }, null, 2)
  saveFile(
    URL.createObjectURL(new Blob([json], { type: 'application/json' })),
    f.workflowName ?? `${a.name.replace(/\.[^.]+$/, '')}.json`
  )
}
/** Add tags ›, for one file or the selection: a check where all have it;
 *  New tag… opens the selection bar's Tag, with the file selected. */
function tagLine(list: () => MarAsset[]): MenuAction {
  return {
    label: 'Add tags',
    icon: Tag,
    sub: [
      ...TAGS.value.map((t) => ({
        label: t,
        checked: allTagged(list(), t),
        run: () => flipTag(list(), t)
      })),
      {
        label: 'New tag…',
        icon: Plus,
        run: () => {
          const ids = list().map((x) => x.id)
          if (!ids.every((id) => lib.sel.has(id))) lib.sel.all(ids)
          tagging.value = true
        }
      }
    ]
  }
}
/** Tag in the selection bar: ComfyUI panel's own picker (BulkTagMenu). */
const tagging = ref(false)
const selectedAssets = computed(() => store.items.filter((x) => lib.sel.has(x.id)))
watch(
  () => lib.sel.ids.value.size,
  (n) => n || (tagging.value = false)
)

/** Right-click on a card: its menu at the pointer, with Search actions…
 *  first; typing narrows every line, a submenu's lines included. */
const menuFor = ref<MarAsset | null>(null)
const menuQuery = ref('')
const menuFind = ref<HTMLInputElement>()
function aim(e: MouseEvent): void {
  const id = (e.target as HTMLElement).closest<HTMLElement>('[data-asset]')?.dataset.asset
  menuFor.value = shown.value.find((a) => a.id === id) ?? null
  // Off a card: the browser's own menu, not an empty one.
  if (!menuFor.value) e.stopPropagation()
}
function menuOpened(on: boolean): void {
  menuQuery.value = ''
  if (on) requestAnimationFrame(() => menuFind.value?.focus())
}
const menuShown = computed<MenuLine[]>(() => {
  const all = menuFor.value ? lines(menuFor.value) : []
  const q = menuQuery.value.trim().toLowerCase()
  if (!q) return all
  return all.flatMap((l): MenuLine[] => {
    if (l === 'sep' || 'note' in l) return []
    if (l.sub)
      return l.sub
        .filter((x) => `${l.label} ${x.label}`.toLowerCase().includes(q))
        .map((x) => ({ ...x, label: `${l.label} › ${x.label.trim()}` }))
    return l.label.toLowerCase().includes(q) ? [l] : []
  })
})
/** Typing stays in the field; ↓ goes to the first line, Enter runs it,
 *  Esc closes the menu. */
function findKey(e: KeyboardEvent): void {
  if (e.key === 'Escape') return
  e.stopPropagation()
  const first = (e.target as HTMLElement)
    .closest('[role="menu"]')
    ?.querySelector<HTMLElement>('[role="menuitem"]:not([data-disabled])')
  if (!first) return
  if (e.key === 'ArrowDown') {
    e.preventDefault()
    first.focus()
  } else if (e.key === 'Enter') {
    e.preventDefault()
    first.click()
  }
}

// The sticky toolbar takes a background only once it's stuck at the top,
// so it sits clear at the start of the page and stays readable over the
// grid when you scroll.
function markStuck(): void {
  const bar = document.querySelector<HTMLElement>(
    '.mar-page-bar:not(.is-docked):has(.mar-asset-tools)'
  )
  const scroller = bar?.closest<HTMLElement>(inGraph ? '.mg-assets-main' : '.proto-main')
  if (!bar || !scroller) return
  const stuck =
    scroller.scrollTop > 0 &&
    bar.getBoundingClientRect().top <= scroller.getBoundingClientRect().top + 1
  bar.classList.toggle('is-stuck', stuck)
}
useEventListener(window, 'scroll', markStuck, { capture: true, passive: true })
</script>

<template>
  <MarPage
    data-inspect="assets"
    :title="title"
    skeleton="grid"
    :no-results="
      browsable && shown.length === 0 && (searchOn || (appPage && kind !== 'all' && !scopeEmpty))
    "
    :embedded="!!fixedProject"
    :toolbar-to="fixedProject ? '#mar-proj-tools' : undefined"
    :state="pageState.id === 'live' ? (!browsable || base.length ? 'live' : 'empty') : undefined"
    :empty="{
      icon: ComfyAssets,
      title: fixedProject
        ? 'No assets in this project yet'
        : `Nothing made on ${current?.name ?? 'your running builds'} yet`,
      text: fixedProject
        ? 'What this project’s workflows make lands here. Run one, or upload references to work from.'
        : 'Every image, video and sound your runs make lands here, with the workflow that made it. Run a template to see your first one.',
      pics: EMPTY_PICS.assets,
      action: fixedProject ? 'Upload files' : 'Run a template',
      second: fixedProject ? undefined : 'Upload files'
    }"
    :error-title="appPage ? LOAD_FAILED : undefined"
    :error-icon="appPage ? (current?.kind === 'cloud' ? CloudOff : FolderX) : undefined"
    :error-retry-icon="!appPage"
    :toolbar-on-error="appPage"
    :error-text="
      appPage
        ? current?.kind === 'cloud'
          ? 'Check your internet connection, then try again.'
          : 'Check that the output folder is still there, then try again.'
        : fixedProject
          ? 'Cloud assets are out of reach. The ones on this computer are all here.'
          : `${current?.name ?? 'This build'} stopped answering. Start it again, or pick another build.`
    "
    @action="fixedProject ? pick() : go('explore')"
    @second="pick()"
    @clear="clear"
  >
    <template v-if="appPage" #no-results>
      <MarEmpty :icon="ComfyAssets" title="Nothing matches" :text="noMatchText" compact>
        <Button v-if="query.trim()" @click="query = ''">Clear search</Button>
        <Button v-if="kind !== 'all'" @click="kind = 'all'">Show all types</Button>
        <Button v-if="otherFiltersOn && !query.trim() && kind === 'all'" @click="clear"
          >Clear filters</Button
        >
      </MarEmpty>
    </template>
    <template v-if="crumbs" #lead>
      <nav class="mar-crumbs" aria-label="Folder path">
        <button type="button" @click="folder = crumbs.first.id">{{ crumbs.first.name }}</button>
        <ChevronRight :size="14" />
        <template v-if="crumbs.between.length">
          <Tooltip :content="crumbs.between.map((f) => f.name).join(' › ')">
            <button
              type="button"
              :aria-label="crumbs.between.map((f) => f.name).join(', ')"
              @click="folder = crumbs.between[crumbs.between.length - 1]!.id"
            >
              …
            </button>
          </Tooltip>
          <ChevronRight :size="14" />
        </template>
        <template v-if="crumbs.last">
          <button type="button" @click="folder = crumbs.last.id">{{ crumbs.last.name }}</button>
          <ChevronRight :size="14" />
        </template>
      </nav>
    </template>
    <template #actions="{ state }">
      <Button
        v-if="(state === 'live' || state === 'loading') && extras"
        variant="primary"
        :disabled="!uploadable"
        :title="uploadTitle"
        @click="pick()"
        ><Upload :size="15" />Upload</Button
      >
      <Button
        v-if="inGraph"
        variant="secondary"
        size="icon"
        title="Back to panel"
        aria-label="Back to panel"
        @click="emit('collapse')"
        ><Minimize2 :size="15"
      /></Button>
      <input
        ref="picker"
        type="file"
        multiple
        hidden
        @change="
          (upload(($event.target as HTMLInputElement).files),
          (($event.target as HTMLInputElement).value = ''))
        "
      />
    </template>

    <template #toolbar>
      <div :class="['mar-asset-tools', folderPill && 'has-folder-pill']">
        <MarBuildSelect
          v-if="sharedBuild"
          trigger="field"
          :builds="assetBuilds"
          :meta="assetMeta"
          :hint="noHint"
          :selected-id="build"
          @pick="(i) => (build = i.id)"
        />
        <AssetBuildPicker
          v-else-if="!fixedProject && !inGraph && !followsTitleBar && !treeOn"
          v-model="build"
        />
        <WorkflowWherePicker v-if="fixedProject" v-model="where" :counts="WHERE_COUNTS" />
        <!-- Folder picker › Its own pill: where you are, beside the build
             it is read from, then what narrows it. -->
        <AssetFolderPicker
          v-if="folderPill && browsable && FOLDER_PATHS.length"
          v-model="folder"
          :folders="FOLDER_PATHS"
        />
        <MarSeg
          v-if="!fixedProject && browsable && !folderPill"
          v-model="kind"
          class="mar-asset-seg"
          :options="KINDS"
          label="Type"
        />
        <div v-if="browsable" class="mar-asset-tools-end">
          <Select
            v-if="!folderPill && !fixedProject"
            v-model="kind"
            class="mar-asset-kind w-32"
            :options="
              KINDS.map((k) => ({
                value: k.value,
                label: k.value === 'all' ? 'All types' : k.label
              }))
            "
          />
          <Tooltip v-if="!fixedProject && !inGraph" content="Refresh" side="bottom">
            <button
              type="button"
              class="mar-bar-refresh"
              aria-label="Refresh"
              :disabled="refreshing"
              @click="refresh"
            >
              <RefreshCw :size="14" :class="refreshing && 'animate-spin'" />
            </button>
          </Tooltip>
          <AssetFilterMenu
            v-if="extras"
            v-model="filter"
            v-model:build="build"
            v-model:kind="kind"
            v-model:rating="minStars"
            v-model:fav="favOnly"
            :folder="treeOn ? '' : folder"
            field
            source
            range
            types-label="More types"
            :types="MORE_TYPES"
            :tags="TAGS"
            :meta="metaIn(base)"
            :folders="folderPill ? undefined : FOLDER_LIST"
            :builds="treeOn ? assetBuildRows : undefined"
            :kinds="folderPill || fixedProject ? KINDS : undefined"
            :ratings="stars ? ratingRows : undefined"
            :favorite="!stars && !inGraph"
            @update:folder="folder = $event"
          />
          <AssetSearch v-model:query="query" />
          <AssetLayoutMenu
            v-if="extras"
            v-model:view="assetView.wall"
            v-model:size="size"
            v-model:sort="sort"
            v-model:show-name="showName"
            v-model:show-details="showDetails"
            v-model:show-labels="assetView.labels"
            v-model:group="assetView.group"
            :sorts="SORTS"
            :groups="GROUPS"
            :views="['masonry', 'rows', 'grid']"
          />
          <AssetLayoutMenu
            v-else
            v-model:view="assetView.wall"
            v-model:sort="sort"
            v-model:show-name="showName"
            v-model:show-details="showDetails"
            :sorts="sortsShown"
            :views="['masonry', 'grid']"
          />
        </div>
      </div>
    </template>

    <!-- No local build running: ask, with the most recent one a click away. -->
    <MarEmpty
      v-if="unpicked"
      :icon="ComfyAssets"
      title="Pick a build to browse"
      text="Assets are read from one build at a time, through its own ComfyUI, and none is running. Pick one above, or open the one you used last."
      :action="suggested ? `Browse ${suggested.name}` : undefined"
      compact
      @action="suggested && (build = suggested.id)"
    />
    <MarEmpty
      v-else-if="cloudSignedOut"
      :icon="ComfyAssets"
      :title="CLOUD_SIGNED_OUT.title"
      :text="CLOUD_SIGNED_OUT.body"
      :action="CLOUD_SIGNED_OUT.action"
      compact
      @action="hostActions.signIn()"
    />
    <MarEmpty
      v-else-if="!browsable && current"
      :icon="ComfyAssets"
      :title="
        status === 'launching' ? `Starting ${current.name}…` : `${current.name} isn’t running`
      "
      text="Assets are read from the build itself. Start it to browse what it made, or pick another build."
      :action="status === 'launching' ? undefined : `Start ${current.name}`"
      compact
      @action="startBuild(current.id)"
    />
    <MarEmpty
      v-else-if="scopeEmpty"
      :icon="scopeEmpty.icon"
      :title="scopeEmpty.title"
      :text="scopeEmpty.text"
      compact
    />
    <!-- One wall for every layout; Group by job splits it under headers.
         A right-click on a card opens its menu at the pointer. -->
    <div v-else class="mar-asset-wall" @contextmenu.capture="aim">
      <ContextMenuRoot :modal="false" @update:open="menuOpened">
        <ContextMenuTrigger as-child>
          <div
            ref="wall"
            :class="[
              'mar-asset-sections',
              !showName && 'no-name',
              !showDetails && 'no-details',
              reload && `is-${reload}`
            ]"
            :aria-busy="reload === 'pulse' || undefined"
          >
            <section v-for="g in sections" :key="g.key" class="mar-asset-job">
              <p v-if="g.title" class="mar-asset-job-head">
                <span class="mar-asset-job-name">{{ g.title }}</span><span
                  class="mar-asset-job-n"
                  >{{ g.items.length }}</span
                >
              </p>
              <div
                :class="
                  wallShown === 'masonry'
                    ? 'mar-masonry'
                    : wallShown === 'rows'
                      ? 'mar-rows'
                      : 'mar-grid'
                "
                :style="
                  wallShown === 'grid'
                    ? {
                        gridTemplateColumns: `repeat(auto-fill, minmax(${CARD[size]! + 36}px, 1fr))`
                      }
                    : wallShown === 'rows'
                      ? { '--mar-row': `${ROW[size]}px` }
                      : undefined
                "
              >
                <div
                  v-for="(col, i) in g.cols"
                  :key="i"
                  :class="wallShown === 'masonry' ? 'mar-masonry-col' : 'mar-asset-run'"
                >
                  <MarItem
                    v-for="a in col.items"
                    :key="a.id"
                    :data-asset="a.id"
                    :style="{
                      '--i': Math.min(place.get(a.id) ?? 0, 16),
                      ...(wallShown === 'rows' ? { '--r': factsFor(a).ratio } : {})
                    }"
                    :name="a.name"
                    :thumb="picOf(a)"
                    :icon="iconOf(a)"
                    :cover="a"
                    :no-preview-on-error="can.appAssets"
                    :ratio="ratioOf(a)"
                    :meta="meta(a)"
                    :status="a.status"
                    :status-label="a.statusLabel"
                    :lines="lines(a)"
                    :selectable="extras"
                    :selected="lib.sel.has(a.id)"
                    :selecting="lib.sel.ids.value.size > 0"
                    :renaming="lib.renaming.value === a.id"
                    :class="a.status === 'running' && 'mar-asset-running'"
                    :draggable="(inGraph || treeOn) && foldersOn && !a.status"
                    @dragstart="dragCard($event, a)"
                    @dragend="dragged = []"
                    @mouseenter="hoverPlay(a, true)"
                    @mouseleave="hoverPlay(a, false)"
                    @open="open(a)"
                    @select="lib.pick(a.id, $event)"
                    @start-rename="lib.renaming.value = a.id"
                    @rename="lib.rename(a.id, $event)"
                    @cancel-rename="lib.renaming.value = ''"
                  >
                    <template v-if="!a.status" #tools>
                      <CardStarRating
                        v-if="can.explore && extras && stars"
                        :value="ratingOf(a.id)"
                        @set="setRating([a.id], $event)"
                      />
                      <button
                        v-else-if="can.explore && extras"
                        type="button"
                        class="mar-star"
                        :class="isStarred(a.id) && 'is-on'"
                        :aria-pressed="isStarred(a.id)"
                        :aria-label="isStarred(a.id) ? 'Remove from favorites' : 'Add to favorites'"
                        :title="isStarred(a.id) ? 'Remove from favorites' : 'Add to favorites'"
                        @click.stop="toggleStar(a.id)"
                        @dblclick.stop
                      >
                        <Star :size="13" :fill="isStarred(a.id) ? 'currentColor' : 'none'" />
                      </button>
                      <button
                        v-if="!extras"
                        type="button"
                        class="mar-kebab on-media"
                        :aria-label="cardTool(a).label"
                        :title="cardTool(a).label"
                        @click.stop="cardTool(a).run()"
                        @dblclick.stop
                      >
                        <component :is="cardTool(a).icon" :size="14" />
                      </button>
                      <button
                        v-else
                        type="button"
                        class="mar-kebab on-media"
                        aria-label="Download"
                        title="Download"
                        @click.stop="saveFile(picOf(a), a.name)"
                        @dblclick.stop
                      >
                        <Download :size="14" />
                      </button>
                    </template>
                    <template #overlay>
                      <video
                        v-if="playing === a.id && a.type === 'video'"
                        class="mar-asset-clip"
                        :src="clipOf(a)"
                        autoplay
                        muted
                        loop
                        playsinline
                        @timeupdate="onClipTime"
                      />
                      <span
                        v-if="playing === a.id && a.type === 'video'"
                        class="mar-asset-seek"
                        :class="seeking && 'is-seeking'"
                        role="slider"
                        :aria-label="`Seek ${a.name}`"
                        :aria-valuemin="0"
                        :aria-valuemax="Math.round(clip.of)"
                        :aria-valuenow="Math.round(clip.at)"
                        @pointerdown.stop="seekStart"
                        @pointermove="seekMove"
                        @pointerup="seeking = false"
                        @pointercancel="seeking = false"
                        @click.stop
                        @dblclick.stop
                        ><span class="mar-asset-seek-track"
                          ><i
                            :style="{
                              width: `${clip.of ? (clip.at / clip.of) * 100 : 0}%`
                            }" /></span
                      ></span>
                      <Tooltip
                        v-if="playable(a) && a.type === 'audio'"
                        :content="playing === a.id ? 'Pause' : 'Play'"
                        side="bottom"
                      >
                        <button
                          type="button"
                          class="mar-asset-play"
                          :class="playing === a.id && 'is-on'"
                          :aria-label="playing === a.id ? `Pause ${a.name}` : `Play ${a.name}`"
                          :aria-pressed="playing === a.id"
                          @click.stop="togglePlay(a)"
                        >
                          <Pause v-if="playing === a.id" :size="16" fill="currentColor" />
                          <Play v-else :size="16" fill="currentColor" />
                        </button>
                      </Tooltip>
                      <span v-if="a.status === 'running'" class="mar-asset-progress"
                        ><i style="width: 62%"
                      /></span>
                      <span v-else-if="a.type === 'video' && !a.status" class="mar-asset-len"
                        ><template v-if="playing === a.id">{{ clock(clip.at) }}</template
                        ><template v-else
                          ><Video :size="12" />{{ factsFor(a).duration }}</template
                        ></span
                      >
                      <i
                        v-if="extras && labelOf(a.id)"
                        class="mar-asset-label"
                        :style="{ background: labelColor(labelOf(a.id)) }"
                        :aria-label="`${labelName(labelOf(a.id))} label`"
                      />
                    </template>
                  </MarItem>
                </div>
              </div>
            </section>
          </div>
        </ContextMenuTrigger>
        <ContextMenuPortal :to="PORTAL_TO" defer>
          <ContextMenuContent
            :class="cn(floatingSurface, 'mar-asset-menu min-w-60')"
            @close-auto-focus.prevent
          >
            <label class="mar-asset-menu-find">
              <Search :size="14" />
              <input
                ref="menuFind"
                v-model="menuQuery"
                placeholder="Search actions…"
                aria-label="Search actions"
                @keydown="findKey"
              />
            </label>
            <template v-for="(l, i) in menuShown" :key="i">
              <ContextMenuSeparator
                v-if="l === 'sep'"
                class="mar-menu-sep -mx-1.5 my-1.5 h-px bg-border-default"
              />
              <p v-else-if="'note' in l" class="mar-menu-note">{{ l.note }}</p>
              <ContextMenuSub v-else-if="l.sub">
                <ContextMenuSubTrigger
                  :class="cn(menuItem, 'data-[state=open]:bg-secondary-background')"
                >
                  <component :is="l.icon" v-if="l.icon" :size="15" />
                  <span class="flex-1 truncate">{{ l.label }}</span>
                  <ChevronRight :size="13" class="ml-auto" />
                </ContextMenuSubTrigger>
                <ContextMenuPortal :to="PORTAL_TO" defer>
                  <ContextMenuSubContent
                    :side-offset="8"
                    :class="cn(floatingSurface, 'min-w-52 max-h-80 overflow-y-auto')"
                  >
                    <ContextMenuItem
                      v-for="(x, j) in l.sub"
                      :key="j"
                      :class="menuItem"
                      :disabled="x.disabled"
                      @select="x.run?.()"
                    >
                      <component :is="x.icon" v-if="x.icon" :size="15" />
                      <span class="flex-1 truncate">{{ x.label }}</span>
                      <template v-if="x.hint">
                        <kbd class="mar-menu-hint">{{ x.hint }}</kbd>
                        <span class="mar-asset-menu-check"
                          ><Check v-if="x.checked" :size="14"
                        /></span>
                      </template>
                      <Check v-else-if="x.checked" :size="14" />
                    </ContextMenuItem>
                  </ContextMenuSubContent>
                </ContextMenuPortal>
              </ContextMenuSub>
              <ContextMenuItem
                v-else
                :class="cn(menuItem, l.danger && 'mar-menu-danger')"
                :disabled="l.disabled"
                @select="l.run?.()"
              >
                <component :is="l.icon" v-if="l.icon" :size="15" />
                <span class="flex-1 truncate">{{ l.label }}</span>
                <Check v-if="l.checked" :size="14" />
                <kbd v-else-if="l.hint" class="mar-menu-hint">{{ l.hint }}</kbd>
              </ContextMenuItem>
            </template>
            <p v-if="!menuShown.length" class="mar-menu-note">No actions match</p>
          </ContextMenuContent>
        </ContextMenuPortal>
      </ContextMenuRoot>
    </div>

    <MarSelectBar
      :n="lib.sel.ids.value.size"
      noun="asset"
      :actions="[
        {
          label: 'Download',
          icon: Download,
          run: () => (
            store.items.filter((x) => lib.sel.has(x.id)).forEach((x) => saveFile(picOf(x), x.name)),
            lib.sel.clear()
          )
        },
        ...(inGraph ? [{ label: 'Tag', icon: Tag, run: () => (tagging = !tagging) }] : []),
        labelLine(() => lib.selected.value),
        ...(foldersOn ? [folderLine(() => lib.selected.value)] : []),
        ...(inGraph || !can.showsProjects ? [] : [lib.moveLine(() => lib.selected.value)]),
        { label: 'Delete', icon: Trash2, danger: true, run: lib.removeSelected }
      ]"
      @clear="lib.sel.clear()"
      @all="lib.sel.all(lib.order.value)"
    >
      <BulkTagMenu
        v-if="tagging"
        class="mar-asset-tagmenu"
        :selected="selectedAssets"
        :pool="base"
        @close="tagging = false"
      />
    </MarSelectBar>
    <AssetDetail
      v-if="detail"
      :asset="detail"
      :list="finished"
      :build="fixedProject ? fixedProject : inGraph ? 'ComfyUI' : buildName(detail)"
      :editable="inGraph"
      :on-workflow="inGraph ? undefined : openWorkflow"
      @go="detail = $event"
      @close="detail = null"
    />
  </MarPage>
  <Teleport v-if="treeOn" defer to="#mar-assets-side">
    <aside class="mar-ftree-panel" aria-label="Asset folders">
      <AssetFolderTree
        v-model:folder="folder"
        v-model:source="treeSource"
        v-model:fav-only="favOnly"
        :items="done"
        :favorites="can.explore"
        :dropping="dragged.length > 0"
        @drop="dropCards"
      />
    </aside>
  </Teleport>
  <!-- ComfyUI's tab: the sidebar, in the tab's own left column. -->
  <Teleport v-if="inGraph" defer to="#mg-assets-nav">
    <nav class="mar-anav" aria-label="Assets">
      <button
        v-for="s in SOURCES"
        :key="s.value"
        type="button"
        class="mar-anav-row"
        :class="sourceOn(s.value) && 'is-on'"
        :aria-pressed="sourceOn(s.value)"
        @click="pickSource(s.value)"
      >
        <component :is="s.icon" :size="15" /><span class="mar-anav-name">{{ s.label }}</span
        ><span class="mar-anav-n">{{ s.count }}</span>
      </button>
      <button
        v-if="can.explore"
        type="button"
        class="mar-anav-row"
        :class="favOnly && 'is-on'"
        :aria-pressed="favOnly"
        @click="favOnly = !favOnly"
      >
        <Star :size="15" /><span class="mar-anav-name">Favorites</span
        ><span class="mar-anav-n">{{ FAV_COUNT }}</span>
      </button>
      <div v-if="foldersOn" class="mar-anav-head">
        <p class="mar-anav-label">Folders</p>
        <span class="mar-anav-head-tools">
          <Tooltip content="New folder" side="bottom">
            <button
              type="button"
              class="mar-anav-add"
              aria-label="New folder"
              @click="startNaming({ name: 'New folder' })"
            >
              <Plus :size="14" />
            </button>
          </Tooltip>
        </span>
      </div>
      <template v-for="f in foldersOn ? FOLDER_ROWS : []" :key="f.id">
        <div
          v-if="naming?.id === f.id"
          class="mar-anav-naming"
          :style="{ paddingLeft: `${20 + f.indent}px` }"
        >
          <Folder :size="15" /><input
            v-model="naming.name"
            v-focus
            aria-label="Folder name"
            @keydown.enter="endNaming(true)"
            @keydown.esc="endNaming(false)"
            @blur="endNaming(true)"
          />
        </div>
        <div
          v-else
          class="mar-anav-folder"
          :class="[folder === f.id && 'is-on', dropOn === f.id && 'is-drop']"
          @dragover.prevent="dragged.length && (dropOn = f.id)"
          @dragleave="dropOn === f.id && (dropOn = '')"
          @drop.prevent="dropCards(f.id)"
          @contextmenu.prevent="folderMenu = f.id"
        >
          <button
            type="button"
            class="mar-anav-row is-sub is-tree"
            :class="folder === f.id && 'is-on'"
            :style="{ paddingLeft: `${4 + f.indent}px` }"
            :aria-pressed="folder === f.id"
            @click="folder = folder === f.id ? '' : f.id"
            @dblclick="startNaming({ id: f.id, name: f.name })"
          >
            <i class="mar-anav-chev-room" /><Folder :size="15" /><span
              class="mar-anav-name"
              :title="f.name"
              >{{ f.name }}</span
            ><span class="mar-anav-n">{{ f.count }}</span>
          </button>
          <button
            v-if="f.kids"
            type="button"
            class="mar-anav-chev"
            :class="unfolded.has(f.id) && 'is-open'"
            :style="{ left: `${4 + f.indent}px` }"
            :aria-label="`${unfolded.has(f.id) ? 'Collapse' : 'Expand'} ${f.name}`"
            :aria-expanded="unfolded.has(f.id)"
            @click="unfold(f.id)"
          >
            <ChevronRight :size="13" />
          </button>
          <span class="mar-anav-folder-tools">
            <MarItemMenu
              :open="folderMenu === f.id"
              :lines="folderLines(f.id)"
              label="Folder actions"
              @update:open="folderMenu = $event ? f.id : ''"
            />
          </span>
        </div>
        <div
          v-if="naming && !naming.id && naming.parent === f.id"
          class="mar-anav-naming"
          :style="{ paddingLeft: `${32 + Math.min(f.depth + 1, 4) * 12}px` }"
        >
          <Folder :size="15" /><input
            v-model="naming.name"
            v-focus
            aria-label="Folder name"
            @keydown.enter="endNaming(true)"
            @keydown.esc="endNaming(false)"
            @blur="endNaming(true)"
          />
        </div>
      </template>
      <div v-if="foldersOn && naming && !naming.id && !naming.parent" class="mar-anav-naming">
        <Folder :size="15" /><input
          v-model="naming.name"
          v-focus
          aria-label="Folder name"
          @keydown.enter="endNaming(true)"
          @keydown.esc="endNaming(false)"
          @blur="endNaming(true)"
        />
      </div>
      <template v-if="inGraph">
        <div class="mar-anav-head">
          <p class="mar-anav-label">Tags</p>
          <span class="mar-anav-head-tools">
            <Tooltip content="Tag options" side="bottom" wrap>
              <MarItemMenu v-model:open="tagMenu" :lines="TAG_SORT_LINES" label="Tag options">
                <template #trigger>
                  <button type="button" class="mar-anav-add" aria-label="Tag options">
                    <MoreHorizontal :size="14" />
                  </button>
                </template>
              </MarItemMenu>
            </Tooltip>
          </span>
        </div>
        <template v-for="t in TAG_ROWS" :key="t.tag">
          <div v-if="tagNaming?.from === t.tag" class="mar-anav-naming">
            <Tag :size="15" /><input
              v-model="tagNaming.name"
              v-focus
              aria-label="Tag name"
              @keydown.enter="endTagNaming(true)"
              @keydown.esc="endTagNaming(false)"
              @blur="endTagNaming(true)"
            />
          </div>
          <div v-else class="mar-anav-folder" @contextmenu.prevent="tagRowMenu = t.tag">
            <button
              type="button"
              class="mar-anav-row is-sub"
              :class="filter.tags.includes(t.tag) && 'is-on'"
              :aria-pressed="filter.tags.includes(t.tag)"
              @click="toggleTag(t.tag)"
            >
              <span class="mar-anav-name">{{ t.tag }}</span><span class="mar-anav-n">{{
                t.count
              }}</span>
            </button>
            <span class="mar-anav-folder-tools">
              <MarItemMenu
                :open="tagRowMenu === t.tag"
                :lines="tagLines(t.tag)"
                label="Tag actions"
                @update:open="tagRowMenu = $event ? t.tag : ''"
              />
            </span>
          </div>
        </template>
        <div v-if="tagAdding !== null" class="mar-anav-naming">
          <Tag :size="15" /><input
            v-model="tagAdding"
            v-focus
            aria-label="New tag name"
            @keydown.enter="endTagAdd(true)"
            @keydown.esc="endTagAdd(false)"
            @blur="endTagAdd(true)"
          />
        </div>
      </template>
      <div class="mar-anav-head">
        <p class="mar-anav-label">Labels</p>
        <span class="mar-anav-head-tools">
          <Tooltip content="Add label" side="bottom">
            <button
              type="button"
              class="mar-anav-add"
              aria-label="Add label"
              @click="labelNaming = 'New label'"
            >
              <Plus :size="14" />
            </button>
          </Tooltip>
        </span>
      </div>
      <button
        v-for="l in LABEL_ROWS"
        :key="l.value"
        type="button"
        class="mar-anav-row is-sub"
        :class="[
          label === l.value && 'is-on',
          labelOver === l.value && labelDrag !== l.value && 'is-drop'
        ]"
        :aria-pressed="label === l.value"
        draggable="true"
        @click="label = label === l.value ? '' : l.value"
        @dragstart="labelDrag = l.value"
        @dragover.prevent="labelDrag && (labelOver = l.value)"
        @dragleave="labelOver === l.value && (labelOver = '')"
        @drop.prevent="dropLabel(l.value)"
        @dragend="((labelDrag = ''), (labelOver = ''))"
      >
        <i class="mar-anav-dot" :style="{ background: l.color }" /><span class="mar-anav-name">{{
          l.label
        }}</span
        ><span class="mar-anav-n">{{ l.count }}</span>
      </button>
      <div v-if="labelNaming !== null" class="mar-anav-naming">
        <Palette :size="15" /><input
          v-model="labelNaming"
          v-focus
          aria-label="Label name"
          @keydown.enter="endLabel(true)"
          @keydown.esc="endLabel(false)"
          @blur="endLabel(true)"
        />
      </div>
    </nav>
  </Teleport>
</template>

<style>
/* The toolbar stays in reach while the wall scrolls. Docked in another
   page's bar (a project) it is just tools in that bar's row. */
.mar-page-bar:not(.is-docked):has(.mar-asset-tools) {
  position: sticky;
  /* The scroller's own top padding (pt-11), so nothing peeks above. */
  top: -44px;
  z-index: 5;
  /* Edge to edge: out over the page's own side padding (px-11). */
  margin-inline: calc(-1 * var(--mar-page-x, 44px));
  padding: 12px var(--mar-page-x, 44px);
  /* Its padding pulled back on both sides, so the tools sit where Apps'
     do and the wall starts where it did (MarPage's 20px gap, less 12). */
  margin-top: -12px;
  margin-bottom: 8px;
  transition: background-color 160ms ease;
}
/* Stuck: the page's own background, solid, with room under the tools,
   so the cards pass behind a clean edge instead of a blur. */
.mar-page-bar.is-stuck:not(.is-docked):has(.mar-asset-tools) {
  background-color: var(--color-content-background);
}
.mar-asset-tools {
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: center;
  gap: 8px;
  container-type: inline-size;
}
.mar-page-bar.is-docked .mar-asset-tools {
  container-type: normal;
}
/* Folder picker › Its own pill: a hairline between where you are and
   what narrows it. */
.mar-asset-tools-div {
  width: 1px;
  height: 20px;
  flex: none;
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
}
.mar-asset-tools-end {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
:root .proto-ui.proto-ui.proto-ui .mar-asset-kind {
  display: none;
}
/* Narrower windows: the toolbar sheds words, never controls. */
/* Folder picker › Its own pill: the build and the folder give a little
   of their width before any name is cut. */
@container (max-width: 1000px) {
  .mar-asset-tools.has-folder-pill .mar-asset-folder {
    max-width: 180px;
  }
  .has-folder-pill > :first-child {
    max-width: 160px;
  }
}
@container (max-width: 820px) {
  .mar-asset-tools.has-folder-pill .mar-asset-folder {
    max-width: 130px;
  }
  .has-folder-pill > :first-child {
    max-width: 120px;
  }
}
@container (max-width: 1000px) {
  :root .proto-ui.proto-ui.proto-ui .mar-asset-tools .mar-pfind {
    width: 150px;
    flex: 0 1 150px;
    min-width: 96px;
  }
}
@container (max-width: 860px) {
  :root .proto-ui.proto-ui.proto-ui .mar-asset-tools .aff-label,
  :root .proto-ui.proto-ui.proto-ui .mar-asset-tools .aff-chev {
    display: none;
  }
}
@container (max-width: 720px) {
  :root .proto-ui.proto-ui.proto-ui .mar-asset-seg {
    display: none;
  }
  :root .proto-ui.proto-ui.proto-ui .mar-asset-kind {
    display: flex;
  }
}
/* Layout › Show: a card without its name or its details. */
.mar-asset-sections.no-name .mar-item-name,
.mar-asset-sections.no-details .mar-item-meta {
  display: none;
}
.mar-asset-sections.no-name.no-details .mar-item-text {
  display: none;
}
/* Group by job: each run's things under a small header. */
.mar-asset-sections {
  display: flex;
  flex-direction: column;
  gap: 28px;
}
.mar-asset-job-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  margin: 0 0 12px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.mar-asset-job-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-asset-job-n {
  font-variant-numeric: tabular-nums;
}
/* The grid: one run of cards, straight into its columns. */
.mar-asset-run {
  display: contents;
}
/* Masonry rows: every card in a row one height, as wide as its shape
   allows; the last row keeps that height instead of stretching. */
.mar-rows {
  display: flex;
  flex-wrap: wrap;
  gap: 14px;
}
.mar-rows::after {
  content: '';
  flex: 999 1 0;
}
.mar-rows .mar-asset-run {
  display: contents;
}
.mar-rows .mar-item {
  min-width: 0;
  flex: var(--r) 1 calc(var(--r) * var(--mar-row, 200px));
}
.mar-rows .mar-item-media img {
  position: absolute;
  inset: 0;
}
/* Layout › Labels off: no color dot on the cards. */
:root[data-mar-asset-labels='off'] .mar-asset-label {
  display: none;
}
/* A starred card keeps its star; the rest show it on hover. The global
   star (FavoriteStar.vue) waits for a .group hover asset cards don't have. */
:root .proto-ui.proto-ui.proto-ui .mar-item:is(:hover, :focus-within, .is-menu) .mar-star {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .mar-item-tools .mar-star.is-on {
  opacity: 1;
  color: oklch(0.85 0.15 85);
}
/* Right-click menu: Search actions… first, a field in the menu. */
.mar-asset-menu-find {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  padding: 0 10px;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-asset-menu-find input {
  min-width: 0;
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  outline: none;
}
/* Tag (the selection bar): the panel's picker over the bar, on the
   bar's own solid surface. */
.mar-selbar .mar-asset-tagmenu {
  --rp-surface: var(--color-card-background);
  --rp-ring: transparent;
  --rp-line: transparent;
  --rp-hover: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  --rp-shadow: 0 1px 2px rgb(0 0 0 / 0.12), 0 16px 40px -12px rgb(0 0 0 / 0.45);
  --rp-text: var(--color-base-foreground);
  --rp-meta: var(--color-muted-foreground);
  backdrop-filter: none;
}
/* Past the page's field rule (a label holding an input grows to 220px):
   here it's the picker's search line. */
:root .proto-ui.proto-ui.proto-ui .mar-selbar .mar-asset-tagmenu .ap-tagmenu-search {
  min-width: 0;
  flex: none;
}
.mar-masonry {
  display: flex;
  align-items: flex-start;
  gap: 14px;
}
/* The shape is the asset's, not the picture file's: fill it. */
.mar-masonry .mar-item-media img {
  position: absolute;
  inset: 0;
}
.mar-masonry-col {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 14px;
}
/* A color label (ComfyUI's tab): a dot in the picture's corner. */
.mar-asset-label {
  position: absolute;
  right: 8px;
  bottom: 8px;
  width: 10px;
  height: 10px;
  border-radius: 999px;
  box-shadow: 0 0 0 2px rgb(0 0 0 / 0.35);
}
/* ComfyUI's Assets tab: its sidebar and the count by the title. */
.mar-anav {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 16px 10px;
}
.mar-anav-label {
  padding: 18px 10px 6px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-row {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 10px;
  padding: 0 10px;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  font-weight: 400;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-row:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-row.is-on {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-row.is-sub {
  height: 30px;
}
.mar-anav-name {
  min-width: 0;
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-anav-n {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.mar-anav-dot {
  width: 9px;
  height: 9px;
  flex: none;
  border-radius: 999px;
}
/* FOLDERS, TAGS and LABELS: one head each, the label's spacing on the
   head itself so its tools center on the label's line; the last icon's
   glyph ends where the counts below do (row padding 10, less the
   button's 5 around its 14px icon). A folder row shows + and ⋯ on hover. */
.mar-anav-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  padding: 18px 5px 6px 0;
}
.mar-anav .mar-anav-head .mar-anav-label {
  padding-block: 0;
}
.mar-anav-head-tools {
  display: flex;
  align-items: center;
  gap: 2px;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-add {
  display: inline-flex;
  width: 24px;
  height: 24px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: var(--radius-control);
  background: transparent;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-add:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-base-foreground);
}
/* The folder tree: a chevron's room on every row, the chevron itself a
   button of its own over it (the row picks the folder). */
.mar-anav-chev-room {
  width: 14px;
  flex: none;
  margin-right: -4px;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-row.is-tree {
  gap: 8px;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-chev {
  position: absolute;
  top: 8px;
  display: flex;
  width: 14px;
  height: 14px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 4px;
  background: transparent;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-chev:hover {
  color: var(--color-base-foreground);
}
.mar-anav-chev svg {
  transition: rotate 150ms ease-out;
}
.mar-anav-chev.is-open svg {
  rotate: 90deg;
}
@media (prefers-reduced-motion: reduce) {
  .mar-anav-chev svg {
    transition: none;
  }
}
/* The path above a nested folder, before its title: quieter, each step
   goes there. */
.mar-crumbs {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-crumbs button {
  max-width: 160px;
  overflow: hidden;
  padding: 2px 6px;
  border-radius: 6px;
  background: transparent;
  color: inherit;
  font-size: var(--text-base);
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mar-crumbs button:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-base-foreground);
}
.mar-anav-folder {
  position: relative;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-control);
}
.mar-anav-folder-tools {
  position: absolute;
  top: 50%;
  right: 4px;
  display: flex;
  gap: 2px;
  opacity: 0;
  translate: 0 -50%;
  transition: opacity 120ms ease;
}
.mar-anav-folder:is(:hover, :focus-within) .mar-anav-folder-tools,
.mar-anav-folder-tools:has([data-state='open']) {
  opacity: 1;
}
/* The count makes room for the ⋯, also while its menu is open. */
.mar-anav-folder:is(:hover, :focus-within, :has([data-state='open'])) .mar-anav-n {
  visibility: hidden;
}
:root .proto-ui.proto-ui.proto-ui .mar-anav-folder-tools .mar-kebab {
  width: 24px;
  height: 24px;
}
/* A card dragged over a folder: it lights up to take it. */
:root .proto-ui.proto-ui.proto-ui .mar-anav-folder.is-drop .mar-anav-row {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
  color: var(--color-base-foreground);
}
.mar-anav-naming {
  display: flex;
  height: 30px;
  align-items: center;
  gap: 10px;
  padding: 0 6px 0 10px;
  color: var(--color-muted-foreground);
}
.mar-anav-naming input {
  min-width: 0;
  flex: 1;
  height: 26px;
  padding: 0 8px;
  border: 0;
  border-radius: var(--radius-control);
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  outline: none;
}
.mar-anav-naming input:focus {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
/* Assets' type tabs carry their counts (the title doesn't): the one
   place tab counts stay on (shell/marShell.css turns them off). */
:root[data-mar-ui='on'] .proto-ui.proto-ui.proto-ui .mar-asset-seg .mar-pseg-count {
  display: inline;
}
/* The same pill as an example tile's (ExampleTile.vue), at the bottom
   since the hover check takes the top left corner. */
.mar-asset-len {
  pointer-events: none;
  position: absolute;
  bottom: 8px;
  left: 8px;
  display: inline-flex;
  height: 22px;
  align-items: center;
  gap: 5px;
  padding: 0 8px 0 7px;
  border-radius: 999px;
  background: rgb(14 14 16 / 0.28);
  backdrop-filter: blur(14px) saturate(1.5);
  color: #fff;
  font-size: var(--text-xs);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.mar-asset-running img {
  filter: blur(14px) saturate(0.8);
  transform: scale(1.1);
}
/* Along the bottom edge, as a video player has it. Its hit area is
   taller than the line, so it's easy to catch; on hover the line
   thickens to say it can be dragged. */
.mar-asset-seek {
  position: absolute;
  z-index: 2;
  bottom: 0;
  right: 0;
  left: 0;
  height: 14px;
  cursor: pointer;
  touch-action: none;
}
.mar-asset-seek-track {
  position: absolute;
  bottom: 0;
  right: 0;
  left: 0;
  height: 3px;
  background: rgb(255 255 255 / 0.18);
  transition: height 120ms ease-out;
}
.mar-asset-seek:hover .mar-asset-seek-track,
.mar-asset-seek.is-seeking .mar-asset-seek-track {
  height: 5px;
}
.mar-asset-seek i {
  display: block;
  height: 100%;
  background: #fff;
  transition: width 250ms linear;
}
.mar-asset-seek.is-seeking i {
  transition: none;
}
/* A run in flight: the progress is the cover's bottom edge, clipped by
   the picture's own corners, so it reads as the picture filling in. */
.mar-asset-progress {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 3px;
  overflow: hidden;
  background: rgb(255 255 255 / 0.18);
}
.mar-asset-progress i {
  display: block;
  height: 100%;
  background: rgb(255 255 255 / 0.9);
  transition: width 400ms cubic-bezier(0.16, 1, 0.3, 1);
}
/* Label as › No label: an empty ring where the color would be. */
.mar-anav-dot.is-none {
  background: transparent;
  box-shadow: inset 0 0 0 1.5px currentColor;
  opacity: 0.6;
}
/* A submenu line with a key: the key, then the check's own place, so
   the keys line up whether a line is checked or not. */
.mar-asset-menu-check {
  display: inline-flex;
  width: 14px;
  justify-content: center;
}
/* A label row dragged onto another (Custom order). */
:root .proto-ui.proto-ui.proto-ui .mar-anav-row.is-drop {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
  color: var(--color-base-foreground);
}
/* Play on a card: the clip over the cover, under the card's corners. */
.mar-asset-sections .mar-item-tools {
  z-index: 1;
}
.mar-asset-clip {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .mar-asset-play {
  position: absolute;
  top: 50%;
  left: 50%;
  z-index: 1;
  display: inline-flex;
  width: 40px;
  height: 40px;
  align-items: center;
  justify-content: center;
  padding: 0;
  border-radius: 999px;
  background: var(--color-media-overlay);
  backdrop-filter: blur(12px);
  color: #fff;
  opacity: 0;
  translate: -50% -50%;
  transition:
    opacity 140ms ease,
    scale 140ms ease;
}
/* Refresh: the cards keep their shapes and pulse softly, then come back
   one after another. */
.mar-asset-sections.is-pulse .mar-item {
  pointer-events: none;
}
.mar-asset-sections.is-pulse :is(.mar-item-media > *, .mar-item-check) {
  visibility: hidden;
}
.mar-asset-sections.is-pulse .mar-item-media {
  animation: mar-asset-pulse 1.1s ease-in-out infinite;
}
.mar-asset-sections.is-pulse .mar-item-text {
  opacity: 0.3;
}
.mar-asset-sections.is-back .mar-item {
  animation: mar-asset-in 320ms cubic-bezier(0.16, 1, 0.3, 1) both;
  animation-delay: calc(var(--i, 0) * 22ms);
}
@keyframes mar-asset-pulse {
  50% {
    background-color: color-mix(in oklch, var(--color-base-foreground) 11%, transparent);
  }
}
@keyframes mar-asset-in {
  from {
    opacity: 0;
    translate: 0 6px;
  }
}
@media (prefers-reduced-motion: reduce) {
  .mar-asset-sections.is-pulse .mar-item-media,
  .mar-asset-sections.is-back .mar-item {
    animation: none;
  }
}
/* Shown on hover; while playing, Pause stays. */
:root .proto-ui.proto-ui.proto-ui .mar-item:is(:hover, :focus-within) .mar-asset-play,
:root .proto-ui.proto-ui.proto-ui .mar-asset-play.is-on {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .mar-asset-play:hover {
  scale: 1.06;
}
:root .proto-ui.proto-ui.proto-ui .mar-asset-play:active {
  scale: 0.96;
}
/* Playing: Pause waits in a corner of the picture, out of the clip. */
:root .proto-ui.proto-ui.proto-ui .mar-asset-play.is-on {
  top: auto;
  right: auto;
  bottom: 8px;
  left: 8px;
  width: 28px;
  height: 28px;
  translate: none;
}
.mar-asset-play.is-on ~ .mar-asset-len {
  display: none;
}
</style>
