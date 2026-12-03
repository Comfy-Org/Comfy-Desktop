<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { FolderOpen, LayoutGrid, SquarePlus, X } from 'lucide-vue-next'
import RecentList, { type RecentListRow } from '../../RecentList.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import Tooltip from '../../../ui/Tooltip.vue'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import { AgentChat } from '../../icons/agentChat'
import type { ProjectWorkflow } from '../../../gallery'
import { go } from '../../../useProto'
import { can } from '../../../milestones'
import { openCatalog } from '../../explore/catalogNav'
import { catalogName } from '../../shell/sidebarSections'
import { featuredTemplates, homeTemplates, type ArcItem } from '../../userStates/arcItems'
import {
  closeCreate,
  createInTab,
  createScreen,
  openFileWorkflow,
  openTemplate,
  openWorkflow,
  startBlank,
  startWithAgent,
  startWithAgentAsk,
  startWithNodeSearch,
  startWithTemplates
} from '../createScreen'
import { recentWorkflows } from '../ownRecents'
import { agentOpens } from '../agentOpens'
import { edited, lastOutput } from '../smartSearch'
import SmartSearch from '../SmartSearch.vue'
import { agentStart, answer, type AgentAnswer } from './v07Agent'
import { useCreateAgent } from './createAgent'
import { buildOf, reducedMotion, useEscapeCloses } from './lookKitB'
import CreateAgentPanel from './CreateAgentPanel.vue'
import GhostGraph from './GhostGraph.vue'

interface RecentRow {
  id: string
  workflow: ProjectWorkflow
  build: string
  edited: string
}

const RECENTS = 10
const POPULAR = 5
const LEAVE_MS = 220
const LIST_ID = 'v17-search-list'
const FILE_TYPES = '.json,image/png,image/webp,video/mp4,video/webm'

const query = ref('')
const search = ref<InstanceType<typeof SmartSearch>>()
const picker = ref<HTMLInputElement>()
const hover = ref('')
const leaving = ref(false)
const flow = useCreateAgent()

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

const popular = computed<ArcItem[]>(() =>
  recents.value.length
    ? []
    : (can.value.library ? homeTemplates() : featuredTemplates()).slice(0, POPULAR)
)

const order = computed(() =>
  recents.value.length ? recents.value.map((r) => r.id) : popular.value.map((t) => t.id)
)

const typing = computed(() => !!query.value.trim())

watch(query, () => (hover.value = ''))

function leave(then: () => void): void {
  if (reducedMotion()) return then()
  leaving.value = true
  setTimeout(then, LEAVE_MS)
}

function pickBlank(): void {
  leave(startBlank)
}

function addNode(): void {
  leave(startWithNodeSearch)
}

function browseTemplates(): void {
  leave(startWithTemplates)
}

function chooseFile(): void {
  picker.value?.click()
}

function onFile(e: Event): void {
  const input = e.target as HTMLInputElement
  const file = input.files?.[0]
  input.value = ''
  if (!file) return
  const name = file.name.replace(/\.[^.]+$/, '') || 'Untitled workflow'
  leave(() => openFileWorkflow(name))
}

function onAsk(a: AgentAnswer): void {
  if (agentOpens.id === 'comfy') leave(() => startWithAgentAsk(agentStart(a.prompt)))
  else flow.ask(a)
}

function askAgent(): void {
  const text = query.value.trim()
  if (agentOpens.id === 'comfy') {
    leave(text ? () => startWithAgentAsk(agentStart(text)) : startWithAgent)
    return
  }
  if (text) onAsk(answer(text))
  else flow.open('')
}

function openRecent(id: string): void {
  const row = recents.value.find((r) => r.id === id)
  if (row) return leave(() => openWorkflow(row.workflow))
  const card = popular.value.find((t) => t.id === id)
  if (card) card.open()
}

function seeAllRecents(): void {
  closeCreate()
  go('workflows')
}

function seeAllTemplates(): void {
  closeCreate()
  openCatalog('templates')
}

function move(step: 1 | -1): void {
  const ids = order.value
  const now = ids.indexOf(hover.value)
  if (now < 0) hover.value = step > 0 ? (ids[0] ?? '') : ''
  else if (now + step < 0) hover.value = ''
  else hover.value = ids[Math.min(ids.length - 1, now + step)] ?? hover.value
}

function key(e: KeyboardEvent): void {
  if (e.key === 'Escape') {
    e.preventDefault()
    if (flow.panel.value) flow.close()
    else if (query.value) query.value = ''
    else if (overCanvas.value) pickBlank()
    else closeCreate()
    return
  }
  if (typing.value) return
  if (e.key === 'ArrowDown') move(1)
  else if (e.key === 'ArrowUp') move(-1)
  else if (e.key === 'Enter' && hover.value) openRecent(hover.value)
  else return
  e.preventDefault()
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

useEscapeCloses(() => search.value?.field)
</script>

<template>
  <section
    class="v17 relative flex h-full min-h-[600px]"
    :class="overCanvas && 'is-over-canvas'"
    aria-label="Create"
  >
    <div v-if="overCanvas" class="v17-under" aria-hidden="true" data-create-under>
      <span class="v17-under-rail"><i v-for="n in 7" :key="n" /></span>
      <span class="v17-under-zoom" />
    </div>
    <Tooltip v-if="overCanvas" content="Close and start on the empty canvas · Esc" side="left">
      <button
        type="button"
        class="v17-close"
        aria-label="Close"
        data-create-close
        @click="pickBlank"
      >
        <X :size="16" />
      </button>
    </Tooltip>
    <div class="v17-canvas" aria-hidden="true" />

    <div class="v17-main">
      <div
        v-if="flow.build.value"
        class="v17-built"
        :class="!flow.panel.value && 'is-faint'"
        aria-hidden="true"
      >
        <GhostGraph :starter="flow.build.value.starter" :agent="flow.ghost.value" />
      </div>

      <div
        class="v17-over"
        :class="[leaving && 'is-leaving', flow.panel.value && 'is-hidden']"
        :aria-hidden="flow.panel.value"
      >
        <h1 class="v17-title">What do you want to make?</h1>
        <div class="v17-actions" role="group" aria-label="Start">
          <button type="button" class="v17-chip" data-v17-chip="templates" @click="browseTemplates">
            <LayoutGrid :size="15" aria-hidden="true" />{{ templatesLabel }}
          </button>
          <button type="button" class="v17-chip" data-v17-chip="file" @click="chooseFile">
            <FolderOpen :size="15" aria-hidden="true" />Open a file
          </button>
          <button type="button" class="v17-chip" data-v17-chip="node" @click="addNode">
            <SquarePlus :size="15" aria-hidden="true" />Add a node
          </button>
          <button
            type="button"
            class="v17-chip is-agent"
            data-v17-chip="agent"
            :aria-label="typing ? `Ask the agent: ${query.trim()}` : 'Ask the agent'"
            @click="askAgent"
          >
            <AgentChat :size="15" aria-hidden="true" />Ask agent
          </button>
          <input
            ref="picker"
            type="file"
            class="sr-only"
            tabindex="-1"
            aria-hidden="true"
            :accept="FILE_TYPES"
            @change="onFile"
          />
        </div>

        <SmartSearch
          ref="search"
          v-model="query"
          :list-id="LIST_ID"
          compact
          :suspended="flow.panel.value"
          @key="key"
          @ask="onAsk"
          @workflow="(w) => leave(() => openWorkflow(w))"
        >
          <div class="v17-starts" :class="typing && 'is-under'" @pointerleave="hover = ''">
            <section v-if="recents.length" class="v17-section" aria-label="Recent">
              <HomeSectionHeader
                title="Recent"
                link-tip="All workflows"
                add-label="New workflow"
                see-all="See all"
                @open="seeAllRecents"
              />
              <RecentList
                :rows="recentRows"
                :active="hover"
                @hover="hover = $event"
                @open="(row) => openRecent(row.id)"
              />
            </section>
            <section v-else class="v17-section" aria-label="Popular templates">
              <HomeSectionHeader
                title="Popular templates"
                :link-tip="`All ${templatesLabel.toLowerCase()}`"
                add-label="New workflow"
                see-all="See all"
                @open="seeAllTemplates"
              />
              <ul class="v15-list">
                <li v-for="t in popular" :key="t.id">
                  <button
                    type="button"
                    class="v15-item v17-tpl"
                    :class="hover === t.id && 'is-at'"
                    @pointerenter="hover = t.id"
                    @focus="hover = t.id"
                    @click="openRecent(t.id)"
                  >
                    <span class="v15-thumb">
                      <img v-if="t.src" :src="t.src" alt="" loading="lazy" />
                      <WorkflowCover v-else :name="t.label" />
                    </span>
                    <span class="v15-file">{{ t.label }}</span>
                    <span class="v15-build">{{ t.does }}</span>
                    <span class="v15-when">{{ t.size ?? '' }}</span>
                  </button>
                </li>
              </ul>
            </section>
          </div>
        </SmartSearch>
      </div>
    </div>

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
:root .proto-ui.proto-ui.proto-ui .v17 {
  isolation: isolate;
  overflow: hidden;
  background: var(--color-content-background);
}
:root .proto-ui.proto-ui.proto-ui .v17-canvas {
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
:root .proto-ui.proto-ui.proto-ui .v17.is-over-canvas .v17-canvas {
  background-image: radial-gradient(
    color-mix(in oklch, var(--color-base-foreground) 9%, transparent) 0.6px,
    transparent 1px
  );
  mask-image: radial-gradient(ellipse 55% 65% at 50% 45%, #000 15%, transparent 100%);
}
:root .proto-ui.proto-ui.proto-ui .v17.is-over-canvas::after {
  position: absolute;
  inset: 0;
  z-index: -1;
  background: color-mix(in oklch, var(--color-content-background) 45%, transparent);
  content: '';
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v17-under {
  position: absolute;
  inset: 0;
  z-index: -1;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v17-under-rail {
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
:root .proto-ui.proto-ui.proto-ui .v17-under-rail > i {
  width: 20px;
  height: 20px;
  border-radius: 6px;
  background: color-mix(in oklch, var(--color-base-foreground) 18%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v17-under-zoom {
  position: absolute;
  right: 16px;
  bottom: 16px;
  width: 132px;
  height: 32px;
  border-radius: 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 9%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v17-close {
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
:root .proto-ui.proto-ui.proto-ui .v17-close:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v17-close:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
}
:root .proto-ui.proto-ui.proto-ui .v17-main {
  position: relative;
  display: flex;
  min-width: 0;
  flex: 1;
  align-items: flex-start;
  justify-content: center;
  overflow-y: auto;
  padding: clamp(56px, 16vh, 148px) 48px 64px;
  scrollbar-width: thin;
}
:root .proto-ui.proto-ui.proto-ui .v17-built {
  position: absolute;
  inset: 48px 40px;
  display: grid;
  place-items: center;
  transition: opacity 300ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v17-built.is-faint {
  opacity: 0.2;
}
:root .proto-ui.proto-ui.proto-ui .v17-over {
  position: relative;
  z-index: 2;
  display: flex;
  width: 100%;
  max-width: 680px;
  flex: none;
  flex-direction: column;
  align-items: center;
  transition:
    opacity 220ms ease,
    transform 220ms var(--ease-out-expo);
  animation: v17-in 520ms var(--ease-out-expo) both;
}
:root .proto-ui.proto-ui.proto-ui .v17-over.is-leaving,
:root .proto-ui.proto-ui.proto-ui .v17-over.is-hidden {
  opacity: 0;
  pointer-events: none;
  transform: scale(0.98);
}
:root .proto-ui.proto-ui.proto-ui .v17-title {
  margin-bottom: 20px;
  color: var(--color-base-foreground);
  font-size: var(--text-xl);
  font-weight: 600;
  letter-spacing: -0.015em;
  line-height: 28px;
}
:root .proto-ui.proto-ui.proto-ui .v17-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 8px;
}
:root .proto-ui.proto-ui.proto-ui .v17-chip {
  position: relative;
  display: inline-flex;
  height: 32px;
  align-items: center;
  gap: 7px;
  overflow: hidden;
  padding: 0 12px 0 10px;
  border-radius: 10px;
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v17-chip:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v17-chip:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .v17-chip.is-agent {
  background: color-mix(in oklch, var(--color-base-foreground) 11%, transparent);
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v17-chip.is-agent:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .v17-chip.is-agent::after {
  position: absolute;
  inset: 0;
  background: linear-gradient(
    105deg,
    transparent 30%,
    color-mix(in oklch, var(--color-base-foreground) 22%, transparent) 50%,
    transparent 70%
  );
  content: '';
  pointer-events: none;
  transform: translateX(-120%);
  animation: v17-sheen 1400ms 700ms var(--ease-out-expo) both;
}
:root .proto-ui.proto-ui.proto-ui .v17-over .v15-ask {
  width: 100%;
  margin-top: 16px;
}
:root .proto-ui.proto-ui.proto-ui .v17-starts {
  display: flex;
  width: 100%;
  flex-direction: column;
  margin-top: 40px;
  text-align: left;
  transition: opacity 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v17-starts.is-under {
  opacity: 0;
  pointer-events: none;
}
:root .proto-ui.proto-ui.proto-ui .v17-tpl .v15-build {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
@keyframes v17-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}
@keyframes v17-sheen {
  to {
    transform: translateX(120%);
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v17-over,
  :root .proto-ui.proto-ui.proto-ui .v17-built,
  :root .proto-ui.proto-ui.proto-ui .v17-chip,
  :root .proto-ui.proto-ui.proto-ui .v17-close,
  :root .proto-ui.proto-ui.proto-ui .v17-starts {
    animation: none;
    transition: none;
  }
  :root .proto-ui.proto-ui.proto-ui .v17-chip.is-agent::after {
    display: none;
  }
}
</style>
