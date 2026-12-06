<script setup lang="ts">
import {
  computed,
  onBeforeUnmount,
  onMounted,
  reactive,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useResizeObserver, useTimeoutFn } from '@vueuse/core'
import { ArrowUpRight, Workflow } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import Skeleton from '@comfyorg/design-system/skeleton/Skeleton'
import BasePagination from '../components/ui/BasePagination.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import { useVirtualMasonry } from '../composables/useVirtualMasonry'
import type { AppBadge, CatalogWorkflow } from '../types/ipc'
import AppBadges from './AppBadges.vue'
import { badgeDescriptionIds } from './appCardBadges'
import {
  activeFilterCount,
  ALL_WORKFLOWS,
  filterWorkflows,
  mostUsesOf,
  sortWorkflows,
  type BrowsePick,
  type CardSize,
  type WorkflowFilters,
  type WorkflowSort
} from './exploreWorkflows'
import {
  lastShownCatalogWorkflows,
  rememberShownCatalogWorkflows,
  sameCatalogWorkflows
} from './shownCatalogWorkflows'
import { useWorkflowLabels } from './useWorkflowLabels'
import { workflowBadges, workflowPills } from './workflowBadges'

type LoadState = 'loading' | 'ready' | 'failed'

interface LanesByWidth {
  narrow: number
  wide: number
  wider: number
}

const SKELETON_CARD_COUNT = 8
const SKELETON_DELAY_MS = 300
const THUMBNAIL_RETRY_MS = 1500
const PAGE_SIZES = [50, 100, 200] as const
const DEFAULT_PAGE_SIZE = 100
const WIDE_CONTAINER_PX = 880
const WIDER_CONTAINER_PX = 1000
const LANES: Record<CardSize, LanesByWidth> = {
  small: { narrow: 2, wide: 4, wider: 5 },
  medium: { narrow: 2, wide: 3, wider: 4 },
  large: { narrow: 1, wide: 2, wider: 3 }
}
const CARD_GAP = 14
const COVER_HEIGHT_PER_WIDTH = 316 / 505

const {
  query,
  filters,
  browse = ALL_WORKFLOWS,
  sort = 'recommended',
  size = 'medium',
  scrollElement
} = defineProps<{
  query: string
  filters: WorkflowFilters
  browse?: BrowsePick
  sort?: WorkflowSort
  size?: CardSize
  scrollElement: HTMLElement | null
}>()

const emit = defineEmits<{
  'open-workflow': [workflow: CatalogWorkflow, position: number]
  'clear-search': []
  'clear-filters': []
  loaded: [workflows: CatalogWorkflow[], complete: boolean]
}>()

const { t, locale } = useI18n()
const labels = useWorkflowLabels()
const openedAt = Date.now()

const scroller = computed(() => scrollElement)
const frame = useTemplateRef<HTMLElement>('frame')
const containerWidth = shallowRef(0)
function measureContainer(): void {
  containerWidth.value = frame.value?.clientWidth ?? 0
}
onMounted(measureContainer)
useResizeObserver(frame, measureContainer)
const lanes = computed(() => {
  const forSize = LANES[size]
  if (containerWidth.value >= WIDER_CONTAINER_PX) return forSize.wider
  if (containerWidth.value >= WIDE_CONTAINER_PX) return forSize.wide
  return forSize.narrow
})
const skeletonStyle = computed(() => ({
  gridTemplateColumns: `repeat(${lanes.value}, minmax(0, 1fr))`
}))
const filtered = computed(() => activeFilterCount(filters) > 0)

const shownBefore = lastShownCatalogWorkflows(locale.value)
const state = ref<LoadState>(shownBefore ? 'ready' : 'loading')
const workflows = ref<CatalogWorkflow[]>(shownBefore ?? [])
const partialListFailed = ref(false)
const skeletonsDue = ref(false)
const { start: waitForSkeletons } = useTimeoutFn(
  () => (skeletonsDue.value = true),
  SKELETON_DELAY_MS,
  { immediate: false }
)
const thumbnailsThatFailed = reactive(new Set<string>())
const thumbnailsLoaded = reactive(new Set<string>())
const thumbnailsRetried = reactive(new Set<string>())

function thumbnailAttempt(id: string): number {
  return thumbnailsRetried.has(id) ? 2 : 1
}

function thumbnailFailed(id: string): void {
  if (thumbnailsRetried.has(id)) {
    thumbnailsThatFailed.add(id)
    return
  }
  setTimeout(() => thumbnailsRetried.add(id), THUMBNAIL_RETRY_MS)
}
const keyboardFocusedId = ref<string | null>(null)
const badgeIdPrefix = useId()

function badgeIdPrefixFor(workflow: CatalogWorkflow): string {
  return `${badgeIdPrefix}-${workflow.id}`
}

function badgesDescribing(workflow: CatalogWorkflow, badges: AppBadge[]): string | undefined {
  return badgeDescriptionIds(badgeIdPrefixFor(workflow), badges)
}

function noteCardFocus(workflow: CatalogWorkflow, event: FocusEvent): void {
  const card = event.currentTarget
  keyboardFocusedId.value =
    card instanceof HTMLElement && card.matches(':focus-visible') ? workflow.id : null
}

function glassPictureFor(workflow: CatalogWorkflow): string | null {
  return thumbnailsThatFailed.has(workflow.id) ? null : workflow.thumbnailUrl
}

const page = ref(1)
const pageSize = ref(DEFAULT_PAGE_SIZE)

const mostUses = computed(() => mostUsesOf(workflows.value))
const matchingWorkflows = computed(() =>
  sortWorkflows(filterWorkflows(workflows.value, filters, query, browse), sort, locale.value, {
    query,
    now: openedAt,
    mostUses: mostUses.value
  })
)
const pageWorkflows = computed(() =>
  matchingWorkflows.value.slice((page.value - 1) * pageSize.value, page.value * pageSize.value)
)

const { cards, galleryStyle, cardStyle, measureCard, scrollToTop } = useVirtualMasonry({
  scroller,
  gallery: useTemplateRef<HTMLElement>('gallery'),
  count: () => pageWorkflows.value.length,
  itemKey: (index) => pageWorkflows.value[index]?.id ?? `workflow:${index}`,
  estimateHeight: (_index, columnWidth) => columnWidth * COVER_HEIGHT_PER_WIDTH,
  lanes,
  gap: CARD_GAP,
  relayoutWhen: pageWorkflows
})

const workflowCards = computed(() =>
  cards.value.flatMap((card) => {
    const workflow = pageWorkflows.value[card.index]
    if (!workflow) return []
    const badges = workflowBadges(workflow, t, openedAt)
    const pills = workflowPills(workflow).map((pill) => ({
      kind: pill.kind,
      text: labels.pill(pill)
    }))
    return [{ card, workflow, badges, pills }]
  })
)

const listShape = computed(() =>
  [query, JSON.stringify(browse), sort, JSON.stringify(filters), pageSize.value].join('\n')
)
watch(listShape, () => {
  page.value = 1
  scrollToTop()
})
watch(page, () => scrollToTop())

const lastPage = computed(() =>
  Math.max(1, Math.ceil(matchingWorkflows.value.length / pageSize.value))
)

let loading = false
let showingArrivingPages = false
let stopArrivingPages: (() => void) | null = null

function showArrivingPages(list: CatalogWorkflow[]): void {
  if (!loading || (state.value === 'ready' && !showingArrivingPages)) return
  showingArrivingPages = true
  workflows.value = list
  state.value = 'ready'
  emit('loaded', list, false)
}

function showWorkflows(list: CatalogWorkflow[], shownIn: string, fresh: boolean): void {
  if (shownIn !== locale.value) return
  showingArrivingPages = false
  partialListFailed.value = false
  rememberShownCatalogWorkflows(shownIn, list)
  if (state.value === 'ready' && sameCatalogWorkflows(workflows.value, list)) {
    if (fresh) emit('loaded', list, true)
    return
  }
  workflows.value = list
  state.value = 'ready'
  if (page.value > lastPage.value) page.value = lastPage.value
  emit('loaded', list, fresh)
}

async function showSavedWorkflows(): Promise<void> {
  const shownIn = locale.value
  try {
    const saved = await window.api.savedCatalogWorkflows()
    if (saved && (state.value !== 'ready' || showingArrivingPages)) {
      showWorkflows(saved, shownIn, !loading)
    }
  } catch {}
}

async function loadWorkflows(): Promise<void> {
  const shownIn = locale.value
  loading = true
  partialListFailed.value = false
  if (state.value !== 'ready') {
    state.value = 'loading'
    skeletonsDue.value = false
    waitForSkeletons()
    void showSavedWorkflows()
  }
  try {
    showWorkflows(await window.api.listCatalogWorkflows(), shownIn, true)
  } catch {
    if (shownIn !== locale.value) return
    if (state.value !== 'ready') state.value = 'failed'
    else if (showingArrivingPages) partialListFailed.value = true
    else emit('loaded', workflows.value, true)
  } finally {
    if (shownIn === locale.value) loading = false
  }
}

watch(locale, () => void loadWorkflows())

onMounted(() => {
  if (shownBefore) emit('loaded', shownBefore, false)
  stopArrivingPages = window.api.onCatalogWorkflowsArriving(showArrivingPages)
  void loadWorkflows()
})

onBeforeUnmount(() => stopArrivingPages?.())
</script>

<template>
  <div ref="frame" class="min-w-0">
    <div
      v-if="state === 'ready' && partialListFailed"
      class="mb-4 flex items-center gap-3 rounded-card bg-white/5 px-4 py-3"
      role="alert"
      data-testid="workflows-partly-failed"
    >
      <div class="flex min-w-0 flex-1 flex-col gap-0.5">
        <span class="text-ui font-semibold text-foreground">{{
          t('workflows.partlyFailedTitle')
        }}</span>
        <span class="text-ui text-muted-foreground">{{ t('workflows.failedBody') }}</span>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="md"
        data-testid="workflows-retry"
        @click="loadWorkflows"
      >
        {{ t('apps.retry') }}
      </Button>
    </div>

    <template v-if="state === 'loading'">
      <ul
        v-if="skeletonsDue"
        class="m-0 grid list-none gap-3.5 p-0"
        :style="skeletonStyle"
        aria-busy="true"
        data-testid="workflows-loading"
      >
        <li v-for="card in SKELETON_CARD_COUNT" :key="card" class="min-w-0">
          <Skeleton class="aspect-[505/316] w-full rounded-card" />
        </li>
      </ul>
    </template>

    <div
      v-else-if="state === 'failed'"
      class="flex flex-col items-center justify-center gap-3 pt-24 text-center"
      data-testid="workflows-failed"
    >
      <h2 class="m-0 text-heading font-semibold text-foreground">
        {{ t('workflows.failedTitle') }}
      </h2>
      <p class="m-0 max-w-90 text-ui text-muted-foreground">{{ t('workflows.failedBody') }}</p>
      <Button
        type="button"
        variant="secondary"
        size="md"
        class="mt-1"
        data-testid="workflows-retry"
        @click="loadWorkflows"
      >
        {{ t('apps.retry') }}
      </Button>
    </div>

    <EmptyState
      v-else-if="workflows.length === 0"
      class="pt-24"
      data-testid="workflows-empty"
      :icon="Workflow"
      :title="t('workflows.emptyTitle')"
      :text="t('workflows.emptyBody')"
    />

    <EmptyState
      v-else-if="matchingWorkflows.length === 0"
      class="pt-24"
      data-testid="workflows-no-matches"
      :icon="Workflow"
      :title="t('common.nothingMatches')"
      :text="
        query.trim()
          ? t('workflows.noMatches', { query: query.trim() })
          : t('workflows.noFilterMatches')
      "
    >
      <div class="flex items-center gap-2">
        <Button
          v-if="query.trim()"
          type="button"
          variant="secondary"
          size="md"
          class="px-3 text-[13px]/5"
          data-testid="workflows-clear-search"
          @click="emit('clear-search')"
        >
          {{ t('common.clearSearch') }}
        </Button>
        <Button
          v-if="filtered"
          type="button"
          variant="secondary"
          size="md"
          class="px-3 text-[13px]/5"
          data-testid="workflows-clear-filters"
          @click="emit('clear-filters')"
        >
          {{ t('workflows.filters.clear') }}
        </Button>
      </div>
    </EmptyState>

    <template v-else>
      <ul
        ref="gallery"
        class="m-0 list-none p-0"
        :style="galleryStyle"
        data-testid="workflows-grid"
      >
        <li
          v-for="{ card, workflow, badges, pills } in workflowCards"
          :key="String(card.key)"
          :ref="measureCard"
          :data-index="card.index"
          :style="cardStyle(card)"
        >
          <button
            type="button"
            class="group relative block aspect-[505/316] w-full cursor-pointer overflow-hidden rounded-card border-0 bg-[rgb(235_235_235/0.05)] p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring"
            :aria-describedby="badgesDescribing(workflow, badges)"
            :data-testid="`workflow-card-${workflow.id}`"
            @click="emit('open-workflow', workflow, (page - 1) * pageSize + card.index)"
            @focus="noteCardFocus(workflow, $event)"
            @blur="keyboardFocusedId = null"
          >
            <span
              class="absolute inset-0 block overflow-hidden transition-transform duration-600 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.04] group-focus-visible:scale-[1.04] motion-reduce:transition-none motion-reduce:group-hover:scale-100 motion-reduce:group-focus-visible:scale-100"
            >
              <template v-if="workflow.thumbnailUrl && !thumbnailsThatFailed.has(workflow.id)">
                <Skeleton
                  v-if="!thumbnailsLoaded.has(workflow.id)"
                  class="absolute inset-0 size-full rounded-none motion-reduce:animate-none"
                  data-testid="workflow-cover-loading"
                />
                <img
                  :key="thumbnailAttempt(workflow.id)"
                  :src="workflow.thumbnailUrl"
                  :data-attempt="thumbnailAttempt(workflow.id)"
                  alt=""
                  loading="lazy"
                  class="relative block size-full object-cover transition-opacity duration-300 motion-reduce:transition-none"
                  :class="thumbnailsLoaded.has(workflow.id) ? 'opacity-100' : 'opacity-0'"
                  @load="thumbnailsLoaded.add(workflow.id)"
                  @error="thumbnailFailed(workflow.id)"
                />
              </template>
              <span
                v-else
                class="flex size-full items-center justify-center text-subtle-foreground"
                data-testid="workflow-card-no-cover"
              >
                <Workflow :size="28" :stroke-width="1.5" aria-hidden="true" />
              </span>
            </span>
            <AppBadges
              v-if="badges.length"
              :badges="badges"
              :description-id-prefix="badgeIdPrefixFor(workflow)"
              :revealed="keyboardFocusedId === workflow.id"
              :glass-picture="glassPictureFor(workflow)"
              class="absolute top-2 left-2 max-w-[calc(100%-1rem)]"
            />
            <span
              v-if="thumbnailsLoaded.has(workflow.id)"
              class="pointer-events-none absolute inset-0 bg-[linear-gradient(to_top,rgb(0_0_0/0.8),rgb(0_0_0/0.65)_40%,transparent_75%)]"
              aria-hidden="true"
              data-testid="workflow-tile-scrim"
            />
            <span
              class="absolute top-3 right-3 grid size-8 scale-90 place-items-center rounded-[9px] bg-white/20 text-white opacity-0 backdrop-blur-[14px] backdrop-saturate-150 transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-100 group-hover:opacity-100 group-hover:delay-100 group-focus-visible:scale-100 group-focus-visible:opacity-100 motion-reduce:scale-100 motion-reduce:transition-none"
              aria-hidden="true"
              data-testid="workflow-tile-go"
            >
              <ArrowUpRight :size="16" :stroke-width="2.25" />
            </span>
            <span class="absolute inset-x-3 bottom-3 flex flex-col-reverse gap-1">
              <span
                class="truncate px-0.5 text-sm/[17px] font-semibold text-white"
                data-testid="workflow-tile-title"
                >{{ workflow.title }}</span
              >
              <span
                v-if="pills.length"
                class="flex h-4 min-w-0 items-center gap-1.5 overflow-hidden px-0.5 text-xs/4 whitespace-nowrap text-white/70"
                data-testid="workflow-tile-pills"
              >
                <template v-for="(pill, index) in pills" :key="pill.kind">
                  <span v-if="index > 0" class="text-white/40" aria-hidden="true">·</span>
                  <span
                    class="inline-flex min-w-0 items-center gap-1"
                    :data-pill="pill.kind"
                    data-testid="workflow-tile-pill"
                  >
                    <span class="truncate">{{ pill.text }}</span>
                  </span>
                </template>
              </span>
            </span>
          </button>
        </li>
      </ul>
      <BasePagination
        v-model:page="page"
        v-model:page-size="pageSize"
        :total="matchingWorkflows.length"
        :page-sizes="PAGE_SIZES"
        :page-size-label="t('workflows.perPage')"
        test-id-prefix="workflows"
      />
    </template>
  </div>
</template>
