<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown } from '@lucide/vue'
import {
  DropdownMenuCheckboxItem,
  DropdownMenuItemIndicator,
  DropdownMenuLabel,
  DropdownMenuRadioGroup
} from 'reka-ui'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import {
  ALL_WORKFLOWS,
  toggleFilter,
  type BrowseKind,
  type BrowseOption,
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

const TRIGGER_CLASS = 'gap-1.5 text-[13px] data-[state=open]:bg-accent'
const ITEM_CLASS =
  'flex min-h-8 cursor-default items-center gap-2 rounded-md px-3 py-1.5 text-sm outline-none data-disabled:opacity-50 data-highlighted:bg-accent'
const CAPTION_CLASS =
  'px-3 pt-1.5 pb-1 text-[11px] font-medium tracking-[0.08em] text-subtle-foreground uppercase'
const COUNT_CLASS = 'shrink-0 text-xs text-subtle-foreground tabular-nums'

const { options, facets } = defineProps<{ options: BrowseOption[]; facets: WorkflowFacets }>()
const browse = defineModel<string>('browse', { required: true })
const filters = defineModel<WorkflowFilters>('filters', { required: true })

const { t } = useI18n()
const labels = useWorkflowLabels()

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

const browseLabel = computed(() => {
  const picked = options.find((option) => option.value === browse.value)
  return picked ? labels.browseOption(picked) : t('workflows.browse.all')
})

const groups = computed(() =>
  (['runsOn', 'model'] as const)
    .map((group) => ({ group, options: facets[group] }))
    .filter((entry) => entry.options.length > 0)
)

function picked(group: FilterGroup, value: string): boolean {
  return filters.value[group].includes(value)
}

function pick(group: FilterGroup, value: string): void {
  filters.value = toggleFilter(filters.value, group, value)
}

function testIdOf(value: string): string {
  return value
    .toLocaleLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
}
</script>

<template>
  <div class="flex min-w-0 flex-wrap items-center gap-2" data-testid="workflow-filter-bar">
    <Menu
      v-if="options.length > 1"
      :modal="false"
      align="start"
      :side-offset="6"
      class="z-20 max-h-96 min-w-56"
      :aria-label="t('workflows.browse.label')"
    >
      <template #trigger>
        <Button
          type="button"
          variant="secondary"
          size="md"
          :class="TRIGGER_CLASS"
          data-testid="workflow-browse-menu"
        >
          <span data-testid="workflow-browse-value">{{ browseLabel }}</span>
          <ChevronDown :size="14" class="text-muted-foreground" aria-hidden="true" />
        </Button>
      </template>
      <DropdownMenuRadioGroup
        :model-value="browse"
        @update:model-value="browse = String($event ?? ALL_WORKFLOWS)"
      >
        <template v-for="(section, index) in sections" :key="section.kind">
          <MenuSeparator v-if="index > 0" />
          <DropdownMenuLabel v-if="section.caption" :class="CAPTION_CLASS">
            {{ section.caption }}
          </DropdownMenuLabel>
          <MenuRadioItem
            v-for="option in section.options"
            :key="option.value"
            :value="option.value"
            class="w-full gap-2.5"
            :class="option.count === 0 && 'text-muted-foreground'"
            :data-testid="`workflow-browse-${testIdOf(option.value)}`"
          >
            <span class="min-w-0 flex-1 truncate text-left">{{ labels.browseOption(option) }}</span>
            <span :class="COUNT_CLASS">{{ labels.count(option.count) }}</span>
            <Check
              :size="15"
              :class="browse === option.value ? 'visible' : 'invisible'"
              aria-hidden="true"
            />
          </MenuRadioItem>
        </template>
      </DropdownMenuRadioGroup>
    </Menu>

    <Menu
      v-for="entry in groups"
      :key="entry.group"
      :modal="false"
      align="start"
      :side-offset="6"
      class="z-20 max-h-96 min-w-56"
      :aria-label="t(`workflows.filters.${entry.group}`)"
    >
      <template #trigger>
        <Button
          type="button"
          variant="secondary"
          size="md"
          :class="TRIGGER_CLASS"
          :data-testid="`workflow-filter-${entry.group}`"
        >
          {{ t(`workflows.filters.${entry.group}`) }}
          <span
            v-if="filters[entry.group].length > 0"
            class="rounded-full bg-foreground px-1.5 text-[11px]/4 text-background tabular-nums"
            :data-testid="`workflow-filter-${entry.group}-count`"
            >{{ filters[entry.group].length }}</span
          >
          <ChevronDown :size="14" class="text-muted-foreground" aria-hidden="true" />
        </Button>
      </template>
      <DropdownMenuCheckboxItem
        v-for="option in entry.options"
        :key="option.value"
        :model-value="picked(entry.group, option.value)"
        :class="[ITEM_CLASS, option.count === 0 && 'text-muted-foreground']"
        :data-testid="`workflow-filter-${entry.group}-${option.value}`"
        @update:model-value="pick(entry.group, option.value)"
        @select="(event: Event) => event.preventDefault()"
      >
        <span class="min-w-0 flex-1 truncate text-left">{{
          labels.filterOption(entry.group, option)
        }}</span>
        <span :class="COUNT_CLASS">{{ labels.count(option.count) }}</span>
        <span class="grid size-[15px] shrink-0 place-items-center">
          <DropdownMenuItemIndicator>
            <Check :size="15" aria-hidden="true" />
          </DropdownMenuItemIndicator>
        </span>
      </DropdownMenuCheckboxItem>
    </Menu>
  </div>
</template>
