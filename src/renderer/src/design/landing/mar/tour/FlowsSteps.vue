<script setup lang="ts">
import { computed, ref } from 'vue'
import { FocusScope } from 'reka-ui'
import { ArrowUpRight, Check, ChevronRight, LayoutList, X } from 'lucide-vue-next'
import { figmaUrl, type Step } from './types'
import { areaTitle, refLabel, trackName } from './labels'
import { keyOf, resolveRef } from './tracks'
import { currentStep, currentTrack, follow, goTo, openIndex, tour, view } from './tourState'
import { moveFocus } from '../inspect/focus'

defineProps<{ low: boolean }>()

interface Row {
  step: Step
  index: number
}
interface Group {
  id: string
  title: string
  rows: Row[]
}

const track = computed(() => currentTrack.value)
const step = computed(() => currentStep.value)
const foldable = computed(() => !!track.value?.areas)

const groups = computed<Group[]>(() => {
  const t = track.value
  if (!t) return []
  const out: Group[] = []
  t.steps.forEach((s, index) => {
    const id = s.area ?? ''
    const last = out[out.length - 1]
    if (last && last.id === id) last.rows.push({ step: s, index })
    else out.push({ id, title: areaTitle(t, s), rows: [{ step: s, index }] })
  })
  return out
})

const currentGroup = computed(() => step.value?.area ?? '')
const opened = ref<Record<string, boolean>>({})
const isOpen = (g: Group): boolean =>
  !foldable.value || (opened.value[g.id] ?? g.id === currentGroup.value)
const toggle = (g: Group): void => {
  opened.value = { ...opened.value, [g.id]: !isOpen(g) }
}

const status = (i: number): 'done' | 'current' | 'next' =>
  i < tour.step ? 'done' : i === tour.step ? 'current' : 'next'

const isEdge = computed(() => track.value?.group === 'edge')
const badge = (s: Step): string => (s.kind === 'decision' ? '◇' : isEdge.value ? '' : s.n)

const seeAlso = computed(() =>
  track.value && step.value?.seeAlso ? resolveRef(track.value, step.value.seeAlso) : ''
)
const rowLabel = (r: Row): string => {
  const seen = status(r.index) === 'done' ? ', seen' : ''
  if (isEdge.value) return `${r.step.title} (${r.step.n})${seen}`
  const lead = r.step.kind === 'decision' ? 'Decision' : `Step ${r.step.n}`
  return `${lead}: ${r.step.title}${seen}`
}

function pick(i: number): void {
  const t = track.value
  if (!t) return
  view.steps = false
  if (i !== tour.step) goTo(keyOf(t, i))
}

function branch(to: string): void {
  view.steps = false
  follow(to)
}

const el = ref<HTMLElement>()
function focusCurrent(e: Event): void {
  e.preventDefault()
  const row = el.value?.querySelector<HTMLElement>('[aria-current="step"]')
  row?.scrollIntoView({ block: 'center' })
  row?.focus({ preventScroll: true })
}
</script>

<template>
  <FocusScope v-if="track && step" as-child loop @mount-auto-focus="focusCurrent">
    <section
      ref="el"
      role="dialog"
      aria-labelledby="tour-steps-title"
      class="tour-pop tour-surface"
      :class="{ 'is-low': low }"
      data-tour-steps
      @keydown="moveFocus(el, $event)"
      @mousedown.stop
    >
      <header class="tour-pop-head">
        <div class="min-w-0">
          <h2 id="tour-steps-title" class="tour-pop-title">{{ trackName(track) }}</h2>
          <p class="tour-pop-sub">{{ track.purpose }}</p>
        </div>
        <button
          type="button"
          class="tour-icon-btn"
          aria-label="Close steps"
          title="Close (Esc)"
          @click="view.steps = false"
        >
          <X :size="14" />
        </button>
      </header>
      <div class="tour-pop-body">
        <section
          v-for="g in groups"
          :key="g.id || 'main'"
          class="tour-pop-section"
          :aria-label="g.title || 'Steps'"
          :data-tour-steps-group="g.id || undefined"
        >
          <button
            v-if="g.title && foldable"
            type="button"
            class="tour-disclose"
            :aria-expanded="isOpen(g)"
            @click="toggle(g)"
          >
            <ChevronRight :size="13" :class="isOpen(g) && 'rotate-90'" />{{ g.title }} ·
            {{ g.rows.length }}
          </button>
          <h3 v-else-if="g.title" class="tour-label">{{ g.title }}</h3>
          <ol v-if="isOpen(g)" class="tour-step-list">
            <li v-for="r in g.rows" :key="r.step.id" :data-status="status(r.index)">
              <button
                type="button"
                class="tour-step-row"
                :aria-current="r.index === tour.step ? 'step' : undefined"
                :aria-label="rowLabel(r)"
                :data-tour-steps-row="r.index + 1"
                @click="pick(r.index)"
              >
                <span
                  class="tour-step-mark"
                  :class="[`is-${status(r.index)}`, isEdge && 'is-dot']"
                  :data-kind="r.step.kind ?? 'step'"
                  aria-hidden="true"
                >
                  <Check v-if="status(r.index) === 'done'" :size="11" :stroke-width="3" />
                  <template v-else>{{ badge(r.step) }}</template>
                </span>
                <span class="tour-step-title">{{ r.step.title }}</span>
                <span v-if="r.index === tour.step" class="tour-step-now">Now</span>
                <span v-if="isEdge" class="tour-case-code" aria-hidden="true">{{ r.step.n }}</span>
              </button>
              <div
                v-if="r.step.branches?.length"
                class="tour-step-branches"
                :data-tour-steps-branches="r.step.id"
              >
                <button
                  v-for="b in r.step.branches"
                  :key="b.label"
                  type="button"
                  class="tour-chip-btn"
                  :disabled="!b.to"
                  :title="b.note"
                  @click="b.to && branch(b.to)"
                >
                  {{ b.label }}
                </button>
              </div>
              <button
                v-if="r.index === tour.step && seeAlso"
                type="button"
                class="tour-step-also"
                @click="branch(seeAlso)"
              >
                {{ isEdge ? 'Back to' : 'In detail' }} · {{ refLabel(seeAlso) }}
              </button>
            </li>
          </ol>
        </section>
      </div>
      <footer class="tour-pop-foot">
        <div class="flex min-w-0 items-center gap-1">
          <a
            class="tour-text-btn"
            :href="figmaUrl(step.figma)"
            target="_blank"
            rel="noopener"
            data-tour-step-figma
            >Step in Figma<ArrowUpRight :size="13" aria-hidden="true"
          /></a>
          <a
            class="tour-text-btn"
            :href="figmaUrl(track.figma)"
            target="_blank"
            rel="noopener"
            data-tour-flow-figma
            >Flow in Figma<ArrowUpRight :size="13" aria-hidden="true"
          /></a>
        </div>
        <button type="button" class="tour-btn" data-tour-to-index @click="openIndex">
          <LayoutList :size="14" aria-hidden="true" />All flows
        </button>
      </footer>
    </section>
  </FocusScope>
</template>
