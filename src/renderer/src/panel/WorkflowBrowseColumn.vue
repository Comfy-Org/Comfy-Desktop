<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, Search } from '@lucide/vue'
import BaseInput from '../components/ui/BaseInput.vue'
import {
  toggleFilter,
  type BrowseKind,
  type BrowseOption,
  type FacetOption,
  type FilterGroup,
  type WorkflowFacets,
  type WorkflowFilters
} from './exploreWorkflows'
import { useWorkflowLabels } from './useWorkflowLabels'

interface BrowseSection {
  kind: BrowseKind
  caption: string | null
  options: BrowseOption[]
}

const MODEL_LIMIT = 8
const MODEL_SEARCH_FROM = 12
const CAPTION = 'px-2.5 text-[11px] font-medium tracking-[0.08em] text-subtle-foreground uppercase'
const ROW_CLASS =
  'flex h-8 w-full cursor-pointer items-center gap-2 rounded-lg border-0 bg-transparent px-2.5 text-left text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
const PICKED_CLASS = 'bg-white/10 text-foreground'
const UNPICKED_CLASS = 'text-muted-foreground hover:bg-white/5 hover:text-foreground'
const COUNT_CLASS = 'ml-auto shrink-0 text-xs tabular-nums text-subtle-foreground'

const { options, facets } = defineProps<{ options: BrowseOption[]; facets: WorkflowFacets }>()
const browse = defineModel<string>('browse', { required: true })
const filters = defineModel<WorkflowFilters>('filters', { required: true })

const { t } = useI18n()
const labels = useWorkflowLabels()

const allModels = ref(false)
const modelQuery = ref('')

const sections = computed<BrowseSection[]>(() => {
  const ofKind = (kind: BrowseKind) => options.filter((option) => option.kind === kind)
  const listed: BrowseSection[] = [
    { kind: 'all', caption: null, options: ofKind('all') },
    { kind: 'useCase', caption: t('workflows.browse.useCases'), options: ofKind('useCase') },
    {
      kind: 'media',
      caption: t('workflows.browse.categories'),
      options: [...ofKind('media'), ...ofKind('collection')]
    }
  ]
  return listed.filter((section) => section.options.length > 0)
})

const modelOptions = computed<FacetOption[]>(() => {
  const all = facets.model
  if (!allModels.value) {
    return all.filter(
      (option, index) => index < MODEL_LIMIT || filters.value.model.includes(option.value)
    )
  }
  const needle = modelQuery.value.trim().toLocaleLowerCase()
  return needle ? all.filter((option) => option.label.toLocaleLowerCase().includes(needle)) : all
})
const hiddenModels = computed(() => Math.max(0, facets.model.length - MODEL_LIMIT))
const showsModelSearch = computed(() => allModels.value && facets.model.length >= MODEL_SEARCH_FROM)

watch(showsModelSearch, (shown) => {
  if (shown) return
  modelQuery.value = ''
  if (hiddenModels.value === 0) allModels.value = false
})

function rowClass(picked: boolean): string[] {
  return [ROW_CLASS, picked ? PICKED_CLASS : UNPICKED_CLASS]
}

function picked(group: FilterGroup, value: string): boolean {
  return filters.value[group].includes(value)
}

function pick(group: FilterGroup, value: string): void {
  filters.value = toggleFilter(filters.value, group, value)
}

function toggleAllModels(): void {
  allModels.value = !allModels.value
  modelQuery.value = ''
}

function testIdOf(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}
</script>

<template>
  <aside class="flex-col gap-5" data-testid="workflow-browse-column">
    <nav class="flex flex-col gap-3" :aria-label="t('workflows.browse.label')">
      <div
        v-for="section in sections"
        :key="section.kind"
        class="flex flex-col gap-0.5"
        :data-testid="`workflow-browse-section-${section.kind}`"
      >
        <span v-if="section.caption" :class="['pb-1', CAPTION]">{{ section.caption }}</span>
        <button
          v-for="option in section.options"
          :key="option.value"
          type="button"
          :class="[rowClass(browse === option.value), option.count === 0 && 'opacity-50']"
          :aria-current="browse === option.value ? 'page' : undefined"
          :data-testid="`workflow-browse-${testIdOf(option.value)}`"
          @click="browse = option.value"
        >
          <span class="min-w-0 truncate">{{ labels.browseOption(option) }}</span>
          <span :class="COUNT_CLASS">{{ labels.count(option.count) }}</span>
        </button>
      </div>
    </nav>

    <div
      v-if="facets.runsOn.length > 0"
      class="flex flex-col gap-0.5"
      role="group"
      :aria-label="t('workflows.filters.runsOn')"
      data-testid="workflow-filter-runsOn"
    >
      <span :class="['pb-1', CAPTION]">{{ t('workflows.filters.runsOn') }}</span>
      <button
        v-for="option in facets.runsOn"
        :key="option.value"
        type="button"
        :class="rowClass(picked('runsOn', option.value))"
        :aria-pressed="picked('runsOn', option.value)"
        :data-testid="`workflow-filter-runsOn-${option.value}`"
        @click="pick('runsOn', option.value)"
      >
        <span
          class="grid size-3.5 shrink-0 place-items-center rounded-[4px] border border-white/25"
          :class="
            picked('runsOn', option.value) && 'border-foreground bg-foreground text-background'
          "
          aria-hidden="true"
        >
          <Check v-if="picked('runsOn', option.value)" :size="10" :stroke-width="3" />
        </span>
        <span class="min-w-0 truncate">{{ labels.filterOption('runsOn', option) }}</span>
        <span :class="COUNT_CLASS">{{ labels.count(option.count) }}</span>
      </button>
    </div>

    <div
      v-if="facets.model.length > 0"
      class="flex flex-col gap-0.5"
      role="group"
      :aria-label="t('workflows.filters.model')"
      data-testid="workflow-filter-model"
    >
      <span :class="['pb-1', CAPTION]">{{ t('workflows.filters.model') }}</span>
      <div v-if="showsModelSearch" class="px-0.5 pb-1">
        <BaseInput
          v-model="modelQuery"
          class="h-[30px] [&_input]:text-[13px]"
          :placeholder="t('workflows.filters.findModel')"
          :aria-label="t('workflows.filters.findModel')"
          data-testid="workflow-filter-model-search"
        >
          <template #leading><Search :size="13" /></template>
        </BaseInput>
      </div>
      <button
        v-for="option in modelOptions"
        :key="option.value"
        type="button"
        :class="rowClass(picked('model', option.value))"
        :aria-pressed="picked('model', option.value)"
        :data-testid="`workflow-filter-model-${option.value}`"
        @click="pick('model', option.value)"
      >
        <span
          class="grid size-3.5 shrink-0 place-items-center rounded-[4px] border border-white/25"
          :class="
            picked('model', option.value) && 'border-foreground bg-foreground text-background'
          "
          aria-hidden="true"
        >
          <Check v-if="picked('model', option.value)" :size="10" :stroke-width="3" />
        </span>
        <span class="min-w-0 truncate">{{ labels.filterOption('model', option) }}</span>
        <span :class="COUNT_CLASS">{{ labels.count(option.count) }}</span>
      </button>
      <p
        v-if="modelOptions.length === 0"
        class="m-0 px-2.5 py-1.5 text-[13px] text-subtle-foreground"
        data-testid="workflow-filter-model-none"
      >
        {{ t('workflows.filters.noModels') }}
      </p>
      <button
        v-if="hiddenModels > 0"
        type="button"
        :class="[ROW_CLASS, 'text-muted-foreground hover:text-foreground']"
        :aria-expanded="allModels"
        data-testid="workflow-filter-model-more"
        @click="toggleAllModels"
      >
        {{
          allModels
            ? t('workflows.filters.fewer')
            : t('workflows.filters.showAll', { count: facets.model.length })
        }}
      </button>
    </div>
  </aside>
</template>
