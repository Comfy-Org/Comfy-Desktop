<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventListener, useResizeObserver } from '@vueuse/core'
import { ChevronLeft, ChevronRight, Film } from '@lucide/vue'
import type { CatalogWorkflowMedia } from '../types/ipc'

const { examples, at } = defineProps<{
  examples: readonly CatalogWorkflowMedia[]
  at: number
}>()
const emit = defineEmits<{ pick: [index: number] }>()
const { t } = useI18n()

const strip = ref<HTMLElement | null>(null)

function step(by: number): void {
  const to = Math.min(examples.length - 1, Math.max(0, at + by))
  if (to !== at) emit('pick', to)
}

const OWN_ARROW_KEYS =
  'input, textarea, select, [contenteditable], [role="menu"], [role="listbox"], [role="slider"], [role="radiogroup"], [role="tablist"]'

function leavesArrowsAlone(event: KeyboardEvent): boolean {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) {
    return true
  }
  return event.target instanceof Element && event.target.closest(OWN_ARROW_KEYS) !== null
}

useEventListener(window, 'keydown', (event: KeyboardEvent) => {
  if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return
  if (leavesArrowsAlone(event)) return
  event.preventDefault()
  step(event.key === 'ArrowLeft' ? -1 : 1)
})

function revealSelected(): void {
  strip.value?.children[at]?.scrollIntoView?.({ block: 'nearest', inline: 'nearest' })
}

watch(
  () => at,
  async () => {
    await nextTick()
    revealSelected()
  },
  { immediate: true }
)

useResizeObserver(strip, revealSelected)

const stepClass =
  'grid size-7 shrink-0 place-items-center rounded-full border-0 bg-transparent p-0 text-foreground outline-none hover:bg-white/8 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35'
</script>

<template>
  <div class="flex min-w-0 flex-col gap-1" data-testid="workflow-examples">
    <div class="flex items-baseline gap-2 pl-9">
      <h3 class="m-0 text-xs font-medium tracking-[0.08em] text-subtle-foreground uppercase">
        {{ t('workflowLaunch.examples') }}
      </h3>
      <span
        class="text-xs text-muted-foreground tabular-nums"
        aria-live="polite"
        data-testid="workflow-example-count"
      >
        {{ t('workflowLaunch.exampleCount', { index: at + 1, total: examples.length }) }}
      </span>
    </div>
    <div class="flex min-w-0 items-center gap-1">
      <button
        type="button"
        :class="stepClass"
        :aria-label="t('workflowLaunch.previousExample')"
        :disabled="at === 0"
        data-testid="workflow-example-previous"
        @click="step(-1)"
      >
        <ChevronLeft :size="16" aria-hidden="true" />
      </button>
      <nav
        ref="strip"
        class="flex min-w-0 gap-1.5 overflow-x-auto p-1"
        :aria-label="t('workflowLaunch.examples')"
      >
        <button
          v-for="(example, index) in examples"
          :key="example.url"
          type="button"
          class="relative size-[52px] shrink-0 overflow-hidden rounded-lg border-0 bg-white/6 p-0 opacity-55 outline-none hover:opacity-100 focus-visible:ring-2 focus-visible:ring-ring aria-[current=true]:opacity-100 aria-[current=true]:ring-2 aria-[current=true]:ring-foreground aria-[current=true]:ring-offset-2 aria-[current=true]:ring-offset-background"
          :aria-current="index === at"
          :aria-label="t('workflowLaunch.exampleOf', { index: index + 1, total: examples.length })"
          :data-testid="`workflow-example-${index}`"
          @click="emit('pick', index)"
        >
          <video
            v-if="example.kind === 'video'"
            :src="example.url"
            class="block size-full object-cover"
            muted
            playsinline
            preload="metadata"
          />
          <img
            v-else
            :src="example.url"
            alt=""
            class="block size-full object-cover"
            loading="lazy"
            draggable="false"
          />
          <Film
            v-if="example.kind === 'video'"
            :size="12"
            class="absolute right-1 bottom-1 text-white drop-shadow"
            aria-hidden="true"
          />
        </button>
      </nav>
      <button
        type="button"
        :class="stepClass"
        :aria-label="t('workflowLaunch.nextExample')"
        :disabled="at === examples.length - 1"
        data-testid="workflow-example-next"
        @click="step(1)"
      >
        <ChevronRight :size="16" aria-hidden="true" />
      </button>
    </div>
  </div>
</template>
