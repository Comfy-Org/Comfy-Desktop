<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronRight, LayoutGrid, Plus } from 'lucide-vue-next'
import { AgentChat } from '../../icons/agentChat'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import { routeLine, type RouterAnswer, type RouterHit } from '../routerSearch'
import { kindTagged, type HomeRow } from '../homeSearch'

const { answer, rows, active, listId } = defineProps<{
  answer: RouterAnswer
  rows: HomeRow[]
  active: number
  listId: string
}>()
const emit = defineEmits<{ pick: [index: number]; hover: [index: number] }>()

const scroller = ref<HTMLElement>()
const optionId = (i: number): string => `${listId}-${i}`
const listed = computed(() =>
  rows.map((row, i) => ({ row, i })).filter(({ row }) => row.kind !== 'all')
)
const allIndex = computed(() => rows.findIndex((r) => r.kind === 'all'))
const tagged = computed(() => kindTagged(rows))
const KIND_TAG = { template: 'Template', app: 'App' } as const

const hitOf = (row: HomeRow): RouterHit | null =>
  row.kind === 'hit' ? row.hit : row.kind === 'best' ? row.route.hit : null

const status = computed(() => {
  if (answer.route) return `${routeLine(answer.route)}: ${answer.route.hit.name}`
  if (allIndex.value >= 0) return `${allIndex.value} results`
  return `Nothing matches “${answer.query}”.`
})

let last = { x: -1, y: -1 }
function onPointer(e: PointerEvent, i: number): void {
  if (e.clientX === last.x && e.clientY === last.y) return
  last = { x: e.clientX, y: e.clientY }
  emit('hover', i)
}

watch(
  () => active,
  (i) =>
    void nextTick(() =>
      scroller.value?.querySelector(`[id="${optionId(i)}"]`)?.scrollIntoView({ block: 'nearest' })
    )
)
</script>

<template>
  <div class="hsd" @mousedown.prevent>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <div :id="listId" role="listbox" aria-label="Search results" class="hsd-list">
      <div ref="scroller" class="hsd-scroll">
        <p v-if="rows[0]?.kind === 'blank'" class="hsd-none">
          Nothing matches “{{ answer.query }}”
        </p>
        <div
          v-for="{ row, i } in listed"
          :id="optionId(i)"
          :key="row.id"
          role="option"
          :aria-selected="active === i"
          class="hsd-row"
          :class="[active === i && 'is-at', `is-${row.kind}`]"
          @pointermove="onPointer($event, i)"
          @click="emit('pick', i)"
        >
          <template v-if="hitOf(row)">
            <span class="hsd-pic">
              <img v-if="hitOf(row)!.image" :src="hitOf(row)!.image" alt="" />
              <WorkflowCover v-else :name="hitOf(row)!.name" />
            </span>
            <span class="hsd-text">
              <span class="hsd-name">
                <template v-if="row.kind === 'best'">
                  <span class="hsd-why">{{ routeLine(row.route) }}</span>
                  <span class="hsd-why" aria-hidden="true">·</span>
                </template>
                <span class="hsd-title">{{ hitOf(row)!.name }}</span>
                <span v-if="tagged.has(hitOf(row)!.id)" class="hsd-tag">{{
                  KIND_TAG[hitOf(row)!.kind]
                }}</span>
              </span>
              <span class="hsd-does">{{ hitOf(row)!.does }} · {{ hitOf(row)!.ready }}</span>
            </span>
          </template>
          <template v-else-if="row.kind === 'found'">
            <span class="hsd-pic">
              <img v-if="row.found.image" :src="row.found.image" alt="" />
              <WorkflowCover v-else :name="row.found.name" />
            </span>
            <span class="hsd-text">
              <span class="hsd-name"
                ><span class="hsd-title">{{ row.found.name }}</span></span
              >
              <span class="hsd-does">{{ row.found.meta }}</span>
            </span>
          </template>
          <template v-else-if="row.kind === 'agent'">
            <span class="hsd-pic hsd-glyph"><AgentChat :size="16" /></span>
            <span class="hsd-text">
              <span class="hsd-name">
                <span class="hsd-why">Ask the agent:</span>
                <span class="hsd-title">“{{ answer.query }}”</span>
              </span>
            </span>
          </template>
          <template v-else-if="row.kind === 'blank'">
            <span class="hsd-pic hsd-glyph"><Plus :size="16" /></span>
            <span class="hsd-text">
              <span class="hsd-name"><span class="hsd-title">Start with a blank canvas</span></span>
            </span>
          </template>
          <template v-else-if="row.kind === 'browse'">
            <span class="hsd-pic hsd-glyph"><LayoutGrid :size="16" /></span>
            <span class="hsd-text">
              <span class="hsd-name"><span class="hsd-title">Browse all templates</span></span>
            </span>
          </template>
          <kbd v-if="active === i" class="hsd-key" aria-hidden="true">↵</kbd>
        </div>
      </div>
      <div
        v-if="allIndex >= 0"
        :id="optionId(allIndex)"
        role="option"
        :aria-selected="active === allIndex"
        class="hsd-all"
        :class="active === allIndex && 'is-at'"
        @pointermove="onPointer($event, allIndex)"
        @click="emit('pick', allIndex)"
      >
        See all results<ChevronRight :size="14" aria-hidden="true" />
        <kbd v-if="active === allIndex" class="hsd-key" aria-hidden="true">↵</kbd>
      </div>
    </div>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hsd {
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 30;
  width: 100%;
  padding: 4px;
  border-radius: var(--radius-panel);
  background: color-mix(in oklch, var(--color-card-background) 96%, transparent);
  box-shadow:
    inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent),
    var(--shadow-popover);
  backdrop-filter: blur(var(--blur-glass));
  text-align: left;
  animation: cc-fade 140ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .hsd-scroll {
  display: flex;
  max-height: 312px;
  flex-direction: column;
  gap: 2px;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
:root .proto-ui.proto-ui.proto-ui .hsd-row {
  display: grid;
  min-height: 50px;
  grid-template-columns: 40px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 5px 12px 5px 5px;
  border-radius: calc(var(--radius-panel) - 4px);
  cursor: pointer;
  transition: background-color 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsd-row.is-at,
:root .proto-ui.proto-ui.proto-ui .hsd-all.is-at {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsd-pic {
  position: relative;
  display: block;
  width: 40px;
  height: 40px;
  overflow: hidden;
  border-radius: 8px;
  background: var(--color-secondary-background);
}
:root .proto-ui.proto-ui.proto-ui .hsd-pic > img,
:root .proto-ui.proto-ui.proto-ui .hsd-pic > .wfc {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .hsd-glyph {
  display: grid;
  place-items: center;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 1px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-name {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 6px;
  color: var(--color-base-foreground);
  font-size: var(--text-ui);
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-why {
  flex: none;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-title {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .proto-ui.proto-ui.proto-ui .hsd-tag {
  flex: none;
  padding: 0 6px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-subtle-foreground);
  font-size: 11px;
  line-height: 18px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-does {
  overflow: hidden;
  color: var(--color-subtle-foreground);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-key {
  display: grid;
  width: 22px;
  height: 22px;
  place-items: center;
  border-radius: 6px;
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-muted-foreground);
  font: inherit;
  font-size: 12px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-none {
  padding: 8px 12px 4px;
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-all {
  display: flex;
  height: 36px;
  align-items: center;
  gap: 4px;
  margin-top: 2px;
  padding: 0 12px;
  border-radius: calc(var(--radius-panel) - 4px);
  color: var(--color-muted-foreground);
  font-size: var(--text-ui);
  cursor: pointer;
  transition:
    background-color 100ms ease,
    color 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsd-all.is-at {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-all .hsd-key {
  margin-left: auto;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .hsd {
    animation: none;
  }
}
</style>
