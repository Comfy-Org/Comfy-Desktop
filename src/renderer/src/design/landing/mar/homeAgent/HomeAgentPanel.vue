<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref, watch, watchEffect } from 'vue'
import { ArrowUp, Bot, Check, House, LoaderCircle, Maximize2, X } from 'lucide-vue-next'
import HomeAgentPaidCard from './HomeAgentPaidCard.vue'
import HomeAgentResult from './HomeAgentResult.vue'
import HomeAgentTurns from './HomeAgentTurns.vue'
import { activeInstance, proto } from '../../useProto'
import { goModeHome } from '../modes/home'
import { buildProgress, homeAgent, homeAgentFullScreen, replyHomeAgent } from './homeAgent'
import './reveal.css'

/**
 * Milestone 12 · ComfyUI's Agent panel, opened on the Home chat ("From
 * Home"): the same conversation, nothing starts over (H3, Path A). Drawn
 * with the graph's own Agent panel (AgentPanel.vue's .ag styles). The
 * header leads back: Home, full screen, or close the panel only.
 */
const emit = defineEmits<{ close: [] }>()
const draft = ref('')
const root = ref<HTMLElement>()
// A step list that ran something, or only built the workflow (C, D).
const ranHere = (steps: string[]): boolean => steps.some((s) => /^(Test run|Ran) on/.test(s))

// The graph this panel sits on shows the workflow as the agent builds it
// (reveal.css): empty while the build starts, nodes, links, then pictures.
watchEffect(() => {
  const g = root.value?.closest<HTMLElement>('.mg')
  if (!g) return
  g.dataset.haNodes = String(buildProgress.value.nodes)
  g.dataset.haWired = String(buildProgress.value.wired)
  g.dataset.haRan = String(buildProgress.value.ran)
})
onBeforeUnmount(() => {
  const g = root.value?.closest<HTMLElement>('.mg')
  if (g) for (const k of ['haNodes', 'haWired', 'haRan']) delete g.dataset[k]
})
const list = ref<HTMLElement>()

function send(): void {
  if (!draft.value.trim() || homeAgent.busy) return
  replyHomeAgent(draft.value)
  draft.value = ''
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
  <aside ref="root" class="ag ha-panel" aria-label="Agent" @pointerdown.stop @wheel.stop>
    <header class="ag-head">
      <Bot :size="15" />
      <span class="ag-title">Agent <span class="ha-from">From Home</span></span>
      <button
        type="button"
        class="ag-close"
        aria-label="Back to Home"
        title="Back to Home"
        @click="goModeHome('create')"
      >
        <House :size="14" />
      </button>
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
    <div ref="list" class="ag-list">
      <div
        v-for="m in homeAgent.messages"
        :key="m.id"
        class="ag-msg"
        :class="`is-${m.role === 'user' ? 'you' : 'agent'}`"
      >
        <template v-if="m.role === 'user'"
          ><p>{{ m.text }}</p></template
        >
        <template v-else>
          <!-- Free agent turns (Alex 11-11): the same signals as full screen. -->
          <p v-if="m.turn === 'last'" class="ha-text ha-turn-note">
            This is your last free agent turn. After this one, agent turns use your credits.
          </p>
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
              <Check :size="11" />{{ m.steps.length }} steps ·
              {{ ranHere(m.steps) ? `tested on ${activeInstance.name}` : 'workflow built' }}
            </li>
          </ul>
          <!-- The result itself, big, in the reply (H1: you see it worked
               without reading the graph), as an asset. -->

          <!-- The first result's "open it in ComfyUI" is moot here: you're in it. -->
          <p v-if="!m.pending && !m.setup && m.text" class="ha-text">{{ m.text }}</p>
          <!-- The card ends the reply (generating during the run). -->
          <HomeAgentResult v-if="m.result" :result="m.result" compact class="mt-2" />
          <HomeAgentPaidCard v-if="m.setup === 'paid'" :m="m" compact class="mt-1.5" />
        </template>
      </div>
    </div>
    <form class="ag-compose" @submit.prevent="send()">
      <input v-model="draft" type="text" placeholder="Ask for a change" />
      <button
        type="submit"
        class="ag-send"
        aria-label="Send"
        :disabled="!draft.trim() || homeAgent.busy"
      >
        <ArrowUp :size="14" />
      </button>
    </form>
    <p class="ha-where">
      Runs on {{ activeInstance.name
      }}<template v-if="proto.signedIn"> · <HomeAgentTurns /></template>
    </p>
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
  background: color-mix(in oklch, var(--color-content-background) 96%, transparent);
}
.ha-from {
  margin-left: 6px;
  padding: 2px 6px;
  border-radius: 999px;
  background: var(--mg-well);
  color: var(--mg-muted);
  font-size: 11px;
  font-weight: 400;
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
.ha-turn-note {
  color: var(--mg-dim);
}
.ha-where :deep(.ha-turns) {
  font-size: inherit;
  color: inherit;
}
.ha-where {
  margin: -2px 12px 10px;
  color: var(--mg-dim);
  font-size: 11.5px;
}
</style>
