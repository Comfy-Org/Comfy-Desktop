<script setup lang="ts">
import { nextTick, onMounted, ref } from 'vue'
import { ArrowUpRight, ScanSearch, X } from 'lucide-vue-next'
import { setInspect } from '../inspect/inspectState'
import { GROUPS, TRACKS } from './tracks'
import { stepCount } from './labels'
import { figmaUrl, type Track } from './types'
import { closeIndex, currentTrack, exitTour, start, walking } from './tourState'
import { moveFocus } from '../inspect/focus'

const FILE_NODE = '121:2'

const tracksOf = (group: Track['group']): Track[] => TRACKS.filter((t) => t.group === group)
const casesOf = (t: Track, area: string) =>
  t.steps.map((s, i) => ({ s, i })).filter(({ s }) => s.area === area)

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
      <header class="tour-index-head">
        <div class="min-w-0 flex-1">
          <h2 id="tour-index-title" class="tour-index-title">Flows</h2>
          <p class="tour-index-sub">
            Every flow of the Figma file, walked step by step in the real prototype. Use ← and → to
            move; Esc comes back here.
          </p>
        </div>
        <a
          class="tour-text-btn"
          :href="figmaUrl(FILE_NODE)"
          target="_blank"
          rel="noopener"
          data-tour-figma-file
          >Figma file<ArrowUpRight :size="14" aria-hidden="true"
        /></a>
        <button
          type="button"
          class="tour-icon-btn"
          :aria-label="walking ? 'Back to the step' : 'Close Flows'"
          @click="closeIndex"
        >
          <X :size="16" />
        </button>
      </header>
      <div class="tour-index-body">
        <section
          v-for="g in GROUPS"
          :key="g.id"
          class="tour-group"
          :aria-labelledby="`tour-group-${g.id}`"
          :data-tour-group="g.id"
        >
          <h3 :id="`tour-group-${g.id}`" class="tour-label">{{ g.title }}</h3>
          <ul class="tour-rows" role="list">
            <li
              v-for="t in tracksOf(g.id)"
              :key="t.id"
              class="tour-row"
              :class="{ 'is-current': currentTrack?.id === t.id }"
              :data-tour-track="t.id"
            >
              <div class="tour-row-main">
                <p class="tour-row-title">
                  <span v-if="!t.title.startsWith(t.kicker)" class="tour-row-kicker">{{
                    t.kicker
                  }}</span>{{ t.title }}
                </p>
                <p class="tour-row-purpose">{{ t.purpose }}</p>
                <div v-if="t.areas" class="tour-areas">
                  <div v-for="a in t.areas" :key="a.id" class="tour-area" :data-tour-area="a.id">
                    <a
                      class="tour-area-title"
                      :href="figmaUrl(a.figma)"
                      target="_blank"
                      rel="noopener"
                      :title="`${a.title} in Figma`"
                      >{{ a.title }}</a
                    >
                    <span class="tour-cases">
                      <button
                        v-for="c in casesOf(t, a.id)"
                        :key="c.s.id"
                        type="button"
                        class="tour-case"
                        :title="c.s.title"
                        :data-tour-case="c.s.n"
                        @click="start(t.id, c.i)"
                      >
                        {{ c.s.n }}
                      </button>
                    </span>
                  </div>
                </div>
              </div>
              <div class="tour-row-side">
                <span class="tour-count">{{
                  t.areas ? `${stepCount(t)} · ${t.areas.length} areas` : stepCount(t)
                }}</span>
                <a
                  class="tour-icon-btn"
                  :href="figmaUrl(t.figma)"
                  target="_blank"
                  rel="noopener"
                  :aria-label="`Open ${t.title} in Figma`"
                  title="Open in Figma"
                  data-tour-figma
                  ><ArrowUpRight :size="15"
                /></a>
                <button
                  v-if="t.id === 'inspect'"
                  type="button"
                  class="tour-btn"
                  data-tour-start-inspect
                  @click="startInspect"
                >
                  <ScanSearch :size="14" aria-hidden="true" />Turn on Inspect
                </button>
                <button
                  type="button"
                  class="tour-btn"
                  data-tour-start
                  :aria-label="`Start ${t.title}`"
                  @click="start(t.id)"
                >
                  {{ currentTrack?.id === t.id ? 'Restart' : 'Start' }}
                </button>
              </div>
            </li>
          </ul>
        </section>
      </div>
      <footer v-if="walking" class="tour-index-foot">
        <button type="button" class="tour-text-btn" data-tour-exit @click="exitTour">
          Exit Flows and go back to where you were
        </button>
        <button type="button" class="tour-btn is-primary" @click="closeIndex">
          Back to the step
        </button>
      </footer>
    </section>
  </div>
</template>
