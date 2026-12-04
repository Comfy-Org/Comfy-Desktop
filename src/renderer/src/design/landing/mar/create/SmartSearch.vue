<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import type { ProjectWorkflow } from '../../gallery'
import { hostActions } from '../../useProto'
import { openAppPage } from '../../appFlow'
import { openCreateSearching, openTemplate, startBlank } from './createScreen'
import { agentInResults } from './agentEntry'
import type { CreateInput } from './createInput'
import { needsSignIn, useSmartSearch, type SmartOption } from './smartSearch'
import { answer, type AgentAnswer } from './looks/v07Agent'
import CreateComposer from './looks/CreateComposer.vue'
import SmartResults from './looks/SmartResults.vue'
import RouterResults from './looks/RouterResults.vue'
import HomeSearchDrop from './looks/HomeSearchDrop.vue'
import HomeSearchStart from './looks/HomeSearchStart.vue'
import { homeRows, type HomeRow } from './homeSearch'
import { openCatalog } from '../explore/catalogNav'
import { routerSearch } from './composerSearch'
import { remember, useRouterSearch, type RouterOption } from './routerSearch'
import { seeAllRow } from './resultRows'
import { simonAgent, simonOn } from './simonSearch'
import { can } from '../../milestones'
import { carryToApp, carryToTemplate } from './carriedText'

const SMART_PLACEHOLDER = 'Describe what you want to make, or search templates and apps'
const COMPACT_PLACEHOLDER = 'Search templates and apps, or describe what to make'
// Simon's tweak: the field says what it does, with or without the agent row.
const SIMON_PLACEHOLDER = 'Search workflows and apps'
const SIMON_AGENT_PLACEHOLDER = 'Search workflows and apps, or ask the agent'

const {
  listId,
  smart = true,
  suspended = false,
  mode = 'agent',
  placeholder,
  navigated = false,
  compact = false
} = defineProps<{
  listId: string
  smart?: boolean
  suspended?: boolean
  mode?: CreateInput
  placeholder?: string
  navigated?: boolean
  compact?: boolean
}>()
const query = defineModel<string>({ required: true })
const emit = defineEmits<{
  key: [e: KeyboardEvent]
  ask: [reply: AgentAnswer]
  workflow: [workflow: ProjectWorkflow]
}>()

const composer = ref<InstanceType<typeof CreateComposer>>()
const finder = useSmartSearch(query)
const found = ref<InstanceType<typeof SmartResults>>()

const router = useRouterSearch(query)
const routed = ref<InstanceType<typeof RouterResults>>()
const routing = computed(() => compact || (smart && routerSearch()))
const startOpen = ref(false)
const routerInResults = ref(false)
const dropping = computed(() => compact)
const simonAgentOn = computed(() => simonOn() && simonAgent.id === 'on')
// Simon's tweak: a magnifier without the agent row, the agent icon with it.
const fieldMode = computed<CreateInput>(() => {
  if (simonOn() && dropping.value) return simonAgentOn.value ? 'agent' : 'search'
  return smart ? 'agent' : mode
})
const fieldPlaceholder = computed(() => {
  if (simonOn() && dropping.value)
    return simonAgentOn.value ? SIMON_AGENT_PLACEHOLDER : SIMON_PLACEHOLDER
  if (dropping.value) return COMPACT_PLACEHOLDER
  return smart ? SMART_PLACEHOLDER : placeholder
})
const within = ref(false)
const dropRows = computed<HomeRow[]>(() =>
  router.answer.value ? homeRows(router.answer.value) : []
)
const dropActive = ref(0)
watch(dropRows, () => (dropActive.value = 0))
const dropShown = computed(
  () =>
    dropping.value &&
    within.value &&
    (router.shown.value || router.waiting.value) &&
    !suspended &&
    !!query.value.trim()
)
const startShown = computed(() => dropping.value && within.value && !query.value && !suspended)
watch(dropShown, (open) => {
  if (open) dropActive.value = 0
})

const shown = computed(() => {
  if (dropping.value) return dropShown.value
  return routing.value
    ? router.shown.value && !suspended
    : smart && finder.shown.value && !suspended
})
const activeOption = computed(() => {
  if (!shown.value) return undefined
  if (dropping.value) return `${listId}-${dropActive.value}`
  if (routing.value)
    return router.active.value ? `${listId}-${router.activeIndex.value}` : undefined
  return finder.active.value ? `${listId}-${finder.activeIndex.value}` : undefined
})
const starting = computed(
  () => !dropping.value && routing.value && startOpen.value && !query.value && !suspended
)
const enterLabel = computed(() => {
  if (!smart || dropping.value) return ''
  return routing.value ? router.enterLabel.value : finder.enterLabel.value
})

watch(query, (text) => {
  routerInResults.value = false
  if (text) startOpen.value = false
})

function routerVertical(step: 1 | -1): void {
  routerInResults.value = true
  const target = routed.value?.verticalTarget(step) ?? null
  if (target === null || target < 0) router.move(step)
  else router.moveTo(target)
}

function across(e: KeyboardEvent): 1 | -1 | 0 {
  if (e.key === 'ArrowRight') return 1
  if (e.key === 'ArrowLeft') return -1
  return 0
}

function routerAct(option: RouterOption | null): void {
  const text = query.value.trim()
  if (!text || !option) return
  remember(text)
  router.close()
  if (option.kind === 'agent') return emit('ask', answer(text))
  if (option.kind === 'found') {
    if (option.found.workflow) emit('workflow', option.found.workflow)
    return
  }
  const hit = option.kind === 'best' ? option.route.hit : option.hit
  if (hit.starter) {
    carryToTemplate(hit.starter.template.id, text)
    openTemplate(hit.starter.template)
  } else if (hit.app) {
    carryToApp(hit.app.id, text)
    openAppPage(hit.app.id)
  }
}

function fill(text: string): void {
  startOpen.value = false
  query.value = text
  void nextTick(() => composer.value?.field?.focus())
}

function dropAct(index: number): void {
  const row = dropRows.value[index]
  const text = query.value.trim()
  if (!row || !text) return
  if (row.kind === 'all') {
    remember(text)
    // Simon's tweak: See all results opens the templates catalog with the search.
    if (simonOn()) seeAllRow('templates', text)
    else openCreateSearching(text)
  } else if (row.kind === 'browse') openCatalog('templates')
  else if (row.kind === 'blank') startBlank()
  else routerAct(row)
  router.close()
  query.value = ''
}

/** Homepage Agent (DES-1328): the last row holds See all results and Ask
 *  the agent side by side, so ← and → move between them while one is
 *  highlighted. Otherwise they move the caret as usual. */
function footerSwitch(step: 1 | -1): boolean {
  if (!can.value.homeAgent || !dropShown.value) return false
  const rows = dropRows.value
  const kind = rows[dropActive.value]?.kind
  if (kind !== 'all' && kind !== 'agent') return false
  const to = rows.findIndex((r) => r.kind === (step === 1 ? 'agent' : 'all'))
  if (to >= 0) dropActive.value = to
  return true
}

function dropKey(e: KeyboardEvent): boolean {
  if (e.isComposing) return false
  const vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp'
  if (e.key === 'Escape') {
    if (dropShown.value) router.close()
    else if (query.value) query.value = ''
    else return false
  } else if (vertical && query.value.trim()) {
    if (!dropShown.value) {
      router.flush()
      dropActive.value = 0
    } else {
      const n = dropRows.value.length
      dropActive.value = (dropActive.value + (e.key === 'ArrowDown' ? 1 : -1) + n) % n
    }
  } else if (across(e) && footerSwitch(across(e) as 1 | -1)) {
    e.preventDefault()
    return true
  } else if (e.key === 'Enter' && query.value.trim()) {
    if (e.repeat) return true
    const fresh = !dropShown.value || router.waiting.value
    router.flush()
    dropAct(fresh ? 0 : dropActive.value)
  } else return false
  e.preventDefault()
  return true
}

function onFocusIn(): void {
  within.value = true
  if (dropping.value && query.value.trim()) router.flush()
}

function onFocusOut(e: FocusEvent): void {
  const next = e.relatedTarget as Node | null
  if (next && (e.currentTarget as HTMLElement).contains(next)) return
  within.value = false
  if (dropping.value) router.close()
}

function routerKey(e: KeyboardEvent): boolean {
  if (e.isComposing) return false
  const vertical = e.key === 'ArrowDown' || e.key === 'ArrowUp'
  if (e.key === 'Escape' && (query.value || startOpen.value)) {
    query.value = ''
    startOpen.value = false
  } else if (vertical && !query.value.trim()) startOpen.value = true
  else if (vertical) {
    if (!router.shown.value) router.flush()
    else routerVertical(e.key === 'ArrowDown' ? 1 : -1)
    routed.value?.revealActive()
  } else if (across(e) && router.shown.value && routerInResults.value) {
    const target = routed.value?.acrossTarget(across(e) as 1 | -1) ?? null
    if (target !== null && target >= 0) router.moveTo(target)
  } else if (e.key === 'Enter' && query.value.trim()) {
    if (e.repeat) return true
    router.flush()
    routerAct(router.active.value)
  } else return false
  e.preventDefault()
  return true
}

function act(option: SmartOption | null): void {
  const text = query.value.trim()
  if (!text) return
  if (option?.kind === 'template' && needsSignIn(option.card)) return hostActions.signIn()
  if (!option && !agentInResults()) return
  finder.close()
  if (!option || option.kind === 'agent') return emit('ask', answer(text))
  if (option.kind === 'template') return openTemplate(option.card.starter.template)
  const { workflow, app } = option.found
  if (workflow) emit('workflow', workflow)
  else if (app) openAppPage(app.id)
}

function smartEnter(): void {
  if (!query.value.trim()) return
  if (routing.value) {
    router.flush()
    return routerAct(router.active.value)
  }
  finder.flush()
  act(finder.active.value)
}

function moveVertically(step: 1 | -1): void {
  if (!shown.value) {
    finder.open()
    finder.moveTo(finder.activeIndex.value)
  } else {
    const target = found.value?.verticalTarget(step) ?? null
    if (target === null || target < 0) finder.move(step)
    else finder.moveTo(target)
  }
  found.value?.revealActive()
}

function smartKey(e: KeyboardEvent): boolean {
  if (e.isComposing) return false
  if (e.key === 'Escape' && query.value) query.value = ''
  else if ((e.key === 'ArrowDown' || e.key === 'ArrowUp') && query.value.trim())
    moveVertically(e.key === 'ArrowDown' ? 1 : -1)
  else if (across(e) && shown.value && finder.inResults.value) {
    const target = found.value?.acrossTarget(across(e) as 1 | -1) ?? null
    if (target !== null && target >= 0) finder.moveTo(target)
  } else if (e.key === 'Enter' && query.value.trim()) {
    if (!e.repeat) smartEnter()
  } else return false
  e.preventDefault()
  return true
}

function key(e: KeyboardEvent): void {
  if (dropping.value) {
    if (dropKey(e)) return
    return emit('key', e)
  }
  if (routing.value && routerKey(e)) return
  if (smart && !routing.value && smartKey(e)) return
  emit('key', e)
}

const field = computed(() => composer.value?.field)

defineExpose({ shown, field })
</script>

<template>
  <div
    class="v15-ask"
    :class="dropping && 'is-compact'"
    @focusin="onFocusIn"
    @focusout="onFocusOut"
  >
    <CreateComposer
      ref="composer"
      v-model="query"
      class="v15-composer"
      :mode="fieldMode"
      :navigated
      :placeholder="fieldPlaceholder"
      :enter-label="enterLabel"
      :combo="smart ? { open: shown, list: listId, active: activeOption } : undefined"
      hero
      send
      :bare="dropping"
      external
      @key="key"
      @ask="emit('ask', $event)"
      @focusin="smart && !routing && finder.open()"
      @pointerdown="routing && !query && (startOpen = true)"
      @click="dropping && query.trim() && router.flush()"
      @focusout="startOpen = false"
    >
      <template v-if="$slots.end" #end><slot name="end" /></template>
    </CreateComposer>
    <HomeSearchStart v-if="starting" @fill="fill" />
    <HomeSearchStart v-if="startShown" @fill="fill" />
    <HomeSearchDrop
      v-if="dropShown"
      :answer="router.answer.value"
      :rows="dropRows"
      :active="dropActive"
      :list-id="listId"
      :finding="router.waiting.value"
      @hover="dropActive = $event"
      @pick="dropAct"
    />
    <slot name="drop" />
  </div>

  <RouterResults
    v-if="!dropping && routing && shown && router.answer.value"
    ref="routed"
    :answer="router.answer.value"
    :options="router.options.value"
    :active="router.activeIndex.value"
    :list-id="listId"
    @hover="router.activeIndex.value = $event"
    @pick="routerAct"
  />
  <SmartResults
    v-else-if="!routing && shown && finder.answer.value"
    ref="found"
    :answer="finder.answer.value"
    :options="finder.options.value"
    :active="finder.activeIndex.value"
    :list-id="listId"
    @hover="finder.activeIndex.value = $event"
    @pick="act"
  />
  <slot v-else />
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .v15-ask {
  position: relative;
  z-index: 3;
  width: min(640px, 100%);
  margin-top: 36px;
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .v15-starts {
  display: flex;
  width: 100%;
  flex-direction: column;
  gap: 48px;
  margin-top: 32px;
  text-align: left;
  transition: opacity 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-row {
  display: grid;
  width: 100%;
  grid-template-columns: repeat(5, minmax(0, 1fr));
  gap: 16px;
  margin-top: 14px;
  animation: v15-fade 200ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .v15-card {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 8px;
  text-align: left;
  outline: none;
}
:root .proto-ui.proto-ui.proto-ui .v15-pic {
  position: relative;
  display: block;
  aspect-ratio: 16 / 10;
  overflow: hidden;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  box-shadow: inset 0 0 0 1px var(--color-border-default);
  transition:
    transform 260ms var(--ease-out-expo),
    box-shadow 200ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-pic > img,
:root .proto-ui.proto-ui.proto-ui .v15-pic > video {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
:root .proto-ui.proto-ui.proto-ui .v15-pic > video {
  opacity: 0;
  transition: opacity 240ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-card.is-at .v15-pic > video {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .v15-card.is-at .v15-pic {
  transform: translateY(-3px);
  box-shadow: var(--shadow-elev-hover);
}
:root .proto-ui.proto-ui.proto-ui .v15-blank .v15-pic {
  display: grid;
  place-items: center;
  border: 1px dashed color-mix(in oklch, var(--color-base-foreground) 32%, transparent);
  background: var(--color-secondary-background);
  box-shadow: none;
  transition:
    transform 260ms var(--ease-out-expo),
    box-shadow 200ms ease,
    border-color 140ms ease,
    background-color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-plus {
  color: var(--color-muted-foreground);
  transition: color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-blank.is-at .v15-pic {
  border-color: color-mix(in oklch, var(--color-base-foreground) 50%, transparent);
  background: var(--color-secondary-background-hover);
}
:root .proto-ui.proto-ui.proto-ui .v15-blank.is-at .v15-plus {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v15-card:focus-visible .v15-pic {
  box-shadow:
    0 0 0 2px var(--color-content-background),
    0 0 0 4px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .v15-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
  padding: 0 2px;
}
:root .proto-ui.proto-ui.proto-ui .v15-name,
:root .proto-ui.proto-ui.proto-ui .v15-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .v15-name {
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  transition: color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .v15-card.is-at .v15-name {
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .v15-meta {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
}
@keyframes v15-fade {
  from {
    opacity: 0;
  }
}
@media (max-width: 1180px) {
  :root .proto-ui.proto-ui.proto-ui .v15-row {
    gap: 12px;
  }
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .v15-row,
  :root .proto-ui.proto-ui.proto-ui .v15-pic {
    animation: none;
    transition: none;
  }
  :root .proto-ui.proto-ui.proto-ui .v15-card.is-at .v15-pic {
    transform: none;
  }
}
</style>
