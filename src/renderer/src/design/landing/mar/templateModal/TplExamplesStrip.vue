<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Film } from 'lucide-vue-next'
import type { TplExample } from './tplExamples'

const {
  examples,
  at,
  current = true
} = defineProps<{
  examples: TplExample[]
  at: number
  current?: boolean
}>()
const emit = defineEmits<{ pick: [index: number] }>()

const strip = ref<HTMLElement>()
const fade = ref({ start: false, end: false })

function measure(): void {
  const el = strip.value
  if (!el) return
  fade.value = {
    start: el.scrollLeft > 1,
    end: el.scrollLeft + el.clientWidth < el.scrollWidth - 1
  }
}

function step(by: number): void {
  const to = Math.min(examples.length - 1, Math.max(0, at + by))
  if (to !== at || !current) emit('pick', to)
}

function onKey(e: KeyboardEvent): void {
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return
  e.preventDefault()
  step(e.key === 'ArrowLeft' ? -1 : 1)
}

watch(
  () => [at, examples.length],
  async () => {
    await nextTick()
    const el = strip.value
    el?.children[at]?.scrollIntoView({ block: 'nearest', inline: 'nearest', behavior: 'smooth' })
    measure()
  },
  { immediate: true }
)
</script>

<template>
  <div class="mar-tpl-ex" data-tpl-examples>
    <div class="mar-tpl-ex-head">
      <h3 class="mad-label">Examples</h3>
      <span class="mar-tpl-ex-count" aria-live="polite">{{ at + 1 }} of {{ examples.length }}</span>
    </div>
    <div class="mar-tpl-ex-row">
      <button
        type="button"
        class="mar-tpl-ex-step"
        aria-label="Previous example"
        :disabled="at === 0 && current"
        data-tpl-example-prev
        @click="step(-1)"
      >
        <ChevronLeft :size="16" />
      </button>
      <nav
        ref="strip"
        class="mad-strip mar-tpl-examples"
        :class="[fade.start && 'is-fade-start', fade.end && 'is-fade-end']"
        aria-label="Examples"
        @scroll.passive="measure"
        @keydown="onKey"
      >
        <button
          v-for="(x, i) in examples"
          :key="x.id"
          type="button"
          class="mad-thumb"
          :aria-current="i === at && current"
          :aria-label="`Example ${i + 1} of ${examples.length}`"
          :title="x.madeWith ? `Example made with ${x.madeWith}` : `Example ${i + 1}`"
          data-tpl-example
          @click="emit('pick', i)"
        >
          <img :src="x.pic" alt="" loading="lazy" draggable="false" />
          <Film v-if="x.clip" :size="11" class="mar-tpl-example-clip" />
        </button>
      </nav>
      <button
        type="button"
        class="mar-tpl-ex-step"
        aria-label="Next example"
        :disabled="at === examples.length - 1 && current"
        data-tpl-example-next
        @click="step(1)"
      >
        <ChevronRight :size="16" />
      </button>
    </div>
  </div>
</template>

<style>
.mar-tpl-ex {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 4px;
}
.mar-tpl-ex-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  padding-left: 36px;
}
.mar-tpl-ex-count {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
.mar-tpl-ex-row {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
}
:root .proto-ui.proto-ui.proto-ui .mar-tpl-ex-step {
  display: grid;
  width: 28px;
  height: 28px;
  flex: none;
  place-items: center;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-content-background) 70%, transparent);
  color: var(--color-base-foreground);
  backdrop-filter: blur(8px);
  transition:
    background-color 120ms ease,
    opacity 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-tpl-ex-step:hover:not(:disabled) {
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mar-tpl-ex-step:disabled {
  opacity: 0.35;
  cursor: default;
}
:root .proto-ui.proto-ui.proto-ui .mar-tpl-ex-step:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 1px;
}
.mar-tpl-ex .mar-tpl-examples {
  flex: 0 1 auto;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .mar-tpl-ex-step {
    transition: none;
  }
}
</style>
