<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventListener } from '@vueuse/core'
import { shortcutBelongsToOverlay } from '../lib/pageShortcuts'
import {
  activeFilterCount,
  FILTER_GROUPS,
  noWorkflowFilters,
  toggleFilter,
  type FacetOption,
  type FilterGroup,
  type WorkflowFacets,
  type WorkflowFilters
} from './exploreWorkflows'
import { useWorkflowLabels } from './useWorkflowLabels'

interface FilterRow {
  group: FilterGroup
  options: FacetOption[]
  hidden: number
}

const MODEL_CHIP_LIMIT = 10
const CHIP_CLASS =
  'inline-flex h-[30px] cursor-pointer items-center gap-1.5 rounded-[10px] border-0 px-3 text-[13px] outline-none transition-colors focus-visible:ring-2 focus-visible:ring-ring motion-reduce:transition-none'
const PICKED_CLASS = 'bg-foreground text-background'
const UNPICKED_CLASS = 'bg-white/7 text-muted-foreground hover:bg-white/12 hover:text-foreground'
const CAPTION = 'text-[11px] font-medium tracking-[0.08em] text-subtle-foreground uppercase'

const { facets } = defineProps<{ facets: WorkflowFacets }>()
const filters = defineModel<WorkflowFilters>({ required: true })

const { t } = useI18n()
const labels = useWorkflowLabels()

const allModels = ref(false)

function shownOptions(group: FilterGroup): FacetOption[] {
  const options = facets[group]
  if (group !== 'model' || allModels.value) return options
  return options.filter(
    (option, index) => index < MODEL_CHIP_LIMIT || filters.value.model.includes(option.value)
  )
}

const rows = computed<FilterRow[]>(() =>
  FILTER_GROUPS.flatMap((group) => {
    const options = shownOptions(group)
    return facets[group].length > 0
      ? [{ group, options, hidden: facets[group].length - options.length }]
      : []
  })
)

function chipClass(picked: boolean): string[] {
  return [CHIP_CLASS, picked ? PICKED_CLASS : UNPICKED_CLASS]
}

function picked(group: FilterGroup, value: string): boolean {
  return filters.value[group].includes(value)
}

function pick(group: FilterGroup, value: string): void {
  filters.value = toggleFilter(filters.value, group, value)
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== 'Backspace' || !(event.metaKey || event.ctrlKey)) return
  if (activeFilterCount(filters.value) === 0) return
  const target = event.target as HTMLElement | null
  if (target && (target.tagName === 'INPUT' || target.isContentEditable)) return
  if (shortcutBelongsToOverlay(event)) return
  event.preventDefault()
  filters.value = noWorkflowFilters()
})
</script>

<template>
  <div class="flex flex-col gap-2" data-testid="workflow-filters">
    <div
      v-for="row in rows"
      :key="row.group"
      class="flex flex-wrap items-center gap-1.5"
      role="group"
      :aria-label="t(`workflows.filters.${row.group}`)"
      :data-testid="`workflow-filter-${row.group}`"
    >
      <span :class="['w-24 shrink-0', CAPTION]">{{ t(`workflows.filters.${row.group}`) }}</span>
      <button
        v-for="option in row.options"
        :key="option.value"
        type="button"
        :class="chipClass(picked(row.group, option.value))"
        :aria-pressed="picked(row.group, option.value)"
        :data-testid="`workflow-filter-${row.group}-${option.value}`"
        @click="pick(row.group, option.value)"
      >
        {{ labels.filterOption(row.group, option) }}
        <span class="tabular-nums opacity-60">{{ option.count }}</span>
      </button>
      <button
        v-if="row.group === 'model' && (row.hidden > 0 || allModels)"
        type="button"
        :class="[CHIP_CLASS, 'bg-transparent text-muted-foreground hover:text-foreground']"
        :aria-expanded="allModels"
        data-testid="workflow-filter-model-more"
        @click="allModels = !allModels"
      >
        {{
          allModels
            ? t('workflows.filters.fewer')
            : t('workflows.filters.more', { count: row.hidden })
        }}
      </button>
    </div>
  </div>
</template>
