<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { ArrowUpRight, Check, ChevronRight, ScanSearch, X } from 'lucide-vue-next'
import { setInspect } from '../inspect/inspectState'
import { INDEX_SECTIONS, trackById } from './tracks'
import { overviewKicker, stepCount } from './labels'
import { isComplete, seenCount } from './progress'
import { figmaUrl, type Track } from './types'
import {
  closeIndex,
  currentStep,
  currentTrack,
  exitTour,
  progress,
  showStart,
  start,
  tour,
  walking
} from './tourState'
import { moveFocus } from '../inspect/focus'

const FILE_NODE = '121:2'

const tracksOf = (ids: readonly string[]): Track[] =>
  ids.map(trackById).filter((t): t is Track => !!t)
const casesOf = (t: Track, area: string) =>
  t.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.area === area)
const seenOf = (t: Track): number => seenCount(progress, t)
const doneOf = (t: Track): boolean => isComplete(progress, t)
const progressLabel = (t: Track): string => {
  const n = seenOf(t)
  if (!n) return t.areas ? `${stepCount(t)} · ${t.areas.length} areas` : stepCount(t)
  return `${n}/${t.steps.length}`
}

const isCurrentCase = (t: Track, i: number): boolean =>
  currentTrack.value?.id === t.id && tour.step === i
const firstOpenArea = (t: Track): string =>
  (currentTrack.value?.id === t.id ? currentStep.value?.area : undefined) ?? t.areas?.[0]?.id ?? ''
const openAreas = ref<Record<string, boolean>>({})
const isAreaOpen = (t: Track, area: string): boolean =>
  openAreas.value[`${t.id}/${area}`] ?? area === firstOpenArea(t)
const toggleArea = (t: Track, area: string): void => {
  openAreas.value = { ...openAreas.value, [`${t.id}/${area}`]: !isAreaOpen(t, area) }
}

function startInspect(): void {
  exitTour()
  setInspect(true)
}

const root = ref<HTMLElement>()
onMounted(() =>
  nextTick(() => root.value?.querySelector<HTMLElement>('[data-tour-start]')?.focus())
)
</script>

<template>
  <div class="tour-scrim" data-tour-scrim @click.self="closeIndex">
    <section
      ref="root"
      class="tour-index tour-surface"
      role="dialog"
      aria-modal="true"
      aria-labelledby="tour-index-title"
      data-tour-index
      @keydown="moveFocus(root, $event)"
    >
      <header class="tour-pop-head">
        <div class="min-w-0">
          <h2 id="tour-index-title" class="tour-pop-title">Flows</h2>
          <p class="tour-pop-sub">Walk each Figma flow in the prototype, step by step</p>
        </div>
        <a
          class="tour-icon-btn"
          :href="figmaUrl(FILE_NODE)"
          target="_blank"
          rel="noopener"
          aria-label="Open the Figma file"
          title="Figma file"
          data-tour-figma-file
          ><ArrowUpRight :size="14"
        /></a>
        <button
          type="button"
          class="tour-icon-btn"
          :aria-label="walking ? 'Back to the step' : 'Close Flows'"
          @click="closeIndex"
        >
          <X :size="14" />
        </button>
      </header>
      <div class="tour-pop-body tour-index-body">
        <section
          v-for="g in INDEX_SECTIONS"
          :key="g.id"
          class="tour-pop-section"
          :aria-labelledby="`tour-group-${g.id}`"
          :data-tour-group="g.id"
        >
          <h3 :id="`tour-group-${g.id}`" class="tour-label">{{ g.title }}</h3>
          <ul class="tour-irows" role="list">
            <li
              v-for="t in tracksOf(g.tracks)"
              :key="t.id"
              class="tour-irow"
              :class="{ 'is-current': currentTrack?.id === t.id, 'has-areas': !!t.areas }"
              :data-tour-track="t.id"
            >
              <div class="tour-irow-line">
                <div class="tour-irow-main">
                  <p class="tour-irow-title">
                    <span
                      v-if="overviewKicker(t)"
                      class="tour-irow-kicker"
                      :class="{ 'is-overview': t.group === 'main' }"
                      >{{ overviewKicker(t) }}</span
                    >{{ t.title
                    }}<span v-if="currentTrack?.id === t.id" class="tour-irow-now"
                      >In progress</span
                    >
                  </p>
                  <p class="tour-irow-purpose" :title="t.purpose">{{ t.purpose }}</p>
                </div>
                <div class="tour-irow-side">
                  <span
                    class="tour-count"
                    :class="{ 'is-done': doneOf(t), 'is-seen': seenOf(t) > 0 }"
                    :title="
                      seenOf(t)
                        ? `${seenOf(t)} of ${t.steps.length} seen${doneOf(t) ? ', complete' : ''}`
                        : undefined
                    "
                    :aria-label="
                      seenOf(t)
                        ? `${seenOf(t)} of ${t.steps.length} seen${doneOf(t) ? ', complete' : ''}`
                        : undefined
                    "
                    data-tour-progress
                    ><Check v-if="doneOf(t)" :size="12" :stroke-width="3" aria-hidden="true" />{{
                      progressLabel(t)
                    }}</span
                  >
                  <a
                    class="tour-icon-btn"
                    :href="figmaUrl(t.figma)"
                    target="_blank"
                    rel="noopener"
                    :aria-label="`Open ${t.title} in Figma`"
                    title="Open in Figma"
                    data-tour-figma
                    ><ArrowUpRight :size="14"
                  /></a>
                  <button
                    v-if="t.id === 'inspect'"
                    type="button"
                    class="tour-icon-btn"
                    aria-label="Turn on Inspect"
                    title="Turn on Inspect"
                    data-tour-start-inspect
                    @click="startInspect"
                  >
                    <ScanSearch :size="14" />
                  </button>
                  <button
                    type="button"
                    class="tour-btn is-small"
                    data-tour-start
                    :aria-label="`${currentTrack?.id === t.id ? 'Restart' : 'Start'} ${t.title}`"
                    @click="showStart(t.id)"
                  >
                    {{ currentTrack?.id === t.id ? 'Restart' : 'Start' }}
                  </button>
                </div>
              </div>
              <div v-if="t.areas" class="tour-areas">
                <section
                  v-for="a in t.areas"
                  :key="a.id"
                  class="tour-area"
                  :class="{ 'is-open': isAreaOpen(t, a.id) }"
                  :data-tour-area="a.id"
                >
                  <div class="tour-area-head">
                    <button
                      type="button"
                      class="tour-area-toggle"
                      :aria-expanded="isAreaOpen(t, a.id)"
                      :aria-controls="`tour-area-${a.id}`"
                      :title="a.intro"
                      data-tour-area-toggle
                      @click="toggleArea(t, a.id)"
                    >
                      <ChevronRight :size="13" aria-hidden="true" />
                      <span class="tour-area-name">{{ a.title }}</span>
                      <span class="tour-area-count">· {{ casesOf(t, a.id).length }}</span>
                    </button>
                    <a
                      class="tour-icon-btn is-small"
                      :href="figmaUrl(a.figma)"
                      target="_blank"
                      rel="noopener"
                      :aria-label="`Open ${a.title} in Figma`"
                      title="Open in Figma"
                      data-tour-area-figma
                      ><ArrowUpRight :size="13"
                    /></a>
                  </div>
                  <ul
                    v-if="isAreaOpen(t, a.id)"
                    :id="`tour-area-${a.id}`"
                    class="tour-case-list"
                    role="list"
                  >
                    <li v-for="c in casesOf(t, a.id)" :key="c.s.id">
                      <button
                        type="button"
                        class="tour-case-row"
                        :class="{ 'is-current': isCurrentCase(t, c.i) }"
                        :aria-label="`${c.s.title} (${c.s.n})`"
                        :aria-current="isCurrentCase(t, c.i) ? 'step' : undefined"
                        :data-tour-case="c.s.n"
                        @click="start(t.id, c.i)"
                      >
                        <span class="tour-case-title">{{ c.s.title }}</span>
                        <span class="tour-case-code" aria-hidden="true">{{ c.s.n }}</span>
                      </button>
                    </li>
                  </ul>
                </section>
              </div>
            </li>
          </ul>
        </section>
      </div>
      <footer v-if="walking" class="tour-pop-foot">
        <button type="button" class="tour-text-btn" data-tour-exit @click="exitTour">
          Exit Flows
        </button>
        <button type="button" class="tour-btn is-primary" @click="closeIndex">
          Back to the step
        </button>
      </footer>
    </section>
  </div>
</template>
