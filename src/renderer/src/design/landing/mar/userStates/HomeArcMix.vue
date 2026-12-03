<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, watch } from 'vue'
import { ChevronLeft, ChevronRight } from 'lucide-vue-next'
import { go } from '../../useProto'
import ExampleArc from './ExampleArc.vue'
import AppStrip from '../home/AppStrip.vue'
import HomeLoadFailed from '../offline/HomeLoadFailed.vue'
import { offline } from '../offline/connection'
import ScrollRow from '../../ui/ScrollRow.vue'
import SectionHeader from '../../ui/SectionHeader.vue'
import WorkflowCard from '../WorkflowCard.vue'
import MarSeg from '../pages/MarSeg.vue'
import {
  FEATURED,
  arcApps,
  arcTemplates,
  featuredTemplates,
  interleave,
  type ArcItem
} from './arcItems'
import { homeArcMix } from './homeArcMix'
import { exploreStart } from '../explore/exploreStart'
import { exploreRows } from '../home/exploreRows'
import { openCatalog } from '../explore/catalogNav'
import { can } from '../../milestones'
import { CURATED_ROWS, type CuratedRowId } from '../explore/hubCatalog'
import { curatedTemplates, homeTemplates } from './arcItems'
import { homeWfRow } from '../home/homeWfRow'
import { catalogName, catalogNoun } from '../shell/sidebarSections'
import { isCuratedRowId, startCollection } from '../explore/curatedRows'

const { full = false, only } = defineProps<{ full?: boolean; only?: 'workflows' | 'apps' }>()

/**
 * Milestone 3's Home stage: the apps arc plus the Hub's templates, in the
 * layout picked in UI Playground › Apps and templates. The arc keeps a featured
 * set (about ten); everything else is one click away in Explore.
 */
const kind = ref<'apps' | 'templates'>('templates')
const KINDS = computed<{ value: 'apps' | 'templates'; label: string }[]>(() => [
  { value: 'templates', label: catalogName.value },
  { value: 'apps', label: 'Apps' }
])

type Topic = 'all' | ArcItem['topic']
const topic = ref<Topic>('all')
const ARC_APPS = arcApps()
const ARC_TEMPLATES = arcTemplates()
const FEATURED_TEMPLATES = featuredTemplates()
const EVERY = [...ARC_APPS, ...ARC_TEMPLATES]
const TOPICS = computed(() =>
  (
    [
      { value: 'all', label: 'All' },
      { value: 'image', label: 'Image' },
      { value: 'video', label: 'Video' },
      { value: '3d', label: '3D' },
      { value: 'audio', label: 'Audio' }
    ] as { value: Topic; label: string }[]
  ).filter((t) => t.value === 'all' || EVERY.filter((x) => x.topic === t.value).length >= 3)
)

const mix = computed(() => homeArcMix.id)
const byTopic = computed(() => mix.value === 'topics' || mix.value === 'topics-kind')

const items = computed<ArcItem[]>(() => {
  switch (mix.value) {
    case 'tabs':
      return (kind.value === 'apps' ? ARC_APPS : ARC_TEMPLATES).slice(0, FEATURED)
    case 'mixed':
      return interleave(ARC_APPS, ARC_TEMPLATES, FEATURED)
    case 'row':
      return ARC_APPS
    case 'topics':
    case 'topics-kind': {
      const apps = ARC_APPS.filter((x) => topic.value === 'all' || x.topic === topic.value)
      const flows = ARC_TEMPLATES.filter((x) => topic.value === 'all' || x.topic === topic.value)
      return interleave(apps, flows, FEATURED)
    }
  }
  return ARC_APPS
})

const exploreTabs = computed(() => full && mix.value === 'tabs')
const twoRows = computed(
  () => exploreTabs.value && can.value.onboarding && exploreRows.id === 'rows'
)
const FEATURED_APPS = ARC_APPS.slice(0, FEATURED)
const releaseArc = computed(() =>
  can.value.v1 || kind.value === 'apps'
    ? { on: 'apps' as const, items: FEATURED_APPS, label: 'See all apps' }
    : { on: 'templates' as const, items: ARC_TEMPLATES.slice(0, FEATURED), label: '' }
)

const allLabel = computed(() => {
  if (exploreTabs.value) return ''
  if (mix.value === 'tabs')
    return kind.value === 'apps' ? 'See all apps' : `See all ${catalogNoun.value}`
  if (byTopic.value && topic.value !== 'all')
    return `See all ${TOPICS.value.find((t) => t.value === topic.value)?.label}`
  if (mix.value === 'row') return 'See all apps'
  return 'Explore all'
})

const listsApps = computed(
  () => mix.value === 'row' || (mix.value === 'tabs' && shown.value.on === 'apps')
)

function seeAll(on: 'apps' | 'templates'): void {
  openCatalog(on)
}
const curatedRows = computed(() =>
  CURATED_ROWS.map((r) => ({ id: r.id, label: r.label, items: curatedTemplates(r.id) })).filter(
    (r) => r.items.length
  )
)
const HOME_TEMPLATES = homeTemplates()
const WF_TABS: { value: CuratedRowId; label: string }[] = [
  { value: 'trending', label: 'Trending' },
  { value: 'new', label: 'Newest' },
  { value: 'popular', label: 'Popular' }
]
const wfTab = ref('trending')
const wfRow = computed<CuratedRowId>(() => (isCuratedRowId(wfTab.value) ? wfTab.value : 'trending'))
const switchItems = computed(() => curatedTemplates(wfRow.value))
function seeCurated(id: CuratedRowId): void {
  startCollection.value = id
  openCatalog('templates')
}
function openExplore(): void {
  if (can.value.catalogPages) return openCatalog(mix.value === 'tabs' ? kind.value : 'templates')
  exploreStart.value = can.value.library && mix.value === 'tabs' ? kind.value : null
  go('explore')
}
const allOn = computed<'apps' | 'templates'>(() =>
  mix.value === 'tabs' && kind.value === 'templates' ? 'templates' : 'apps'
)

/**
 * Switching tabs (or chips) swaps the whole arc: the old cards fade down,
 * the new ones' front pictures load out of sight, then the arc fades back
 * up with them in place. The arc never shows half-loaded or jumping cards.
 */
const OUT_MS = 150
const PRELOAD_MAX_MS = 350
const next = computed(() => ({ items: items.value, label: allLabel.value, on: allOn.value }))
const shown = shallowRef(next.value)
const leaving = ref(false)
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
function preload(list: ArcItem[]): Promise<unknown> {
  // The front card and two each side are what shows first.
  const near = [...list.slice(0, 3), ...list.slice(-2)]
  const decoded = Promise.all(
    near.map((x) => {
      const img = new Image()
      img.src = x.src
      return img.decode().catch(() => {})
    })
  )
  return Promise.race([decoded, wait(PRELOAD_MAX_MS)])
}
let swap = 0
watch(
  () => next.value.items,
  async () => {
    const id = ++swap
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches
    leaving.value = !reduce
    await Promise.all([reduce ? null : wait(OUT_MS), preload(next.value.items)])
    if (id !== swap) return
    shown.value = next.value
    await nextTick()
    requestAnimationFrame(() => {
      if (id === swap) leaving.value = false
    })
  }
)
watch(
  () => [next.value.label, next.value.on],
  () => {
    if (shown.value.items === next.value.items) shown.value = next.value
  }
)

const stripTabs = computed<{ value: string; label: string }[]>(() => {
  if (mix.value === 'tabs') return KINDS.value
  if (byTopic.value) return TOPICS.value
  return []
})
const stripTitle = computed(() => {
  if (mix.value === 'tabs') return `Apps and ${catalogNoun.value}`
  if (byTopic.value) return 'Use case'
  if (mix.value === 'mixed') return `Apps and ${catalogNoun.value}`
  return 'Apps'
})
const stripTab = computed<string>({
  get: () => (mix.value === 'tabs' ? kind.value : topic.value),
  set: (v) => {
    if (mix.value === 'tabs') kind.value = v === 'templates' ? 'templates' : 'apps'
    else topic.value = TOPICS.value.find((t) => t.value === v)?.value ?? 'all'
  }
})

const row = ref<InstanceType<typeof ScrollRow> | null>(null)
function scrollRow(by: number): void {
  const el = (row.value?.$el as HTMLElement | undefined) ?? null
  el?.scrollBy({ left: by * el.clientWidth * 0.8, behavior: 'smooth' })
}
</script>

<template>
  <div v-if="can.release" class="mar-arcmix">
    <div v-if="!can.v1" class="mar-arcmix-picker">
      <MarSeg v-model="kind" :options="KINDS" label="Show" />
    </div>
    <div
      class="mar-arcmix-stage"
      :data-home-tour="releaseArc.on === 'apps' ? 'apps-carousel' : undefined"
    >
      <HomeLoadFailed v-if="offline" :kind="releaseArc.on === 'apps' ? 'apps' : 'workflows'" />
      <ExampleArc
        v-else
        :key="releaseArc.on"
        :items="releaseArc.items"
        :all-label="releaseArc.label"
        full
        @all="seeAll('apps')"
      />
    </div>
  </div>
  <div v-else-if="only" class="mar-arcmix">
    <HomeLoadFailed v-if="offline" :kind="only" />
    <div v-else-if="only === 'workflows' && homeWfRow.id === 'rows'" class="mar-arcmix-curated">
      <AppStrip
        v-for="r in curatedRows"
        :key="r.id"
        :items="r.items"
        all-label=""
        :title="r.label"
        :heading="r.label"
        corner
        :data-curated-row="r.id"
        @heading="seeCurated(r.id)"
      />
    </div>
    <AppStrip
      v-else-if="only === 'workflows' && homeWfRow.id === 'switch'"
      v-model:tab="wfTab"
      :items="switchItems"
      all-label=""
      :title="catalogName"
      :heading="catalogName"
      see-all="See all"
      :tabs="WF_TABS"
      corner
      :data-curated-row="wfRow"
      @heading="seeCurated(wfRow)"
    />
    <AppStrip
      v-else-if="only === 'workflows'"
      :items="HOME_TEMPLATES"
      all-label=""
      :title="catalogName"
      :heading="catalogName"
      see-all="See all"
      corner
      data-home-wf="one"
      @heading="seeAll('templates')"
    />
    <AppStrip
      v-else
      :items="FEATURED_APPS"
      all-label=""
      title="Apps"
      heading="Apps"
      :see-all="homeWfRow.id === 'rows' ? '' : 'See all'"
      corner
      data-home-tour="apps-carousel"
      @heading="seeAll('apps')"
    />
  </div>
  <div v-else-if="twoRows" class="mar-arcmix mar-arcmix-rows">
    <HomeLoadFailed v-if="offline" kind="workflows" />
    <template v-else>
      <AppStrip
        :items="FEATURED_TEMPLATES"
        all-label=""
        :title="catalogName"
        :heading="catalogName"
        corner
        @heading="seeAll('templates')"
      />
      <AppStrip
        class="mar-arcmix-next"
        :items="FEATURED_APPS"
        all-label=""
        title="Apps"
        heading="Apps"
        corner
        data-home-tour="apps-carousel"
        @heading="seeAll('apps')"
      />
    </template>
  </div>
  <div v-else class="mar-arcmix">
    <div v-if="!full && mix === 'tabs'" class="mar-arcmix-picker">
      <MarSeg v-model="kind" :options="KINDS" label="Show" />
    </div>
    <div
      v-else-if="!full && byTopic"
      class="mar-arcmix-picker"
      role="tablist"
      aria-label="Use case"
    >
      <button
        v-for="t in TOPICS"
        :key="t.value"
        type="button"
        role="tab"
        class="mar-arcmix-chip"
        :aria-selected="topic === t.value"
        @click="topic = t.value"
      >
        {{ t.label }}
      </button>
    </div>

    <div
      class="mar-arcmix-stage"
      :class="leaving && !full && 'is-leaving'"
      :data-home-tour="listsApps ? 'apps-carousel' : undefined"
    >
      <HomeLoadFailed
        v-if="offline"
        :kind="mix === 'tabs' && kind === 'templates' ? 'workflows' : 'apps'"
      />
      <template v-else-if="full">
        <AppStrip
          v-model:tab="stripTab"
          :items="shown.items"
          :all-label="shown.label"
          :title="stripTitle"
          :tabs="stripTabs"
          :leaving="leaving"
          :heading="exploreTabs ? 'Explore' : ''"
          :corner="exploreTabs"
          @all="seeAll(shown.on)"
          @heading="openExplore()"
        />
      </template>
      <ExampleArc
        v-else
        :items="shown.items"
        :all-label="shown.label"
        :chip="mix === 'topics-kind' ? 'kind' : 'topic'"
        :full="full"
        @all="seeAll(shown.on)"
      />
    </div>

    <section v-if="mix === 'row'" class="mar-arcmix-row">
      <SectionHeader
        class="mar-sec"
        :title="catalogName"
        :link="`See all ${catalogNoun}`"
        @link="seeAll('templates')"
      >
        <template #controls>
          <span class="mar-arcmix-steps">
            <button type="button" :aria-label="`Previous ${catalogNoun}`" @click="scrollRow(-1)">
              <ChevronLeft :size="16" />
            </button>
            <button type="button" :aria-label="`Next ${catalogNoun}`" @click="scrollRow(1)">
              <ChevronRight :size="16" />
            </button>
          </span>
        </template>
      </SectionHeader>
      <ScrollRow ref="row" :columns="5" :min="180">
        <WorkflowCard
          v-for="w in ARC_TEMPLATES"
          :key="w.id"
          :src="w.src"
          :title="w.label"
          :meta="w.does"
          @open="w.open()"
        />
      </ScrollRow>
    </section>
  </div>
</template>

<style>
.mar-arcmix-stage {
  transition:
    opacity 260ms cubic-bezier(0.22, 1, 0.36, 1),
    transform 360ms cubic-bezier(0.22, 1, 0.36, 1);
}
.mar-arcmix-stage.is-leaving {
  opacity: 0;
  transform: translateY(6px) scale(0.985);
  transition-duration: 150ms;
  transition-timing-function: ease-in;
}
@media (prefers-reduced-motion: reduce) {
  .mar-arcmix-stage {
    transition: none;
  }
}
.mar-arcmix-picker {
  display: flex;
  justify-content: center;
  gap: 6px;
  margin-bottom: 14px;
}
:root .proto-ui.proto-ui.proto-ui .mar-arcmix-chip {
  width: auto;
  height: 28px;
  padding: 0 12px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  transition:
    background-color 140ms ease,
    color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-arcmix-chip:hover {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-arcmix-chip[aria-selected='true'] {
  background: var(--color-base-foreground);
  color: var(--color-base-background);
}
.mar-arcmix-row {
  margin-top: 28px;
}
.mar-arcmix-curated {
  display: flex;
  flex-direction: column;
  gap: 40px;
}
.mar-arcmix-rows .mar-arcmix-next {
  margin-top: 40px;
}
.mar-arcmix-steps {
  display: inline-flex;
  gap: 2px;
}
:root .proto-ui.proto-ui.proto-ui .mar-arcmix-steps button {
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 8px;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-arcmix-steps button:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-base-foreground);
}
</style>
