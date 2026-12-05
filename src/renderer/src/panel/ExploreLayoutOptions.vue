<script setup lang="ts">
import { SECTION_TITLE_CLASS } from '../lib/sectionTitle'
import { useI18n } from 'vue-i18n'
import { Check, LayoutGrid } from '@lucide/vue'
import { DropdownMenuRadioGroup } from 'reka-ui'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import MenuSub from '@comfyorg/design-system/menu/MenuSub'
import MenuSubContent from '@comfyorg/design-system/menu/MenuSubContent'
import MenuSubTrigger from '@comfyorg/design-system/menu/MenuSubTrigger'
import { WORKFLOW_SORTS, type WorkflowSort } from './exploreWorkflows'

const sort = defineModel<WorkflowSort>('sort', { required: true })

const { t } = useI18n()

const CAPTION = SECTION_TITLE_CLASS
</script>

<template>
  <Menu
    :modal="false"
    align="end"
    :side-offset="6"
    class="z-20 w-64"
    :aria-label="t('workflows.layout.label')"
  >
    <template #trigger>
      <Button
        type="button"
        variant="secondary"
        size="icon"
        class="size-8 rounded-[9px] data-[state=open]:bg-accent"
        :aria-label="t('workflows.layout.label')"
        data-testid="explore-layout"
      >
        <LayoutGrid :size="15" aria-hidden="true" />
      </Button>
    </template>

    <MenuSub>
      <MenuSubTrigger class="h-[34px] w-full gap-3" data-testid="explore-sort">
        <span :class="['flex-1 text-left', CAPTION]">{{ t('workflows.sort.label') }}</span>
        <span class="text-[13px] text-muted-foreground" data-testid="explore-sort-value">
          {{ t(`workflows.sort.${sort}`) }}
        </span>
      </MenuSubTrigger>
      <MenuSubContent :side-offset="6" class="z-30 w-48">
        <DropdownMenuRadioGroup
          :model-value="sort"
          class="flex flex-col gap-0.5"
          @update:model-value="sort = $event as WorkflowSort"
        >
          <MenuRadioItem
            v-for="value in WORKFLOW_SORTS"
            :key="value"
            :value="value"
            :data-testid="`explore-sort-${value}`"
          >
            <span class="flex-1 text-left">{{ t(`workflows.sort.${value}`) }}</span>
            <Check v-if="value === sort" :size="15" aria-hidden="true" />
          </MenuRadioItem>
        </DropdownMenuRadioGroup>
      </MenuSubContent>
    </MenuSub>
  </Menu>
</template>
