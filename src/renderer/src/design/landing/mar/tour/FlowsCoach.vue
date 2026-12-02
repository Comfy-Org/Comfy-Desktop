<script setup lang="ts">
import { computed, ref } from 'vue'
import {
  ArrowRightLeft,
  Check,
  ChevronRight,
  LoaderCircle,
  MousePointerClick,
  Undo2,
  X
} from 'lucide-vue-next'
import { actionOf, type Press } from './coach'
import { areaTitle, shortName, trackName } from './labels'
import { stepRef } from './tracks'
import type { CoachSide } from './panelPlace'
import {
  backToStep,
  confirmLeave,
  currentStep,
  currentTrack,
  finish,
  follow,
  move,
  stay,
  tour
} from './tourState'

export type CalloutSeen = 'shown' | 'off' | 'missing'

const props = defineProps<{
  press: Press | ''
  notes: boolean
  hint: boolean
  found: boolean
  side: CoachSide
  arrow: number | null
  seen: Record<number, CalloutSeen>
  away: boolean
  targetLabel: string
}>()
const emit = defineEmits<{ reveal: [n: number]; dismissHint: [] }>()

const track = computed(() => currentTrack.value)
const step = computed(() => currentStep.value)
const total = computed(() => track.value?.steps.length ?? 0)
const loading = computed(() => tour.phase !== 'ready')
const last = computed(() => tour.step >= total.value - 1)
const decision = computed(() => step.value?.kind === 'decision')
const action = computed(() => (step.value ? actionOf(step.value) : ''))
const badge = computed(() => (decision.value ? 'Decision' : (step.value?.n ?? '')))
const isEdge = computed(() => track.value?.group === 'edge')
const area = computed(() =>
  track.value && step.value && isEdge.value ? areaTitle(track.value, step.value) : ''
)
const onward = computed(() => step.value?.next ?? [])
const pressLabel = computed(() => {
  const verb = props.press === 'dblclick' ? 'Double-click' : 'Click'
  const what = props.targetLabel ? `“${props.targetLabel}”` : 'the highlighted part'
  return `${verb} ${what} to continue`
})
const leaving = computed(() => (tour.leave ? stepRef(tour.leave) : undefined))

const notesOpen = ref(true)

const arrowStyle = computed(() => {
  if (props.arrow === null || props.side === 'free') return undefined
  return props.side === 'below' || props.side === 'above'
    ? { left: `${props.arrow}px` }
    : { top: `${props.arrow}px` }
})

const root = ref<HTMLElement>()
defineExpose({ root })
</script>

<template>
  <section
    v-if="track && step"
    ref="root"
    class="tour-coach tour-surface"
    :data-side="side"
    role="dialog"
    aria-modal="false"
    aria-labelledby="tour-coach-title"
    aria-describedby="tour-coach-action"
    data-tour-coach
    :data-tour-step="`${track.id}/${step.id}`"
    :data-tour-phase="tour.phase"
    :data-tour-misses="tour.misses.join(' | ') || undefined"
    :data-tour-press="press || undefined"
    :data-tour-found="found ? '1' : '0'"
    @mousedown.prevent
  >
    <span v-if="arrowStyle" class="tour-coach-arrow" :style="arrowStyle" aria-hidden="true" />
    <p v-if="isEdge" class="tour-coach-kicker is-edge">
      <span class="tour-coach-area">{{ area || track.title }}</span>
      <span class="tour-coach-of">{{ tour.step + 1 }} of {{ total }}</span>
      <span class="tour-coach-code" :title="`Case ${badge} in Figma`" data-tour-code>{{
        badge
      }}</span>
    </p>
    <p v-else class="tour-coach-kicker">
      <span class="tour-coach-badge" :class="{ 'is-decision': decision }">{{ badge }}</span>
      <span class="tour-coach-of">{{ tour.step + 1 }} of {{ total }}</span>
    </p>
    <h2 id="tour-coach-title" class="tour-coach-title" data-tour-title>{{ step.title }}</h2>
    <p id="tour-coach-action" class="tour-coach-action" data-tour-action>{{ action }}</p>
    <p v-if="loading" class="tour-coach-loading" role="status">
      <LoaderCircle :size="13" class="tour-spin" aria-hidden="true" />Setting up this step…
    </p>
    <section
      v-if="leaving && track"
      class="tour-coach-leave"
      role="group"
      aria-label="Continue in another flow"
      data-tour-leave
    >
      <p class="tour-coach-leave-text">
        <ArrowRightLeft :size="13" aria-hidden="true" />
        <span
          >This continues in <strong>{{ trackName(leaving.track) }}</strong></span
        >
      </p>
      <div class="tour-coach-leave-actions">
        <button type="button" class="tour-btn is-primary" data-tour-leave-go @click="confirmLeave">
          Go to {{ shortName(leaving.track) }}
        </button>
        <button type="button" class="tour-btn" data-tour-leave-stay @click="stay">
          Stay in {{ shortName(track) }}
        </button>
      </div>
    </section>
    <div
      v-if="!leaving && decision && step.branches?.length"
      class="tour-coach-choices"
      data-tour-branches
    >
      <button
        v-for="(b, i) in step.branches"
        :key="b.label"
        type="button"
        class="tour-btn"
        :class="{ 'is-primary': i === 0 }"
        :disabled="!b.to || loading"
        :title="b.note"
        :data-tour-branch="b.to ?? ''"
        @click="b.to && follow(b.to)"
      >
        {{ b.label }}
      </button>
      <p
        v-for="b in step.branches.filter((x) => !x.to && x.note)"
        :key="b.label"
        class="tour-coach-note"
      >
        {{ b.label }}: {{ b.note }}
      </p>
    </div>
    <p v-if="decision && tour.primed && !leaving" class="tour-coach-note" data-tour-primed>
      Press → to continue, or pick a branch.
    </p>
    <div v-if="!leaving && onward.length" class="tour-coach-onward">
      <template v-for="b in onward" :key="b.label">
        <button
          v-if="b.to"
          type="button"
          class="tour-onward"
          :data-tour-goto="b.to"
          @click="follow(b.to)"
        >
          <ChevronRight :size="13" aria-hidden="true" />{{ b.label }}
        </button>
        <span v-else class="tour-onward is-end"
          ><Check :size="13" aria-hidden="true" />{{ b.label }}</span
        >
      </template>
    </div>
    <section v-if="notes" class="tour-coach-notes" aria-label="Figma notes" data-tour-notes>
      <button
        type="button"
        class="tour-disclose"
        :aria-expanded="notesOpen"
        @click="notesOpen = !notesOpen"
      >
        <ChevronRight :size="13" :class="notesOpen && 'rotate-90'" />Figma notes<template
          v-if="step.callouts.length"
        >
          · {{ step.callouts.length }}</template
        >
      </button>
      <template v-if="notesOpen">
        <p class="tour-coach-caption" data-tour-caption>{{ step.caption }}</p>
        <p v-if="step.was" class="tour-coach-note">{{ step.was }}</p>
        <ol v-if="step.callouts.length" class="tour-callouts" data-tour-callouts>
          <li v-for="c in step.callouts" :key="c.n">
            <button
              type="button"
              class="tour-callout"
              :data-seen="seen[c.n] ?? 'missing'"
              :data-tour-callout-item="c.n"
              :title="
                seen[c.n] === 'missing'
                  ? 'Not on screen'
                  : seen[c.n] === 'off'
                    ? 'Scroll to it'
                    : undefined
              "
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
      </template>
    </section>
    <p v-if="hint" class="tour-coach-hint" data-tour-first-hint>
      <span
        >Use <kbd>←</kbd> <kbd>→</kbd> or click the highlighted part. <kbd>N</kbd> shows Figma
        notes.</span
      >
      <button
        type="button"
        class="tour-icon-btn is-small"
        aria-label="Dismiss tip"
        @click="emit('dismissHint')"
      >
        <X :size="12" />
      </button>
    </p>
    <footer v-if="!decision && !leaving" class="tour-coach-foot">
      <button
        v-if="away && !loading"
        type="button"
        class="tour-text-btn is-back"
        title="Show this step’s screen again"
        data-tour-back
        @click="backToStep"
      >
        <Undo2 :size="13" aria-hidden="true" />Back to step
      </button>
      <span v-else-if="press && found && !loading" class="tour-coach-press" data-tour-press-tip>
        <MousePointerClick :size="13" aria-hidden="true" />{{ pressLabel }}
      </span>
      <span v-else-if="tour.primed && !loading" class="tour-coach-press" data-tour-primed>
        Press Next to continue
      </span>
      <span class="flex-1" />
      <button
        v-if="!last"
        type="button"
        class="tour-btn"
        :class="{ 'is-primary': !press || !found || away }"
        :disabled="loading"
        aria-keyshortcuts="ArrowRight"
        data-tour-next
        @click="move(1)"
      >
        Next
      </button>
      <button
        v-else
        type="button"
        class="tour-btn is-primary"
        :disabled="loading"
        aria-keyshortcuts="ArrowRight"
        data-tour-finish
        @click="finish"
      >
        Finish
      </button>
    </footer>
  </section>
</template>
