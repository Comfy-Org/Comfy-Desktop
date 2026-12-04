<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import RecentList, { type RecentListRow } from '../../RecentList.vue'
import type { ProjectWorkflow } from '../../../gallery'
import { recentWorkflows } from '../ownRecents'
import { go } from '../../../useProto'
import { openCatalog } from '../../explore/catalogNav'
import { can } from '../../../milestones'
import { catalogName } from '../../shell/sidebarSections'
import {
  closeCreate,
  createInTab,
  createScreen,
  openTemplate,
  openWorkflow,
  startBlank,
  startWithAgent,
  startWithAgentAsk
} from '../createScreen'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import { createInput } from '../createInput'
import { agentOpens } from '../agentOpens'
import { agentInResults } from '../agentEntry'
import { graphHover } from '../graphHover'
import { composerSearch } from '../composerSearch'
import { simonOn } from '../simonSearch'
import { edited, lastOutput } from '../smartSearch'
import { buildOf, reducedMotion, useEscapeCloses } from './lookKitB'
import AppStrip from '../../home/AppStrip.vue'
import { featuredTemplates, homeTemplates, type ArcItem } from '../../userStates/arcItems'
import { X } from 'lucide-vue-next'
import Tooltip from '../../../ui/Tooltip.vue'
import { agentStart, answer, type AgentAnswer } from './v07Agent'
import { useCreateAgent } from './createAgent'
import CreateAgentPanel from './CreateAgentPanel.vue'
import CanvasAgentButton from './CanvasAgentButton.vue'
import GhostGraph from './GhostGraph.vue'
import GraphPreview, { type GraphPreviewItem } from './GraphPreview.vue'
import { useGraphPreview } from './graphPreview'
import ResultsB from './ResultsB.vue'
import SmartSearch from '../SmartSearch.vue'

interface PreviewItem extends GraphPreviewItem {
  kind: 'template' | 'recent'
}

interface StageBox {
  top: number
  height: number
  width: number
}

interface RecentRow {
  id: string
  workflow: ProjectWorkflow
  build: string
  edited: string
}

const BLANK = 'blank'
const RECENTS = 8
const LEAVE_MS = 220
const STAGE_GAP = 8
const EXIT_TOP = 96
const GRAPH_MAX_W = 900
const GRAPH_RATIO = 440 / 1000
const GRAPH_PAD_X = 96
const GRAPH_PAD_Y = 68
const FIT_MIN = 0.55

const query = ref('')
const search = ref<InstanceType<typeof SmartSearch>>()
const results = ref<InstanceType<typeof ResultsB>>()
const navigated = ref(false)
const hover = ref('')
const leaving = ref(false)
const flow = useCreateAgent()
const {
  preview,
  dragging,
  show,
  endPreview,
  endSoon,
  onStageEnter,
  onStageLeave,
  onDown,
  onMove,
  onUp,
  onWheel,
  panStyle,
  dotsStyle
} = useGraphPreview<PreviewItem>({ top: (item) => (item.kind === 'recent' ? EXIT_TOP : 0) })
watch(query, () => {
  navigated.value = false
  endPreview()
})

const smart = computed(() => composerSearch.id !== 'simple')
const LIST_ID = 'v15-smart-list'

const templates = computed<ArcItem[]>(() =>
  can.value.library ? homeTemplates() : featuredTemplates()
)
const overCanvas = computed(() => can.value.library && createInTab.value)
const templatesLabel = computed(() => (can.value.library ? catalogName.value : 'Templates'))

const recents = computed<RecentRow[]>(() =>
  (can.value.catalogPages ? [] : [...recentWorkflows.value])
    .sort((a, b) => a.age - b.age)
    .slice(0, RECENTS)
    .map((workflow) => ({
      id: `recent-${workflow.id}`,
      workflow,
      build: buildOf(workflow)?.name ?? '',
      edited: edited(workflow.modified)
    }))
)

const recentRows = computed<RecentListRow[]>(() =>
  recents.value.map((r) => ({
    id: r.id,
    name: r.workflow.name,
    build: r.build,
    edited: r.edited,
    src: lastOutput(r.workflow)
  }))
)

const cardIds = computed(() => templates.value.map((c) => c.id))

const order = computed(() => [...cardIds.value, ...recents.value.map((r) => r.id)])

const main = ref<HTMLElement>()
const templatesEl = ref<HTMLElement>()
const recentsEl = ref<HTMLElement>()
const stage = ref<StageBox>({ top: 0, height: 0, width: 0 })
const graphOn = computed(() => graphHover.id === 'on')
const at = computed(() => hover.value || preview.value?.id || '')
const canvasStyle = computed(() => dotsStyle(22, 1, 0))
const stageStyle = computed(() => ({
  top: `${stage.value.top}px`,
  height: `${stage.value.height}px`
}))

function previewOf(id: string): PreviewItem | null {
  const card = templates.value.find((c) => c.id === id)
  if (card) {
    const workflow = { name: card.label, cover: card.src }
    return { id, kind: 'template', name: card.label, starter: null, workflow }
  }
  const row = recents.value.find((r) => r.id === id)
  if (!row) return null
  const workflow = { name: row.workflow.name, cover: lastOutput(row.workflow) }
  return { id, kind: 'recent', name: row.workflow.name, starter: null, workflow }
}

function stageFor(kind: PreviewItem['kind']): StageBox | null {
  const box = main.value
  const section = (kind === 'template' ? templatesEl : recentsEl).value
  if (!box || !section) return null
  const origin = box.getBoundingClientRect().top
  const edge = section.getBoundingClientRect()
  const width = box.clientWidth
  const above = { top: box.scrollTop, height: edge.top - origin - STAGE_GAP, width }
  if (kind === 'recent') return above
  const from = edge.bottom - origin + box.scrollTop + STAGE_GAP
  const below = { top: from, height: box.scrollTop + box.clientHeight - from, width }
  return below.height >= above.height ? below : above
}

function fitOf(box: StageBox): number {
  const graph = Math.min(GRAPH_MAX_W, box.width - GRAPH_PAD_X) * GRAPH_RATIO
  return Math.min(1, Math.max(FIT_MIN, (box.height - GRAPH_PAD_Y) / graph))
}

function peek(id: string): void {
  if (!graphOn.value) return
  const item = previewOf(id)
  const box = item && !flow.panel.value && !leaving.value ? stageFor(item.kind) : null
  if (!item || !box) return endSoon()
  stage.value = box
  show(item, fitOf(box))
}

function onStartsLeave(): void {
  hover.value = ''
  if (graphOn.value) endSoon()
}

function onStartsFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null
  if (graphOn.value && !(e.currentTarget as Element).contains(next)) endSoon()
}

function leave(then: () => void): void {
  if (reducedMotion()) return then()
  leaving.value = true
  setTimeout(then, LEAVE_MS)
}

function pickTemplate(c: ArcItem): void {
  endPreview()
  c.open()
}

function pickRecent(r: RecentRow): void {
  endPreview()
  leave(() => openWorkflow(r.workflow))
}

function pickBlank(): void {
  endPreview()
  leave(startBlank)
}

function openAt(id: string): void {
  if (id === BLANK) return pickBlank()
  const card = templates.value.find((c) => c.id === id)
  if (card) return pickTemplate(card)
  const row = recents.value.find((r) => r.id === id)
  if (row) pickRecent(row)
}

function seeAll(): void {
  closeCreate()
  openCatalog('templates')
}

function openLibrary(): void {
  closeCreate()
  go('workflows')
}

function onAsk(a: AgentAnswer): void {
  if (agentOpens.id === 'comfy') leave(() => startWithAgentAsk(agentStart(a.prompt)))
  else flow.ask(a)
}

function openCanvasAgent(): void {
  if (agentOpens.id === 'comfy') leave(startWithAgent)
  else flow.open(query.value.trim())
}

watch(
  () => createScreen.query,
  (text) => {
    if (!text) return
    createScreen.query = ''
    void nextTick(() => {
      query.value = text
      search.value?.field?.focus()
    })
  },
  { immediate: true }
)

watch(
  () => createScreen.ask,
  (prompt) => {
    if (!prompt) return
    createScreen.ask = ''
    query.value = prompt
    onAsk(answer(prompt))
  },
  { immediate: true }
)

function moveAcross(step: number): void {
  const ids = cardIds.value
  const now = ids.indexOf(hover.value)
  if (now < 0 && hover.value) return
  hover.value = ids[now < 0 ? 0 : Math.max(0, Math.min(ids.length - 1, now + step))] ?? ''
}

function moveDown(step: number): void {
  const ids = order.value
  const now = ids.indexOf(hover.value)
  const cards = cardIds.value.length
  const inCards = now >= 0 && now < cards
  if (now < 0) hover.value = ids[0] ?? ''
  else if (inCards && step > 0) hover.value = recents.value[0]?.id ?? hover.value
  else if (inCards) hover.value = ''
  else if (now + step < cards) hover.value = ids[0] ?? ''
  else hover.value = ids[Math.min(ids.length - 1, now + step)] ?? hover.value
}

function key(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    if (preview.value) endPreview()
    else if (flow.panel.value) flow.close()
    else if (query.value) query.value = ''
    else if (overCanvas.value) pickBlank()
    else closeCreate()
    return
  }
  if (query.value.trim()) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') navigated.value = true
    results.value?.key(e)
    return
  }
  if (e.key === 'ArrowRight') moveAcross(1)
  else if (e.key === 'ArrowLeft') moveAcross(-1)
  else if (e.key === 'ArrowDown') moveDown(1)
  else if (e.key === 'ArrowUp' && hover.value) moveDown(-1)
  else if (e.key === 'Enter' && hover.value) openAt(hover.value)
  else return
  e.preventDefault()
  if (e.key !== 'Enter') peek(hover.value)
}

const placeholder = computed(() =>
  createInput.id === 'agent'
    ? 'Describe what you want to make, or search templates'
    : 'Search templates, workflows and nodes'
)

const dropping = computed(() => !smart.value && createInput.id === 'search' && !!query.value.trim())

function enterCard(id: string): void {
  hover.value = id
  peek(id)
}

function endOnEscape(): boolean {
  if (!preview.value) return false
  endPreview()
  return true
}

useEscapeCloses(() => search.value?.field, endOnEscape)
</script>

<template>
  <section
    class="v15 relative flex h-full min-h-[600px]"
    :class="overCanvas && 'is-over-canvas'"
    aria-label="Create"
  >
    <div v-if="overCanvas" class="v15-under" aria-hidden="true" data-create-under>
      <span class="v15-under-rail"><i v-for="n in 7" :key="n" /></span>
      <span class="v15-under-zoom" />
    </div>
    <Tooltip
      v-if="overCanvas && !flow.panel.value"
      content="Close and start on the empty canvas"
      side="left"
    >
      <button
        type="button"
        class="v15-close"
        aria-label="Close"
        data-create-close
        @click="pickBlank"
      >
        <X :size="16" />
      </button>
    </Tooltip>
    <div
      class="v15-canvas"
      :class="preview && 'is-preview'"
      :style="preview ? canvasStyle : undefined"
      aria-hidden="true"
    />

    <div ref="main" class="v15-main">
      <div
        v-if="flow.build.value"
        class="v15-built"
        :class="!flow.panel.value && 'is-faint'"
        aria-hidden="true"
      >
        <GhostGraph :starter="flow.build.value.starter" :agent="flow.ghost.value" />
      </div>
      <div
        class="v15-scrim"
        :class="(!flow.build.value || leaving || flow.panel.value || preview) && 'is-hidden'"
        aria-hidden="true"
      />
      <div
        v-if="graphOn"
        class="v15-graph"
        :class="[preview && 'is-preview', dragging && 'is-dragging']"
        :style="stageStyle"
        @pointerenter="onStageEnter"
        @pointerleave="onStageLeave"
        @pointerdown="onDown"
        @pointermove="onMove"
        @pointerup="onUp"
        @pointercancel="onUp"
        @wheel="onWheel"
      >
        <GraphPreview
          :item="preview"
          :pan="panStyle"
          @open="preview && openAt(preview.id)"
          @close="endPreview"
        />
      </div>

      <div
        class="v15-over"
        :class="[
          leaving && 'is-leaving',
          flow.panel.value && 'is-hidden',
          graphOn && 'has-graph',
          preview && ['is-peek', `is-peek-${preview.kind}`]
        ]"
        :aria-hidden="flow.panel.value"
      >
        <h1 class="v15-title">What do you want to make?</h1>
        <SmartSearch
          ref="search"
          v-model="query"
          :list-id="LIST_ID"
          :smart
          :compact="simonOn()"
          :suspended="flow.panel.value"
          :mode="createInput.id"
          :placeholder
          :navigated
          @key="key"
          @ask="onAsk"
          @workflow="(w) => leave(() => openWorkflow(w))"
        >
          <template #drop>
            <div v-if="dropping" class="v15-drop">
              <ResultsB ref="results" :query />
            </div>
          </template>
          <p v-if="!dropping" class="v15-blank">
            or
            <button type="button" class="v15-blank-link" data-create-blank @click="pickBlank">
              start with a blank canvas
            </button>
            <kbd v-if="overCanvas" class="v15-blank-key">Esc</kbd>
          </p>
          <div
            class="v15-starts"
            :class="dropping && 'is-under'"
            @pointerleave="onStartsLeave"
            @focusout="onStartsFocusOut"
          >
            <section ref="templatesEl" class="v15-section v15-section-templates">
              <AppStrip
                class="v15-strip"
                :items="templates"
                all-label=""
                :title="templatesLabel"
                :heading="templatesLabel"
                corner
                see-all="See all"
                :active="at"
                @heading="seeAll"
                @hover="enterCard"
              />
            </section>

            <section
              v-if="recents.length"
              ref="recentsEl"
              class="v15-section v15-section-recents"
              aria-label="Recents"
            >
              <HomeSectionHeader
                title="Recents"
                link-tip="All workflows"
                add-label="New workflow"
                see-all="See all"
                @open="openLibrary"
              />
              <RecentList
                :rows="recentRows"
                :active="at"
                @hover="enterCard"
                @open="(row) => openAt(row.id)"
              />
            </section>
          </div>
        </SmartSearch>
      </div>
    </div>

    <CanvasAgentButton v-if="!agentInResults() && !flow.panel.value" @click="openCanvasAgent" />

    <Transition name="ca-dock">
      <CreateAgentPanel
        v-if="flow.panel.value"
        :flow
        @close="flow.close()"
        @use="(s) => openTemplate(s.template)"
      />
    </Transition>
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .v15 {
  isolation: isolate;
  overflow: hidden;
  background: var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .v15-canvas {
  position: absolute;
  inset: 0;
  z-index: -1;
  background: radial-gradient(
      color-mix(in oklch, var(--color-base-foreground) 6%, transparent) 0.6px,
      transparent 1px
    )
    0 0 / 20px 20px;
  mask-image: radial-gradient(ellipse 70% 75% at 50% 40%, #000 20%, transparent 100%);
}
:root .proto-ui.proto-ui.proto-ui .v15-canvas.is-preview {
  mask-image: radial-gradient(ellipse 60% 58% at 50% 45%, #000 45%, transparent 100%);
}
:root .proto-ui.proto-ui.proto-ui .v15-main {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: 64px 48px;
  scrollbar-width: thin;
}
:root .proto-ui.proto-ui.proto-ui .v15-built {
  position: absolute;
  inset: 48px 40px;
  display: grid;
  place-items: center;
  transition: opacity 300ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-built.is-faint {
  opacity: 0.2;
}
:root .proto-ui.proto-ui.proto-ui .v15-scrim {
  position: absolute;
  inset: 0;
  z-index: 1;
  background: radial-gradient(
    ellipse 46% 58% at 50% 50%,
    color-mix(in oklch, var(--color-content-background) 92%, transparent) 45%,
    transparent 85%
  );
  pointer-events: none;
  transition: opacity 260ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-scrim.is-hidden {
  opacity: 0;
}
:root .proto-ui.proto-ui.proto-ui .v15-over {
  position: relative;
  z-index: 2;
  display: flex;
  width: 100%;
  max-width: 880px;
  flex: none;
  flex-direction: column;
  align-items: center;
  text-align: center;
  transition:
    opacity 220ms ease,
    transform 220ms var(--ease-out-expo);
  animation: v15-in 520ms var(--ease-out-expo) both;
}
:root .proto-ui.proto-ui.proto-ui .v15-over.is-leaving,
:root .proto-ui.proto-ui.proto-ui .v15-over.is-hidden {
  opacity: 0;
  pointer-events: none;
  transform: scale(0.98);
}
:root .proto-ui.proto-ui.proto-ui .v15-title {
  color: var(--color-base-foreground);
  font-size: var(--text-3xl);
  font-weight: 650;
  letter-spacing: -0.022em;
  line-height: 38px;
}
:root .proto-ui.proto-ui.proto-ui .v15-over .v15-ask {
  width: 100%;
  max-width: 640px;
  margin-top: 40px;
}
:root .proto-ui.proto-ui.proto-ui .v15-over .v15-starts {
  gap: 56px;
  margin-top: 48px;
}
:root .proto-ui.proto-ui.proto-ui .v15-blank {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  margin: 14px 0 0;
  color: var(--color-subtle-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .v15-blank-link {
  color: var(--color-muted-foreground);
  text-decoration: underline;
  text-decoration-color: color-mix(in oklch, var(--color-muted-foreground) 40%, transparent);
  text-underline-offset: 3px;
  transition: color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-blank-link:hover {
  color: var(--color-base-foreground);
  text-decoration-color: currentColor;
}
:root .proto-ui.proto-ui.proto-ui .v15-blank-link:focus-visible {
  outline: none;
  border-radius: 4px;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .v15-blank-key {
  padding: 1px 5px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
  color: var(--color-subtle-foreground);
  font-family: inherit;
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .v15-strip {
  width: 100%;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .v15-drop {
  position: absolute;
  top: calc(100% + 10px);
  left: 50%;
  z-index: 6;
  width: min(860px, calc(100vw - 96px));
  max-height: min(440px, 50vh);
  overflow-y: auto;
  padding: 10px;
  border-radius: var(--radius-panel);
  background: var(--color-card-background);
  box-shadow:
    inset 0 0 0 1px var(--color-border-default),
    var(--shadow-popover);
  transform: translateX(-50%);
  backdrop-filter: blur(var(--blur-glass));
  scrollbar-width: thin;
  animation: v15-fade 160ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .v15-starts.is-under {
  opacity: 0;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-graph {
  position: absolute;
  right: 0;
  left: 0;
  z-index: 3;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-graph .gp-pan {
  padding: 12px 48px 56px;
}
:root .proto-ui.proto-ui.proto-ui .v15-graph .gg-stage {
  max-height: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-graph.is-preview {
  cursor: grab;
  pointer-events: auto;
  touch-action: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-graph.is-dragging {
  cursor: grabbing;
  user-select: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-title,
:root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-ask,
:root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-section {
  transition: opacity 180ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-over.is-peek .v15-title,
:root .proto-ui.proto-ui.proto-ui .v15-over.is-peek .v15-ask,
:root .proto-ui.proto-ui.proto-ui .v15-over.is-peek-template .v15-section-recents,
:root .proto-ui.proto-ui.proto-ui .v15-over.is-peek-recent .v15-section-templates {
  opacity: 0;
  pointer-events: none;
}
@keyframes v15-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v15-over,
  :root .proto-ui.proto-ui.proto-ui .v15-drop,
  :root .proto-ui.proto-ui.proto-ui .v15-scrim,
  :root .proto-ui.proto-ui.proto-ui .v15-built,
  :root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-title,
  :root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-ask,
  :root .proto-ui.proto-ui.proto-ui .v15-over.has-graph .v15-section {
    animation: none;
    transition: none;
  }
}
:root .proto-ui.proto-ui.proto-ui .v15.is-over-canvas .v15-canvas {
  background-size: 20px 20px;
  background-image: radial-gradient(
    color-mix(in oklch, var(--color-base-foreground) 9%, transparent) 0.6px,
    transparent 1px
  );
  mask-image: radial-gradient(ellipse 55% 65% at 50% 45%, #000 15%, transparent 100%);
}
:root .proto-ui.proto-ui.proto-ui .v15-under {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v15.is-over-canvas::after {
  position: absolute;
  inset: 0;
  z-index: -1;
  background: color-mix(in oklch, var(--color-content-background) 45%, transparent);
  content: '';
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-under-rail {
  position: absolute;
  top: 12px;
  bottom: 12px;
  left: 12px;
  display: flex;
  width: 44px;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  padding: 10px 0;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v15-under-rail > i {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: color-mix(in oklch, var(--color-base-foreground) 18%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v15-under-zoom {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 132px;
  height: 32px;
  border-radius: 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 9%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v15-close {
  position: absolute;
  top: 16px;
  right: 16px;
  z-index: 3;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-muted-foreground);
  transition:
    background-color 120ms ease,
    color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-close:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v15-close:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v15-close {
    transition: none;
  }
}
</style>
