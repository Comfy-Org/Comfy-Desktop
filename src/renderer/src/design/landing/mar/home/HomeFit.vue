<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import AppStrip from './AppStrip.vue'
import HomeFitRecents from './HomeFitRecents.vue'
import HomeSectionHeader from '../HomeSectionHeader.vue'
import MarBuildsRow from '../MarBuildsRow.vue'
import HomeLoadFailed from '../offline/HomeLoadFailed.vue'
import { offline } from '../offline/connection'
import { FEATURED, arcApps, homeTemplates } from '../userStates/arcItems'
import { openCatalog } from '../explore/catalogNav'
import { catalogName, ownWorkflowsName } from '../shell/sidebarSections'
import { go } from '../../useProto'
import type { RecentsCover } from '../cover'
import type { FitRecent, HomeLayout } from './homeLayout'

type Part = 'workflows' | 'apps' | 'both' | 'recents' | 'builds'
type Top = 'line' | 'search' | 'hero'
type RecentsLook = 'mini' | 'list' | 'stack' | 'cards'
type BuildsLook = 'tiles' | 'slim' | 'chips' | 'stack'
type Body = 'stack' | 'rail' | 'pairs' | 'shelves'

interface Plan {
  top: Top
  body: Body
  recents: RecentsLook
  builds: BuildsLook
  merge?: boolean
  solve?: 'fold' | 'grid'
  recentsCols?: number
  recentsMax?: number
}

const PLANS: Record<Exclude<HomeLayout, 'current'>, Plan> = {
  compact: { top: 'line', body: 'stack', recents: 'mini', builds: 'slim' },
  fold: { top: 'search', body: 'stack', recents: 'mini', builds: 'slim', solve: 'fold' },
  tabs: { top: 'line', body: 'stack', recents: 'cards', builds: 'slim', merge: true },
  rail: { top: 'line', body: 'rail', recents: 'stack', builds: 'stack', recentsMax: 6 },
  pairs: {
    top: 'line',
    body: 'pairs',
    recents: 'stack',
    builds: 'stack',
    recentsCols: 2,
    recentsMax: 6
  },
  shelves: { top: 'line', body: 'shelves', recents: 'mini', builds: 'slim' },
  hero: { top: 'line', body: 'stack', recents: 'mini', builds: 'chips' },
  list: {
    top: 'line',
    body: 'stack',
    recents: 'list',
    builds: 'slim',
    recentsCols: 3,
    recentsMax: 6
  },
  welcome: { top: 'hero', body: 'stack', recents: 'mini', builds: 'chips' },
  grid: { top: 'line', body: 'stack', recents: 'mini', builds: 'slim', solve: 'grid' }
}

const { mode, greeting, sections, recent, coverKind } = defineProps<{
  mode: Exclude<HomeLayout, 'current'>
  greeting: string
  sections: string[]
  recent: FitRecent[]
  coverKind?: RecentsCover
}>()

const plan = computed(() => PLANS[mode])
const has = (id: string): boolean => sections.includes(id)
const searchShown = computed(() => has('search'))

const TEMPLATES = homeTemplates()
const APPS = arcApps().slice(0, FEATURED)
const tab = ref<'templates' | 'apps'>('templates')
const TAB_OPTIONS = computed(() => [
  { value: 'templates', label: catalogName.value },
  { value: 'apps', label: 'Apps' }
])
const tabModel = computed<string>({
  get: () => tab.value,
  set: (v) => (tab.value = v === 'apps' ? 'apps' : 'templates')
})
const tabItems = computed(() => (tab.value === 'apps' ? APPS : TEMPLATES))
const tabHeading = computed(() => (tab.value === 'apps' ? 'Apps' : catalogName.value))

const groups = computed<{ parts: Part[]; cls: string }[]>(() => {
  const lead: Part[] = plan.value.merge
    ? has('workflows') || has('apps')
      ? ['both']
      : []
    : (['workflows', 'apps'] as Part[]).filter(has)
  const work = (['recents', 'builds'] as Part[]).filter(has)
  if (plan.value.body === 'rail')
    return [
      { parts: lead, cls: 'hf-main' },
      { parts: work, cls: 'hf-side' }
    ].filter((g) => g.parts.length)
  if (plan.value.body === 'pairs')
    return [
      { parts: lead, cls: 'hf-band is-lead' },
      { parts: work, cls: 'hf-band is-work' }
    ].filter((g) => g.parts.length)
  return [{ parts: [...lead, ...work], cls: 'hf-flow' }]
})

const tileRows = computed(() => {
  const lead = plan.value.merge
    ? Number(has('workflows') || has('apps'))
    : Number(has('workflows')) + Number(has('apps'))
  return lead
})

const root = ref<HTMLElement>()
const pane = ref<HTMLElement>()
const paneHeight = ref(0)
const width = ref(0)
const tile = ref(160)
const columns = ref(6)
const CARD_GAP = 10
const SAFETY = 4
const LIMITS = { fold: [112, 300], grid: [104, 220] } as const

onMounted(() => {
  pane.value =
    root.value?.closest<HTMLElement>('.proto-main') ?? root.value?.parentElement ?? undefined
})
useResizeObserver(pane, ([e]) => (paneHeight.value = e?.contentRect.height ?? 0))
useResizeObserver(root, ([e]) => {
  width.value = e?.contentRect.width ?? 0
  solve()
})
watch([paneHeight, () => mode, tileRows], () => requestAnimationFrame(solve))

function solve(): void {
  const how = plan.value.solve
  const el = root.value
  const rows = tileRows.value
  if (!how || !el || !rows || !paneHeight.value) return
  const fixed = el.offsetHeight - rows * tile.value
  const [lo, hi] = LIMITS[how]
  const fit = Math.max(lo, Math.min(hi, (paneHeight.value - SAFETY - fixed) / rows))
  if (how === 'fold') {
    const next = Math.floor(fit)
    if (next !== tile.value) tile.value = next
    return
  }
  const w = width.value
  const n = Math.max(3, Math.ceil((w + CARD_GAP) / (fit + CARD_GAP)))
  const next = Math.floor((w - (n - 1) * CARD_GAP) / n)
  if (n !== columns.value) columns.value = n
  if (next !== tile.value) tile.value = next
}

const solvedStyle = computed(() =>
  plan.value.solve
    ? {
        '--hf-tile': `${tile.value}px`,
        '--hf-cols': String(columns.value),
        '--hf-bspan': String(Math.max(1, Math.floor(columns.value / 3)))
      }
    : undefined
)
</script>

<template>
  <div
    ref="root"
    class="hf"
    :class="[`is-${mode}`, `top-${plan.top}`, `body-${plan.body}`]"
    :style="solvedStyle"
  >
    <header v-if="plan.top !== 'search' || searchShown" class="hf-top">
      <h1 v-if="plan.top !== 'search'" class="hf-hello mar-greeting">
        {{ greeting }}
      </h1>
      <div v-if="searchShown" class="hf-search mar-smart-slot" data-home-section="search">
        <slot name="search" />
      </div>
    </header>

    <div class="hf-body">
      <div v-for="g in groups" :key="g.cls" class="hf-group" :class="g.cls">
        <template v-for="part in g.parts" :key="part">
          <section v-if="part === 'workflows'" class="hf-sec hf-tpl" data-home-section="workflows">
            <HomeLoadFailed v-if="offline" kind="workflows" />
            <AppStrip
              v-else
              :items="TEMPLATES"
              all-label=""
              :title="catalogName"
              :heading="catalogName"
              corner
              :no-size="mode !== 'hero'"
              data-home-wf="one"
              @heading="openCatalog('templates')"
            />
          </section>
          <section v-else-if="part === 'apps'" class="hf-sec hf-apps" data-home-section="apps">
            <HomeLoadFailed v-if="offline" kind="apps" />
            <AppStrip
              v-else
              :items="APPS"
              all-label=""
              title="Apps"
              heading="Apps"
              corner
              no-size
              data-home-tour="apps-carousel"
              @heading="openCatalog('apps')"
            />
          </section>
          <section v-else-if="part === 'both'" class="hf-sec hf-tpl" data-home-section="workflows">
            <HomeLoadFailed v-if="offline" kind="workflows" />
            <AppStrip
              v-else
              v-model:tab="tabModel"
              :items="tabItems"
              all-label=""
              :title="`${catalogName} and apps`"
              :heading="tabHeading"
              :tabs="TAB_OPTIONS"
              corner
              no-size
              data-home-tour="apps-carousel"
              @heading="openCatalog(tab)"
            />
          </section>
          <section v-else-if="part === 'recents'" class="hf-sec hf-rec" data-home-section="recents">
            <HomeSectionHeader
              title="Recently used"
              :link-tip="ownWorkflowsName"
              add-label="New workflow"
              @open="go('workflows')"
            />
            <HomeFitRecents
              :items="recent"
              :look="plan.recents"
              :cover-kind="coverKind"
              :columns="plan.recentsCols"
              :max="plan.recentsMax"
            />
          </section>
          <MarBuildsRow
            v-else-if="part === 'builds'"
            class="hf-sec hf-builds"
            :look="plan.builds"
            data-home-section="builds"
          />
        </template>
      </div>
    </div>
  </div>
</template>

<style>
.hf {
  --hf-gap: clamp(16px, 2.6vh, 28px);
  --hf-tile: 160px;
  --hf-shelf: clamp(112px, 10vw, 148px);
  --home-strip-h: var(--hf-tile);
  --home-strip-ratio: 1;
  --home-strip-gap: 10px;
  container: hf / inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--hf-gap);
  padding: clamp(14px, 2.4vh, 28px) 0 clamp(16px, 2.4vh, 28px);
}
.hf.is-compact {
  --hf-tile: clamp(112px, min(11vw, (100vh - 480px) / 2), 240px);
}
.hf.is-tabs {
  --hf-tile: clamp(150px, min(18vw, 100vh - 530px), 280px);
}
.hf.is-rail {
  --hf-tile: clamp(150px, min(17vw, (100vh - 270px) / 2), 280px);
  --hf-rec-row: clamp(44px, 5.8vh, 56px);
}
.hf.is-pairs {
  --hf-tile: clamp(140px, min(14vw, 100vh - 540px), 260px);
}
.hf.is-shelves {
  --hf-tile: clamp(120px, min(14vw, (100vh - 400px) / 2), 240px);
}
.hf.is-hero {
  --hf-tile: clamp(150px, 100vh - 490px - 9vw, 340px);
  --hf-tile-sm: clamp(104px, 9vw, 168px);
}
.hf.is-list {
  --hf-tile: clamp(104px, min(11vw, (100vh - 520px) / 2), 200px);
}
.hf.is-welcome {
  --hf-tile: clamp(104px, min(10vw, (100vh - 520px) / 2), 180px);
}
.hf.is-grid {
  --hf-mini-w: calc(2 * var(--hf-tile) + 10px);
}
:root .proto-ui.proto-ui.proto-ui .hf .mar-strip-name {
  right: 12px;
  bottom: 13px;
  left: 12px;
}
:root .proto-ui.proto-ui.proto-ui .hf .mar-strip-name.has-size {
  right: 70px;
}
:root .proto-ui.proto-ui.proto-ui .hf .mar-strip-size {
  right: 12px;
  bottom: 13px;
}
.hf.is-hero .hf-apps {
  --home-strip-h: var(--hf-tile-sm);
}

.hf-top {
  display: flex;
  min-width: 0;
  align-items: center;
  justify-content: space-between;
  gap: 24px;
}
:root .proto-ui.proto-ui.proto-ui .hf-hello {
  min-width: 0;
  margin: 0;
  padding: 0;
  overflow: hidden;
  font-size: clamp(20px, 0.8vw + 12px, 26px);
  font-weight: 600;
  text-overflow: ellipsis;
  white-space: nowrap;
  line-height: 1.2;
  letter-spacing: -0.02em;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .hf .hf-search.mar-smart-slot {
  width: min(48%, 560px);
  max-width: none;
  flex-shrink: 0;
  margin: 0;
}
.hf.top-search .hf-top,
.hf.top-hero .hf-top {
  flex-direction: column;
  justify-content: center;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .hf.top-search .hf-search.mar-smart-slot {
  width: min(100%, 720px);
}
:root .proto-ui.proto-ui.proto-ui .mar-home .hf.top-hero .hf-search.mar-smart-slot {
  width: min(100%, 720px);
}
:root .proto-ui.proto-ui.proto-ui .hf.top-hero .hf-hello {
  padding-top: clamp(4px, 3vh, 40px);
  font-size: clamp(26px, 1.6vw + 12px, 38px);
  text-align: center;
  white-space: normal;
}
.hf.top-hero .hf-top {
  gap: clamp(12px, 2vh, 20px);
}
@container hf (max-width: 760px) {
  .hf.top-line .hf-top {
    flex-direction: column;
    align-items: stretch;
    gap: 12px;
  }
  :root .proto-ui.proto-ui.proto-ui .mar-home .hf .hf-search.mar-smart-slot {
    width: 100%;
  }
}

.hf-body,
.hf-group {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: var(--hf-gap);
}
:root .proto-ui.proto-ui.proto-ui .hf .hf-sec {
  min-width: 0;
  margin-top: 0;
}
:root .proto-ui.proto-ui.proto-ui .hf :is(.hsh, .mar-strip-head) {
  margin-bottom: 8px;
}

.hf.body-rail .hf-body {
  display: grid;
  grid-template-columns: minmax(0, 1fr) clamp(272px, 26%, 380px);
  align-items: start;
  column-gap: clamp(24px, 2.6vw, 40px);
}
.hf.body-pairs .hf-band {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  align-items: start;
  column-gap: clamp(20px, 2.4vw, 36px);
}
@container hf (max-width: 840px) {
  .hf.body-rail .hf-body,
  .hf.body-pairs .hf-band {
    display: flex;
    flex-direction: column;
  }
}

.hf.body-shelves .hf-sec,
.hf.body-shelves .hf-sec .mar-strip {
  min-width: 0;
}
:root
  .proto-ui.proto-ui.proto-ui
  .hf.body-shelves
  :is(.hf-tpl .mar-strip, .hf-apps .mar-strip, .hf-rec, .hf-builds) {
  display: grid;
  grid-template-columns: var(--hf-shelf) minmax(0, 1fr);
  align-items: start;
  column-gap: 16px;
}
:root .proto-ui.proto-ui.proto-ui .hf.body-shelves :is(.hsh, .mar-strip-head) {
  height: auto;
  flex-direction: column;
  align-items: flex-start;
  justify-content: flex-start;
  gap: 4px;
  margin: 0;
  padding-top: 4px;
}
.hf.body-shelves .hf-rec > :not(.hsh),
.hf.body-shelves .hf-builds > div {
  min-width: 0;
}

:root .proto-ui.proto-ui.proto-ui .hf.is-grid .hf-builds .mbr-grid.mbr-grid {
  display: grid;
  grid-template-columns: repeat(var(--hf-cols), minmax(0, 1fr));
  gap: 10px;
}
:root .proto-ui.proto-ui.proto-ui .hf.is-grid .hf-builds .mbr-grid > * {
  grid-column: span var(--hf-bspan);
}
</style>
