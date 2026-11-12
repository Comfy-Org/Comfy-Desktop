<script setup lang="ts">
import { computed } from 'vue'
import { Check, ChevronDown } from 'lucide-vue-next'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import { ComfyWorkflow } from '../icons/comfyIcons'
import { comfyArrow, continueInComfy, homeAgent, selectWorkflow, workflowMeta } from './homeAgent'

/**
 * The in-chat switcher (Alex 11-11): this chat's workflows, newest first,
 * the shown one checked. `mode`:
 *  - "switch": the side panel's header, the shown one's title and ▾
 *    (just the title with one workflow); choosing swaps the graph.
 *  - "header": B2's "Workflows · N" (no side panel there): a list whose
 *    rows continue in ComfyUI on that workflow.
 * Mar's DropdownMenu, her workflow icon.
 */
const { mode } = defineProps<{ mode: 'switch' | 'header' }>()
const list = computed(() => [...homeAgent.workflows].reverse())
const current = computed(() => homeAgent.workflows.find((w) => w.id === homeAgent.wf))
function pick(id: number): void {
  selectWorkflow(id)
  if (mode === 'header') continueInComfy()
}
</script>

<template>
  <span
    v-if="mode === 'switch' && homeAgent.workflows.length < 2"
    class="truncate text-ui font-medium"
    >{{ current?.title }}</span
  >
  <DropdownMenuRoot v-else :modal="false">
    <DropdownMenuTrigger as-child>
      <Button
        v-if="mode === 'switch'"
        variant="ghost"
        size="sm"
        class="min-w-0 gap-1 px-1.5 font-medium text-base-foreground"
        :aria-label="`Workflow: ${current?.title}. Switch workflow`"
        ><span class="truncate">{{ current?.title }}</span
        ><ChevronDown :size="13" class="shrink-0 text-muted-foreground"
      /></Button>
      <Button v-else variant="ghost" size="sm" class="gap-1.5"
        ><ComfyWorkflow :size="14" />Workflows · {{ homeAgent.workflows.length }}</Button
      >
    </DropdownMenuTrigger>
    <DropdownMenuContent
      :align="mode === 'switch' ? 'start' : 'end'"
      :class="mode === 'header' ? 'w-[26rem]' : 'w-80'"
      class="max-h-[min(22rem,var(--reka-dropdown-menu-content-available-height))] overflow-y-auto"
    >
      <DropdownMenuItem
        v-for="w in list"
        :key="w.id"
        class="group h-auto py-2"
        @select="pick(w.id)"
      >
        <span
          class="flex size-8 shrink-0 items-center justify-center rounded-control bg-secondary-background"
          ><ComfyWorkflow :size="15"
        /></span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate">{{ w.title }}</span>
          <span class="truncate text-ui text-subtle-foreground">{{ workflowMeta(w.id) }}</span>
        </span>
        <Check v-if="mode === 'switch' && w.id === homeAgent.wf" :size="14" class="shrink-0" />
        <span
          v-if="mode === 'header'"
          class="hidden shrink-0 items-center gap-1 text-ui text-muted-foreground group-data-highlighted:flex"
          >Continue in ComfyUI<component :is="comfyArrow" :size="12"
        /></span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>
