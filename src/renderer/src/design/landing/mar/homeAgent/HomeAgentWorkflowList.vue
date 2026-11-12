<script setup lang="ts">
import { computed } from 'vue'
import { AppWindow, Check, ChevronDown } from 'lucide-vue-next'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import { ComfyWorkflow } from '../icons/comfyIcons'
import { flow } from '../../appFlow'
import {
  comfyArrow,
  continueInComfy,
  homeAgent,
  selectWorkflow,
  showApp,
  workflowMeta
} from './homeAgent'

/**
 * The in-chat switcher (Alex 11-11): this chat's workflows, newest first,
 * the shown one checked; the app (Alex 11-12, "Yes, merge them") under the
 * workflow it's made from. `mode`:
 *  - "switch": the side panel's header, the shown one's title and ▾
 *    (just the title with one workflow and no app); choosing a workflow
 *    swaps the graph, the app shows its preview.
 *  - "header": B2's "Workflows · N" (no side panel there): a list whose
 *    workflow rows continue in ComfyUI on that workflow; the app's row
 *    opens its preview (B2's one side panel).
 * Mar's DropdownMenu, her workflow icon.
 */
const { mode } = defineProps<{ mode: 'switch' | 'header' }>()
type Row =
  | { kind: 'workflow'; id: number; title: string; meta: string }
  | { kind: 'app'; title: string; meta: string }
const rows = computed<Row[]>(() =>
  [...homeAgent.workflows].reverse().flatMap((w): Row[] => {
    const wf: Row = { kind: 'workflow', id: w.id, title: w.title, meta: workflowMeta(w.id) }
    if (homeAgent.app?.wf !== w.id || !flow.draft) return [wf]
    const app: Row = {
      kind: 'app',
      title: flow.draft.name,
      meta: `App · ${flow.stage === 'live' ? 'live' : 'draft'}`
    }
    return [wf, app]
  })
)
const current = computed(() =>
  homeAgent.showApp && flow.draft
    ? flow.draft.name
    : homeAgent.workflows.find((w) => w.id === homeAgent.wf)?.title
)
const isOn = (r: Row): boolean =>
  r.kind === 'app' ? homeAgent.showApp : !homeAgent.showApp && r.id === homeAgent.wf
function pick(r: Row): void {
  if (r.kind === 'app') return showApp()
  selectWorkflow(r.id)
  if (mode === 'header') continueInComfy()
}
</script>

<template>
  <span v-if="mode === 'switch' && rows.length < 2" class="truncate text-ui font-medium">{{
    current
  }}</span>
  <DropdownMenuRoot v-else :modal="false">
    <DropdownMenuTrigger as-child>
      <Button
        v-if="mode === 'switch'"
        variant="ghost"
        size="sm"
        class="min-w-0 gap-1 px-1.5 font-medium text-base-foreground"
        :aria-label="`${homeAgent.showApp ? 'App' : 'Workflow'}: ${current}. Switch workflow`"
        ><span class="truncate">{{ current }}</span
        ><ChevronDown :size="13" class="shrink-0 text-muted-foreground"
      /></Button>
      <Button
        v-else
        variant="ghost"
        size="sm"
        class="gap-1.5"
        :aria-label="`Workflows · ${homeAgent.workflows.length}${homeAgent.app ? ' · Apps · 1' : ''}`"
        ><ComfyWorkflow :size="14" /><template v-if="homeAgent.app"
          >{{ homeAgent.workflows.length }}<span class="text-subtle-foreground">·</span
          ><AppWindow :size="14" />1</template
        ><template v-else>Workflows · {{ homeAgent.workflows.length }}</template></Button
      >
    </DropdownMenuTrigger>
    <DropdownMenuContent
      :align="mode === 'switch' ? 'start' : 'end'"
      :class="mode === 'header' ? 'w-[26rem]' : 'w-80'"
      class="max-h-[min(22rem,var(--reka-dropdown-menu-content-available-height))] overflow-y-auto"
    >
      <DropdownMenuItem
        v-for="r in rows"
        :key="r.kind === 'app' ? 'app' : r.id"
        class="group h-auto py-2"
        :class="r.kind === 'app' && 'pl-6'"
        @select="pick(r)"
      >
        <span
          class="flex size-8 shrink-0 items-center justify-center rounded-control bg-secondary-background"
          ><AppWindow v-if="r.kind === 'app'" :size="15" /><ComfyWorkflow v-else :size="15"
        /></span>
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="truncate">{{ r.title }}</span>
          <span class="truncate text-ui text-subtle-foreground">{{ r.meta }}</span>
        </span>
        <Check v-if="mode === 'switch' && isOn(r)" :size="14" class="shrink-0" />
        <span
          v-if="mode === 'header' && r.kind === 'workflow'"
          class="hidden shrink-0 items-center gap-1 text-ui text-muted-foreground group-data-highlighted:flex"
          >Continue in ComfyUI<component :is="comfyArrow" :size="12"
        /></span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>
