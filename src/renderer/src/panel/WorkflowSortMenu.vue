<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { Check, ChevronDown } from '@lucide/vue'
import { DropdownMenuRadioGroup } from 'reka-ui'
import Button from '@comfyorg/design-system/button/Button'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import { WORKFLOW_SORTS, type WorkflowSort } from './exploreWorkflows'

const sort = defineModel<WorkflowSort>('sort', { required: true })

const { t } = useI18n()
</script>

<template>
  <Menu
    :modal="false"
    align="end"
    :side-offset="6"
    class="z-20 w-48"
    :aria-label="t('workflows.sort.label')"
  >
    <template #trigger>
      <Button
        type="button"
        variant="secondary"
        size="unset"
        class="h-[34px] gap-1.5 rounded-[10px] pr-2.5 pl-3 text-[13px] font-normal data-[state=open]:bg-accent"
        :aria-label="`${t('workflows.sort.label')}: ${t(`workflows.sort.${sort}`)}`"
        data-testid="explore-sort"
      >
        <span class="text-muted-foreground" aria-hidden="true">{{
          t('workflows.sort.label')
        }}</span>
        <span data-testid="explore-sort-value">{{ t(`workflows.sort.${sort}`) }}</span>
        <ChevronDown :size="14" class="text-muted-foreground" aria-hidden="true" />
      </Button>
    </template>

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
  </Menu>
</template>
