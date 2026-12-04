<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronLeft, ChevronRight, Plus } from 'lucide-vue-next'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import type { ProjectWorkflow } from '../../../gallery'
import { recentWorkflows } from '../ownRecents'
import { MOCK } from '../../assets/mock'
import { thumb } from '../../../mock'
import { NODE_TYPES, type NodeKind } from '../../graph/canvasData'
import { NODE_ICONS } from '../../graph/nodeIcons'
import {
  closeCreate,
  openTemplate,
  openWorkflow,
  startBlank,
  startWithAgentAsk,
  startWithNode
} from '../createScreen'
import { searchStarters, SHELVES, type Starter } from '../createStarters'
import { useEscapeCloses } from './lookKitB'
import { agentStart, quickPicks, type AgentAnswer } from './v07Agent'
import CreateComposer from './CreateComposer.vue'
import ResultsB from './ResultsB.vue'
import { composerPos } from '../composerPos'
import { createInput } from '../createInput'

type Item =
  | { id: string; type: 'blank' }
  | { id: string; type: 'template'; starter: Starter }
  | { id: string; type: 'workflow'; workflow: ProjectWorkflow }
  | { id: string; type: 'node'; node: NodeKind }

const BLANK: Item = { id: 'blank', type: 'blank' }
const YOURS = 'yours'

const query = ref('')
const composer = ref<InstanceType<typeof CreateComposer>>()
const shelf = ref<string>(SHELVES[0]!.id)
const hover = ref(-1)
const pinned = ref(-1)
const at = computed(() => (hover.value >= 0 ? hover.value : pinned.value))
const TABS = [
  { id: 'popular', label: 'Popular' },
  { id: 'image', label: 'Image' },
  { id: 'video', label: 'Video' },
  { id: 'edit', label: 'Edit' },
  { id: '3d', label: '3D' },
  { id: 'audio', label: 'Audio' },
  { id: YOURS, label: 'Yours' }
]

const q = computed(() => query.value.trim().toLowerCase())
const workflows = computed(() => [...recentWorkflows.value].sort((a, b) => a.age - b.age))
const tpl = (starter: Starter): Item => ({ id: `t:${starter.id}`, type: 'template', starter })
const wf = (workflow: ProjectWorkflow): Item => ({
  id: `w:${workflow.id}`,
  type: 'workflow',
  workflow
})

const center = computed(() => composerPos.id === 'center')
const dq = computed(() => (center.value ? '' : q.value))
const results = ref<InstanceType<typeof ResultsB>>()

const CENTER_TABS = [
  { id: 'popular', label: 'Templates' },
  { id: YOURS, label: 'Yours' }
]
const CENTER_SLOTS = 8

function centerTemplates(): Starter[] {
  const seen = new Set<string>()
  return SHELVES.flatMap((s) => s.starters())
    .filter((s) =>
      seen.has(s.id) || seen.has(s.poster) ? false : (seen.add(s.id), seen.add(s.poster), true)
    )
    .slice(0, CENTER_SLOTS)
}
const tabsShown = computed(() => (center.value ? CENTER_TABS : TABS))
watch(center, (on) => {
  if (on && shelf.value !== YOURS) shelf.value = 'popular'
})

const items = computed<Item[]>(() => {
  if (dq.value) {
    const kinds = (Object.keys(NODE_TYPES) as NodeKind[]).filter((k) =>
      `${NODE_TYPES[k].title} ${NODE_TYPES[k].description}`.toLowerCase().includes(q.value)
    )
    const found = searchStarters(q.value, 8).length
      ? searchStarters(q.value, 8)
      : quickPicks(q.value, 6)
    const seen = new Set<string>()
    const unique = found.filter((s) => (seen.has(s.poster) ? false : (seen.add(s.poster), true)))
    return [
      BLANK,
      ...workflows.value
        .filter((w) => w.name.toLowerCase().includes(q.value))
        .slice(0, 6)
        .map(wf),
      ...unique.map(tpl),
      ...kinds.slice(0, 4).map((node): Item => ({ id: `n:${node}`, type: 'node', node }))
    ]
  }
  if (shelf.value === YOURS) return [BLANK, ...workflows.value.slice(0, 10).map(wf)]
  if (center.value) return [BLANK, ...centerTemplates().map(tpl)]
  return [BLANK, ...(SHELVES.find((s) => s.id === shelf.value) ?? SHELVES[0]!).starters().map(tpl)]
})
watch([dq, shelf, center], () => {
  hover.value = -1
  pinned.value = -1
  navigated.value = false
  page.value = 0
})

const page = ref(0)
const perPage = computed(() => (center.value ? 8 : 7))
const pages = computed(() => Math.max(1, Math.ceil((items.value.length - 1) / perPage.value)))
const slots = computed(() => [
  ...(center.value ? [] : [{ key: 'blank', index: 0, item: items.value[0] }]),
  ...Array.from({ length: perPage.value }, (_, j) => {
    const index = 1 + page.value * perPage.value + j
    const item = items.value[index]
    return { key: item?.id ?? `empty-${j}`, index, item }
  })
])
watch(pinned, (i) => {
  if (i > 0) page.value = Math.floor((i - 1) / perPage.value)
})

const lastOutput = (w: ProjectWorkflow): string | undefined =>
  MOCK[w.name] ?? (w.thumbId ? thumb(w.thumbId) : undefined)

const navigated = ref(false)

function onAsk(a: AgentAnswer): void {
  startWithAgentAsk(agentStart(a.prompt))
}

function nameOf(item: Item): string {
  if (item.type === 'template') return item.starter.makes
  if (item.type === 'workflow') return item.workflow.name
  if (item.type === 'node') return NODE_TYPES[item.node].title
  return 'Blank canvas'
}

function press(i: number): void {
  pick(items.value[i]!)
}

function pick(item: Item): void {
  if (item.type === 'template') openTemplate(item.starter.template)
  else if (item.type === 'workflow') openWorkflow(item.workflow)
  else if (item.type === 'node') startWithNode(item.node)
  else startBlank()
}

function key(e: KeyboardEvent): void {
  if (center.value && createInput.id === 'search' && query.value.trim() && e.key !== 'Escape') {
    results.value?.key(e)
    return
  }
  const last = items.value.length - 1
  const sideways = !query.value && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')
  if (e.key === 'Escape') {
    if (query.value) query.value = ''
    else closeCreate()
  } else if (e.key === 'Enter') {
    const item = items.value[hover.value]
    if (item) pick(item)
  } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || sideways) {
    navigated.value = true
    const first = center.value ? 1 : 0
    const forward = e.key === 'ArrowDown' || e.key === 'ArrowRight'
    hover.value = forward
      ? Math.min(last, Math.max(first, hover.value + 1))
      : Math.max(first, hover.value - 1)
    if (hover.value > 0) page.value = Math.floor((hover.value - 1) / perPage.value)
  } else return
  e.preventDefault()
}

watch(at, (i) =>
  nextTick(() =>
    document
      .querySelector(`[data-v07-at="${i}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  )
)

useEscapeCloses(() => composer.value?.field)
</script>

<template>
  <section class="v07 relative flex h-full min-h-[640px]" aria-label="Create">
    <div class="v07-canvas" aria-hidden="true" />

    <div class="v07-main">
      <div class="v07-stage-wrap">
        <div class="v07-stage" />

        <p v-if="!center" class="v07-empty is-hint">
          Pick a starting point below, or describe what you want to make
        </p>
        <div v-if="center" class="v07-hero">
          <h1 class="v07-hero-title">What do you want to make?</h1>
          <CreateComposer
            ref="composer"
            v-model="query"
            class="v07-hero-field"
            :mode="createInput.id"
            :navigated
            hero
            :placeholder="
              createInput.id === 'agent'
                ? 'Describe what you want to make, or search templates'
                : 'Search templates, workflows and nodes'
            "
            external
            @key="key"
            @ask="onAsk"
          />
          <div v-if="createInput.id === 'search' && query.trim()" class="v07-hero-drop">
            <ResultsB ref="results" :query />
          </div>
          <button v-else type="button" class="v07-hero-blank" @click="startBlank">
            <Plus :size="14" />Start with a blank canvas
          </button>
        </div>
      </div>

      <div class="v07-dock-wrap">
        <div class="v07-band">
          <div class="v07-bar">
            <CreateComposer
              v-if="!center"
              ref="composer"
              v-model="query"
              class="v07-composer"
              :mode="createInput.id"
              :navigated
              card-at="above"
              external
              @key="key"
              @ask="onAsk"
            />
            <p v-else class="v07-stuck">Or start from something</p>
            <nav
              v-if="!dq"
              class="v07-shelves"
              :class="center && 'is-inline'"
              aria-label="Dock shows"
            >
              <button
                v-for="t in tabsShown"
                :key="t.id"
                type="button"
                class="v07-tab"
                :class="shelf === t.id && 'is-on'"
                :aria-pressed="shelf === t.id"
                @click="shelf = t.id"
              >
                {{ t.label }}
              </button>
            </nav>
            <span v-if="pages > 1" class="v07-pager">
              <button
                type="button"
                class="v07-icon-btn"
                aria-label="Previous"
                :disabled="page === 0"
                @click="page--"
              >
                <ChevronLeft :size="15" />
              </button>
              <button
                type="button"
                class="v07-icon-btn"
                aria-label="Next"
                :disabled="page >= pages - 1"
                @click="page++"
              >
                <ChevronRight :size="15" />
              </button>
            </span>
          </div>
          <div class="v07-dock" aria-label="Starting points">
            <template v-for="slot in slots" :key="slot.key">
              <button
                v-if="slot.item"
                type="button"
                class="v07-tile group"
                :class="[
                  slot.index === hover && 'is-at',
                  slot.index === pinned && 'is-on',
                  `is-${slot.item.type}`
                ]"
                :aria-pressed="slot.index === pinned"
                :data-v07-at="slot.index"
                @pointerenter="hover = slot.index"
                @pointerleave="hover = -1"
                @focus="hover = slot.index"
                @blur="hover = -1"
                @click="press(slot.index)"
              >
                <span class="v07-tile-pic">
                  <img
                    v-if="slot.item.type === 'template'"
                    :src="slot.item.starter.poster"
                    alt=""
                    loading="lazy"
                  />
                  <template v-else-if="slot.item.type === 'workflow'">
                    <img
                      v-if="lastOutput(slot.item.workflow)"
                      :src="lastOutput(slot.item.workflow)"
                      alt=""
                      loading="lazy"
                    />
                    <WorkflowCover v-else :name="slot.item.workflow.name" />
                  </template>
                  <component
                    :is="NODE_ICONS[slot.item.node]"
                    v-else-if="slot.item.type === 'node'"
                    :size="18"
                  />
                  <Plus v-else :size="18" />
                </span>
                <span class="v07-tile-name">{{ nameOf(slot.item) }}</span>
              </button>
              <span v-else class="v07-tile is-empty" aria-hidden="true">
                <span class="v07-tile-pic" />
              </span>
            </template>
          </div>
        </div>
      </div>
    </div>
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .v07 {
  isolation: isolate;
  overflow: hidden;
}
:root .proto-ui.proto-ui.proto-ui .v07-canvas {
  position: absolute;
  inset: 0;
  z-index: -1;
  background:
    radial-gradient(ellipse 60% 55% at 50% 45%, transparent, var(--color-content-background) 95%),
    radial-gradient(
        color-mix(in oklch, var(--color-base-foreground) 12%, transparent) 1px,
        transparent 1.4px
      )
      0 0 / 24px 24px,
    var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .v07-icon-btn {
  display: grid;
  width: 28px;
  height: 28px;
  flex: none;
  place-items: center;
  border-radius: 999px;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-icon-btn:hover {
  background: var(--color-secondary-background-hover);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-composer + .v07-pager {
  margin-left: auto;
}
:root .proto-ui.proto-ui.proto-ui .v07-hero {
  position: absolute;
  inset: 0;
  z-index: 3;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  padding: 0 32px;
  pointer-events: none;
  transition:
    opacity 260ms ease,
    transform 320ms var(--ease-out-expo);
}
:root .proto-ui.proto-ui.proto-ui .v07-hero > * {
  pointer-events: auto;
}
:root .proto-ui.proto-ui.proto-ui .v07-hero-field {
  width: min(640px, 100%);
}
:root .proto-ui.proto-ui.proto-ui .v07-hero-drop {
  width: min(860px, 100%);
  max-height: min(460px, 52vh);
  overflow-y: auto;
  padding: 10px;
  border-radius: var(--radius-panel);
  background: color-mix(in oklch, var(--color-card-background) 94%, transparent);
  box-shadow:
    inset 0 0 0 1px var(--color-border-default),
    var(--shadow-popover);
  backdrop-filter: blur(var(--blur-glass));
  scrollbar-width: thin;
}
:root .proto-ui.proto-ui.proto-ui .v07-hero-blank {
  display: inline-flex;
  height: 32px;
  align-items: center;
  gap: 6px;
  padding: 0 14px;
  border-radius: 999px;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .v07-hero-blank:hover {
  background: var(--color-secondary-background);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-stuck {
  color: var(--color-subtle-foreground);
  font-size: var(--text-sm);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v07-hero {
    transition: none;
  }
}
:root .proto-ui.proto-ui.proto-ui .v07-main {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
}
:root .proto-ui.proto-ui.proto-ui .v07-stage-wrap {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
  align-items: center;
  justify-content: center;
  padding: 48px 300px 8px 48px;
}
:root .proto-ui.proto-ui.proto-ui .v07-stage {
  position: relative;
  width: 100%;
  max-width: 900px;
  max-height: 100%;
  aspect-ratio: 1000 / 440;
}
:root .proto-ui.proto-ui.proto-ui .v07-empty {
  position: absolute;
  inset: 0;
  display: grid;
  place-items: center;
  color: var(--color-subtle-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .v07-detail {
  position: absolute;
  top: 50%;
  right: 32px;
  display: flex;
  width: 248px;
  flex-direction: column;
  align-items: flex-start;
  padding: 18px;
  border-radius: var(--radius-panel);
  background: color-mix(in oklch, var(--color-card-background) 86%, transparent);
  box-shadow:
    inset 0 0 0 1px var(--color-border-default),
    var(--shadow-popover);
  backdrop-filter: blur(var(--blur-glass));
  transform: translateY(-50%);
  animation: v07-fade 240ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .v07-detail-title {
  color: var(--color-base-foreground);
  font-size: var(--text-base);
  font-weight: 600;
  line-height: 22px;
}
:root .proto-ui.proto-ui.proto-ui .v07-detail-sub {
  margin-top: 2px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .v07-detail-line {
  margin-top: 10px;
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  line-height: 19px;
}
:root .proto-ui.proto-ui.proto-ui .v07-ready {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-top: 14px;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
}
:root .proto-ui.proto-ui.proto-ui .v07-ready.is-ready svg {
  color: var(--color-status-running);
}
:root .proto-ui.proto-ui.proto-ui .v07-ready.is-off {
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-go {
  display: inline-flex;
  height: 36px;
  align-self: stretch;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin-top: 16px;
  border-radius: 999px;
  background: var(--color-inverted-background);
  color: var(--color-inverted-foreground);
  font-size: var(--text-sm);
  font-weight: 600;
}
:root .proto-ui.proto-ui.proto-ui .v07-go:hover {
  background: var(--color-inverted-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .v07-composer {
  flex: 0 1 420px;
  --cc-gap: 42px;
}
:root .proto-ui.proto-ui.proto-ui .v07-bar {
  display: flex;
  align-items: center;
  gap: 24px;
}
:root .proto-ui.proto-ui.proto-ui .v07-bar .v07-shelves {
  margin-left: auto;
}
:root .proto-ui.proto-ui.proto-ui .v07-bar .v07-shelves.is-inline {
  margin-left: 0;
}
:root .proto-ui.proto-ui.proto-ui .v07-count {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .v07-detail-kicker {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  margin-bottom: 6px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
}
:root .proto-ui.proto-ui.proto-ui .v07-go.is-quiet {
  margin-top: 8px;
  background: var(--color-secondary-background);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-go.is-quiet:hover {
  background: var(--color-secondary-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .v07-hero-title {
  margin-bottom: 8px;
  color: var(--color-base-foreground);
  font-size: var(--text-3xl);
  font-weight: 650;
  letter-spacing: -0.02em;
  line-height: 36px;
  text-align: center;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v07-dock-wrap.v07-dock-wrap {
    transition: none;
  }
}
:root .proto-ui.proto-ui.proto-ui .v07-dock-wrap {
  max-height: 320px;
  overflow: hidden;
  transition:
    max-height 360ms var(--ease-out-expo),
    padding 360ms var(--ease-out-expo),
    opacity 240ms ease,
    transform 360ms var(--ease-out-expo);
  flex: none;
  padding: 14px 32px 18px;
  border-top: 1px solid var(--color-border-default);
  background: color-mix(
    in oklch,
    var(--color-base-foreground) 2.5%,
    var(--color-content-background)
  );
}
:root .proto-ui.proto-ui.proto-ui .v07-band {
  position: relative;
  display: flex;
  max-width: 1280px;
  flex-direction: column;
  gap: 14px;
  margin: 0 auto;
}
:root .proto-ui.proto-ui.proto-ui .v07-pager {
  display: inline-flex;
  flex: none;
  gap: 2px;
}
:root .proto-ui.proto-ui.proto-ui .v07-pager button:disabled {
  opacity: 0.35;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v07-shelves {
  display: flex;
  max-width: 100%;
  gap: 18px;
  overflow-x: auto;
  scrollbar-width: none;
}
:root .proto-ui.proto-ui.proto-ui .v07-tab {
  flex: none;
  padding: 3px 0;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  transition: color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v07-tab:hover,
:root .proto-ui.proto-ui.proto-ui .v07-tab.is-on {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-tab.is-on {
  box-shadow: inset 0 -2px 0 var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-dock {
  display: grid;
  grid-template-columns: repeat(8, minmax(0, 1fr));
  gap: 12px;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 6px;
  text-align: left;
  outline: none;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile-pic {
  display: grid;
  width: 100%;
  aspect-ratio: 16 / 10;
  place-items: center;
  overflow: hidden;
  border-radius: 10px;
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
  opacity: 0.7;
  transition:
    opacity 160ms ease,
    transform 220ms var(--ease-out-expo),
    box-shadow 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-at .v07-tile-pic,
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-on .v07-tile-pic,
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-blank .v07-tile-pic {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-at .v07-tile-pic {
  transform: translateY(-3px);
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-on .v07-tile-pic {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-tile:focus-visible .v07-tile-pic {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-blank .v07-tile-pic {
  background:
    radial-gradient(
        color-mix(in oklch, var(--color-base-foreground) 16%, transparent) 1px,
        transparent 1.4px
      )
      0 0 / 10px 10px,
    var(--color-secondary-background);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-tile-pic img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile-name {
  overflow: hidden;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-at .v07-tile-name,
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-on .v07-tile-name {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v07-tile.is-empty .v07-tile-pic {
  background: transparent;
  outline: 1px dashed var(--color-border-default);
  outline-offset: -1px;
}
:root .proto-ui.proto-ui.proto-ui .v07-empty.is-hint {
  animation: v07-fade 400ms ease both;
}
@keyframes v07-fade {
  from {
    opacity: 0;
  }
}
@media (max-width: 1100px) {
  :root .proto-ui.proto-ui.proto-ui .v07-stage-wrap {
    padding-right: 48px;
  }
  :root .proto-ui.proto-ui.proto-ui .v07-detail {
    top: 12px;
    transform: none;
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v07-detail {
    animation: none;
  }
  :root .proto-ui.proto-ui.proto-ui .v07-tile-pic,
  :root .proto-ui.proto-ui.proto-ui .v07-tile-name {
    transition: none;
  }
}
</style>
