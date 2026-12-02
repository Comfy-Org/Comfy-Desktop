<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from 'vue'
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LoaderCircle,
  Maximize2,
  Minus,
  Route,
  StickyNote
} from 'lucide-vue-next'
import { shortName, trackName } from './labels'
import {
  currentTrack,
  exitTour,
  move,
  pulse,
  setMinimized,
  toggleNotes,
  tour,
  view
} from './tourState'

defineProps<{ low: boolean }>()

const track = computed(() => currentTrack.value)
const total = computed(() => track.value?.steps.length ?? 0)
const loading = computed(() => tour.phase !== 'ready')
const count = computed(() => `${tour.step + 1} / ${total.value}`)
const atLast = computed(() => tour.step >= total.value - 1)

const PULSE_MS = 1400
const pulsing = ref(false)
let timer: ReturnType<typeof setTimeout> | undefined
watch(
  () => pulse.at,
  (at) => {
    if (!at) return
    pulsing.value = false
    clearTimeout(timer)
    requestAnimationFrame(() => {
      pulsing.value = true
      timer = setTimeout(() => (pulsing.value = false), PULSE_MS)
    })
  },
  { immediate: true }
)
onBeforeUnmount(() => clearTimeout(timer))
</script>

<template>
  <div
    v-if="track && !view.minimized"
    class="tour-bar tour-surface"
    :class="{ 'is-low': low, 'is-pulse': pulsing }"
    role="toolbar"
    aria-label="Flows"
    data-tour-bar
    @mousedown.prevent
  >
    <button
      type="button"
      class="tour-bar-btn is-name"
      aria-haspopup="dialog"
      :aria-expanded="view.steps"
      :title="`${trackName(track)} · all steps`"
      data-tour-steps-toggle
      @click="view.steps = !view.steps"
    >
      <Route :size="14" aria-hidden="true" class="tour-bar-icon" />
      <span class="tour-bar-name">{{ trackName(track) }}</span>
      <ChevronDown :size="12" aria-hidden="true" />
    </button>
    <span class="tour-bar-sep" aria-hidden="true" />
    <span class="tour-bar-count" data-tour-count>
      <LoaderCircle v-if="loading" :size="12" class="tour-spin" aria-hidden="true" />{{ count }}
    </span>
    <button
      type="button"
      class="tour-bar-icon-btn"
      aria-label="Previous step"
      title="Previous (←)"
      aria-keyshortcuts="ArrowLeft"
      :disabled="tour.step === 0 || loading"
      data-tour-prev
      @click="move(-1)"
    >
      <ChevronLeft :size="15" />
    </button>
    <button
      type="button"
      class="tour-bar-icon-btn"
      :aria-label="atLast ? 'Finish' : 'Next step'"
      :title="atLast ? 'Finish (→)' : 'Next (→)'"
      aria-keyshortcuts="ArrowRight"
      :disabled="loading"
      data-tour-bar-next
      @click="move(1)"
    >
      <ChevronRight :size="15" />
    </button>
    <span class="tour-bar-sep" aria-hidden="true" />
    <button
      type="button"
      class="tour-bar-icon-btn"
      :class="{ 'is-on': view.notes }"
      :aria-pressed="view.notes"
      aria-label="Figma notes"
      title="Figma notes (N)"
      aria-keyshortcuts="N"
      data-tour-notes-toggle
      @click="toggleNotes"
    >
      <StickyNote :size="14" />
    </button>
    <button
      type="button"
      class="tour-bar-icon-btn"
      aria-label="Minimize"
      title="Minimize (M)"
      aria-keyshortcuts="M"
      data-tour-min
      @click="setMinimized(true)"
    >
      <Minus :size="15" />
    </button>
    <button type="button" class="tour-bar-btn is-exit" data-tour-exit @click="exitTour">
      Exit
    </button>
  </div>
  <button
    v-else-if="track"
    type="button"
    class="tour-pill tour-surface"
    :class="{ 'is-low': low }"
    :aria-label="`Show Flows: ${trackName(track)}, step ${count}`"
    title="Show the guide (M)"
    aria-keyshortcuts="M"
    data-tour-pill
    @click="setMinimized(false)"
  >
    <Route :size="13" aria-hidden="true" />
    <span class="tour-pill-text">{{ shortName(track) }} · {{ tour.step + 1 }}/{{ total }}</span>
    <Maximize2 :size="12" aria-hidden="true" />
  </button>
</template>
