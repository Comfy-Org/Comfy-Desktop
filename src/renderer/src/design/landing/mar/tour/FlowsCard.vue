<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue'
import { ArrowRight, Check, LayoutList, RotateCcw, X } from 'lucide-vue-next'
import { overviewKicker, shortName, trackName } from './labels'
import { isComplete, seenCount } from './progress'
import { nextTrack, trackById } from './tracks'
import {
  beginCard,
  card,
  cardToIndex,
  exitTour,
  progress,
  restartTrack,
  showStart,
  walking
} from './tourState'
import { moveFocus } from '../inspect/focus'

const track = computed(() => trackById(card.track))
const isEnd = computed(() => card.kind === 'end')
const kicker = computed(() => (track.value ? overviewKicker(track.value) : ''))
const seen = computed(() => (track.value ? seenCount(progress, track.value) : 0))
const total = computed(() => track.value?.steps.length ?? 0)
const done = computed(() => !!track.value && isComplete(progress, track.value))
const next = computed(() => (track.value && isEnd.value ? nextTrack(track.value.id) : undefined))
const noun = computed(() => (track.value?.noun === 'cases' ? 'cases' : 'steps'))
const title = computed(() => {
  const t = track.value
  if (!t) return ''
  return isEnd.value ? `${shortName(t)} complete` : t.title
})

function close(): void {
  if (walking.value && isEnd.value) cardToIndex()
  else if (walking.value) card.kind = ''
  else exitTour()
}

const root = ref<HTMLElement>()
onMounted(() =>
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-tour-card-primary]')?.focus())
)
</script>

<template>
  <div class="tour-scrim" data-tour-scrim @click.self="close">
    <section
      v-if="track"
      ref="root"
      class="tour-card tour-surface"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-card-title"
      :data-tour-card="card.kind"
      :data-tour-card-track="track.id"
      @keydown="moveFocus(root, $event)"
    >
      <header class="tour-pop-head">
        <div class="min-w-0">
          <p v-if="kicker || isEnd" class="tour-card-kicker">
            {{ isEnd ? trackName(track) : kicker }}
          </p>
          <h2 id="tour-card-title" class="tour-card-title">
            <span>{{ title }}</span
            ><span v-if="isEnd" class="tour-card-done" aria-hidden="true"
              ><Check :size="13" :stroke-width="3"
            /></span>
          </h2>
          <p class="tour-pop-sub">
            {{ isEnd ? `${seen} of ${total} ${noun} seen.` : track.purpose }}
          </p>
        </div>
        <button type="button" class="tour-icon-btn" aria-label="Close" @click="close">
          <X :size="14" />
        </button>
      </header>
      <div v-if="!isEnd" class="tour-pop-body tour-card-body">
        <p class="tour-label">
          {{ total }} {{ noun
          }}<template v-if="seen"> · {{ done ? 'all seen' : `${seen} seen` }}</template>
        </p>
        <ol class="tour-card-steps" data-tour-card-steps>
          <li v-for="(s, i) in track.steps" :key="s.id">
            <span class="tour-card-num" aria-hidden="true">{{ i + 1 }}</span>
            <span class="tour-card-step">{{ s.title }}</span>
          </li>
        </ol>
      </div>
      <div v-else-if="next" class="tour-card-body is-end">
        <button
          type="button"
          class="tour-card-next"
          data-tour-card-next
          @click="showStart(next.id)"
        >
          <span class="tour-card-next-label">Next</span>
          <span class="tour-card-next-name">{{ trackName(next) }}</span>
          <ArrowRight :size="14" aria-hidden="true" />
        </button>
      </div>
      <footer class="tour-pop-foot">
        <button
          v-if="isEnd"
          type="button"
          class="tour-text-btn"
          data-tour-card-restart
          @click="restartTrack"
        >
          <RotateCcw :size="13" aria-hidden="true" />Restart
        </button>
        <button
          v-else
          type="button"
          class="tour-text-btn"
          data-tour-card-index
          @click="cardToIndex"
        >
          <LayoutList :size="13" aria-hidden="true" />All flows
        </button>
        <button
          v-if="isEnd"
          type="button"
          class="tour-btn is-primary"
          data-tour-card-primary
          data-tour-card-index
          @click="cardToIndex"
        >
          All flows
        </button>
        <button
          v-else
          type="button"
          class="tour-btn is-primary"
          data-tour-card-primary
          data-tour-card-start
          @click="beginCard"
        >
          Start
        </button>
      </footer>
    </section>
  </div>
</template>
