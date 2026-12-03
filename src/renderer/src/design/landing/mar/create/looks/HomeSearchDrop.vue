<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronRight, LayoutGrid, Plus, Search } from 'lucide-vue-next'
import { AgentChat } from '../../icons/agentChat'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import { hitMeta, routeLine, type RouterAnswer, type RouterHit } from '../routerSearch'
import { groupOf, kindTagged, type HomeRow } from '../homeSearch'
import { simonMeta, simonOn } from '../simonSearch'

const {
  answer,
  rows,
  active,
  listId,
  finding = false
} = defineProps<{
  answer: RouterAnswer | null
  rows: HomeRow[]
  active: number
  listId: string
  /** Simon's engine is still answering: "Finding templates…". */
  finding?: boolean
}>()
const emit = defineEmits<{ pick: [index: number]; hover: [index: number] }>()

const scroller = ref<HTMLElement>()
const optionId = (i: number): string => `${listId}-${i}`
const allIndex = computed(() => rows.findIndex((r) => r.kind === 'all'))
/** Simon's tweak puts the agent after See all results, as the last row. */
const agentLast = computed(() => {
  const i = rows.findIndex((r) => r.kind === 'agent')
  return allIndex.value >= 0 && i > allIndex.value ? i : -1
})
const listed = computed(() =>
  rows
    .map((row, i) => ({ row, i }))
    .filter(({ row, i }) => row.kind !== 'all' && i !== agentLast.value)
    .map((entry, n, all) => {
      const group = simonOn() ? groupOf(entry.row) : null
      const before = n > 0 ? groupOf(all[n - 1]!.row) : null
      return { ...entry, head: group && group !== before ? group : null }
    })
)
const tagged = computed(() => kindTagged(rows))
const KIND_TAG = { template: 'Template', app: 'App' } as const

const hitOf = (row: HomeRow): RouterHit | null =>
  row.kind === 'hit' ? row.hit : row.kind === 'best' ? row.route.hit : null

const status = computed(() => {
  if (finding || !answer) return 'Finding templates…'
  if (answer.route) return `${routeLine(answer.route)}: ${answer.route.hit.name}`
  if (allIndex.value >= 0) return `${allIndex.value} results`
  return `Nothing matches “${answer.query}”.`
})

let last: { x: number; y: number } | null = null
function onPointer(e: PointerEvent, i: number): void {
  const at = { x: e.clientX, y: e.clientY }
  const moved = last !== null && (at.x !== last.x || at.y !== last.y)
  last = at
  if (moved) emit('hover', i)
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
  <div class="hsd" :class="simonOn() && 'is-simon'" @mousedown.prevent>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <div v-if="finding || !answer" class="hsd-finding">
      <span class="hsd-spin" aria-hidden="true" />Finding templates…
    </div>
    <div v-else :id="listId" role="listbox" aria-label="Search results" class="hsd-list">
      <div ref="scroller" class="hsd-scroll" :class="simonOn() && 'is-grouped'">
        <p v-if="rows[0]?.kind === 'blank'" class="hsd-none">
          Nothing matches “{{ answer.query }}”
        </p>
        <template v-for="{ row, i, head } in listed" :key="row.id">
          <p v-if="head" class="hsd-group" aria-hidden="true">{{ head }}</p>
          <div
            :id="optionId(i)"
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
                  <span class="hsd-title">{{ hitOf(row)!.name }}</span>
                  <span v-if="tagged.has(hitOf(row)!.id)" class="hsd-tag">{{
                    KIND_TAG[hitOf(row)!.kind]
                  }}</span>
                </span>
                <span v-if="simonOn()" class="hsd-does hsd-simon">
                  <span class="hsd-line">{{ simonMeta(hitOf(row)!).line }}</span>
                  <span v-if="simonMeta(hitOf(row)!).match" class="hsd-match"
                    >· {{ simonMeta(hitOf(row)!).match }}</span
                  >
                  <span v-if="simonMeta(hitOf(row)!).partner" class="hsd-partner">Partner</span>
                  <span v-if="simonMeta(hitOf(row)!).signIn" class="hsd-signin"
                    >Sign in to use</span
                  >
                </span>
                <span v-else class="hsd-does">{{ hitMeta(hitOf(row)!, answer) }}</span>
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
                  <span class="hsd-why">Ask the agent</span>
                  <span class="hsd-title">“{{ answer.query }}”</span>
                </span>
              </span>
            </template>
            <template v-else-if="row.kind === 'blank'">
              <span class="hsd-pic hsd-glyph"><Plus :size="16" /></span>
              <span class="hsd-text">
                <span class="hsd-name"
                  ><span class="hsd-title">Start with a blank canvas</span></span
                >
              </span>
            </template>
            <template v-else-if="row.kind === 'browse'">
              <span class="hsd-pic hsd-glyph"><LayoutGrid :size="16" /></span>
              <span class="hsd-text">
                <span class="hsd-name"><span class="hsd-title">Browse all templates</span></span>
              </span>
            </template>
            <span v-if="row.kind === 'best' || active === i" class="hsd-trail">
              <span v-if="row.kind === 'best'" class="hsd-label">{{ routeLine(row.route) }}</span>
              <kbd v-if="active === i" class="hsd-key" aria-hidden="true">↵</kbd>
            </span>
          </div>
        </template>
      </div>
      <div v-if="allIndex >= 0 || agentLast >= 0" class="hsd-sep" role="separator" />
      <div v-if="allIndex >= 0 || agentLast >= 0" class="hsd-foot">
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
          <span class="hsd-pic hsd-glyph hsd-ghost"><Search :size="14" /></span>
          <span class="hsd-all-text"
            >See all results<ChevronRight :size="14" aria-hidden="true"
          /></span>
          <span v-if="active === allIndex" class="hsd-trail">
            <kbd class="hsd-key" aria-hidden="true">↵</kbd>
          </span>
        </div>
        <div
          v-if="agentLast >= 0"
          :id="optionId(agentLast)"
          role="option"
          :aria-selected="active === agentLast"
          class="hsd-all"
          :class="active === agentLast && 'is-at'"
          @pointermove="onPointer($event, agentLast)"
          @click="emit('pick', agentLast)"
        >
          <span class="hsd-pic hsd-glyph hsd-ghost"><AgentChat :size="14" /></span>
          <span class="hsd-all-text">Ask the agent</span>
          <span v-if="active === agentLast" class="hsd-trail">
            <kbd class="hsd-key" aria-hidden="true">↵</kbd>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hsd {
  --hsd-radius: 14px;
  --hsd-pad: 6px;
  position: absolute;
  top: calc(100% + 8px);
  left: 0;
  z-index: 30;
  width: 100%;
  padding: var(--hsd-pad);
  border-radius: var(--hsd-radius);
  background: color-mix(
    in oklch,
    color-mix(in oklch, var(--color-card-background) 80%, black) 94%,
    transparent
  );
  box-shadow:
    inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent),
    var(--shadow-popover);
  backdrop-filter: blur(32px) saturate(1.2);
  text-align: left;
  animation: cc-fade 140ms ease both;
}
:root[data-ds-theme='light'] .proto-ui.proto-ui.proto-ui .hsd {
  background: color-mix(
    in oklch,
    color-mix(in oklch, var(--color-base-foreground) 3%, var(--color-card-background)) 94%,
    transparent
  );
  backdrop-filter: blur(32px) saturate(1.6);
}
:root .proto-ui.proto-ui.proto-ui .hsd .hsd-list {
  padding: 0;
  border-radius: 0;
  background: none;
  box-shadow: none;
  backdrop-filter: none;
}
:root .proto-ui.proto-ui.proto-ui .hsd-scroll {
  display: flex;
  max-height: 332px;
  flex-direction: column;
  overflow-y: auto;
  overscroll-behavior: contain;
  scrollbar-width: thin;
}
:root .proto-ui.proto-ui.proto-ui .hsd-scroll.is-grouped {
  max-height: 440px;
}
:root .proto-ui.proto-ui.proto-ui :is(.hsd-row, .hsd-all) + :is(.hsd-row, .hsd-all) {
  margin-top: 2px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-row,
:root .proto-ui.proto-ui.proto-ui .hsd-all {
  display: grid;
  min-height: 48px;
  grid-template-columns: 36px minmax(0, 1fr) auto;
  align-items: center;
  gap: 12px;
  padding: 6px 8px 6px 6px;
  border-radius: calc(var(--hsd-radius) - var(--hsd-pad));
  cursor: pointer;
  transition: background-color 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsd-all {
  min-height: 36px;
  padding-top: 4px;
  padding-bottom: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-row.is-at,
:root .proto-ui.proto-ui.proto-ui .hsd-all.is-at {
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsd-pic {
  position: relative;
  display: block;
  width: 36px;
  height: 36px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--color-secondary-background);
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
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
:root .proto-ui.proto-ui.proto-ui .hsd-ghost {
  height: 24px;
  background: none;
  box-shadow: none;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-name {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 6px;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-why {
  flex: none;
  color: var(--color-muted-foreground);
  font-weight: 400;
}
:root .proto-ui.proto-ui.proto-ui .hsd-title {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .proto-ui.proto-ui.proto-ui .hsd-tag {
  flex: none;
  padding: 0 5px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 400;
  line-height: 16px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-does {
  overflow: hidden;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 400;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-trail {
  display: flex;
  align-items: center;
  gap: 8px;
  padding-left: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-label {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-key {
  display: grid;
  min-width: 20px;
  height: 20px;
  place-items: center;
  border-radius: 5px;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-muted-foreground);
  font: inherit;
  font-size: var(--text-xs);
  line-height: 1;
}
:root .proto-ui.proto-ui.proto-ui .hsd-none {
  padding: 8px 10px 6px 54px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
:root .proto-ui.proto-ui.proto-ui .hsd-sep {
  height: 1px;
  margin: 6px calc(-1 * var(--hsd-pad));
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsd-all {
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  transition:
    background-color 100ms ease,
    color 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hsd-foot {
  display: flex;
  justify-content: space-between;
  gap: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-foot > .hsd-all {
  display: flex;
  min-height: 32px;
  flex: none;
  align-items: center;
  gap: 8px;
  margin: 0;
  padding: 0 10px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-foot > .hsd-all .hsd-ghost {
  width: auto;
  height: auto;
}
:root .proto-ui.proto-ui.proto-ui .hsd-foot > .hsd-all .hsd-trail {
  margin-left: auto;
}
:root .proto-ui.proto-ui.proto-ui .hsd-all-text {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-all.is-at,
:root .proto-ui.proto-ui.proto-ui .hsd-all.is-at .hsd-ghost {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-group {
  margin: 0;
  padding: 14px 10px 6px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.06em;
  line-height: 14px;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .hsd-scroll > .hsd-group:first-child {
  padding-top: 6px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-simon {
  display: flex;
  min-width: 0;
  align-items: center;
  gap: 4px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-line {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .proto-ui.proto-ui.proto-ui .hsd-partner {
  flex: none;
  margin-left: 2px;
  padding: 0 5px;
  border-radius: 4px;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
:root .proto-ui.proto-ui.proto-ui .hsd-signin {
  flex: none;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hsd-match {
  flex: none;
  color: var(--color-subtle-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hsd-finding {
  display: flex;
  min-height: 48px;
  align-items: center;
  gap: 10px;
  padding: 6px 12px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .hsd-spin {
  width: 14px;
  height: 14px;
  border: 1.5px solid color-mix(in oklch, var(--color-base-foreground) 18%, transparent);
  border-top-color: var(--color-muted-foreground);
  border-radius: 50%;
  animation: hsd-spin 800ms linear infinite;
}
@keyframes hsd-spin {
  to {
    transform: rotate(1turn);
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .hsd {
    animation: none;
  }
  :root .proto-ui.proto-ui.proto-ui .hsd-spin {
    animation: none;
  }
}
</style>
