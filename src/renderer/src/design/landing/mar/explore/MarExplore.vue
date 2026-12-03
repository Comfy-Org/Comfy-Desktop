<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch, type Component } from 'vue'
import { Box, Clock, Image, PanelsTopLeft, Play, Video, UserRound, X } from 'lucide-vue-next'
import { cn } from '../../ui/cn'
import Select from '../../ui/Select.vue'
import { ROUTER_MODELS, TUTORIALS, thumb } from '../../mock'
import { exploreStart, exploreTab, takeStartQuery } from './exploreStart'
import { hubCatalog } from './hubCatalog'
import {
  hubSearched,
  hubTile,
  useHubFilters,
  useTemplateFilters,
  WF_SORTS,
  type AppliedFilter,
  type FilterGroup,
  type Tile
} from './hubBrowse'
import ExploreFilterMenu from './ExploreFilterMenu.vue'
import { takeStartCollection } from './curatedRows'
import ExploreTileGrid from './ExploreTileGrid.vue'
import { EXPLORE, PROD_LIB_APPS, STARTER_APPS, libApp, openAppPage } from '../../appFlow'
import { APP_EXAMPLES, openOn, type AppExample } from '../apps/appExamples'
import { PROD_EXAMPLES, prodApp, prodClip, prodStill } from '../apps/prodApps'
import { goIn, openDetail, toast } from '../../useProto'
import { can, hidesRecents } from '../../milestones'
import MarPage from '../pages/MarPage.vue'
import { offline, OFFLINE_COPY } from '../offline/connection'
import MarAppsPage from '../pages/MarAppsPage.vue'
import MarSeg from '../pages/MarSeg.vue'
import ExampleTile from '../apps/ExampleTile.vue'
import StarsGlyph from '../apps/StarsGlyph.vue'
import MarSearchField from '../pages/MarSearchField.vue'
import AssetLayoutMenu, { type AssetView } from '../assets/AssetLayoutMenu.vue'
import { catalogName, catalogNoun, ownWorkflowsName } from '../shell/sidebarSections'

/**
 * Explore. One line holds everything that narrows the page: what you're
 * looking at (Apps, Templates, Models, Tutorials), its type, and a search,
 * so there is one kind of tab, not two. It leads with apps, one catalogue
 * anyone can run, filtered like the hub's: Filter by use case, Sort, search,
 * the picked ones on the menu's rows. From Explore & Learn on,
 * the rest follow as tabs. An app opens in
 * its own tab, as its user. The frame (title, toolbar, Loading, Error,
 * Nothing matches) is MarPage; the catalogue is never empty.
 */
/** At Milestone 2 this is the Apps page: Examples (everything the apps
 *  have made, whatever app made it) and Apps (the apps themselves). */
/** From Explore & Learn on, Apps also keeps the library of your own: a
 *  third tab, My apps. */
const {
  asApps = false,
  library = false,
  only
} = defineProps<{ asApps?: boolean; library?: boolean; only?: 'templates' | 'apps' }>()
type Tab = 'examples' | 'apps' | 'mine' | 'templates' | 'models' | 'tutorials'
const tab = ref<Tab>(
  only ??
    (asApps
      ? exploreStart.value === 'apps'
        ? 'apps'
        : 'examples'
      : (exploreStart.value ?? (can.value.library ? 'templates' : 'apps')))
)
exploreStart.value = null
watch(tab, (t) => (exploreTab.value = t), { immediate: true })
onBeforeUnmount(() => (exploreTab.value = null))
const type = ref('all')
const query = ref(takeStartQuery())

const prodOnly = can.value.onboarding
const WORKFLOWS = hubCatalog()
const CATALOG = prodOnly
  ? PROD_LIB_APPS.map((a) => ({ app: a, use: '' }))
  : [
      ...STARTER_APPS.map((a) => ({ app: a, use: '' })),
      ...EXPLORE.flatMap((s) => s.apps.map((a) => ({ app: a, use: s.title })))
    ]
const GALLERY = prodOnly ? PROD_EXAMPLES : APP_EXAMPLES
const APPS_COUNT = CATALOG.length
const TABS: { value: Tab; label: string; count: number; icon?: Component }[] = asApps
  ? [
      { value: 'examples', label: 'Inspiration', count: GALLERY.length, icon: StarsGlyph },
      { value: 'apps', label: 'All apps', count: APPS_COUNT, icon: PanelsTopLeft },
      ...(library ? [{ value: 'mine' as const, label: 'My apps', count: 0, icon: UserRound }] : [])
    ]
  : [
      ...(can.value.library
        ? [{ value: 'templates' as const, label: catalogName.value, count: WORKFLOWS.length }]
        : []),
      {
        value: 'apps',
        label: 'Apps',
        count: APPS_COUNT
      },
      // No icons on Explore's tabs: the names say it.
      ...(can.value.library
        ? []
        : [{ value: 'templates' as const, label: catalogName.value, count: WORKFLOWS.length }]),
      // Models and Tutorials come with Learn (Milestone 3 is the Hub's apps
      // and templates only).
      ...(can.value.learn && !can.value.onboarding
        ? [
            {
              value: 'models' as const,
              label: 'Models',
              count: ROUTER_MODELS.length
            },
            {
              value: 'tutorials' as const,
              label: 'Tutorials',
              count: TUTORIALS.length
            }
          ]
        : [])
    ]
// Examples narrow by the app that made them.
const appName = (id: string): string => libApp(id)?.name ?? ''
const TYPES: Record<Tab, { value: string; label: string }[]> = {
  templates: [],
  models: [
    { value: 'all', label: 'All types' },
    { value: 'image', label: 'Image' },
    { value: 'video', label: 'Video' }
  ],
  apps: [],
  mine: [],
  examples: [],
  tutorials: [
    { value: 'all', label: 'All topics' },
    { value: 'Basics', label: 'Basics' },
    { value: 'VFX', label: 'VFX' },
    { value: 'Animations', label: 'Animations' },
    { value: 'Ads', label: 'Ads' }
  ]
}
watch(tab, clearFilters)
const PLACEHOLDER: Record<Exclude<Tab, 'mine'>, string> = {
  templates: `Search ${catalogNoun.value}`,
  models: 'Search models or providers',
  apps: 'Search apps',
  examples: 'Search',
  tutorials: 'Search tutorials'
}

const has = (s: string): boolean => s.toLowerCase().includes(query.value.trim().toLowerCase())
const wfSearched = computed(() => hubSearched(query.value, WORKFLOWS))
const aligned = can.value.nativeTemplatesOnly
const legacy = useHubFilters(wfSearched)
const native = useTemplateFilters(WORKFLOWS, query, takeStartCollection())
const templates = aligned ? native.list : legacy.list
const wfGroups = aligned ? native.groups : legacy.groups
const wfSort = aligned ? native.sort : legacy.sort
const wfSorts = computed(() => (aligned ? native.sorts.value : WF_SORTS))
const applied = computed<AppliedFilter[]>(() => (aligned ? native.applied.value : []))
const appliedLine = computed(() =>
  applied.value.length === 1 ? '1 filter applied' : `${applied.value.length} filters applied`
)
const showApplied = computed(
  () => tab.value === 'templates' && aligned && (applied.value.length > 0 || !!query.value.trim())
)
function removeFilter(f: AppliedFilter): void {
  f.group.list.value = f.group.list.value.filter((v) => v !== f.value)
}
function clearWorkflowFilters(): void {
  if (aligned) native.clear()
  else legacy.clear()
}
const models = computed(() =>
  ROUTER_MODELS.filter(
    (m) => type.value === 'all' || m.kind.toLowerCase().includes(type.value)
  ).filter((m) => has(`${m.model} ${m.provider}`))
)
const uses = ref<string[]>([])
const appSort = ref('popular')
const APP_SORTS = [
  { value: 'popular', label: 'Recommended' },
  { value: 'az', label: 'Name A to Z' }
]
const searched = computed(() => CATALOG.filter((c) => has(`${c.app.name} ${c.app.blurb} ${c.use}`)))
const USES = computed(() =>
  EXPLORE.map((s) => ({
    value: s.title,
    count: searched.value.filter((c) => c.use === s.title).length
  }))
)
const VIDEO_APPS = ['s-reshoot', 's-jutsu', 'x-i2v', 'x-h3', 'x-wan', 'e-video']
const KIND_ICON: Record<string, typeof Image> = { Image, Video, '3D': Box }
const appKind = (id: string): string =>
  prodApp(id)?.kind ?? (VIDEO_APPS.includes(id) ? 'Video' : id === 'x-3d' ? '3D' : 'Image')
const kinds = ref<string[]>([])
function clearFilters(): void {
  type.value = 'all'
  query.value = ''
  uses.value = []
  kinds.value = []
  clearWorkflowFilters()
}
const apps = computed(() => {
  const list = searched.value
    .filter((c) => !uses.value.length || uses.value.includes(c.use))
    .filter((c) => !kinds.value.length || kinds.value.includes(appKind(c.app.id)))
    .map((c) => c.app)
  return appSort.value === 'az' ? [...list].sort((a, b) => a.name.localeCompare(b.name)) : list
})
const searchedExamples = computed(() => GALLERY.filter((x) => has(`${x.title} ${appName(x.app)}`)))
const examples = computed(() =>
  searchedExamples.value.filter((x) => !kinds.value.length || kinds.value.includes(x.kind))
)
const FILTER = computed<FilterGroup[]>(() => {
  if (tab.value === 'templates') return wfGroups.value
  const ex = tab.value === 'examples'
  const kindOf = (k: string): number =>
    ex
      ? searchedExamples.value.filter((x) => x.kind === k).length
      : searched.value.filter((c) => appKind(c.app.id) === k).length
  const type: FilterGroup = {
    key: 'type',
    title: 'Type',
    icon: Image,
    list: kinds,
    items: (ex ? ['Image', 'Video'] : ['Image', 'Video', '3D']).map((k) => ({
      value: k,
      label: k,
      count: kindOf(k),
      icon: KIND_ICON[k]
    }))
  }
  if (ex || asApps || prodOnly) return [type]
  return [
    {
      key: 'use',
      title: 'Use case',
      list: uses,
      items: USES.value.map((u) => ({ value: u.value, label: u.value, count: u.count }))
    },
    type
  ]
})
const filtered = computed(() => ['apps', 'examples', 'templates'].includes(tab.value))
const cardSize = ref(2)
const appView = ref<AssetView>('rhythm')
const previewOf = (id: string): Pick<AppExample, 'after' | 'video'> | undefined => {
  const p = prodApp(id)
  if (p) return { after: prodStill(p.slug), video: prodClip(p.slug) }
  return APP_EXAMPLES.find((x) => x.app === id)
}
const appTiles = computed<Tile[]>(() =>
  apps.value.map((a) => ({
    id: a.id,
    name: a.name,
    blurb: a.blurb,
    thumb: thumb(a.thumbId),
    preview: previewOf(a.id)?.after,
    video: previewOf(a.id)?.video
  }))
)
const wfTiles = computed(() => templates.value.map(hubTile))
const view = ref<AssetView>('masonry')
const size = ref(2)
const TILE = [0, 170, 220, 300]
const SHAPES = ['4 / 5', '1 / 1', '3 / 4', '4 / 3', '2 / 3', '5 / 4', '3 / 4', '16 / 11']
function useExample(x: AppExample): void {
  openOn[x.app] = x.id
  openAppPage(x.app)
}
const tutorials = computed(() =>
  TUTORIALS.filter((t) => type.value === 'all' || t.category === type.value).filter((t) =>
    has(`${t.title} ${t.blurb}`)
  )
)
const empty = computed(
  () =>
    ({
      templates: templates.value,
      models: models.value,
      apps: apps.value,
      mine: [1],
      examples: examples.value,
      tutorials: tutorials.value
    })[tab.value].length === 0
)
const tabbed = computed(() => !only && (asApps || can.value.explore))
const CATALOG_PAGE = {
  templates: {
    title: catalogName.value,
    errorTitle: `Can't load ${catalogNoun.value}`,
    errorText: `${can.value.library ? catalogName.value : 'Workflow templates'} come from the internet. Check your connection and try again.`
  },
  apps: { title: 'Apps', errorTitle: OFFLINE_COPY.appsTitle, errorText: OFFLINE_COPY.appsBody }
}
const pageTitle = computed(() =>
  only === 'templates'
    ? catalogName.value
    : only
      ? CATALOG_PAGE[only].title
      : asApps
        ? 'Apps'
        : 'Explore'
)
const errorTitle = computed(() =>
  only ? CATALOG_PAGE[only].errorTitle : asApps ? OFFLINE_COPY.appsTitle : `Can't load Explore`
)
const hubContent = computed(() =>
  can.value.library
    ? `${catalogName.value}, models and tutorials`
    : 'Hub workflows, models and tutorials'
)
const errorText = computed(() => {
  if (only) return CATALOG_PAGE[only].errorText
  if (asApps) return OFFLINE_COPY.appsBody
  if (can.value.learn && hidesRecents.value)
    return `${hubContent.value} come from the internet. Check your connection and try again.`
  return can.value.learn
    ? `${hubContent.value} come from the internet. Your own workflows are still in ${ownWorkflowsName.value}.`
    : 'Apps and workflows come from the internet. Check your connection and try again.'
})
const toolsAt = computed(() => (tabbed.value ? 'toolbar' : 'actions'))
</script>

<template>
  <MarPage
    :title="pageTitle"
    data-inspect="explore"
    :no-results="empty"
    :state="offline ? 'error' : undefined"
    :error-title="errorTitle"
    :error-text="errorText"
    @clear="clearFilters"
  >
    <!-- One line: what, which kind, search. With no tabs to pick, the
         tools sit beside the title instead of on a line of their own. -->
    <template #[toolsAt]>
      <MarSeg v-if="tabbed" v-model="tab" :options="TABS" :label="asApps ? 'Apps' : 'Explore'" />
      <!-- Switching tabs, the tools that stay slide to their new place and
           the ones that change fade, instead of jumping. -->
      <TransitionGroup
        tag="div"
        name="mar-ex-tool"
        class="relative flex items-center gap-2"
        :class="tabbed && 'ml-auto'"
      >
        <!-- Apps and Examples: one Filter menu; Sort for the apps and
             Layout for the examples, last, in the same place. -->
        <!-- My apps: its own tools (state, sort, search, view), from the library. -->
        <span
          v-if="tab === 'mine'"
          id="mar-ex-lib-tools"
          key="lib"
          class="inline-flex items-center gap-2"
        />
        <span v-if="filtered" key="filter" class="inline-flex">
          <ExploreFilterMenu :groups="FILTER" @clear="clearFilters" />
        </span>
        <!-- Keyed by tab, so its label follows the tab (All types, All topics). -->
        <span v-else-if="tab !== 'mine'" :key="`type-${tab}`" class="inline-flex">
          <Select v-model="type" :options="TYPES[tab]" class="w-36" />
        </span>
        <span v-if="tab !== 'mine'" key="search" class="inline-flex">
          <MarSearchField
            v-model="query"
            shortcut
            :placeholder="PLACEHOLDER[tab as Exclude<Tab, 'mine'>]"
          />
        </span>
        <!-- Layout, last, as on Assets: Size and Sort by on Apps and
             Templates (one grid, so no layouts to pick). -->
        <span v-if="tab === 'apps' || tab === 'templates'" key="sort" class="inline-flex">
          <AssetLayoutMenu
            v-if="tab === 'apps'"
            v-model:view="appView"
            v-model:size="cardSize"
            v-model:sort="appSort"
            :sorts="APP_SORTS"
            :views="['rhythm', 'grid']"
          />
          <AssetLayoutMenu
            v-else
            v-model:view="appView"
            v-model:size="cardSize"
            v-model:sort="wfSort"
            :sorts="wfSorts"
            :views="['rhythm', 'grid']"
          />
        </span>
        <span v-if="tab === 'examples'" key="layout" class="inline-flex">
          <AssetLayoutMenu v-model:view="view" />
        </span>
      </TransitionGroup>
      <div v-if="showApplied" class="mar-ex-applied">
        <button
          v-for="f in applied"
          :key="`${f.group.key}:${f.value}`"
          type="button"
          class="mar-ex-chip"
          :aria-label="`Remove ${f.label}`"
          @click="removeFilter(f)"
        >
          <span class="text-subtle-foreground">{{ f.group.title }}</span>
          <span>{{ f.label }}</span>
          <X :size="12" class="text-subtle-foreground" />
        </button>
        <span class="ml-auto inline-flex items-center gap-2">
          <span v-if="applied.length" class="text-subtle-foreground">{{ appliedLine }}</span>
          <span v-if="applied.length" class="text-subtle-foreground" aria-hidden="true">·</span>
          <button type="button" class="mar-ex-clear-all" @click="clearFilters">
            Clear all filters
          </button>
        </span>
      </div>
    </template>

    <!-- Examples: what the apps made, as a masonry wall: each picture at
         its own height, its line under it, no card around it (Apps keeps
         the cards). One opens its app on it, like a template. -->
    <div
      v-if="tab === 'examples'"
      :class="cn('mar-ex-wall', view === 'grid' && 'is-grid')"
      :style="{ '--tile': `${TILE[size]}px` }"
    >
      <ExampleTile
        v-for="(x, i) in examples"
        :key="x.id"
        :x="x"
        :app="appName(x.app)"
        :ratio="view === 'grid' ? '1 / 1' : (x.ratio ?? SHAPES[i % SHAPES.length])"
        role="button"
        tabindex="0"
        :aria-label="`Use ${x.title} in ${appName(x.app)}`"
        @click="useExample(x)"
        @keydown.enter="useExample(x)"
        @keydown.space.prevent="useExample(x)"
      />
    </div>

    <ExploreTileGrid
      v-else-if="tab === 'apps'"
      :tiles="appTiles"
      :view="appView"
      :size="cardSize"
      :request="can.onboarding"
      @open="openAppPage"
      @request="toast('Ask for an app: say what it should make, from what')"
    />

    <!-- My apps: the ones you made, live, draft or with changes. -->
    <MarAppsPage v-else-if="tab === 'mine'" embedded toolbar-to="#mar-ex-lib-tools" />

    <ExploreTileGrid
      v-else-if="tab === 'templates'"
      :tiles="wfTiles"
      :view="appView"
      :size="cardSize"
      wide
      @open="openDetail('template', $event)"
    />

    <!-- Models: what each costs, from whom. -->
    <div v-else-if="tab === 'models'" class="mar-ex-grid is-models">
      <button
        v-for="m in models"
        :key="m.model"
        type="button"
        class="mar-ex-model"
        @click="goIn('build', 'router')"
      >
        <span class="mar-ex-mark">{{ m.provider.charAt(0) }}</span>
        <span class="flex min-w-0 flex-1 flex-col text-left">
          <span class="truncate text-sm font-medium text-base-foreground">{{ m.model }}</span>
          <span class="truncate text-xs leading-5 text-subtle-foreground">{{ m.provider }}</span>
        </span>
        <span class="flex flex-col items-end gap-1">
          <span class="mar-tag">{{ m.kind }}</span>
          <span class="text-xs text-subtle-foreground tabular-nums">{{ m.price }}</span>
        </span>
      </button>
    </div>

    <!-- Tutorials -->
    <div v-else class="mar-ex-grid">
      <button
        v-for="t in tutorials"
        :key="t.title"
        type="button"
        class="mar-ex-card group"
        @click="toast(`Opening “${t.title}”`)"
      >
        <span class="mar-ex-media"
          ><img :src="thumb(t.thumbId)" alt="" loading="lazy" /><span class="mar-ex-play"
            ><Play :size="13" fill="currentColor"
          /></span>
          <span class="mar-ex-time"><Clock :size="11" />{{ t.minutes }} min</span></span
        >
        <span class="flex flex-col gap-0.5 px-2 pt-2.5 pb-2 text-left">
          <span class="truncate text-sm font-medium text-base-foreground">{{ t.title }}</span>
          <span class="line-clamp-2 text-xs leading-5 text-subtle-foreground">{{ t.blurb }}</span>
        </span>
      </button>
    </div>
  </MarPage>
</template>

<style scoped>
/* Tab switch: the tools move to their new place; the changing one fades
   (out of the flow, so it doesn't hold its old room while it goes). */
.mar-ex-tool-move,
.mar-ex-tool-enter-active,
.mar-ex-tool-leave-active {
  transition:
    transform 220ms cubic-bezier(0.2, 0, 0, 1),
    opacity 160ms ease;
}
.mar-ex-tool-enter-from,
.mar-ex-tool-leave-to {
  opacity: 0;
  transform: scale(0.96);
}
.mar-ex-tool-leave-active {
  position: absolute;
  right: 0;
}
@media (prefers-reduced-motion: reduce) {
  .mar-ex-tool-move,
  .mar-ex-tool-enter-active,
  .mar-ex-tool-leave-active {
    transition: none;
  }
}
/* Examples: a masonry wall, picture first. */
.mar-ex-wall {
  columns: 6 var(--tile, 220px);
  column-gap: 14px;
}
/* Grid: the same tiles, square, in rows. */
.mar-ex-wall.is-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(var(--tile, 220px), 1fr));
  gap: 14px;
}
.mar-ex-wall.is-grid .mar-ex-tile {
  margin-bottom: 0;
}
.mar-ex-applied {
  display: flex;
  flex-basis: 100%;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
  margin-top: 4px;
  font-size: var(--text-xs);
  line-height: 16px;
}
.mar-ex-grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));
  gap: 14px;
}
.mar-ex-grid.is-models {
  grid-template-columns: repeat(auto-fill, minmax(300px, 1fr));
  gap: 10px;
}
.mar-ex-mark {
  display: inline-flex;
  width: 40px;
  height: 40px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: 12px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  font-size: var(--text-base);
  font-weight: 600;
}
.mar-ex-media {
  position: relative;
  display: block;
  overflow: hidden;
  border-radius: var(--radius-control);
  aspect-ratio: 16 / 10;
}
.mar-ex-media img {
  width: 100%;
  height: 100%;
  object-fit: cover;
  transition: transform 500ms ease;
}
.mar-ex-play,
.mar-ex-time {
  position: absolute;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  border-radius: 999px;
  background: var(--color-media-overlay);
  backdrop-filter: blur(12px);
  color: rgb(255 255 255 / 0.92);
  font-size: var(--text-xs);
}
.mar-ex-play {
  top: 8px;
  left: 8px;
  width: 24px;
  height: 24px;
  justify-content: center;
}
.mar-ex-time {
  right: 8px;
  bottom: 8px;
  padding: 3px 8px;
}
</style>

<style>
:root .proto-ui.proto-ui.proto-ui .mar-ex-chip {
  display: inline-flex;
  height: 26px;
  align-items: center;
  gap: 6px;
  padding: 0 8px 0 10px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-base-foreground);
  font-size: var(--text-xs);
  cursor: pointer;
  transition: background-color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-chip:hover {
  background: var(--color-secondary-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-chip:focus-visible,
:root .proto-ui.proto-ui.proto-ui .mar-ex-clear-all:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-clear-all {
  color: var(--color-base-foreground);
  font-size: var(--text-xs);
  text-decoration: underline;
  text-underline-offset: 2px;
  opacity: 0.7;
  cursor: pointer;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-clear-all:hover {
  opacity: 1;
}
/* Keyboard: a ring on the card, only when the keyboard got there. */
:root .proto-ui.proto-ui.proto-ui :is(.mar-ex-card, .mar-ex-model, .mar-ex-tile):focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
}
/* Global: cards are buttons, past the prototype's button reset. */
:root .proto-ui.proto-ui.proto-ui .mar-ex-card,
:root .proto-ui.proto-ui.proto-ui .mar-ex-model {
  width: auto;
  border-radius: var(--radius-card);
  background: color-mix(in oklch, var(--color-card-background) 72%, transparent);
  backdrop-filter: blur(20px);
  transition: background-color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-card {
  display: flex;
  flex-direction: column;
  padding: 4px;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-model {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 14px;
}
:root .proto-ui.proto-ui.proto-ui :is(.mar-ex-card, .mar-ex-model):hover {
  background: color-mix(in oklch, var(--color-card-background-hover) 80%, transparent);
}
</style>
