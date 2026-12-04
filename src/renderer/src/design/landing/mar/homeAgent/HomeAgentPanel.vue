<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import {
  AppWindow,
  ArrowUp,
  AtSign,
  Bot,
  Check,
  ChevronDown,
  History,
  Image,
  Info,
  LoaderCircle,
  Maximize2,
  MessageCircleQuestion,
  Plus,
  Video,
  X
} from 'lucide-vue-next'
import Badge from '../../ui/Badge.vue'
import Button from '../../ui/Button.vue'
import HomeAgentPaidCard from './HomeAgentPaidCard.vue'
import HomeAgentResult from './HomeAgentResult.vue'
import HomeAddCreditsDialog from './HomeAddCreditsDialog.vue'
import HomeAgentUsage from './HomeAgentUsage.vue'
import { activeInstance, toast } from '../../useProto'
import { shownName } from '../../account'
import {
  agentPanel,
  buildProgress,
  chatBuild,
  homeAgent,
  homeAgentFullScreen,
  newPanelChat,
  showApp,
  replyHomeAgent,
  spentLine,
  startHomeAgent
} from './homeAgent'
import './reveal.css'
import { flow } from '../../appFlow'
import HomeAgentMention from './HomeAgentMention.vue'
import HomeAgentRefChip from './HomeAgentRefChip.vue'
import HomeAgentAttach from './HomeAgentAttach.vue'
import { dropKind, readDrop, withRefs } from './attach'
import type { AgentRef } from './homeAgent'

/**
 * Milestone 12 · ComfyUI's Agent panel on the Home chat: the same
 * conversation, nothing starts over. Prototype menu › Agent panel (Alex
 * 11-11): "Prod layout" (default) follows today's prod panel, docked right
 * at full height and floating (layout from ComfyUI_frontend's
 * DockedAgentPanel / AgentPanel / PanelHeader / EmptyState; Mar's DS look);
 * "Mar" keeps the floating box. Both stand off the canvas on Mar's card
 * surface, border and popover shadow, and drop the Home icon and badge.
 */
const emit = defineEmits<{ close: [] }>()
const prod = computed(() => agentPanel.layout === 'prod')
const draft = ref('')
const root = ref<HTMLElement>()
// A step list that ran something, or only built the workflow (C, D).
const ranHere = (steps: string[]): boolean => steps.some((s) => /^(Test run|Ran) on/.test(s))

// Prod's starters (main.json agent.suggestedPrompts.treatment.cloud, the
// first three), with its icons.
const STARTERS = [
  { text: 'Create a product image from a text prompt', icon: Image },
  { text: 'Build an image-to-video workflow', icon: Video },
  { text: 'Explain how a ComfyUI workflow works', icon: MessageCircleQuestion }
]
const PANEL_WIDTH = 420 // prod's PANEL_MIN_WIDTH, its default

// The graph this panel sits on shows the workflow as the agent builds it
// (reveal.css): empty while the build starts, nodes, links, then pictures.
// Docked, the canvas's right-side controls move clear of it.
watchEffect(() => {
  const g = root.value?.closest<HTMLElement>('.mg')
  if (!g) return
  g.dataset.haNodes = String(buildProgress.value.nodes)
  g.dataset.haWired = String(buildProgress.value.wired)
  g.dataset.haRan = String(buildProgress.value.ran)
  if (prod.value) g.style.setProperty('--ha-dock', `${PANEL_WIDTH + 16}px`)
  else g.style.removeProperty('--ha-dock')
})
onBeforeUnmount(() => {
  const g = root.value?.closest<HTMLElement>('.mg')
  if (!g) return
  for (const k of ['haNodes', 'haWired', 'haRan']) delete g.dataset[k]
  g.style.removeProperty('--ha-dock')
})
const list = ref<HTMLElement>()
const latestAgent = computed(
  () => [...homeAgent.messages].reverse().find((m) => m.role === 'agent')?.id
)
// Said outside ComfyUI, read in it: "open it in ComfyUI" means nothing
// here (Alex 11-11). The workflow is on the canvas.
const hereText = (t: string): string =>
  t.replace(
    /\s(Open it in ComfyUI from the graph beside it|Open it in ComfyUI to use it|Continue in ComfyUI to use it), or tell me what to change\./,
    " It's on the canvas now, or tell me what to change."
  )

// @ references (Alex 11-12), with a Nodes section here, as prod has.
const refs = ref<AgentRef[]>([])
const field = ref<HTMLTextAreaElement | HTMLInputElement | null>(null)
const mention = ref<InstanceType<typeof HomeAgentMention>>()
function onKey(e: KeyboardEvent): void {
  if (mention.value?.onKey(e)) return e.preventDefault()
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    send()
  }
}
// Attachments (Alex 11-12): drops on the composer (files, chat pictures);
// Prod's + has the same menu as full screen.
const overBox = ref(false)
const note = ref('')
let noteTimer: ReturnType<typeof setTimeout> | undefined
function sayNote(t: string): void {
  note.value = t
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => (note.value = ''), 5000)
}
function dragOver(e: DragEvent): void {
  if (!dropKind(e)) return
  e.preventDefault()
  overBox.value = true
}
// Over the composer's own children: still over it (no flicker).
function dragLeave(e: DragEvent): void {
  const to = e.relatedTarget as Node | null
  if (to && (e.currentTarget as HTMLElement).contains(to)) return
  overBox.value = false
}
function drop(e: DragEvent): void {
  overBox.value = false
  if (!dropKind(e)) return
  e.preventDefault()
  const { refs: add, note: n } = readDrop(e)
  refs.value = withRefs(refs.value, add)
  if (n) sayNote(n)
}
function send(): void {
  const t = draft.value.trim()
  if ((!t && !refs.value.length) || homeAgent.busy) return
  // The empty panel (prod's + or a fresh start): a chat that stays here.
  if (!homeAgent.messages.length) {
    if (!t) return
    startHomeAgent(t, true, refs.value)
  } else replyHomeAgent(t, refs.value)
  draft.value = ''
  refs.value = []
}

watch(
  () => homeAgent.messages.map((m) => `${m.id}:${m.shown ?? 0}:${!!m.result}`).join(),
  () => nextTick(() => list.value?.scrollTo({ top: list.value.scrollHeight, behavior: 'smooth' })),
  { immediate: true }
)
</script>

<template>
  <!-- Route A: the build starts under its tab; the agent waits with the
       prompt, then builds on the canvas. -->
  <div v-if="homeAgent.starting" class="ha-starting" role="status">
    <LoaderCircle :size="18" class="animate-spin" />
    <b>Starting {{ homeAgent.starting }}…</b>
    <span>The agent has your prompt and starts as soon as it's up.</span>
  </div>
  <aside
    ref="root"
    class="ag ha-panel"
    :class="prod && 'is-prod'"
    aria-label="Agent"
    @pointerdown.stop
    @wheel.stop
  >
    <!-- Prod: "Comfy Agent", info, BETA; new chat, full screen, close. -->
    <header
      v-if="prod"
      class="flex h-12 shrink-0 items-center gap-2 border-b border-border-default px-4"
    >
      <h2 class="text-sm font-normal whitespace-nowrap">Comfy Agent</h2>
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Take the tour"
        title="Take the tour"
        @click="toast('Agent tour')"
        ><Info :size="13"
      /></Button>
      <Badge variant="outline">BETA</Badge>
      <span class="ml-auto flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          aria-label="New chat"
          title="New chat"
          @click="newPanelChat()"
          ><Plus :size="15"
        /></Button>
        <Button
          variant="ghost"
          size="icon"
          aria-label="Full screen"
          title="Full screen"
          @click="homeAgentFullScreen()"
          ><Maximize2 :size="14"
        /></Button>
        <Button variant="ghost" size="icon" aria-label="Close" title="Close" @click="emit('close')"
          ><X :size="15"
        /></Button>
      </span>
    </header>
    <!-- Mar: her header, without the Home icon and the From Home badge. -->
    <header v-else class="ag-head">
      <Bot :size="15" />
      <span class="ag-title">Agent</span>
      <button
        type="button"
        class="ag-close"
        aria-label="Full screen"
        title="Full screen"
        @click="homeAgentFullScreen()"
      >
        <Maximize2 :size="14" />
      </button>
      <button
        type="button"
        class="ag-close"
        aria-label="Close"
        title="Close the panel"
        @click="emit('close')"
      >
        <X :size="14" />
      </button>
    </header>

    <!-- Prod: history, then the chat's title. -->
    <div v-if="prod" class="flex h-10 shrink-0 items-center gap-1.5 px-2">
      <Button
        variant="ghost"
        size="icon-xs"
        aria-label="Show chat history"
        title="Show chat history"
        @click="toast('Chat history')"
        ><History :size="13"
      /></Button>
      <span class="truncate text-sm text-muted-foreground">{{
        homeAgent.title || 'Untitled'
      }}</span>
    </div>

    <!-- Prod's empty state: a greeting and three starters. -->
    <div
      v-if="prod && !homeAgent.messages.length"
      class="flex min-h-0 flex-1 flex-col items-center justify-center gap-5 px-6 text-center"
    >
      <p class="text-heading font-semibold">
        Hello {{ shownName || 'there' }},<br />What do you want to make?
      </p>
      <div class="flex w-full flex-col gap-2">
        <Button
          v-for="s in STARTERS"
          :key="s.text"
          variant="secondary"
          class="h-auto w-full justify-start gap-2.5 py-2 text-left font-normal"
          @click="draft = s.text"
          ><component :is="s.icon" :size="14" class="shrink-0 text-muted-foreground" />{{
            s.text
          }}</Button
        >
      </div>
    </div>

    <div v-else ref="list" class="ag-list">
      <div
        v-for="m in homeAgent.messages"
        :key="m.id"
        class="ag-msg"
        :class="`is-${m.role === 'user' ? 'you' : 'agent'}`"
      >
        <template v-if="m.role === 'user'"
          ><p>
            <span v-if="m.refs?.length" class="flex flex-wrap gap-1.5" :class="m.text && 'mb-1'"
              ><HomeAgentRefChip v-for="r in m.refs" :key="r.key" :r /></span
            >{{ m.text }}
          </p></template
        >
        <!-- The app this chat makes: built full screen, where its preview
             fits (Alex 11-12, "Yes, merge them"). -->
        <template v-else-if="m.app">
          <p class="ha-text">
            {{
              flow.stage === 'live'
                ? `${flow.draft?.name ?? 'The app'} is live.`
                : `Making ${flow.draft?.name ?? 'an app'} from this workflow.`
            }}
          </p>
          <Button
            variant="secondary"
            size="sm"
            class="mt-1.5 self-start"
            @click="(homeAgentFullScreen(), showApp())"
            ><AppWindow :size="13" />{{
              flow.stage === 'live' ? 'Show the app' : 'Continue the app'
            }}</Button
          >
        </template>
        <template v-else>
          <p v-if="m.intro" class="ha-text">{{ m.intro }}</p>
          <ul v-if="m.steps && m.pending" class="ag-steps">
            <li
              v-for="(s, j) in m.steps.slice(0, (m.shown ?? 0) + 1)"
              :key="j"
              :class="j < (m.shown ?? 0) && 'is-done'"
            >
              <Check v-if="j < (m.shown ?? 0)" :size="11" /><i v-else class="ag-dot" />{{ s }}
            </li>
          </ul>
          <ul v-else-if="m.steps" class="ag-steps">
            <li class="is-done">
              <Check :size="11" />{{ m.steps.length }}
              {{ m.steps.length === 1 ? 'step' : 'steps' }} ·
              {{
                ranHere(m.steps)
                  ? `tested on ${(chatBuild ?? activeInstance).name}`
                  : m.steps.length === 1
                    ? m.steps[0]
                    : 'workflow built'
              }}
            </li>
          </ul>
          <!-- The first result's "open it in ComfyUI" is moot here: you're in it. -->
          <p v-if="!m.pending && !m.setup && m.text" class="ha-text">{{ hereText(m.text) }}</p>
          <!-- The card ends the reply (generating during the run). A wrapper
               takes the margin: the result has two roots (its viewer). -->
          <div v-if="m.result" class="mt-2"><HomeAgentResult :result="m.result" compact /></div>
          <HomeAgentPaidCard v-if="m.setup === 'paid'" :m="m" compact class="mt-1.5" />
          <!-- What this chat spent of your credits, under the latest reply. -->
          <p v-if="spentLine && m.id === latestAgent && !m.pending" class="ha-text ha-spent">
            {{ spentLine }}
          </p>
        </template>
      </div>
    </div>

    <!-- Prod's composer: the workflow it works on, the box, its tools. -->
    <template v-if="prod">
      <div class="px-3 pb-1.5">
        <span
          class="inline-flex h-6 items-center gap-1.5 rounded-control bg-secondary-background px-2 text-sm text-muted-foreground"
          ><i class="size-1.5 rounded-full bg-base-foreground" aria-label="Unsaved" />Unsaved
          Workflow</span
        >
      </div>
      <form
        class="relative mx-3 flex flex-col gap-2 rounded-card border border-border-default bg-secondary-background p-2.5"
        :class="overBox && 'border-border-focus'"
        @dragover="dragOver"
        @dragleave="dragLeave"
        @drop="drop"
        @submit.prevent="send()"
      >
        <p v-if="note" class="text-sm text-subtle-foreground" role="status">{{ note }}</p>
        <HomeAgentMention
          ref="mention"
          v-model:text="draft"
          v-model:refs="refs"
          :field="() => field"
          panel
        />
        <div v-if="refs.length" class="flex flex-wrap gap-1.5">
          <HomeAgentRefChip
            v-for="r in refs"
            :key="r.key"
            :r
            removable
            @remove="refs = refs.filter((x) => x.key !== r.key)"
          />
        </div>
        <textarea
          ref="field"
          v-model="draft"
          rows="2"
          placeholder="Describe what you want to create"
          class="w-full resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
          @input="mention?.onInput()"
          @click="mention?.onInput()"
          @keydown="onKey"
        />
        <div class="flex items-center gap-1">
          <HomeAgentAttach v-model:refs="refs" @note="sayNote" />
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label="Reference"
            title="Reference (@)"
            @click="mention?.openAt()"
            ><AtSign :size="14"
          /></Button>
          <span class="ml-auto flex items-center gap-2">
            <HomeAgentUsage />
            <Button variant="ghost" size="sm" class="gap-1" title="Mode"
              >Ask<ChevronDown :size="12"
            /></Button>
            <Button
              type="submit"
              variant="primary"
              size="icon-sm"
              class="rounded-full"
              aria-label="Send"
              :disabled="(!draft.trim() && !refs.length) || homeAgent.busy"
              ><ArrowUp :size="14"
            /></Button>
          </span>
        </div>
      </form>
      <Button variant="link" size="sm" class="mx-auto my-2" @click="toast('Share feedback')"
        >Share feedback</Button
      >
    </template>
    <template v-else>
      <div v-if="refs.length" class="flex flex-wrap gap-1.5 px-3 pb-1.5">
        <HomeAgentRefChip
          v-for="r in refs"
          :key="r.key"
          :r
          removable
          @remove="refs = refs.filter((x) => x.key !== r.key)"
        />
      </div>
      <p v-if="note" class="px-3 pb-1.5 text-sm text-subtle-foreground" role="status">{{ note }}</p>
      <form
        class="ag-compose relative"
        :class="overBox && 'ring-1 ring-border-focus'"
        @dragover="dragOver"
        @dragleave="dragLeave"
        @drop="drop"
        @submit.prevent="send()"
      >
        <HomeAgentMention
          ref="mention"
          v-model:text="draft"
          v-model:refs="refs"
          :field="() => field"
          panel
        />
        <input
          ref="field"
          v-model="draft"
          type="text"
          placeholder="Ask for a change (@ to reference)"
          @input="mention?.onInput()"
          @click="mention?.onInput()"
          @keydown="onKey"
        />
        <button
          type="submit"
          class="ag-send"
          aria-label="Send"
          :disabled="(!draft.trim() && !refs.length) || homeAgent.busy"
        >
          <ArrowUp :size="14" />
        </button>
      </form>
      <!-- Free / Using credits at the row's right end (Alex 11-11). -->
      <p class="ha-where">
        <span>Runs on {{ (chatBuild ?? activeInstance).name }}</span>
        <HomeAgentUsage />
      </p>
    </template>
    <HomeAddCreditsDialog />
  </aside>
</template>

<style scoped>
/* Taller than an empty Agent panel: it holds a whole chat. */
.ha-panel {
  width: 360px;
  max-height: calc(100% - var(--mg-top, 56px) - 120px);
  min-height: 360px;
  /* Over the nodes and near solid: it holds a whole chat, so the canvas
     must not show through the text. */
  z-index: 20;
  /* Alex 11-11: the Run toolbar's surface (--mg-float and its blur, no
     border or shadow), in both layouts: they differ in layout only. */
  border: 0;
  background: var(--mg-float);
  backdrop-filter: blur(24px) saturate(1.2);
  box-shadow: none;
}
/* Prod layout: docked right, full height, floating 8px in (prod's shell
   p-2), its default width. */
.ha-panel.is-prod {
  /* Alex 11-11: its edges line up with the canvas toolbars (the Run block
     and the corner tools: top --mg-top + 16px, right and bottom 16px), on
     the Run toolbar's surface (--mg-float and its blur, no border or
     shadow). */
  top: calc(var(--mg-top, 56px) + 16px);
  right: 16px;
  bottom: 16px;
  border: 0;
  border-radius: var(--mar-tab-radius);
  background: var(--mg-float);
  backdrop-filter: blur(24px) saturate(1.2);
  box-shadow: none;
  left: auto;
  width: 420px;
  max-height: none;
  min-height: 0;
}
/* Docked: the canvas's right-side controls (Run, the corner tools) move
   clear of the panel. */
:global(.mg .mg-runblock),
:global(.mg .mg-corner) {
  transition: right 200ms ease;
}
:global(.mg[style*='--ha-dock'] .mg-canvas) {
  /* The canvas narrows to the space left of the panel, as prod's. */
  right: var(--ha-dock);
}
:global(.mg[style*='--ha-dock'] .mg-runblock),
:global(.mg[style*='--ha-dock'] .mg-corner) {
  right: calc(var(--ha-dock) + 16px);
}
.ha-starting {
  position: absolute;
  inset: 0;
  z-index: 15;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: color-mix(in oklch, var(--color-content-background) 88%, transparent);
  backdrop-filter: blur(6px);
  color: var(--mg-muted);
  font-size: 12.5px;
}
.ha-starting b {
  color: var(--mg-text);
  font-size: 14px;
  font-weight: 500;
}
.ha-text:empty {
  display: none;
}
.ha-text {
  margin-top: 6px !important;
}
.ha-spent {
  color: var(--mg-dim);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}
.ha-where {
  display: flex;
  justify-content: space-between;
  margin: -2px 12px 10px;
  color: var(--mg-dim);
  font-size: 11.5px;
}
</style>
