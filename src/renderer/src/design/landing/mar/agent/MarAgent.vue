<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowUp, Check, Play, Plus } from 'lucide-vue-next'
import { AgentChat } from '../icons/agentChat'
import { ComfyWorkflow } from '../icons/comfyIcons'
import Button from '../../ui/Button.vue'
import StarterCards from '../../parts/StarterCards.vue'
import MediaChip from '../MediaChip.vue'
import {
  agent,
  resetAgent,
  runTask,
  send as agentSend,
  suggestions as agentSuggestions
} from '../../agent'
import {
  chooseLayout,
  finishLook,
  flow,
  LAYOUTS,
  next,
  publish,
  resetFlow,
  send as flowSend,
  suggestions as flowSuggestions
} from '../../appFlow'
import { activeInstance, hostActions } from '../../useProto'
import { thumb } from '../../mock'
import { can } from '../../milestones'

/**
 * Mar's Agent (Mar draft): one chat column over the page, translucent
 * surfaces, the agent's work shown as it happens. It drives the same
 * scripted flows as Pablo's Agent: a prompt makes a workflow and then an
 * app (appFlow.ts); a starter card generates images (agent.ts).
 */

// Which scripted thread is on screen: the app flow once it has started,
// else the generation thread from a starter card.
const useFlow = computed(() => flow.messages.length > 0 || !agent.messages.length)
const messages = computed(() => (useFlow.value ? flow.messages : agent.messages))
const busy = computed(() => (useFlow.value ? flow.busy : agent.busy))
const chips = computed(() => (useFlow.value ? flowSuggestions() : agentSuggestions()))
const empty = computed(() => !messages.value.length)
const lastAgent = computed(() => [...messages.value].reverse().find((m) => m.role === 'agent'))

// Milestone 12 (DES-1328): Make an app from the Home chat loads its own
// workflow; the card shows that one. Every other milestone as she drew it.
const loaded = computed(() => (can.value.homeAgent ? flow.draft?.source : undefined))
const workflowPicture = computed(() => thumb(loaded.value?.thumbId ?? 'image_flux2'))
const workflowMeta = computed(() =>
  loaded.value
    ? `${loaded.value.nodes} nodes · ${loaded.value.model} · tested`
    : '9 nodes · Flux 2 dev · tested'
)

const text = ref('')
const scroller = ref<HTMLElement>()

function send(value = text.value): void {
  const t = value.trim()
  if (!t || busy.value) return
  if (useFlow.value) flowSend(t)
  else agentSend(t)
  text.value = ''
}

function newChat(): void {
  resetFlow()
  resetAgent()
  text.value = ''
}

// Keep the newest message in view while the agent works.
watch(
  () => messages.value.map((m) => `${m.id}:${m.shown ?? 0}:${m.pending ?? false}`).join(),
  () => nextTick(() => scroller.value?.scrollTo({ top: 1e6, behavior: 'smooth' }))
)

// **bold** in the agent's text, nothing else.
function parts(t: string): { text: string; bold: boolean }[] {
  return t.split(/\*\*(.+?)\*\*/g).map((s, i) => ({ text: s, bold: i % 2 === 1 }))
}

const ARTIFACT_LABEL: Record<string, string> = {
  layout: 'Layout',
  inputs: 'Inputs',
  look: 'Look',
  preview: 'Preview',
  publish: 'Publish',
  live: 'Live',
  app: 'App',
  deploy: 'Deploy'
}
</script>

<template>
  <div class="mar-agent relative flex h-full flex-col">
    <header class="flex h-14 shrink-0 items-center gap-2 px-6">
      <AgentChat :size="16" class="text-muted-foreground" />
      <h1 class="text-sm font-semibold">Agent</h1>
      <!-- Milestone 12: New chat lives in the sidebar only (Alex 11-11). -->
      <Button
        v-if="!empty && !can.homeAgent"
        variant="ghost"
        size="sm"
        class="ml-auto"
        @click="newChat"
      >
        <Plus :size="14" />New chat
      </Button>
    </header>

    <!-- Start: what to make, one sentence or one example. -->
    <div v-if="empty" class="flex flex-1 flex-col items-center justify-center px-6 pb-24">
      <h2 class="mb-6 text-center text-4xl font-semibold tracking-[-0.02em]">
        What do you want to make?
      </h2>
      <form class="mar-composer w-full max-w-180" @submit.prevent="send()">
        <textarea
          v-model="text"
          rows="2"
          placeholder="Describe a workflow, an app, or the images you need"
          class="w-full resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
          @keydown.enter.exact.prevent="send()"
        />
        <div class="flex items-center justify-between">
          <span class="text-xs leading-5 text-subtle-foreground"
            >Runs on
            <b class="font-medium text-muted-foreground">{{ activeInstance.name }}</b></span
          >
          <button type="submit" class="mar-send" :disabled="!text.trim()" aria-label="Send">
            <ArrowUp :size="15" />
          </button>
        </div>
      </form>
      <p class="mt-10 mb-2 text-xs leading-5 text-subtle-foreground">Or start from an example</p>
      <StarterCards
        size="sm"
        :on-select="(s) => runTask(s.label, 'output', s.thumbId)"
        class="max-w-180"
      />
    </div>

    <!-- The conversation. -->
    <template v-else>
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto px-6">
        <div class="mx-auto flex w-full max-w-180 flex-col gap-6 pt-2 pb-40">
          <template v-for="m in messages" :key="m.id">
            <div v-if="m.role === 'user'" class="mar-bubble self-end">{{ m.text }}</div>

            <div v-else class="flex gap-3">
              <span class="mar-avatar"><AgentChat :size="14" /></span>
              <div class="flex min-w-0 flex-1 flex-col gap-3 pt-1">
                <!-- What the agent did, step by step. -->
                <ol v-if="m.steps?.length" class="mar-steps">
                  <li
                    v-for="(s, i) in m.steps"
                    v-show="i <= (m.shown ?? 0)"
                    :key="s"
                    :class="i < (m.shown ?? 0) || !m.pending ? 'is-done' : 'is-active'"
                  >
                    <Check v-if="i < (m.shown ?? 0) || !m.pending" :size="12" />
                    <span v-else class="mar-dot" />
                    {{ s }}
                  </li>
                </ol>

                <p v-if="!m.pending" class="text-sm leading-relaxed">
                  <template v-for="(p, i) in parts(m.text)" :key="i">
                    <b v-if="p.bold" class="font-semibold">{{ p.text }}</b><template v-else>{{
                      p.text
                    }}</template>
                  </template>
                </p>

                <!-- Generated images. -->
                <div
                  v-if="!m.pending && 'outputs' in m && m.outputs?.length"
                  class="grid grid-cols-2 gap-2"
                >
                  <button
                    v-for="o in m.outputs"
                    :key="o"
                    type="button"
                    class="mar-shot group"
                    @click="send('Make 4 more like this one')"
                  >
                    <img :src="thumb(o)" alt="" />
                  </button>
                </div>

                <!-- The workflow it built. -->
                <div v-if="!m.pending && m.artifact === 'workflow'" class="mar-card">
                  <div class="mar-card-media">
                    <img :src="workflowPicture" alt="" />
                    <MediaChip :icon="ComfyWorkflow" class="absolute top-2.5 left-2.5"
                      >Workflow</MediaChip
                    >
                  </div>
                  <div class="flex items-center gap-3 p-3">
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium">{{
                        flow.draft?.source.name ?? agent.workflow?.name ?? 'product-lifestyle'
                      }}</span>
                      <span class="block text-xs leading-5 text-subtle-foreground">{{
                        workflowMeta
                      }}</span>
                    </span>
                    <Button
                      variant="secondary"
                      size="sm"
                      @click="hostActions.launch(activeInstance)"
                    >
                      <Play :size="13" />Open in ComfyUI
                    </Button>
                    <Button
                      v-if="m === lastAgent && useFlow"
                      variant="primary"
                      size="sm"
                      @click="send('Make it an app')"
                      >Make an app</Button
                    >
                  </div>
                </div>

                <!-- The app taking shape. -->
                <div
                  v-else-if="!m.pending && m.artifact && m === lastAgent && flow.draft"
                  class="mar-card"
                >
                  <div class="flex items-center gap-3 p-3">
                    <img
                      :src="thumb(flow.draft.thumbId)"
                      alt=""
                      class="size-12 rounded-control object-cover"
                    />
                    <span class="min-w-0 flex-1">
                      <span class="block truncate text-sm font-medium">{{ flow.draft.name }}</span>
                      <span class="block truncate text-xs leading-5 text-subtle-foreground">{{
                        flow.draft.blurb
                      }}</span>
                    </span>
                    <MediaChip>{{ ARTIFACT_LABEL[m.artifact] ?? m.artifact }}</MediaChip>
                  </div>
                  <div class="flex flex-wrap gap-1.5 px-3 pb-3">
                    <span
                      v-for="f in flow.draft.fields.filter((x) => x.on)"
                      :key="f.id"
                      class="mar-field"
                      >{{ f.label }}</span
                    >
                  </div>
                  <!-- The next step, right here (Pablo's has it on the app). -->
                  <div v-if="m === lastAgent && !busy" class="flex flex-wrap gap-2 px-3 pb-3">
                    <template v-if="flow.stage === 'layout'">
                      <Button
                        v-for="l in LAYOUTS"
                        :key="l.id"
                        variant="secondary"
                        size="sm"
                        @click="chooseLayout(l.id)"
                        >{{ l.label }}</Button
                      >
                    </template>
                    <Button
                      v-else-if="flow.stage === 'look'"
                      variant="secondary"
                      size="sm"
                      @click="finishLook(true)"
                      >Keep the default look</Button
                    >
                    <Button
                      v-else-if="flow.stage === 'publish'"
                      variant="primary"
                      size="sm"
                      @click="publish()"
                      >Publish</Button
                    >
                    <Button
                      v-else-if="flow.stage === 'inputs' || flow.stage === 'preview'"
                      variant="primary"
                      size="sm"
                      @click="next()"
                      >Continue</Button
                    >
                  </div>
                </div>
              </div>
            </div>
          </template>

          <!-- What to say next. -->
          <div v-if="!busy && chips.length" class="flex flex-wrap gap-2 pl-10">
            <button v-for="c in chips" :key="c" type="button" class="mar-chip" @click="send(c)">
              {{ c }}
            </button>
          </div>
        </div>
      </div>

      <div class="mar-dock">
        <form class="mar-composer mx-auto w-full max-w-180" @submit.prevent="send()">
          <textarea
            v-model="text"
            rows="1"
            :placeholder="busy ? 'The agent is working…' : 'Reply to the agent'"
            class="w-full resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
            @keydown.enter.exact.prevent="send()"
          />
          <div class="flex items-center justify-between">
            <span class="text-xs leading-5 text-subtle-foreground"
              >Runs on
              <b class="font-medium text-muted-foreground">{{ activeInstance.name }}</b></span
            >
            <button
              type="submit"
              class="mar-send"
              :disabled="!text.trim() || busy"
              aria-label="Send"
            >
              <ArrowUp :size="15" />
            </button>
          </div>
        </form>
      </div>
    </template>
  </div>
</template>

<style scoped src="./agentThread.css"></style>
