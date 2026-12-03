<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { LayoutGrid, Plus } from 'lucide-vue-next'
import Button from '../../../ui/Button.vue'
import { openCatalog } from '../../explore/catalogNav'
import { closeCreate, startBlank } from '../createScreen'
import {
  agentLeads,
  needsSignIn,
  templateMeta,
  type Found,
  type SmartAnswer,
  type SmartOption,
  type TemplateCard
} from '../smartSearch'
import {
  acrossStep,
  linesOf,
  recentCards,
  rowItem,
  rowsOf,
  rowStep,
  type ResultRow
} from '../resultRows'
import SmartAgentRow from './SmartAgentRow.vue'
import ResultRows from './ResultRows.vue'
import { agentEntry, agentInResults } from '../agentEntry'

const { answer, options, active, listId } = defineProps<{
  answer: SmartAnswer
  options: SmartOption[]
  active: number
  listId: string
}>()
const emit = defineEmits<{ pick: [option: SmartOption]; hover: [index: number] }>()

const list = ref<HTMLElement>()
const optionId = (i: number): string => `${listId}-${i}`
const indexOf = (id: string): number => options.findIndex((o) => o.id === id)
const slideId = (id: string): string => optionId(indexOf(id))
const activeId = computed(() => options[active]?.id ?? '')
const agentIndex = computed(() => indexOf('agent'))
const nothing = computed(() => !answer.cards.length && !answer.alsoTry.length)
const lead = computed(() => agentLeads(answer))
const agentOption: SmartOption = { id: 'agent', kind: 'agent' }

const foundItem = (f: Found) =>
  rowItem(
    {
      id: f.id,
      label: f.name,
      does: f.app?.blurb || f.meta,
      src: f.image
    },
    () => emit('pick', { id: f.id, kind: 'found', found: f })
  )

const cardItem = (card: TemplateCard) =>
  rowItem(
    {
      id: card.key,
      label: card.title,
      does: needsSignIn(card) ? 'Sign in to use' : templateMeta(card.starter, '').meta,
      src: card.starter.poster
    },
    () => emit('pick', { id: card.key, kind: 'template', card })
  )

const rows = computed<ResultRow[]>(() =>
  rowsOf(
    {
      workflows: answer.workflows.map(foundItem),
      templates: [...answer.cards, ...answer.alsoTry].map(cardItem),
      apps: answer.apps.map(foundItem)
    },
    recentCards(answer.workflows, (f) => emit('pick', { id: f.id, kind: 'found', found: f }))
  )
)
const upper = computed(() => rows.value.filter((r) => r.id !== 'apps'))
const lower = computed(() => rows.value.filter((r) => r.id === 'apps'))
const agentBetween = computed(
  () => !lead.value && agentInResults() && rows.value.some((r) => r.id === 'templates')
)
const agentFallback = computed(
  () => agentEntry.id === 'fallback' && !answer.cards.length && !rows.value.length
)
const lines = computed(() =>
  linesOf(
    options.map((o) => o.id),
    rows.value
  )
)
const status = computed(() =>
  nothing.value
    ? `No templates match “${answer.query}”.`
    : `${answer.cards.length + answer.alsoTry.length} templates`
)

function browseTemplates(): void {
  closeCreate()
  openCatalog('templates')
}

let last = { x: -1, y: -1 }
function onPointer(e: PointerEvent, i: number): void {
  if (e.clientX === last.x && e.clientY === last.y) return
  last = { x: e.clientX, y: e.clientY }
  emit('hover', i)
}

function hoverCard(id: string): void {
  const i = indexOf(id)
  if (i >= 0) emit('hover', i)
}

function verticalTarget(step: 1 | -1): number | null {
  const id = rowStep(lines.value, activeId.value, step)
  return id === null ? null : indexOf(id)
}

function acrossTarget(step: 1 | -1): number | null {
  const id = acrossStep(lines.value, activeId.value, step)
  return id === null ? null : indexOf(id)
}

function revealActive(): void {
  void nextTick(() =>
    list.value
      ?.querySelector(`[id="${optionId(active)}"]`)
      ?.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  )
}

watch(() => active, revealActive)

defineExpose({ verticalTarget, acrossTarget, revealActive })
</script>

<template>
  <div
    class="v15-starts"
    :class="[lead && 'is-agent-first', nothing && !rows.length && 'is-none']"
    @mousedown.prevent
  >
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <p v-if="nothing" class="v15-none" aria-hidden="true">No templates match.</p>
    <p v-if="agentFallback" class="v15-fallback">
      Can’t find it?
      <button type="button" class="v15-fallback-link" @click="emit('pick', agentOption)">
        Describe it to the Agent
      </button>
    </p>
    <div :id="listId" ref="list" class="contents" aria-label="Results">
      <SmartAgentRow
        v-if="lead"
        :id="optionId(agentIndex)"
        :data-i="agentIndex"
        :query="answer.query"
        :at="active === agentIndex"
        lead
        @pointermove="onPointer($event, agentIndex)"
        @click="emit('pick', agentOption)"
      />
      <ResultRows
        :rows="upper"
        :active="activeId"
        :query="answer.query"
        :slide-id="slideId"
        @hover="hoverCard"
      />
      <SmartAgentRow
        v-if="agentBetween"
        :id="optionId(agentIndex)"
        class="smart-agent-between"
        :data-i="agentIndex"
        :query="answer.query"
        :at="active === agentIndex"
        @pointermove="onPointer($event, agentIndex)"
        @click="emit('pick', agentOption)"
      />
      <ResultRows
        :rows="lower"
        :active="activeId"
        :query="answer.query"
        :slide-id="slideId"
        @hover="hoverCard"
      />
    </div>
    <div v-if="nothing && !rows.length" class="v15-ways">
      <Button variant="ghost" size="sm" @click="startBlank"
        ><Plus :size="14" />Start with a blank canvas</Button
      >
      <Button variant="ghost" size="sm" @click="browseTemplates"
        ><LayoutGrid :size="14" />Browse all templates</Button
      >
    </div>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .v15-starts.is-agent-first {
  gap: 24px;
  margin-top: 16px;
}
:root .proto-ui.proto-ui.proto-ui .v15-starts .smart-agent-between {
  margin-top: -24px;
}
:root .proto-ui.proto-ui.proto-ui .v15-starts.is-none {
  width: min(640px, 100%);
  gap: 10px;
}
:root .proto-ui.proto-ui.proto-ui .v15-none {
  margin: 0;
  padding: 0 4px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .v15-fallback {
  margin: 0;
  padding: 0 4px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .v15-fallback-link {
  color: var(--color-muted-foreground);
  text-decoration: underline;
  text-decoration-color: color-mix(in oklch, var(--color-base-foreground) 24%, transparent);
  text-underline-offset: 3px;
  transition: color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-fallback-link:hover {
  color: var(--color-base-foreground);
  text-decoration-color: currentColor;
}
:root .proto-ui.proto-ui.proto-ui .v15-fallback-link:focus-visible {
  border-radius: 4px;
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .v15-ways {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  margin-left: -4px;
}
</style>
