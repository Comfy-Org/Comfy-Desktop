<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { LayoutGrid, Plus } from 'lucide-vue-next'
import Button from '../../../ui/Button.vue'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import { openCatalog } from '../../explore/catalogNav'
import { closeCreate, startBlank } from '../createScreen'
import {
  hitMeta,
  routeLine,
  type RouterAnswer,
  type RouterHit,
  type RouterOption
} from '../routerSearch'
import type { Found } from '../smartSearch'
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

const { answer, options, active, listId } = defineProps<{
  answer: RouterAnswer
  options: RouterOption[]
  active: number
  listId: string
}>()
const emit = defineEmits<{ pick: [option: RouterOption]; hover: [index: number] }>()

const list = ref<HTMLElement>()
const optionId = (i: number): string => `${listId}-${i}`
const indexOf = (id: string): number => options.findIndex((o) => o.id === id)
const slideId = (id: string): string => optionId(indexOf(id))
const activeId = computed(() => options[active]?.id ?? '')
const bestIndex = computed(() => indexOf('best'))
const agentIndex = computed(() => indexOf('agent'))

const hitItem = (hit: RouterHit) =>
  rowItem(
    {
      id: hit.id,
      label: hit.name,
      does: hitMeta(hit, answer),
      src: hit.image
    },
    () => emit('pick', { id: hit.id, kind: 'hit', hit })
  )

const foundItem = (found: Found) =>
  rowItem({ id: found.id, label: found.name, does: found.meta, src: found.image }, () =>
    emit('pick', { id: found.id, kind: 'found', found })
  )

const rows = computed<ResultRow[]>(() =>
  rowsOf(
    {
      workflows: answer.workflows.map(foundItem),
      templates: answer.templates.map(hitItem),
      apps: answer.apps.map(hitItem)
    },
    recentCards(answer.workflows, (found) => emit('pick', { id: found.id, kind: 'found', found }))
  )
)
const lines = computed(() =>
  linesOf(
    options.map((o) => o.id),
    rows.value
  )
)
const nothing = computed(() => !answer.route && !rows.value.length)
const status = computed(() =>
  answer.route
    ? `${routeLine(answer.route)}: ${answer.route.hit.name}`
    : nothing.value
      ? `Nothing matches “${answer.query}”.`
      : `${answer.workflows.length + answer.templates.length + answer.apps.length} results`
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
  <div class="v15-starts rr" @mousedown.prevent>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <div :id="listId" ref="list" class="contents" aria-label="Results">
      <div
        v-if="answer.route"
        :id="optionId(bestIndex)"
        :data-i="bestIndex"
        class="v15-agent rr-best rr-top cursor-pointer"
        :class="active === bestIndex && 'is-at'"
        @pointermove="onPointer($event, bestIndex)"
        @click="emit('pick', options[bestIndex]!)"
      >
        <span class="rr-best-pic">
          <img v-if="answer.route.hit.image" :src="answer.route.hit.image" alt="" />
          <WorkflowCover v-else :name="answer.route.hit.name" />
        </span>
        <span class="v15-agent-text">
          <span class="rr-best-line">
            <span class="rr-best-why">{{ routeLine(answer.route) }}</span>
            <span class="v15-agent-name rr-best-name">{{ answer.route.hit.name }}</span>
          </span>
          <span class="v15-agent-does">
            {{ hitMeta(answer.route.hit, answer)
            }}{{ answer.route.hit.kind === 'app' ? ' · App' : '' }}
          </span>
        </span>
        <kbd class="v15-agent-key" aria-hidden="true">↵</kbd>
      </div>

      <SmartAgentRow
        v-if="answer.agent"
        :id="optionId(agentIndex)"
        class="rr-top"
        :data-i="agentIndex"
        :query="answer.query"
        :at="active === agentIndex"
        lead
        @pointermove="onPointer($event, agentIndex)"
        @click="emit('pick', { id: 'agent', kind: 'agent' })"
      />

      <ResultRows
        :rows
        :active="activeId"
        :query="answer.query"
        :slide-id="slideId"
        @hover="hoverCard"
      />
    </div>
    <template v-if="nothing && !answer.agent">
      <p class="v15-none rr-top">Nothing matches “{{ answer.query }}”.</p>
      <div class="v15-ways rr-top">
        <Button variant="ghost" size="sm" @click="startBlank"
          ><Plus :size="14" />Start with a blank canvas</Button
        >
        <Button variant="ghost" size="sm" @click="browseTemplates"
          ><LayoutGrid :size="14" />Browse all templates</Button
        >
      </div>
    </template>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .v15-starts.rr {
  gap: 36px;
  margin-top: 16px;
}
:root .proto-ui.proto-ui.proto-ui .rr .rr-top {
  width: min(640px, 100%);
  align-self: center;
}
:root .proto-ui.proto-ui.proto-ui .rr .rr-top + .rr-top {
  margin-top: -24px;
}
:root .proto-ui.proto-ui.proto-ui .rr-best {
  grid-template-columns: 56px minmax(0, 1fr) auto;
  padding: 10px 17px 10px 10px;
}
:root .proto-ui.proto-ui.proto-ui .rr-best-pic {
  position: relative;
  display: block;
  width: 56px;
  height: 40px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--color-secondary-background);
}
:root .proto-ui.proto-ui.proto-ui .rr-best-pic > img,
:root .proto-ui.proto-ui.proto-ui .rr-best-pic > .wfc {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .rr-best-line {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  font-size: var(--text-sm);
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .rr-best-why {
  flex: none;
  padding: 0 6px;
  border-radius: 5px;
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 18px;
}
:root .proto-ui.proto-ui.proto-ui .rr-best-name {
  overflow: hidden;
  font-weight: 400;
  line-height: 18px;
  text-overflow: ellipsis;
}
</style>
