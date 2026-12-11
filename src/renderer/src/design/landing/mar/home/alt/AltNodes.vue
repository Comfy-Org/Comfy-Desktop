<script setup lang="ts">
import { computed, nextTick, onMounted, ref, watch } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import AltHead from './AltHead.vue'
import AltTile from './AltTile.vue'
import FitThumb from '../FitThumb.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import MarBuildsRow from '../../MarBuildsRow.vue'
import { ownWorkflowsName } from '../../shell/sidebarSections'
import { go } from '../../../useProto'
import {
  altContent,
  bestGrid,
  px,
  seeApps,
  seeTemplates,
  templatesTitle,
  useBox,
  type AltProps
} from './altFit'

type Node = 'workflows' | 'apps' | 'recents' | 'builds'
type Wire = { id: string; from: Node; to: Node; d: string }

const { greeting, sections, recent, coverKind } = defineProps<AltProps>()
const has = (id: string): boolean => sections.includes(id)
const { templates, apps } = altContent()

const TILE_GAP = 8
const tplCell = ref<HTMLElement>()
const appCell = ref<HTMLElement>()
const tplBox = useBox(tplCell)
const appBox = useBox(appCell)
const CHROME_W = 22
const CHROME_H = 38 + 20 + 2
const inner = (n: number, chrome: number): number => Math.max(0, n - chrome)
const tplGrid = computed(() =>
  bestGrid(inner(tplBox.w.value, CHROME_W), inner(tplBox.h.value, CHROME_H), templates.length, {
    gap: TILE_GAP,
    min: 76,
    max: tplBox.w.value > 1000 ? 300 : 220,
    most: 3
  })
)
const appGrid = computed(() =>
  bestGrid(inner(appBox.w.value, CHROME_W), inner(appBox.h.value, CHROME_H), apps.length, {
    gap: TILE_GAP,
    min: 72,
    max: appBox.w.value > 1000 ? 260 : 200,
    most: 2
  })
)
const style = computed(() => ({
  '--nd-tpl': px(tplGrid.value.size),
  '--nd-tpl-cols': String(tplGrid.value.n),
  '--nd-app': px(appGrid.value.size),
  '--nd-app-cols': String(appGrid.value.n),
  '--nd-gap': px(TILE_GAP)
}))
const tplShown = computed(() => templates.slice(0, tplGrid.value.n * tplGrid.value.rows))
const appShown = computed(() => apps.slice(0, appGrid.value.n * appGrid.value.rows))

const canvas = ref<HTMLElement>()
const wires = ref<Wire[]>([])
const hot = ref<Node>()
const LINKS: [Node, Node][] = [
  ['workflows', 'recents'],
  ['apps', 'recents'],
  ['recents', 'builds']
]
function socket(node: Node, side: 'in' | 'out'): DOMRect | undefined {
  return canvas.value?.querySelector(`[data-sock="${node}-${side}"]`)?.getBoundingClientRect()
}
function draw(): void {
  const box = canvas.value?.getBoundingClientRect()
  if (!box) return
  wires.value = LINKS.flatMap(([from, to]) => {
    const a = socket(from, 'out')
    const b = socket(to, 'in')
    if (!a || !b) return []
    const x1 = a.left + a.width / 2 - box.left
    const y1 = a.top + a.height / 2 - box.top
    const x2 = b.left + b.width / 2 - box.left
    const y2 = b.top + b.height / 2 - box.top
    const bend = Math.max(40, (x2 - x1) * 0.5)
    const d = `M${x1},${y1} C${x1 + bend},${y1} ${x2 - bend},${y2} ${x2},${y2}`
    return [{ id: `${from}-${to}`, from, to, d }]
  })
}
useResizeObserver(canvas, () => void nextTick(draw))
useResizeObserver(tplCell, () => void nextTick(draw))
watch([tplGrid, appGrid], () => void nextTick(draw))
onMounted(() => void nextTick(draw))

const line = (meta: string, when: string): string => [meta, when].filter(Boolean).join(' · ')
</script>

<template>
  <div class="nd" :style>
    <AltHead :greeting :search="has('search')"><slot name="search" /></AltHead>
    <div ref="canvas" class="nd-canvas" :class="hot && `is-hot-${hot}`">
      <svg class="nd-wires" aria-hidden="true">
        <path
          v-for="w in wires"
          :key="w.id"
          :d="w.d"
          class="nd-wire"
          :class="[`from-${w.from}`, (hot === w.from || hot === w.to) && 'is-hot']"
        />
      </svg>
      <div v-if="has('workflows')" ref="tplCell" class="nd-cell is-templates">
        <section
          class="nd-node is-templates"
          data-home-section="workflows"
          @pointerenter="hot = 'workflows'"
          @pointerleave="hot = undefined"
        >
          <HomeSectionHeader
            :title="templatesTitle"
            :link-tip="`All ${templatesTitle.toLowerCase()}`"
            add-label=""
            @open="seeTemplates"
          />
          <span class="nd-sock is-out" data-sock="workflows-out"><i>template</i></span>
          <div class="nd-grid is-tpl">
            <AltTile v-for="x in tplShown" :key="x.id" :item="x" />
          </div>
        </section>
      </div>
      <div v-if="has('apps')" ref="appCell" class="nd-cell is-apps">
        <section
          class="nd-node is-apps"
          data-home-section="apps"
          @pointerenter="hot = 'apps'"
          @pointerleave="hot = undefined"
        >
          <HomeSectionHeader title="Apps" link-tip="All apps" add-label="" @open="seeApps" />
          <span class="nd-sock is-out" data-sock="apps-out"><i>app</i></span>
          <div class="nd-grid is-app">
            <AltTile v-for="x in appShown" :key="x.id" :item="x" />
          </div>
        </section>
      </div>
      <section
        v-if="has('recents')"
        class="nd-node is-recents"
        data-home-section="recents"
        @pointerenter="hot = 'recents'"
        @pointerleave="hot = undefined"
      >
        <HomeSectionHeader
          title="Recently used"
          :link-tip="ownWorkflowsName"
          add-label="New workflow"
          @open="go('workflows')"
        />
        <span class="nd-sock is-in" data-sock="recents-in" />
        <span class="nd-sock is-out" data-sock="recents-out"><i>run on</i></span>
        <div class="nd-list">
          <button
            v-for="r in recent.slice(0, 5)"
            :key="r.id"
            type="button"
            class="nd-rec"
            :aria-label="`Open ${r.title}, ${line(r.meta, r.when)}`"
            @click="r.open()"
          >
            <FitThumb :item="r" :cover-kind="coverKind" class="nd-rec-thumb" />
            <span class="nd-rec-name">{{ r.title }}</span>
            <span class="nd-rec-when">{{ r.when }}</span>
          </button>
        </div>
      </section>
      <div
        v-if="has('builds')"
        class="nd-node is-builds"
        @pointerenter="hot = 'builds'"
        @pointerleave="hot = undefined"
      >
        <span class="nd-sock is-in" data-sock="builds-in" />
        <MarBuildsRow class="nd-builds" look="stack" data-home-section="builds" />
      </div>
    </div>
  </div>
</template>

<style>
.nd {
  display: flex;
  min-height: 0;
  flex-direction: column;
  padding-bottom: clamp(14px, 2.4vh, 24px);
}
.nd-canvas {
  position: relative;
  display: grid;
  min-height: 0;
  flex: 1 1 0;
  grid-template-areas:
    'tpl rec bld'
    'app rec bld';
  grid-template-columns: minmax(0, 1.9fr) minmax(220px, 0.95fr) minmax(240px, 0.95fr);
  grid-template-rows: minmax(0, 1.35fr) minmax(0, 1fr);
  gap: 18px clamp(44px, 5cqi, 88px);
  padding: clamp(16px, 2.4vh, 28px);
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  border-radius: 20px;
  background-color: color-mix(in oklab, var(--color-card-background) 35%, transparent);
  background-image: radial-gradient(
    color-mix(in oklch, var(--color-base-foreground) 14%, transparent) 1px,
    transparent 1.2px
  );
  background-size: 22px 22px;
}
.nd-wires {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  overflow: visible;
  pointer-events: none;
}
.nd-wire {
  --nd-wire: oklch(0.72 0.12 280);
  fill: none;
  stroke: var(--nd-wire);
  stroke-linecap: round;
  stroke-opacity: 0.55;
  stroke-width: 2;
  transition:
    stroke-opacity 200ms ease,
    stroke-width 200ms ease;
}
.nd-wire.from-apps {
  --nd-wire: oklch(0.76 0.12 190);
}
.nd-wire.from-recents {
  --nd-wire: oklch(0.8 0.12 80);
}
.nd-wire.is-hot {
  stroke-opacity: 1;
  stroke-width: 3;
}
.nd-node {
  position: relative;
  display: flex;
  min-width: 0;
  min-height: 0;
  flex-direction: column;
  border: 1px solid color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  border-radius: 14px;
  background: var(--color-card-background);
  box-shadow: var(--shadow-elev);
  transition: border-color 200ms ease;
}
.nd-node:hover {
  border-color: color-mix(in oklch, var(--color-base-foreground) 22%, transparent);
}
.nd-cell {
  display: flex;
  min-width: 0;
  min-height: 0;
  align-items: flex-start;
}
.nd-cell.is-templates {
  grid-area: tpl;
}
.nd-cell.is-apps {
  grid-area: app;
  align-items: flex-end;
  justify-content: flex-end;
}
.nd-cell > .nd-node {
  max-width: 100%;
  max-height: 100%;
}
.nd-node.is-recents {
  grid-area: rec;
  align-self: center;
}
.nd-node.is-builds {
  grid-area: bld;
  align-self: center;
}
:root .proto-ui.proto-ui.proto-ui .ha .nd-node .hsh {
  flex: none;
  height: 38px;
  margin: 0;
  padding: 0 8px 0 14px;
  border-bottom: 1px solid color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  border-radius: 13px 13px 0 0;
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
}
.nd-sock {
  position: absolute;
  top: 13px;
  z-index: 1;
  width: 12px;
  height: 12px;
  border: 2px solid var(--color-card-background);
  border-radius: 999px;
  background: oklch(0.72 0.12 280);
}
.nd-sock.is-out {
  right: -7px;
}
.nd-sock.is-in {
  left: -7px;
}
.nd-node.is-apps .nd-sock {
  background: oklch(0.76 0.12 190);
}
.nd-node.is-recents .nd-sock.is-out,
.nd-node.is-builds .nd-sock {
  background: oklch(0.8 0.12 80);
}
.nd-sock > i {
  position: absolute;
  top: -18px;
  color: var(--color-subtle-foreground);
  font-size: 10px;
  font-style: normal;
  letter-spacing: 0.04em;
  line-height: 12px;
  text-transform: uppercase;
  white-space: nowrap;
}
.nd-sock.is-out > i {
  left: 14px;
}
.nd-grid {
  display: grid;
  gap: var(--nd-gap);
  margin: 10px;
}
.nd-grid.is-tpl {
  grid-template-columns: repeat(var(--nd-tpl-cols), var(--nd-tpl));
}
.nd-grid.is-app {
  grid-template-columns: repeat(var(--nd-app-cols), var(--nd-app));
}
.nd-list {
  display: grid;
  gap: 2px;
  padding: 8px;
}
:root .proto-ui.proto-ui.proto-ui .nd-rec {
  display: grid;
  height: 44px;
  grid-template-columns: 34px minmax(0, 1fr) auto;
  align-items: center;
  gap: 10px;
  padding: 0 8px 0 5px;
  border-radius: 10px;
  text-align: left;
  outline: none;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .nd-rec:hover {
  background: var(--color-card-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .nd-rec:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .nd-rec-thumb {
  width: 34px;
  height: 34px;
  border-radius: 8px;
}
.nd-rec-name {
  overflow: hidden;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  text-overflow: ellipsis;
  white-space: nowrap;
}
.nd-rec-when {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .ha .nd-builds.mbr-row {
  padding: 0 8px 8px;
}
:root .proto-ui.proto-ui.proto-ui .ha .nd-builds .hsh {
  margin: 0 -8px 8px;
}
@container ha (max-width: 1000px) {
  .nd-canvas {
    grid-template-columns: minmax(0, 1.6fr) minmax(200px, 1fr) minmax(220px, 1fr);
  }
}
@media (prefers-reduced-motion: reduce) {
  .nd-wire {
    transition: none;
  }
}
</style>
