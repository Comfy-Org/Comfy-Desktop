<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { LayoutGrid, Plus } from 'lucide-vue-next'
import Button from '../../../ui/Button.vue'
import WorkflowCover from '../../brand/WorkflowCover.vue'
import { exploreStart } from '../../explore/exploreStart'
import { go } from '../../../useProto'
import { closeCreate, startBlank } from '../createScreen'
import { routeLine, type RouterAnswer, type RouterHit, type RouterOption } from '../routerSearch'
import SmartAgentRow from './SmartAgentRow.vue'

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
const hitOption = (hit: RouterHit): RouterOption => ({ id: hit.id, kind: 'hit', hit })
const bestIndex = computed(() => indexOf('best'))
const agentIndex = computed(() => indexOf('agent'))
const groups = computed(() =>
  [
    { id: 'templates', name: 'Templates', hits: answer.templates },
    { id: 'apps', name: 'Apps', hits: answer.apps }
  ].filter((g) => g.hits.length)
)
const nothing = computed(() => !answer.route && !groups.value.length)
const status = computed(() =>
  answer.route
    ? `${routeLine(answer.route)}: ${answer.route.hit.name}`
    : nothing.value
      ? `Nothing matches “${answer.query}”.`
      : `${answer.templates.length + answer.apps.length} results`
)

function browseTemplates(): void {
  exploreStart.value = 'templates'
  closeCreate()
  go('explore')
}

let last = { x: -1, y: -1 }
function onPointer(e: PointerEvent, i: number): void {
  if (e.clientX === last.x && e.clientY === last.y) return
  last = { x: e.clientX, y: e.clientY }
  emit('hover', i)
}

function revealActive(): void {
  void nextTick(() =>
    list.value?.querySelector(`[data-i="${active}"]`)?.scrollIntoView({ block: 'nearest' })
  )
}

watch(() => active, revealActive)

defineExpose({ revealActive })
</script>

<template>
  <div class="v15-starts rr" @mousedown.prevent>
    <p class="sr-only" aria-live="polite">{{ status }}</p>
    <div :id="listId" ref="list" role="listbox" class="contents" aria-label="Results">
      <div
        v-if="answer.route"
        :id="optionId(bestIndex)"
        role="option"
        :aria-selected="active === bestIndex"
        :data-i="bestIndex"
        class="v15-agent rr-best cursor-pointer"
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
            <span class="rr-dot" aria-hidden="true">·</span>
            <span class="v15-agent-name rr-best-name">{{ answer.route.hit.name }}</span>
          </span>
          <span class="v15-agent-does">
            {{ answer.route.hit.does }} · {{ answer.route.hit.ready
            }}{{ answer.route.hit.kind === 'app' ? ' · App' : '' }}
          </span>
        </span>
        <kbd class="v15-agent-key" aria-hidden="true">↵</kbd>
      </div>

      <SmartAgentRow
        v-if="answer.agent"
        :id="optionId(agentIndex)"
        role="option"
        :aria-selected="active === agentIndex"
        :data-i="agentIndex"
        :query="answer.query"
        :at="active === agentIndex"
        lead
        @pointermove="onPointer($event, agentIndex)"
        @click="emit('pick', { id: 'agent', kind: 'agent' })"
      />

      <section
        v-for="g in groups"
        :key="g.id"
        class="v15-section"
        role="group"
        :aria-labelledby="`${listId}-${g.id}`"
      >
        <div class="mar-sec hsh" role="presentation">
          <h2 :id="`${listId}-${g.id}`">{{ g.name }}</h2>
        </div>
        <div class="v15-list">
          <div
            v-for="hit in g.hits"
            :id="optionId(indexOf(hit.id))"
            :key="hit.id"
            role="option"
            :aria-selected="active === indexOf(hit.id)"
            :data-i="indexOf(hit.id)"
            class="v15-item cursor-pointer"
            :class="active === indexOf(hit.id) && 'is-at'"
            @pointermove="onPointer($event, indexOf(hit.id))"
            @click="emit('pick', hitOption(hit))"
          >
            <span class="v15-thumb">
              <img v-if="hit.image" :src="hit.image" alt="" loading="lazy" />
              <WorkflowCover v-else :name="hit.name" />
            </span>
            <span class="v15-file">{{ hit.name }}</span>
            <span class="v15-build">{{ hit.does }}</span>
            <span class="v15-when" :class="hit.tone !== 'ready' && 'rr-later'">{{
              hit.ready
            }}</span>
          </div>
        </div>
      </section>
    </div>
    <template v-if="nothing && !answer.agent">
      <p class="v15-none">Nothing matches “{{ answer.query }}”.</p>
      <div class="v15-ways">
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
  width: min(640px, 100%);
  gap: 20px;
  margin-top: 16px;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-list {
  display: flex;
  flex-direction: column;
  margin: 6px 0 0;
  padding: 0;
  list-style: none;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-item {
  display: grid;
  width: 100%;
  height: 44px;
  grid-template-columns: 40px minmax(0, 1fr) minmax(0, 120px) 128px;
  align-items: center;
  gap: 14px;
  padding: 0 10px 0 6px;
  border-radius: var(--radius-control);
  text-align: left;
  transition: background-color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-item.is-at {
  background: color-mix(in oklch, var(--color-secondary-background) 80%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-thumb {
  position: relative;
  display: block;
  width: 40px;
  height: 30px;
  overflow: hidden;
  border-radius: 6px;
  background: var(--color-secondary-background);
  box-shadow: inset 0 0 0 1px var(--color-border-default);
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-thumb > img,
:root .proto-ui.proto-ui.proto-ui .rr .v15-thumb > .wfc {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-file,
:root .proto-ui.proto-ui.proto-ui .rr .v15-build {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-file {
  color: var(--color-base-foreground);
  font-size: var(--text-ui);
  font-weight: 500;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-build,
:root .proto-ui.proto-ui.proto-ui .rr .v15-when {
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-when {
  text-align: right;
  white-space: nowrap;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .rr .v15-item {
    transition: none;
  }
}
:root .proto-ui.proto-ui.proto-ui .rr-best {
  grid-template-columns: 56px minmax(0, 1fr) auto;
  padding: 10px 18px 10px 10px;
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
  align-items: baseline;
  gap: 6px;
  font-size: var(--text-ui);
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .rr-best-why,
:root .proto-ui.proto-ui.proto-ui .rr-dot {
  flex: none;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .rr-best-name {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .proto-ui.proto-ui.proto-ui .rr-best .v15-agent-key {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .rr .v15-when.rr-later {
  color: var(--color-muted-foreground);
}
</style>
