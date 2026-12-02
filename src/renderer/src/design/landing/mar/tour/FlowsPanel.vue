<script setup lang="ts">
import { computed, ref } from 'vue'
import { ArrowUpRight, ChevronUp, LayoutList, LoaderCircle, X } from 'lucide-vue-next'
import { figmaUrl } from './types'
import { areaTitle, refLabel, stepBadge, trackName } from './labels'
import { resolveRef } from './tracks'
import { currentStep, currentTrack, exitTour, follow, move, openIndex, tour } from './tourState'

export type CalloutSeen = 'shown' | 'off' | 'missing'

const props = defineProps<{
  seen: Record<number, CalloutSeen>
  compact: boolean
}>()
const emit = defineEmits<{ reveal: [n: number]; expand: [] }>()

const track = computed(() => currentTrack.value)
const step = computed(() => currentStep.value)
const total = computed(() => track.value?.steps.length ?? 0)
const loading = computed(() => tour.phase !== 'ready')
const area = computed(() => (track.value && step.value ? areaTitle(track.value, step.value) : ''))
const seeAlso = computed(() =>
  track.value && step.value?.seeAlso ? resolveRef(track.value, step.value.seeAlso) : ''
)
const isEdge = computed(() => track.value?.group === 'edge')
const counter = computed(
  () => `${isEdge.value ? 'Case' : 'Step'} ${tour.step + 1} of ${total.value}`
)

const seenNote = (n: number): string =>
  props.seen[n] === 'missing' ? 'Not on screen' : props.seen[n] === 'off' ? 'Scroll to it' : ''

const root = ref<HTMLElement>()
defineExpose({ root })
</script>

<template>
  <aside
    v-if="track && step"
    ref="root"
    class="tour-panel tour-surface"
    :class="{ 'is-compact': compact }"
    role="region"
    aria-label="Flows step"
    data-tour-panel
    :data-tour-step="`${track.id}/${step.id}`"
    :data-tour-phase="tour.phase"
    :data-tour-misses="tour.misses.join(' | ') || undefined"
    @mousedown.prevent
  >
    <header class="tour-panel-head">
      <p class="tour-label tour-panel-track" :title="trackName(track)">{{ trackName(track) }}</p>
      <button
        type="button"
        class="tour-icon-btn"
        aria-label="All flows"
        title="All flows (Esc)"
        data-tour-to-index
        @click="openIndex"
      >
        <LayoutList :size="15" />
      </button>
      <button
        type="button"
        class="tour-icon-btn"
        aria-label="Exit Flows"
        title="Exit Flows"
        data-tour-exit
        @click="exitTour"
      >
        <X :size="15" />
      </button>
    </header>
    <p class="tour-panel-area">
      <span data-tour-count>{{ counter }}</span><template v-if="area"> · {{ area }}</template>
    </p>
    <h2 class="tour-panel-title" data-tour-title>
      <span class="tour-chip" :class="{ 'is-decision': step.kind === 'decision' }">{{
        stepBadge(step)
      }}</span><span>{{ step.title }}</span>
    </h2>
    <template v-if="!compact">
      <p class="tour-panel-caption" data-tour-caption>{{ step.caption }}</p>
      <p v-if="step.was" class="tour-panel-was">{{ step.was }}</p>
      <ol v-if="step.callouts.length" class="tour-callouts" data-tour-callouts>
        <li v-for="c in step.callouts" :key="c.n">
          <button
            type="button"
            class="tour-callout"
            :data-seen="seen[c.n] ?? 'missing'"
            :data-tour-callout-item="c.n"
            :title="seenNote(c.n) || undefined"
            @mouseenter="tour.focus = c.n"
            @mouseleave="tour.focus = 0"
            @focus="tour.focus = c.n"
            @blur="tour.focus = 0"
            @click="emit('reveal', c.n)"
          >
            <span class="tour-num" aria-hidden="true">{{ c.n }}</span>
            <span class="tour-callout-text">{{ c.label }}</span>
          </button>
        </li>
      </ol>
      <div v-if="step.branches?.length" class="tour-branches" data-tour-branches>
        <button
          v-for="b in step.branches"
          :key="b.label"
          type="button"
          class="tour-btn"
          :disabled="!b.to"
          :title="b.note"
          :data-tour-branch="b.to ?? ''"
          @click="b.to && follow(b.to)"
        >
          {{ b.label }}
        </button>
      </div>
      <p
        v-for="b in step.branches?.filter((x) => !x.to && x.note) ?? []"
        :key="b.note"
        class="tour-panel-was"
      >
        {{ b.label }}: {{ b.note }}
      </p>
      <div v-if="step.next?.length || seeAlso" class="tour-goes">
        <template v-for="b in step.next ?? []" :key="b.label">
          <button
            v-if="b.to"
            type="button"
            class="tour-goto"
            :data-tour-goto="b.to"
            @click="follow(b.to)"
          >
            Goes to · {{ b.label }}
          </button>
          <span v-else class="tour-goto is-end">{{ b.label }}</span>
        </template>
        <button v-if="seeAlso" type="button" class="tour-goto" @click="follow(seeAlso)">
          {{ isEdge ? 'Back to' : 'In detail' }} · {{ refLabel(seeAlso) }}
        </button>
      </div>
    </template>
    <p v-if="loading" class="tour-loading" role="status">
      <LoaderCircle :size="13" class="tour-spin" aria-hidden="true" />Setting up this step…
    </p>
    <footer class="tour-panel-foot">
      <a
        class="tour-text-btn"
        :href="figmaUrl(step.figma)"
        target="_blank"
        rel="noopener"
        data-tour-step-figma
        >Open this step in Figma<ArrowUpRight :size="13" aria-hidden="true"
      /></a>
      <button
        v-if="compact"
        type="button"
        class="tour-icon-btn"
        aria-label="Show the notes"
        @click="emit('expand')"
      >
        <ChevronUp :size="15" />
      </button>
      <span class="flex-1" />
      <button
        type="button"
        class="tour-btn"
        :disabled="tour.step === 0 || loading"
        aria-keyshortcuts="ArrowLeft"
        data-tour-back
        @click="move(-1)"
      >
        Back
      </button>
      <button
        v-if="tour.step < total - 1"
        type="button"
        class="tour-btn is-primary"
        :disabled="loading"
        aria-keyshortcuts="ArrowRight"
        data-tour-next
        @click="move(1)"
      >
        Next
      </button>
      <button v-else type="button" class="tour-btn is-primary" data-tour-done @click="openIndex">
        All flows
      </button>
    </footer>
  </aside>
</template>
