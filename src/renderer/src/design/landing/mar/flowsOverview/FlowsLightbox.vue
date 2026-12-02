<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { ArrowLeft, ArrowRight, ArrowUpRight, X, ZoomIn, ZoomOut } from 'lucide-vue-next'
import { OVERVIEW_FLOWS, flowFigmaUrl, flowLabel, stepFlow } from './flows'
import { hideFlow, overview, showFlow } from './overviewState'
import { trapTab } from './trap'

const emit = defineEmits<{ closed: [id: string] }>()

const flow = computed(() => OVERVIEW_FLOWS.find((f) => f.id === overview.shown))
const position = computed(() => OVERVIEW_FLOWS.findIndex((f) => f.id === overview.shown) + 1)
const zoomed = ref(false)
const stage = ref<HTMLElement>()
const root = ref<HTMLElement>()

watch(
  () => overview.shown,
  () => {
    zoomed.value = false
    void nextTick(() => stage.value?.scrollTo({ top: 0, left: 0 }))
  }
)

function go(delta: number): void {
  showFlow(stepFlow(overview.shown, delta))
}

function close(): void {
  const id = overview.shown
  hideFlow()
  emit('closed', id)
}

function setZoom(on: boolean, at?: { x: number; y: number }): void {
  const el = stage.value
  if (!el || on === zoomed.value) return
  const box = el.getBoundingClientRect()
  const px = at ? at.x - box.left : box.width / 2
  const py = at ? at.y - box.top : box.height / 2
  const fx = (el.scrollLeft + px) / el.scrollWidth
  const fy = (el.scrollTop + py) / el.scrollHeight
  zoomed.value = on
  void nextTick(() => {
    el.scrollLeft = fx * el.scrollWidth - px
    el.scrollTop = fy * el.scrollHeight - py
  })
}

function onImage(e: MouseEvent): void {
  setZoom(!zoomed.value, { x: e.clientX, y: e.clientY })
}

const KEYS: Record<string, () => void> = {
  Escape: close,
  ArrowLeft: () => go(-1),
  ArrowRight: () => go(1),
  '+': () => setZoom(true),
  '=': () => setZoom(true),
  '-': () => setZoom(false)
}

function onKey(e: KeyboardEvent): void {
  trapTab(root.value, e)
  const act = KEYS[e.key]
  if (!act || e.metaKey || e.ctrlKey || e.altKey) return
  e.preventDefault()
  e.stopPropagation()
  act()
}

onMounted(() =>
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-flows-lightbox-close]')?.focus())
)
</script>

<template>
  <section
    v-if="flow"
    ref="root"
    class="flov-lightbox"
    role="dialog"
    aria-modal="true"
    aria-labelledby="flov-lightbox-title"
    data-flows-lightbox
    @keydown="onKey"
  >
    <header class="flov-lightbox-bar tour-surface">
      <button
        type="button"
        class="tour-icon-btn"
        aria-label="Previous flow"
        title="Previous (←)"
        data-flows-lightbox-prev
        @click="go(-1)"
      >
        <ArrowLeft :size="14" />
      </button>
      <button
        type="button"
        class="tour-icon-btn"
        aria-label="Next flow"
        title="Next (→)"
        data-flows-lightbox-next
        @click="go(1)"
      >
        <ArrowRight :size="14" />
      </button>
      <h2 id="flov-lightbox-title" class="flov-lightbox-title">
        {{ flowLabel(flow) }}
      </h2>
      <span class="flov-lightbox-count" aria-live="polite"
        >{{ position }} of {{ OVERVIEW_FLOWS.length }}</span
      >
      <span class="flov-lightbox-sep" aria-hidden="true" />
      <button
        type="button"
        class="tour-icon-btn"
        :aria-label="zoomed ? 'Fit to width' : 'Zoom in'"
        :aria-pressed="zoomed"
        :title="zoomed ? 'Fit to width (−)' : 'Zoom in (+)'"
        data-flows-lightbox-zoom
        @click="setZoom(!zoomed)"
      >
        <ZoomOut v-if="zoomed" :size="14" />
        <ZoomIn v-else :size="14" />
      </button>
      <a
        class="flov-figma is-bar"
        :href="flowFigmaUrl(flow.node)"
        target="_blank"
        rel="noopener"
        :aria-label="`Open ${flowLabel(flow)} in Figma`"
        data-flows-lightbox-figma
        >Open in Figma<ArrowUpRight :size="12" aria-hidden="true"
      /></a>
      <button
        type="button"
        class="tour-icon-btn"
        aria-label="Close"
        title="Close (Esc)"
        data-flows-lightbox-close
        @click="close"
      >
        <X :size="14" />
      </button>
    </header>
    <div
      ref="stage"
      class="flov-stage"
      :class="{ 'is-zoomed': zoomed }"
      tabindex="0"
      aria-label="Flow capture, scroll to see all of it"
      data-flows-lightbox-stage
      @click.self="close"
    >
      <img
        :key="flow.id"
        class="flov-full"
        :src="flow.img"
        :width="flow.width"
        :height="flow.height"
        :alt="`${flowLabel(flow)}, the flow as drawn in Figma`"
        draggable="false"
        @click="onImage"
      />
    </div>
  </section>
</template>
