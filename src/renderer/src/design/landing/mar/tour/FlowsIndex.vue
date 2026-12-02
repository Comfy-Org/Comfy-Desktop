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
const showKicker = (t: Track): boolean => !!t.kicker && !t.title.startsWith(t.kicker)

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
          v-for="g in GROUPS"
          :key="g.id"
          class="tour-pop-section"
          :aria-labelledby="`tour-group-${g.id}`"
          :data-tour-group="g.id"
        >
          <h3 :id="`tour-group-${g.id}`" class="tour-label">{{ g.title }}</h3>
          <ul class="tour-irows" role="list">
            <li
              v-for="t in tracksOf(g.id)"
              :key="t.id"
              class="tour-irow"
              :class="{ 'is-current': currentTrack?.id === t.id }"
              :data-tour-track="t.id"
            >
              <div class="tour-irow-line">
                <div class="tour-irow-main">
                  <p class="tour-irow-title">
                    <span v-if="showKicker(t)" class="tour-irow-kicker">{{ t.kicker }}</span>{{
                      t.title
                    }}<span v-if="currentTrack?.id === t.id" class="tour-irow-now"
                      >In progress</span
                    >
                  </p>
                  <p class="tour-irow-purpose" :title="t.purpose">{{ t.purpose }}</p>
                </div>
                <div class="tour-irow-side">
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
                    @click="start(t.id)"
                  >
                    {{ currentTrack?.id === t.id ? 'Restart' : 'Start' }}
                  </button>
                </div>
              </div>
              <div v-if="t.areas" class="tour-areas">
                <div v-for="a in t.areas" :key="a.id" class="tour-area" :data-tour-area="a.id">
                  <a
                    class="tour-area-title"
                    :href="figmaUrl(a.figma)"
                    target="_blank"
                    rel="noopener"
                    :title="`${a.intro} Open in Figma.`"
                    >{{ a.title }}</a
                  >
                  <span class="tour-cases">
                    <button
                      v-for="c in casesOf(t, a.id)"
                      :key="c.s.id"
                      type="button"
                      class="tour-case"
                      :title="c.s.title"
                      :aria-label="`${c.s.n}: ${c.s.title}`"
                      :data-tour-case="c.s.n"
                      @click="start(t.id, c.i)"
                    >
                      {{ c.s.n }}
                    </button>
                  </span>
                </div>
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
