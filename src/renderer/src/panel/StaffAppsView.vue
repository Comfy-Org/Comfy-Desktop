<script setup lang="ts">
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import { useI18n } from 'vue-i18n'
import { AppWindow, Search, X } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import PopoverContent from '@comfyorg/design-system/popover/PopoverContent'
import AppCardTile from './AppCardTile.vue'
import BaseInput from '../components/ui/BaseInput.vue'
import EmptyState from '../components/ui/EmptyState.vue'
import { PAGE_SPOTLIGHT_CLASS } from '../lib/pageSpotlight'
import { badgeDescriptionIds } from './appCardBadges'
import { hiddenAppBadges } from './hiddenAppBadges'
import {
  facetsOf,
  filterApps,
  groupByStage,
  isFiltered,
  noStaffAppFilters,
  STAGES,
  TAG_GROUPS,
  tagsIn,
  toggleTag,
  type StaffAppFilters,
  type TagCount,
  type TagGroup
} from './staffAppFilters'
import type { AppCard, HiddenAppCard, HiddenAppStage } from '../types/ipc'

interface StageChoice {
  id: HiddenAppStage | 'all'
  stage: HiddenAppStage | null
  count: number
}

interface TagRow {
  group: TagGroup
  options: TagCount[]
}

const { apps } = defineProps<{ apps: HiddenAppCard[] }>()

const emit = defineEmits<{
  'open-app': [app: AppCard]
  'open-draft': [app: HiddenAppCard]
  'open-hub-page': [app: HiddenAppCard]
}>()

const { t } = useI18n()

const CHIP_CLASS =
  'inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[10px] border-0 px-3 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
const PICKED_CLASS = 'bg-foreground text-background'
const UNPICKED_CLASS = 'bg-white/7 text-muted-foreground hover:bg-white/12 hover:text-foreground'
const CAPTION = SECTION_TITLE_CLASS
const GRID_CLASS = 'm-0 grid list-none grid-cols-2 gap-3.5 p-0 @3xl:grid-cols-3 @5xl:grid-cols-4'

const query = ref('')
const searchOpen = ref(false)
const searchAsIcon = ref(false)
const toolbarRow = useTemplateRef<HTMLElement>('toolbarRow')

let fitRun = 0
let refitWhenSearchCloses = false
async function fitToolbar(): Promise<void> {
  const row = toolbarRow.value
  const run = ++fitRun
  if (!row) return
  if (searchOpen.value) {
    refitWhenSearchCloses = true
    return
  }
  searchAsIcon.value = false
  await nextTick()
  if (run !== fitRun) return
  searchAsIcon.value = row.scrollWidth > row.clientWidth
}

useResizeObserver(toolbarRow, () => void fitToolbar())
const filters = ref<StaffAppFilters>(noStaffAppFilters())
const keyboardFocusedId = ref<string | null>(null)
const hoveredId = ref<string | null>(null)
const badgeIdPrefix = useId()
const sectionIdPrefix = useId()

const facets = computed(() => facetsOf(apps))
const filtered = computed(() => isFiltered(filters.value))

const stageChoices = computed<StageChoice[]>(() => [
  { id: 'all', stage: null, count: apps.length },
  ...STAGES.map((stage) => ({ id: stage, stage, count: facets.value.stages[stage] }))
])

const tagRows = computed<TagRow[]>(() => {
  const rows = TAG_GROUPS.map((group) => ({ group, options: facets.value[group] }))
  return rows.filter((row) => row.options.length > 0)
})

const sections = computed(() =>
  groupByStage(filterApps(apps, filters.value, query.value)).map((group) => ({
    stage: group.stage,
    cards: group.apps.map((app) => ({ ...app, badges: hiddenAppBadges(app, t) }))
  }))
)

function stageLabel(id: HiddenAppStage | 'all'): string {
  return t(`staffApps.stages.${id}`)
}

function tagLabel(group: TagGroup, value: string): string {
  return t(`staffApps.tags.${group}.${value}`)
}

function tagLineOf(app: HiddenAppCard): string | null {
  const words = TAG_GROUPS.flatMap((group) =>
    tagsIn(app.tags, group).map((value) => tagLabel(group, value))
  )
  return words.length > 0 ? words.join(' · ') : null
}

function chipClass(picked: boolean): string[] {
  return [CHIP_CLASS, picked ? PICKED_CLASS : UNPICKED_CLASS]
}

function tagPicked(group: TagGroup, value: string): boolean {
  return filters.value[group].includes(value)
}

function noteOf(app: HiddenAppCard): string {
  return app.page === 'missing' ? t('staffApps.noPage') : t('staffApps.pageUnchecked')
}

function pickStage(stage: HiddenAppStage | null): void {
  filters.value = { ...filters.value, stage }
}

function pickTag(group: TagGroup, value: string): void {
  filters.value = toggleTag(filters.value, group, value)
}

function clearFilters(): void {
  filters.value = noStaffAppFilters()
}

function badgeIdPrefixFor(app: AppCard): string {
  return `${badgeIdPrefix}-${app.id}`
}

function badgesDescribing(app: AppCard): string | undefined {
  return badgeDescriptionIds(badgeIdPrefixFor(app), app.badges)
}

function noteCardFocus(app: AppCard, event: FocusEvent): void {
  const card = event.currentTarget
  keyboardFocusedId.value =
    card instanceof HTMLElement && card.matches(':focus-visible') ? app.id : null
}

function playsCover(app: AppCard): boolean {
  return hoveredId.value === app.id || keyboardFocusedId.value === app.id
}

function opens(app: HiddenAppCard): boolean {
  return app.page === 'live' || app.opens !== undefined
}

function openPicked(app: HiddenAppCard): void {
  hoveredId.value = null
  if (app.page === 'live') emit('open-app', app)
  else if (app.opens === 'draft') emit('open-draft', app)
  else if (app.opens === 'hub') emit('open-hub-page', app)
}
watch([filtered, stageChoices], () => void fitToolbar(), { flush: 'post' })
watch(
  searchOpen,
  (open) => {
    if (open || !refitWhenSearchCloses) return
    refitWhenSearchCloses = false
    void fitToolbar()
  },
  { flush: 'post' }
)
</script>

<template>
  <div
    class="@container/apps flex min-h-0 w-full flex-auto flex-col overflow-y-auto [scrollbar-gutter:stable]"
    :class="PAGE_SPOTLIGHT_CLASS"
    data-testid="staff-apps-view"
  >
    <header class="mx-auto w-full max-w-300 px-10 pt-9 pb-3">
      <h1 class="m-0 text-display font-semibold tracking-[-0.055em] text-foreground">
        {{ t('staffApps.title') }}
      </h1>
      <p class="m-0 mt-2 text-ui text-muted-foreground">{{ t('staffApps.body') }}</p>
    </header>

    <div
      ref="toolbarRow"
      class="mx-auto flex min-h-8 w-full max-w-300 shrink-0 items-center gap-2 px-10 py-3"
      data-testid="staff-apps-toolbar"
    >
      <div
        class="flex shrink-0 items-center gap-1.5"
        role="group"
        :aria-label="t('staffApps.filters.stage')"
        data-testid="staff-apps-stages"
      >
        <button
          v-for="choice in stageChoices"
          :key="choice.id"
          type="button"
          :class="chipClass(filters.stage === choice.stage)"
          :aria-pressed="filters.stage === choice.stage"
          :data-testid="`staff-apps-stage-${choice.id}`"
          @click="pickStage(choice.stage)"
        >
          {{ stageLabel(choice.id) }}
          <span class="tabular-nums opacity-60">{{ choice.count }}</span>
        </button>
      </div>
      <div class="ml-auto flex min-w-fit items-center justify-end gap-2">
        <Button
          v-if="filtered && searchAsIcon"
          type="button"
          variant="muted-textonly"
          size="icon"
          :aria-label="t('common.clearFilters')"
          :title="t('common.clearFilters')"
          data-testid="staff-apps-clear-filters"
          @click="clearFilters"
        >
          <X :size="15" aria-hidden="true" />
        </Button>
        <button
          v-else-if="filtered"
          type="button"
          :class="chipClass(false)"
          :aria-label="t('common.clearFilters')"
          data-testid="staff-apps-clear-filters"
          @click="clearFilters"
        >
          {{ t('common.clearFilters') }}
        </button>
        <div v-if="!searchAsIcon" class="w-[220px] min-w-[150px] shrink">
          <BaseInput
            v-model="query"
            class="h-8 [&_input]:text-ui"
            :placeholder="t('staffApps.search')"
            :aria-label="t('staffApps.search')"
          >
            <template #leading><Search :size="14" /></template>
          </BaseInput>
        </div>
        <PopoverRoot v-else v-model:open="searchOpen">
          <PopoverTrigger as-child>
            <Button
              type="button"
              :variant="query ? 'secondary' : 'muted-textonly'"
              size="icon"
              :aria-label="t('staffApps.search')"
              :title="t('staffApps.search')"
              data-testid="staff-apps-search-toggle"
            >
              <Search :size="15" aria-hidden="true" />
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" :side-offset="6" class="w-64 p-1.5">
            <BaseInput
              v-model="query"
              class="h-8 [&_input]:text-ui"
              :placeholder="t('staffApps.search')"
              :aria-label="t('staffApps.search')"
              data-testid="staff-apps-search-compact"
              @keydown.enter="searchOpen = false"
            >
              <template #leading><Search :size="14" /></template>
            </BaseInput>
          </PopoverContent>
        </PopoverRoot>
      </div>
    </div>

    <div
      v-if="tagRows.length > 0"
      class="mx-auto flex w-full max-w-300 flex-col gap-2 px-10 pb-3"
      data-testid="staff-apps-tag-filters"
    >
      <div
        v-for="row in tagRows"
        :key="row.group"
        class="flex flex-wrap items-center gap-1.5"
        role="group"
        :aria-label="t(`staffApps.filters.${row.group}`)"
        :data-testid="`staff-apps-filter-${row.group}`"
      >
        <span :class="['w-24 shrink-0', CAPTION]">{{ t(`staffApps.filters.${row.group}`) }}</span>
        <button
          v-for="option in row.options"
          :key="option.value"
          type="button"
          :class="chipClass(tagPicked(row.group, option.value))"
          :aria-pressed="tagPicked(row.group, option.value)"
          :data-testid="`staff-apps-tag-${row.group}-${option.value}`"
          @click="pickTag(row.group, option.value)"
        >
          {{ tagLabel(row.group, option.value) }}
          <span class="tabular-nums opacity-60">{{ option.count }}</span>
        </button>
      </div>
    </div>

    <div class="mx-auto w-full max-w-300 px-10 pb-10">
      <EmptyState
        v-if="sections.length === 0"
        class="pt-24"
        data-testid="staff-apps-no-matches"
        :icon="AppWindow"
        :title="t('common.nothingMatches')"
        :text="filtered ? t('staffApps.noFilterMatchesHint') : t('staffApps.noMatchesHint')"
      >
        <div class="flex items-center gap-2">
          <Button
            v-if="query.trim()"
            type="button"
            variant="secondary"
            size="md"
            class="px-3 text-[13px]/5"
            data-testid="staff-apps-clear-search"
            @click="query = ''"
          >
            {{ t('common.clearSearch') }}
          </Button>
          <Button
            v-if="filtered"
            type="button"
            variant="secondary"
            size="md"
            class="px-3 text-[13px]/5"
            data-testid="staff-apps-no-matches-clear-filters"
            @click="clearFilters"
          >
            {{ t('common.clearFilters') }}
          </Button>
        </div>
      </EmptyState>

      <div v-else class="flex flex-col gap-10" data-testid="staff-apps-grid">
        <section
          v-for="section in sections"
          :key="section.stage"
          :aria-labelledby="`${sectionIdPrefix}-${section.stage}`"
          :data-testid="`staff-apps-section-${section.stage}`"
        >
          <div class="mb-3.5 flex flex-wrap items-baseline gap-x-2">
            <h2
              :id="`${sectionIdPrefix}-${section.stage}`"
              class="m-0 text-heading font-semibold text-foreground"
            >
              {{ stageLabel(section.stage) }}
            </h2>
            <span
              class="text-ui text-subtle-foreground tabular-nums"
              data-testid="staff-apps-section-count"
            >
              {{ section.cards.length }}
            </span>
            <p
              class="m-0 mt-1 basis-full text-ui text-muted-foreground"
              data-testid="staff-apps-section-note"
            >
              {{ t(`staffApps.stageNotes.${section.stage}`) }}
            </p>
          </div>
          <ul :class="GRID_CLASS">
            <li v-for="app in section.cards" :key="app.id" class="min-w-0">
              <AppCardTile
                v-if="opens(app)"
                :app="app"
                :playing="playsCover(app)"
                :revealed="keyboardFocusedId === app.id"
                :description-id-prefix="badgeIdPrefixFor(app)"
                :aria-describedby="badgesDescribing(app)"
                :tag-line="tagLineOf(app)"
                :data-testid="`staff-app-card-${app.id}`"
                @click="openPicked(app)"
                @focus="noteCardFocus(app, $event)"
                @blur="keyboardFocusedId = null"
                @mouseenter="hoveredId = app.id"
                @mouseleave="hoveredId = null"
              />
              <AppCardTile
                v-else
                :app="app"
                :description-id-prefix="badgeIdPrefixFor(app)"
                :aria-describedby="badgesDescribing(app)"
                :tag-line="tagLineOf(app)"
                :note="noteOf(app)"
                :data-testid="`staff-app-card-${app.id}`"
              />
            </li>
          </ul>
        </section>
      </div>
    </div>
  </div>
</template>
