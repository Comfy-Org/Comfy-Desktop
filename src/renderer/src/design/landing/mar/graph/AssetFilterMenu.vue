<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  Box,
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderInput,
  Image,
  Layers,
  ListFilter,
  Palette,
  Puzzle,
  Search,
  Star,
  Tag,
  Workflow,
  X
} from 'lucide-vue-next'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuContent,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger
} from 'reka-ui'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import { floatingSurface, menuItem } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'
import RangeCalendar from './RangeCalendar.vue'
import RatingFilterRow from './RatingFilterRow.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import type { AssetBuildRow } from '../assets/assetBuilds'
import { LABELS } from '../assets/assetLabels'
import { activeFilters, noFilter, type AssetFilter, type AssetType } from '../assets/assetFilters'

/**
 * Media Assets' filter menu, as ComfyUI ships it (MediaAssetFilterMenu,
 * ComfyUI_frontend#14196): a "Filter by…" field, then Attribute with Media
 * type and Date nested, Date as presets. Tags join them (Better Asset
 * Management Phase 1). A solid menu, the design system's, so it never
 * blends into the panel behind it. No pills: the trigger says a filter is
 * on, and Clear filters closes the menu.
 *
 * Desktop's Filters uses the same menu behind a labelled field with a
 * count, adds Source (no tabs split it there) and a custom date range,
 * and names its types "More types" since Type sits in the toolbar. There
 * it wears the design system's menu, like Sort and Type beside it.
 */
type RatingRow = { value: string; label: string; stars?: number; count?: number }
const {
  types,
  tags,
  field = false,
  source = false,
  range = false,
  typesLabel = 'Media type',
  folders,
  kinds,
  ratings,
  favorite = false,
  meta,
  builds
} = defineProps<{
  types: readonly { value: AssetType; label: string }[]
  tags: string[]
  /** Desktop's labelled trigger instead of the panel's icon. */
  field?: boolean
  source?: boolean
  range?: boolean
  typesLabel?: string
  /** What the runs recorded, for the Metadata group; none hides it. */
  meta?: { models: string[]; loras: string[]; workflows: string[] }
  /** Desktop: the build's folders, in tree order (ComfyUI's tab keeps
   *  them in its sidebar). One folder at a time, its subfolders in it. */
  folders?: { id: string; name: string; depth: number }[]
  /** Folder picker › Its own pill: the asset type moves in here, where
   *  the rest of what narrows the wall already lives. None of them
   *  keeps it in the toolbar's own tabs. */
  kinds?: readonly { value: string; label: string }[]
  /** Rating › Five stars: how many stars a file has to hold. Empty
   *  keeps every file, rated or not. */
  ratings?: readonly RatingRow[]
  /** Desktop: Favorites, which ComfyUI's tab keeps in its sidebar. */
  favorite?: boolean
  builds?: AssetBuildRow[]
}>()
const f = defineModel<AssetFilter>({ required: true })
// Desktop's page clears every filter with ⌘⌫ (MarAssetsPage); the menu says so.
const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
const folder = defineModel<string>('folder', { default: '' })
const build = defineModel<string>('build', { default: 'all' })
const kind = defineModel<string>('kind', { default: 'all' })
const rating = defineModel<string>('rating', { default: '' })
const favOnly = defineModel<boolean>('fav', { default: false })
const buildOn = computed(() => !!builds?.length && build.value !== 'all')
// The folder counts as a filter only while it is picked in here: with
// its own pill it reads as where you are, not as something switched on.
const count = computed(
  () =>
    activeFilters(f.value) +
    (folders?.length && folder.value ? 1 : 0) +
    (kinds?.length && kind.value !== 'all' ? 1 : 0) +
    (ratings?.length && rating.value ? 1 : 0) +
    (favorite && favOnly.value ? 1 : 0) +
    (buildOn.value ? 1 : 0)
)
const BUILD_ALL: AssetBuildRow = {
  id: 'all',
  name: 'All builds',
  cloud: false,
  status: '',
  sub: ''
}
const buildRows = computed(() => (builds?.length ? [BUILD_ALL, ...builds] : []))
function clearAll(): void {
  f.value = noFilter()
  if (builds?.length) build.value = 'all'
}
const pickFolder = (id: string): void => {
  folder.value = folder.value === id ? '' : id
}
const surface = computed(() => (field ? cn(floatingSurface, 'afm is-ds min-w-48') : 'proto-ui afm'))
const item = computed(() => (field ? cn(menuItem, 'afm-item') : 'afm-item'))

const DATES = [
  { value: 'today', label: 'Today', days: 0 },
  { value: 'week', label: 'Past week', days: 7 },
  { value: 'month', label: 'Past month', days: 30 },
  { value: 'year', label: 'This year', days: 365 }
] as const
const ago = (days: number): string =>
  new Date(Date.now() - days * 86400000).toISOString().slice(0, 10)
const date = computed(() =>
  f.value.to
    ? 'custom'
    : (DATES.find((d) => f.value.from === ago(d.days))?.value ?? (f.value.from ? 'custom' : ''))
)
const SOURCES = [
  { value: 'generated', label: 'Generated' },
  { value: 'imported', label: 'Imported' }
] as const
function setSource(v: AssetFilter['source']): void {
  f.value = { ...f.value, source: f.value.source === v ? 'all' : v }
}
function setDate(v: string): void {
  const d = DATES.find((x) => x.value === v)
  custom.value = false
  f.value = { ...f.value, from: d && date.value !== v ? ago(d.days) : '', to: '' }
}
// Custom range stays folded until picked; picked again, it clears.
const custom = ref(false)
const showRange = computed(() => custom.value || date.value === 'custom')
function toggleRange(): void {
  if (showRange.value) {
    custom.value = false
    if (date.value === 'custom') f.value = { ...f.value, from: '', to: '' }
  } else custom.value = true
}
const toggle = <T,>(list: T[], v: T): T[] =>
  list.includes(v) ? list.filter((x) => x !== v) : [...list, v]

// Alex's metadata filters: what made the file, as read from its run.
const META = [
  { key: 'models', label: 'Model', icon: Box },
  { key: 'loras', label: 'LoRA', icon: Puzzle },
  { key: 'workflows', label: 'Workflow name', icon: Workflow }
] as const
type MetaKey = (typeof META)[number]['key']
const metaGroups = computed(() => META.filter((m) => meta?.[m.key].length))
const metaOptions = (k: MetaKey): string[] => meta?.[k] ?? []
const short = (v: string): string => v.replace(/\.(safetensors|ckpt|pt|json)$/, '')
function toggleMeta(k: MetaKey, v: string): void {
  f.value = { ...f.value, [k]: toggle(f.value[k], v) }
}

// One submenu at a time: a quick sweep down the list could leave the
// ones it crossed open, stacked beside each other.
const sub = ref('')
const only = (key: string, open: boolean): void => {
  if (open) sub.value = key
  else if (sub.value === key) sub.value = ''
}

const q = ref('')
const match = (s: string): boolean => s.toLowerCase().includes(q.value.trim().toLowerCase())
const found = computed(() => ({
  sources: source ? SOURCES.filter((x) => match(x.label)) : [],
  builds: buildRows.value.filter((x) => match(x.name)),
  types: types.filter((t) => match(t.label)),
  dates: DATES.filter((d) => match(d.label)),
  tags: tags.filter(match),
  folders: (folders ?? []).filter((x) => match(x.name)),
  kinds: (kinds ?? []).filter((x) => match(x.label)),
  ratings: (ratings ?? []).filter((x) => match('Rating') || match(x.label)),
  favorite: favorite && match('Favorites'),
  labels: LABELS.filter((l) => match(l.label)),
  meta: META.map((m) => ({ ...m, values: metaOptions(m.key).filter(match) })).filter(
    (m) => m.values.length
  )
}))
const searching = computed(() => !!q.value.trim())
</script>

<template>
  <DropdownMenuRoot
    :modal="false"
    @update:open="(o) => !o && ((q = ''), (custom = false), (sub = ''))"
  >
    <DropdownMenuTrigger as-child>
      <button
        v-if="field"
        type="button"
        :class="
          cn(
            fieldVariants({}),
            'w-auto cursor-pointer gap-2 pr-2 outline-none focus-visible:border-border-focus data-[state=open]:border-border-strong'
          )
        "
        aria-label="Filters"
      >
        <ListFilter :size="14" class="shrink-0 text-subtle-foreground" />
        <span class="aff-label">Filters</span>
        <span v-if="count" class="aff-badge">{{ count }}</span>
        <ChevronDown :size="13" class="aff-chev ml-1 shrink-0 text-subtle-foreground" />
      </button>
      <button
        v-else
        type="button"
        class="rp-icon is-field"
        title="Filter by"
        aria-label="Filter by"
      >
        <ListFilter :size="15" /><i v-if="count" class="rp-dot" />
      </button>
    </DropdownMenuTrigger>
    <DropdownMenuPortal :to="PORTAL_TO">
      <DropdownMenuContent :align="field ? 'start' : 'end'" :side-offset="6" :class="surface">
        <label class="afm-search">
          <Search :size="14" />
          <input v-model="q" placeholder="Filter by..." aria-label="Filter by" @keydown.stop />
        </label>
        <DropdownMenuSeparator class="afm-sep" />

        <template v-if="searching">
          <template v-if="found.kinds.length">
            <DropdownMenuLabel class="afm-label">Type</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="kind">
              <DropdownMenuRadioItem
                v-for="x in found.kinds"
                :key="x.value"
                :class="item"
                :value="x.value"
                @select.prevent="kind = x.value"
              >
                <span class="afm-grow">{{ x.label }}</span>
                <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.favorite">
            <DropdownMenuLabel class="afm-label">Attribute</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              :class="item"
              :model-value="favOnly"
              @select.prevent="favOnly = !favOnly"
            >
              <Star :size="16" class="afm-icon" /><span class="afm-grow">Favorites</span>
              <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
          </template>
          <template v-if="found.ratings.length">
            <DropdownMenuLabel class="afm-label">Rating</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="rating">
              <DropdownMenuRadioItem
                v-for="x in found.ratings"
                :key="x.value"
                :class="item"
                :value="x.value"
                @select.prevent="rating = x.value"
              >
                <RatingFilterRow :label="x.label" :stars="x.stars" :count="x.count" />
                <span class="afm-check"
                  ><DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator
                ></span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.sources.length">
            <DropdownMenuLabel class="afm-label">Source</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="f.source">
              <DropdownMenuRadioItem
                v-for="x in found.sources"
                :key="x.value"
                :class="item"
                :value="x.value"
                @select.prevent="setSource(x.value)"
              >
                <span class="afm-grow">{{ x.label }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.builds.length">
            <DropdownMenuLabel class="afm-label">Build</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="build">
              <DropdownMenuRadioItem
                v-for="x in found.builds"
                :key="x.id"
                :class="item"
                :value="x.id"
                @select.prevent="build = x.id"
              >
                <Layers v-if="x.id === 'all'" :size="16" class="afm-icon" /><LocationIcon
                  v-else
                  :kind="x.cloud ? 'cloud' : 'local'"
                  :size="16"
                  class="afm-icon"
                /><span class="afm-grow truncate" :title="x.name">{{ x.name }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.types.length">
            <DropdownMenuLabel class="afm-label">{{ typesLabel }}</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              v-for="t in found.types"
              :key="t.value"
              :class="item"
              :model-value="f.types.includes(t.value)"
              @select.prevent="f = { ...f, types: toggle(f.types, t.value) }"
            >
              <span class="afm-grow">{{ t.label }}</span>
              <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
          </template>
          <template v-if="found.dates.length">
            <DropdownMenuLabel class="afm-label">Date</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="date">
              <DropdownMenuRadioItem
                v-for="d in found.dates"
                :key="d.value"
                :class="item"
                :value="d.value"
                @select.prevent="setDate(d.value)"
              >
                <span class="afm-grow">{{ d.label }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.folders.length">
            <DropdownMenuLabel class="afm-label">Folder</DropdownMenuLabel>
            <DropdownMenuRadioGroup :model-value="folder">
              <DropdownMenuRadioItem
                v-for="x in found.folders"
                :key="x.id"
                :class="item"
                :value="x.id"
                @select.prevent="pickFolder(x.id)"
              >
                <span class="afm-grow truncate">{{ x.name }}</span>
              </DropdownMenuRadioItem>
            </DropdownMenuRadioGroup>
          </template>
          <template v-if="found.tags.length">
            <DropdownMenuLabel class="afm-label">Tag</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              v-for="t in found.tags"
              :key="t"
              :class="item"
              :model-value="f.tags.includes(t)"
              @select.prevent="f = { ...f, tags: toggle(f.tags, t) }"
            >
              <span class="afm-grow">{{ t }}</span>
              <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
          </template>
          <template v-if="found.labels.length">
            <DropdownMenuLabel class="afm-label">Label</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              v-for="l in found.labels"
              :key="l.value"
              :class="item"
              :model-value="f.labels.includes(l.value)"
              @select.prevent="f = { ...f, labels: toggle(f.labels, l.value) }"
            >
              <i class="afm-dot" :style="{ background: l.color }" /><span class="afm-grow">{{
                l.label
              }}</span>
              <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
          </template>
          <template v-for="m in found.meta" :key="m.key">
            <DropdownMenuLabel class="afm-label">{{ m.label }}</DropdownMenuLabel>
            <DropdownMenuCheckboxItem
              v-for="v in m.values"
              :key="v"
              :class="item"
              :model-value="f[m.key].includes(v)"
              @select.prevent="toggleMeta(m.key, v)"
            >
              <span class="afm-grow truncate">{{ short(v) }}</span>
              <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
            </DropdownMenuCheckboxItem>
          </template>
          <p
            v-if="
              !found.kinds.length &&
              !found.ratings.length &&
              !found.favorite &&
              !found.sources.length &&
              !found.builds.length &&
              !found.types.length &&
              !found.dates.length &&
              !found.tags.length &&
              !found.folders.length &&
              !found.labels.length &&
              !found.meta.length
            "
            class="afm-none"
          >
            No matching filters
          </p>
        </template>

        <template v-else>
          <DropdownMenuLabel class="afm-label">Attribute</DropdownMenuLabel>
          <!-- Folder picker › Its own pill: the toolbar says where you
               are, and what narrows it starts here, with the type. -->
          <DropdownMenuSub
            v-if="kinds?.length"
            :open="sub === 'kind'"
            @update:open="only('kind', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <Layers :size="16" class="afm-icon" /><span class="afm-grow">Type</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuRadioGroup :model-value="kind">
                  <DropdownMenuRadioItem
                    v-for="x in kinds"
                    :key="x.value"
                    :class="item"
                    :value="x.value"
                    @select.prevent="kind = x.value"
                  >
                    <span class="afm-grow">{{ x.label }}</span>
                    <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuCheckboxItem
            v-if="favorite"
            :class="item"
            :model-value="favOnly"
            @select.prevent="favOnly = !favOnly"
          >
            <Star :size="16" class="afm-icon" /><span class="afm-grow">Favorites</span>
            <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
          </DropdownMenuCheckboxItem>
          <DropdownMenuSub
            v-if="ratings?.length"
            :open="sub === 'rating'"
            @update:open="only('rating', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <Star :size="16" class="afm-icon" /><span class="afm-grow">Rating</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuRadioGroup :model-value="rating">
                  <template v-for="(x, i) in ratings" :key="x.value">
                    <DropdownMenuSeparator
                      v-if="i > 0 && !x.stars && ratings[i - 1]?.stars"
                      class="afm-sep"
                    />
                    <DropdownMenuRadioItem
                      :class="item"
                      :value="x.value"
                      @select.prevent="rating = x.value"
                    >
                      <RatingFilterRow :label="x.label" :stars="x.stars" :count="x.count" />
                      <span class="afm-check"
                        ><DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator
                      ></span>
                    </DropdownMenuRadioItem>
                  </template>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub
            v-if="source"
            :open="sub === 'source'"
            @update:open="only('source', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <FolderInput :size="16" class="afm-icon" /><span class="afm-grow">Source</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuRadioGroup :model-value="f.source">
                  <DropdownMenuRadioItem
                    v-for="x in SOURCES"
                    :key="x.value"
                    :class="item"
                    :value="x.value"
                    @select.prevent="setSource(x.value)"
                  >
                    <span class="afm-grow">{{ x.label }}</span>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub
            v-if="buildRows.length"
            :open="sub === 'builds'"
            @update:open="only('builds', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <Layers :size="16" class="afm-icon" /><span class="afm-grow">Build</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent
                :side-offset="8"
                :align-offset="-9"
                :class="cn(surface, 'afm-builds')"
              >
                <DropdownMenuRadioGroup :model-value="build">
                  <DropdownMenuRadioItem
                    v-for="x in buildRows"
                    :key="x.id"
                    :class="item"
                    :value="x.id"
                    @select.prevent="build = x.id"
                  >
                    <Layers v-if="x.id === 'all'" :size="16" class="afm-icon" /><LocationIcon
                      v-else
                      :kind="x.cloud ? 'cloud' : 'local'"
                      :size="16"
                      class="afm-icon"
                    /><span class="afm-grow truncate" :title="x.name">{{ x.name }}</span>
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub :open="sub === 'types'" @update:open="only('types', $event)">
            <DropdownMenuSubTrigger :class="item">
              <Image :size="16" class="afm-icon" /><span class="afm-grow">{{ typesLabel }}</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuCheckboxItem
                  v-for="t in types"
                  :key="t.value"
                  :class="item"
                  :model-value="f.types.includes(t.value)"
                  @select.prevent="f = { ...f, types: toggle(f.types, t.value) }"
                >
                  <span class="afm-grow">{{ t.label }}</span>
                  <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                </DropdownMenuCheckboxItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub :open="sub === 'date'" @update:open="only('date', $event)">
            <DropdownMenuSubTrigger :class="item">
              <Calendar :size="16" class="afm-icon" /><span class="afm-grow">Date</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuRadioGroup :model-value="showRange ? 'custom' : date">
                  <DropdownMenuRadioItem
                    v-for="d in DATES"
                    :key="d.value"
                    :class="item"
                    :value="d.value"
                    @select.prevent="setDate(d.value)"
                  >
                    <span class="afm-grow">{{ d.label }}</span>
                  </DropdownMenuRadioItem>
                  <DropdownMenuRadioItem
                    v-if="range"
                    :class="item"
                    value="custom"
                    @select.prevent="toggleRange"
                  >
                    <span class="afm-grow">Custom range</span>
                    <ChevronDown
                      :size="16"
                      :class="['afm-icon afm-fold', showRange && 'is-open']"
                    />
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
                <template v-if="range && showRange">
                  <DropdownMenuSeparator class="afm-sep" />
                  <RangeCalendar
                    :from="f.from"
                    :to="f.to"
                    @update:from="(v) => (f = { ...f, from: v })"
                    @update:to="(v) => (f = { ...f, to: v })"
                  />
                </template>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub
            v-if="folders?.length"
            :open="sub === 'folders'"
            @update:open="only('folders', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <Folder :size="16" class="afm-icon" /><span class="afm-grow">Folder</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent
                :side-offset="8"
                :align-offset="-9"
                :class="cn(surface, 'afm-folders')"
              >
                <DropdownMenuRadioGroup :model-value="folder">
                  <!-- The tree, indented up to the fourth level, as the
                       sidebar draws it in ComfyUI. -->
                  <DropdownMenuRadioItem
                    v-for="x in folders"
                    :key="x.id"
                    :class="item"
                    :value="x.id"
                    :style="{ paddingLeft: `${8 + Math.min(x.depth, 4) * 12}px` }"
                    @select.prevent="pickFolder(x.id)"
                  >
                    <Folder :size="15" class="afm-icon" /><span
                      class="afm-grow truncate"
                      :title="x.name"
                      >{{ x.name }}</span
                    >
                  </DropdownMenuRadioItem>
                </DropdownMenuRadioGroup>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub
            v-if="tags.length"
            :open="sub === 'tags'"
            @update:open="only('tags', $event)"
          >
            <DropdownMenuSubTrigger :class="item">
              <Tag :size="16" class="afm-icon" /><span class="afm-grow">Tag</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuCheckboxItem
                  v-for="t in tags"
                  :key="t"
                  :class="item"
                  :model-value="f.tags.includes(t)"
                  @select.prevent="f = { ...f, tags: toggle(f.tags, t) }"
                >
                  <span class="afm-grow">{{ t }}</span>
                  <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                </DropdownMenuCheckboxItem>
                <DropdownMenuSeparator class="afm-sep" />
                <DropdownMenuCheckboxItem
                  :class="item"
                  :model-value="f.anyTag"
                  @select.prevent="f = { ...f, anyTag: !f.anyTag }"
                >
                  <span class="afm-grow">Match any tag</span>
                  <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                </DropdownMenuCheckboxItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <DropdownMenuSub :open="sub === 'labels'" @update:open="only('labels', $event)">
            <DropdownMenuSubTrigger :class="item">
              <Palette :size="16" class="afm-icon" /><span class="afm-grow">Label</span
              ><span v-if="f.labels.length" class="aff-badge">{{ f.labels.length }}</span
              ><ChevronRight :size="16" class="afm-icon" />
            </DropdownMenuSubTrigger>
            <DropdownMenuPortal :to="PORTAL_TO">
              <DropdownMenuSubContent :side-offset="8" :align-offset="-9" :class="surface">
                <DropdownMenuCheckboxItem
                  v-for="l in LABELS"
                  :key="l.value"
                  :class="item"
                  :model-value="f.labels.includes(l.value)"
                  @select.prevent="f = { ...f, labels: toggle(f.labels, l.value) }"
                >
                  <i class="afm-dot" :style="{ background: l.color }" /><span class="afm-grow">{{
                    l.label
                  }}</span>
                  <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                </DropdownMenuCheckboxItem>
              </DropdownMenuSubContent>
            </DropdownMenuPortal>
          </DropdownMenuSub>
          <template v-if="metaGroups.length">
            <DropdownMenuSeparator class="afm-sep" />
            <DropdownMenuLabel class="afm-label">Metadata</DropdownMenuLabel>
            <DropdownMenuSub
              v-for="m in metaGroups"
              :key="m.key"
              :open="sub === m.key"
              @update:open="only(m.key, $event)"
            >
              <DropdownMenuSubTrigger :class="item">
                <component :is="m.icon" :size="16" class="afm-icon" /><span class="afm-grow">{{
                  m.label
                }}</span
                ><span v-if="f[m.key].length" class="aff-badge">{{ f[m.key].length }}</span
                ><ChevronRight :size="16" class="afm-icon" />
              </DropdownMenuSubTrigger>
              <DropdownMenuPortal :to="PORTAL_TO">
                <DropdownMenuSubContent
                  :side-offset="8"
                  :align-offset="-9"
                  :class="[surface, 'max-h-80 overflow-y-auto']"
                >
                  <DropdownMenuCheckboxItem
                    v-for="v in metaOptions(m.key)"
                    :key="v"
                    :class="item"
                    :model-value="f[m.key].includes(v)"
                    @select.prevent="toggleMeta(m.key, v)"
                  >
                    <span class="afm-grow max-w-64 truncate" :title="v">{{ short(v) }}</span>
                    <DropdownMenuItemIndicator><Check :size="16" /></DropdownMenuItemIndicator>
                  </DropdownMenuCheckboxItem>
                </DropdownMenuSubContent>
              </DropdownMenuPortal>
            </DropdownMenuSub>
          </template>
        </template>
        <template v-if="activeFilters(f) || buildOn">
          <DropdownMenuSeparator class="afm-sep" />
          <DropdownMenuItem :class="[item, 'is-muted']" @select.prevent="clearAll">
            <X :size="16" class="afm-icon" /><span class="afm-grow">Clear filters</span
            ><kbd v-if="field" class="mar-menu-hint">{{ MOD }}⌫</kbd>
          </DropdownMenuItem>
        </template>
      </DropdownMenuContent>
    </DropdownMenuPortal>
  </DropdownMenuRoot>
</template>

<style>
/* The design system's menu (menuStyles.ts): the page's own background,
   solid, with a border and a large shadow, so it stands off the panel. */
/* Doubled class: it has to outrank the glass menus in layers.css. */
:root[data-mar-ui='on'] .afm.afm:not(.is-ds)[role='menu'],
.afm:not(.is-ds)[role='menu'] {
  z-index: 60;
  min-width: 192px;
  padding: 4px;
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  border-radius: 10px;
  background: var(--color-content-background);
  backdrop-filter: none;
  box-shadow:
    0 10px 15px -3px rgb(0 0 0 / 0.4),
    0 4px 6px -4px rgb(0 0 0 / 0.4);
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
}
.afm-search {
  display: flex;
  height: 32px;
  align-items: center;
  gap: 8px;
  padding: 0 8px;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .afm-search input {
  min-width: 0;
  flex: 1;
  border: 0;
  background: transparent;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  outline: none;
}
.afm-search input::placeholder {
  color: var(--color-muted-foreground);
}
/* Edge to edge, out over the menu's padding, like Home's menus. */
.afm-sep {
  height: 1px;
  margin: 4px calc(var(--mar-menu-pad, 4px) * -1);
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.afm-label {
  padding: 6px 12px 4px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 600;
}
:root[data-mar-ui='on'] .afm:not(.is-ds) .afm-item,
.afm:not(.is-ds) .afm-item {
  display: flex;
  min-height: 32px;
  align-items: center;
  gap: 8px;
  padding: 6px 12px;
  border-radius: 6px;
  outline: none;
  cursor: default;
}
/* Picked: the row's fill; a multi-select keeps its check too
   (UI-RULES › One choice marks its row). */
:root[data-mar-ui='on'] .afm .afm-item[data-state='checked'],
.afm .afm-item[data-state='checked'] {
  background-color: var(--color-secondary-background);
  box-shadow: none;
}
:root[data-mar-ui='on'] .afm:not(.is-ds) .afm-item[data-highlighted],
:root[data-mar-ui='on'] .afm:not(.is-ds) .afm-item[data-state='open'] {
  background-color: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  box-shadow: none;
}
.afm-grow {
  flex: 1;
  text-align: left;
}
.afm-icon {
  flex: none;
  color: var(--color-muted-foreground);
}
.afm .afm-item.is-muted {
  color: var(--color-muted-foreground);
}
.aff-badge {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
/* Desktop: the design system's insets and icon size, as in Select. */
.afm.is-ds .afm-none {
  padding-inline: 10px;
}
/* The field's icon lines up with the items' icons; the rule under it runs
   edge to edge; group titles are the uppercase section label. */
:root .afm.is-ds label.afm-search {
  padding-inline: 10px;
}
:root .afm.is-ds .afm-sep {
  margin: 4px -6px;
}
:root .afm.is-ds .afm-label {
  padding: 8px 10px 4px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.afm.is-ds .afm-label {
  padding-inline: 10px;
}
.afm.is-ds .afm-item svg {
  width: 14px;
  height: 14px;
}
.afm.is-ds .afm-item[data-state='open'] {
  background: var(--color-secondary-background);
}
.afm-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 999px;
}
.afm-fold {
  transition: transform 160ms ease;
}
.afm-fold.is-open {
  transform: rotate(180deg);
}
.afm-none {
  padding: 6px 12px;
  color: var(--color-muted-foreground);
}
.afm-builds {
  width: 240px;
}
/* Deep trees stay readable: a fixed width, long names cut. */
.afm-folders {
  width: 260px;
  max-height: 360px;
  overflow-y: auto;
}
</style>
