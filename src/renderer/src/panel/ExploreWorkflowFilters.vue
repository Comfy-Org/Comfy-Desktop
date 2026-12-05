<script setup lang="ts">
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown, ListFilter } from '@lucide/vue'
import { DropdownMenuCheckboxItem, DropdownMenuItemIndicator, DropdownMenuLabel } from 'reka-ui'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuItem from '@comfyorg/design-system/menu/MenuItem'
import MenuSeparator from '@comfyorg/design-system/menu/MenuSeparator'
import MenuSub from '@comfyorg/design-system/menu/MenuSub'
import MenuSubContent from '@comfyorg/design-system/menu/MenuSubContent'
import MenuSubTrigger from '@comfyorg/design-system/menu/MenuSubTrigger'
import {
  activeFilterCount,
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

const CAPTION = SECTION_TITLE_CLASS
const SECTION_CAPTION = `px-3 pt-1.5 pb-1 ${CAPTION}`
const ITEM_CLASS =
  'flex min-h-8 cursor-default items-center gap-2 rounded-md px-3 py-1.5 text-sm outline-none data-disabled:opacity-50 data-highlighted:bg-accent'
const SUB_CONTENT_CLASS = 'z-30 max-h-80 w-60 overflow-y-auto'
const clearShortcut = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘⌫' : 'Ctrl+⌫'

const { options, facets } = defineProps<{ options: BrowseOption[]; facets: WorkflowFacets }>()
const browse = defineModel<string[]>('browse', { required: true })
const filters = defineModel<WorkflowFilters>('filters', { required: true })
const emit = defineEmits<{ clear: [] }>()

const { t } = useI18n()
const labels = useWorkflowLabels()

const count = computed(() => activeFilterCount(filters.value) + browse.value.length)

const sections = computed<BrowseSection[]>(() => {
  const ofKind = (kind: BrowseKind) => options.filter((option) => option.kind === kind)
  const listed: BrowseSection[] = [
    { kind: 'useCase', caption: t('workflows.browse.useCases'), options: ofKind('useCase') },
    {
      kind: 'media',
      caption: t('workflows.browse.categories'),
      options: [...ofKind('media'), ...ofKind('collection')]
    }
  ]
  return listed.filter((section) => section.options.length > 0)
})

const browseValue = computed(() => pickedLabel(browse.value.length))

function toggleBrowse(value: string): void {
  browse.value = browse.value.includes(value)
    ? browse.value.filter((each) => each !== value)
    : [...browse.value, value]
}

const groups = computed(() =>
  (['model', 'runsOn'] as const)
    .map((group) => ({ group, options: facets[group] }))
    .filter((entry) => entry.options.length > 0)
)

function pickedLabel(picks: number): string {
  return picks === 0 ? t('workflows.filters.all') : labels.count(picks)
}

function groupValue(group: FilterGroup): string {
  return pickedLabel(filters.value[group].length)
}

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
  <Menu
    :modal="false"
    align="end"
    :side-offset="6"
    class="z-20 w-64"
    :aria-label="t('workflows.filters.label')"
  >
    <template #trigger>
      <Button
        type="button"
        variant="secondary"
        size="unset"
        class="h-[34px] gap-2 rounded-[10px] pr-3 pl-[15px] text-[13px] font-normal data-[state=open]:bg-accent"
        data-testid="explore-filters"
      >
        <ListFilter :size="14" class="text-muted-foreground" aria-hidden="true" />
        {{ t('workflows.filters.label') }}
        <span
          v-if="count > 0"
          class="grid size-[18px] place-items-center rounded-full bg-accent text-[11px] font-medium text-muted-foreground tabular-nums"
          data-testid="explore-filters-count"
        >
          {{ count }}
        </span>
        <ChevronDown :size="13" class="ml-1 text-muted-foreground" aria-hidden="true" />
      </Button>
    </template>

    <MenuSub v-if="sections.length > 0">
      <MenuSubTrigger class="h-[34px] w-full gap-3" data-testid="explore-filter-useCase">
        <span :class="['flex-1 text-left', CAPTION]">{{ t('workflows.filters.useCase') }}</span>
        <span
          class="max-w-28 truncate text-[13px] text-muted-foreground"
          data-testid="explore-filter-value-useCase"
        >
          {{ browseValue }}
        </span>
      </MenuSubTrigger>
      <MenuSubContent :side-offset="6" :class="SUB_CONTENT_CLASS">
        <template v-for="(section, index) in sections" :key="section.kind">
          <MenuSeparator v-if="index > 0" />
          <DropdownMenuLabel v-if="section.caption" :class="SECTION_CAPTION">
            {{ section.caption }}
          </DropdownMenuLabel>
          <DropdownMenuCheckboxItem
            v-for="option in section.options"
            :key="option.value"
            :model-value="browse.includes(option.value)"
            :class="ITEM_CLASS"
            :data-testid="`workflow-browse-${testIdOf(option.value)}`"
            @update:model-value="toggleBrowse(option.value)"
            @select="(event: Event) => event.preventDefault()"
          >
            <span class="min-w-0 flex-1 truncate text-left">{{ labels.browseOption(option) }}</span>
            <span class="grid size-[15px] shrink-0 place-items-center">
              <DropdownMenuItemIndicator>
                <Check :size="15" aria-hidden="true" />
              </DropdownMenuItemIndicator>
            </span>
          </DropdownMenuCheckboxItem>
        </template>
      </MenuSubContent>
    </MenuSub>

    <MenuSub v-for="entry in groups" :key="entry.group">
      <MenuSubTrigger class="h-[34px] w-full gap-3" :data-testid="`explore-filter-${entry.group}`">
        <span :class="['flex-1 text-left', CAPTION]">{{
          t(`workflows.filters.${entry.group}`)
        }}</span>
        <span
          class="max-w-28 truncate text-[13px] text-muted-foreground"
          :data-testid="`explore-filter-value-${entry.group}`"
        >
          {{ groupValue(entry.group) }}
        </span>
      </MenuSubTrigger>
      <MenuSubContent :side-offset="6" :class="SUB_CONTENT_CLASS">
        <DropdownMenuCheckboxItem
          v-for="option in entry.options"
          :key="option.value"
          :model-value="picked(entry.group, option.value)"
          :class="ITEM_CLASS"
          :data-testid="`workflow-filter-${entry.group}-${option.value}`"
          @update:model-value="pick(entry.group, option.value)"
          @select="(event: Event) => event.preventDefault()"
        >
          <span class="min-w-0 flex-1 truncate text-left">{{
            labels.filterOption(entry.group, option)
          }}</span>
          <span class="grid size-[15px] shrink-0 place-items-center">
            <DropdownMenuItemIndicator>
              <Check :size="15" aria-hidden="true" />
            </DropdownMenuItemIndicator>
          </span>
        </DropdownMenuCheckboxItem>
      </MenuSubContent>
    </MenuSub>

    <MenuSeparator class="-mx-1" />
    <MenuItem
      class="h-[34px] w-full"
      :disabled="count === 0"
      data-testid="explore-filters-clear"
      @select="emit('clear')"
    >
      <span class="flex-1 text-left">{{ t('workflows.filters.clear') }}</span>
      <kbd class="font-[inherit] text-[11px] text-subtle-foreground">{{ clearShortcut }}</kbd>
    </MenuItem>
  </Menu>
</template>
