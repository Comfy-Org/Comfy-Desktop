<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { ChevronDown } from '@lucide/vue'
import { DropdownMenuRadioGroup } from 'reka-ui'
import Menu from '@comfyorg/design-system/menu/Menu'
import MenuRadioItem from '@comfyorg/design-system/menu/MenuRadioItem'
import type { CatalogWorkflow, CatalogWorkflowMedia } from '../types/ipc'
import CatalogWorkflowExamples from './CatalogWorkflowExamples.vue'
import WorkflowResultPreview from './WorkflowResultPreview.vue'

const { workflow } = defineProps<{ workflow: CatalogWorkflow }>()
const { t } = useI18n()

type Zoom = 'fit' | number

const ZOOM_OPTIONS: readonly Zoom[] = ['fit', 50, 100, 200]
const zoom = ref<Zoom>('fit')
const shownPercent = ref<number | null>(null)
const examples = computed<readonly CatalogWorkflowMedia[]>(() => {
  const card = workflow.thumbnailUrl
  if (!card || workflow.media.some((item) => item.url === card)) return workflow.media
  return [{ url: card, kind: 'image', width: null, height: null }, ...workflow.media]
})
function cardIndex(): number {
  return Math.max(
    0,
    examples.value.findIndex((item) => item.url === workflow.thumbnailUrl)
  )
}
const at = ref(cardIndex())
watch(
  () => workflow,
  () => {
    at.value = cardIndex()
  }
)
watch(at, () => {
  zoom.value = 'fit'
})
const media = computed(() => examples.value[at.value] ?? null)
function zoomLabel(value: Zoom): string {
  return value === 'fit' ? t('workflowLaunch.zoomFit') : `${value}%`
}
</script>

<template>
  <section class="relative flex min-w-0 flex-1 flex-col px-8 pt-5 pb-5">
    <div class="min-h-0 flex-1">
      <WorkflowResultPreview
        :media="media"
        :poster="workflow.thumbnailUrl"
        :zoom="zoom"
        @scale="shownPercent = $event"
      >
        <p class="m-0 text-ui text-muted-foreground">{{ t('workflowLaunch.noPreview') }}</p>
        <template #unavailable>
          <p class="m-0 text-ui text-muted-foreground">
            {{ t('workflowLaunch.exampleUnavailable') }}
          </p>
        </template>
      </WorkflowResultPreview>
    </div>
    <div class="mt-2 flex min-h-[34px] items-end justify-between gap-4">
      <CatalogWorkflowExamples
        v-if="examples.length > 1"
        :examples="examples"
        :at="at"
        @pick="at = $event"
      />
      <span v-else />
      <Menu
        v-if="shownPercent !== null"
        :modal="false"
        align="end"
        side="top"
        :side-offset="6"
        class="z-[60] w-32"
        :aria-label="t('workflowLaunch.zoom')"
      >
        <template #trigger>
          <button
            type="button"
            class="flex h-[34px] items-center gap-1.5 rounded-[10px] border-0 bg-secondary px-3 text-[13px] text-foreground tabular-nums outline-none hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-ring"
            data-testid="workflow-zoom"
          >
            {{ shownPercent }}%
            <ChevronDown :size="13" class="text-muted-foreground" aria-hidden="true" />
          </button>
        </template>
        <DropdownMenuRadioGroup
          :model-value="String(zoom)"
          class="flex flex-col gap-0.5"
          @update:model-value="zoom = $event === 'fit' ? 'fit' : Number($event)"
        >
          <MenuRadioItem
            v-for="value in ZOOM_OPTIONS"
            :key="value"
            :value="String(value)"
            :data-testid="`workflow-zoom-${value}`"
          >
            {{ zoomLabel(value) }}
          </MenuRadioItem>
        </DropdownMenuRadioGroup>
      </Menu>
    </div>
  </section>
</template>
