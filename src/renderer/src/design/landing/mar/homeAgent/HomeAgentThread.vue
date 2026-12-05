<script setup lang="ts">
import { computed, nextTick, ref, watch, watchEffect } from 'vue'
import { ArrowUp, ArrowUpRight, Check, ChevronDown, Cloud, Laptop, LogIn } from 'lucide-vue-next'
import { AgentChat } from '../icons/agentChat'
import Button from '../../ui/Button.vue'
import MarRunOn from '../runOn/MarRunOn.vue'
import CreateComposer from '../create/looks/CreateComposer.vue'
import HomeChatHeader from './HomeChatHeader.vue'
import { chatMenuLines, renameOpenChat as renameOpen } from './recentChats'
import HomeStartLine from './HomeStartLine.vue'
import {
  askFromHome,
  homeStart,
  startInBackground,
  startsSubagents,
  whenBuildReady
} from './homeAsk'
import { m4HomeBox } from './palette'
import LocationIcon from '../../ui/LocationIcon.vue'
import HomeAgentGraph from './HomeAgentGraph.vue'
import HomeAgentWorkflowList from './HomeAgentWorkflowList.vue'
import HomeAgentAppSteps from './HomeAgentAppSteps.vue'
import { AppWindow, AtSign } from 'lucide-vue-next'
import HomeAgentMention from './HomeAgentMention.vue'
import HomeAgentRefChip from './HomeAgentRefChip.vue'
import HomeAgentAttach from './HomeAgentAttach.vue'
import { dropKind, readDrop, withRefs } from './attach'
import type { AgentRef } from './homeAgent'
import { flow, send as flowSend } from '../../appFlow'
import { ComfyWorkflow } from '../icons/comfyIcons'
import HomeAgentResult from './HomeAgentResult.vue'
import HomeAgentPaidCard from './HomeAgentPaidCard.vue'
import HomeAddCreditsDialog from './HomeAddCreditsDialog.vue'
import HomeAgentUsage from './HomeAgentUsage.vue'
import { activeInstance, toast } from '../../useProto'
import {
  buildProgress,
  continueInComfy,
  chatBuild,
  spentLine,
  homeAgent,
  comfyArrow,
  promoting,
  sidePanel,
  pickCloud,
  replyHomeAgent,
  setUpLocal,
  signInHomeAgent,
  startHomeAgent,
  needsPick,
  pickedBuild,
  appBuilding
} from './homeAgent'

/**
 * Milestone 12 · the Home chat, full screen (Mar's Agent look, from
 * MarAgent.vue and agentThread.css). Steps in plain words, one result card
 * with one next step (Open in ComfyUI; Make an app is off for v1), one
 * setup card when something's missing. The reply box says where it runs,
 * and you can always type in it.
 */
const text = ref('')
const scroller = ref<HTMLElement>()
// Steps fold into one line once done; open it to see them again.
const unfolded = ref<number[]>([])
const fold = (id: number): void => {
  unfolded.value = unfolded.value.includes(id)
    ? unfolded.value.filter((x) => x !== id)
    : [...unfolded.value, id]
}

// No build yet: the picker asks (Alex 11-11: no line under the box).
const unpicked = computed(() => (needsPick.value ? 'Choose where' : undefined))
const pickerInComposer = computed(() => !m4HomeBox.value)
const chatLines = computed(() => chatMenuLines())
const startBox = ref<HTMLTextAreaElement | null>(null)
// A new chat opens ready to type.
watch(startBox, (el) => el?.focus())
// @ references (Alex 11-12): chips in the composer, sent with the text.
const refs = ref<AgentRef[]>([])
const field = ref<HTMLTextAreaElement | null>(null)
const mention = ref<InstanceType<typeof HomeAgentMention>>()
function onKey(e: KeyboardEvent, go: () => void): void {
  if (mention.value?.onKey(e)) return e.preventDefault()
  if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
    e.preventDefault()
    go()
  }
}
// Attachments (Alex 11-12, "Yes, all three"): files dropped anywhere on
// the chat (an overlay says so), pictures dragged from the thread or the
// asset picker onto the composer (it lights up), the + menu.
const dropping = ref(false)
const overBox = ref(false)
const note = ref('')
let noteTimer: ReturnType<typeof setTimeout> | undefined
function say(t: string): void {
  note.value = t
  clearTimeout(noteTimer)
  noteTimer = setTimeout(() => (note.value = ''), 5000)
}
function drop(e: DragEvent): void {
  dropping.value = false
  overBox.value = false
  if (!dropKind(e)) return
  e.preventDefault()
  const { refs: add, note: n } = readDrop(e)
  refs.value = withRefs(refs.value, add)
  if (n) say(n)
}
function dragOver(e: DragEvent, box = false): void {
  const k = dropKind(e)
  if (!k) return
  e.preventDefault()
  if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
  if (box) overBox.value = true
  // Files from the computer: the whole chat takes them.
  else if (k === 'files') dropping.value = true
}
function dragLeave(e: DragEvent, box = false): void {
  const to = e.relatedTarget as Node | null
  if (to && (e.currentTarget as HTMLElement).contains(to)) return
  if (box) overBox.value = false
  else dropping.value = false
}
/** M1 (Alex 12-04: "Send to ComfyUI"): the agent lives in ComfyUI, so a
 *  new chat here opens there as Home's ask does, and a follow-up continues
 *  the chat in ComfyUI's Agent panel. */
function start(): void {
  if (!text.value.trim()) return
  const prompt = text.value
  const picked = refs.value
  text.value = ''
  refs.value = []
  if (homeAgent.m4Handoff) return askFromHome(prompt)
  whenBuildReady(prompt, () => startsSubagents(prompt) || startHomeAgent(prompt, false, picked), {
    keepStart: true
  })
}

/** The chat's build: a follow-up or Continue waits for it to be up. */
const thisBuild = computed(() => chatBuild.value ?? activeInstance.value)
function continueWhenReady(): void {
  whenBuildReady('Continue in ComfyUI', continueInComfy, {
    build: thisBuild.value,
    kind: 'action',
    keepStart: true
  })
}
watchEffect(() => {
  if (!homeAgent.messages.length) startInBackground(activeInstance.value)
})

// While the app is being built, the composer talks to Mar's builder.
const busy = computed(() => homeAgent.busy || flow.busy)
function send(): void {
  if ((!text.value.trim() && !refs.value.length) || busy.value) return
  const said = text.value
  const picked = refs.value
  text.value = ''
  refs.value = []
  if (appBuilding.value) return flowSend(said)
  whenBuildReady(
    said,
    () => {
      if (homeAgent.m4Handoff) continueInComfy()
      replyHomeAgent(said, picked)
    },
    {
      build: thisBuild.value,
      keepStart: true
    }
  )
}

watch(
  () =>
    [...homeAgent.messages, ...flow.messages]
      .map((m) => `${m.id}:${m.shown ?? 0}:${m.pending ?? false}`)
      .join(),
  () => nextTick(() => scroller.value?.scrollTo({ top: 1e6, behavior: 'smooth' })),
  // Back from ComfyUI: open on the latest message.
  { immediate: true }
)

const where = computed(() => activeInstance.value.name)
// B2: Continue in ComfyUI in the header once there's a workflow; the
// latest result carries Open workflow in ComfyUI (not every message).
const latestAgent = computed(
  () => [...homeAgent.messages].reverse().find((m) => m.role === 'agent')?.id
)
const showContinue = computed(() => promoting.value && buildProgress.value.wired)
// The switcher's button: once the chat has a wired workflow, in a route
// with somewhere to show it (B, D: the side panel; B2: its list).
const showWorkflows = computed(
  () =>
    !!homeAgent.workflows.length &&
    buildProgress.value.wired &&
    (sidePanel.value || promoting.value)
)
const apps = computed(() => (homeAgent.app ? 1 : 0))
const latestResult = computed(
  () => [...homeAgent.messages].reverse().find((m) => m.result)?.id ?? -1
)
// Routes B and D lay the chat beside the graph (once there's a chat to
// build); in B it stays closed until Show workflow.
// B2 has no side panel, except for the app (driver 11-12).
const split = computed(
  () =>
    (sidePanel.value || (promoting.value && !!homeAgent.app && homeAgent.showApp)) &&
    !homeAgent.messages.some((m) => m.setup && !m.setupDone)
)
// Under the title: where it runs, or what it's waiting for.
const status = computed(() => {
  const open = homeAgent.messages.find((m) => m.setup && !m.setupDone)
  if (open?.setup === 'signin') return 'Waiting for sign-in'
  if (open?.setup === 'pick') return 'Pick where to run'
  if (open?.setup === 'paid') return 'Waiting for your OK'
  // Alex 11-11: where it runs is said once, in the composer.
  return ''
})
// The chat's build, locked when it started: plain text, not a picker.
const locked = computed(() => !!homeAgent.messages.length && !!chatBuild.value)

function parts(t: string): { text: string; bold: boolean }[] {
  return t.split(/\*\*(.+?)\*\*/g).map((s, i) => ({ text: s, bold: i % 2 === 1 }))
}
</script>

<template>
  <div
    class="mar-agent relative flex h-full flex-col"
    :class="[split && 'is-split', split && !homeAgent.graphOpen && 'is-graph-closed']"
    @dragover="dragOver($event)"
    @dragleave="dragLeave($event)"
    @drop="drop"
  >
    <!-- Files from the computer: "Drop to add", over the thread. -->
    <div v-if="dropping" class="ha-drop" aria-hidden="true">
      <span>Drop to add</span>
      <small>Images and videos</small>
    </div>
    <!-- With the side panel open, the header ends at its left edge (54%),
         so its right end (Workflows · N) stays in view. -->
    <HomeChatHeader
      :class="split && homeAgent.graphOpen && 'ha-head-split'"
      :title="homeAgent.title"
      :build="chatBuild ?? activeInstance"
      :locked="locked"
      :unpicked
      :lines="chatLines"
      @picked="pickedBuild()"
      @rename="renameOpen"
    >
      <span v-if="status" class="text-sm text-subtle-foreground">{{ status }}</span>
      <!-- Alex 11-11, in-chat switcher: this chat's workflows, once one is
           wired. B and D: the side panel (pressed while open); B2 (no side
           panel): a list that continues in ComfyUI. -->
      <span v-if="showWorkflows && !promoting">
        <Button
          variant="ghost"
          size="sm"
          class="gap-1.5"
          :aria-pressed="homeAgent.graphOpen"
          :aria-label="`Workflows · ${homeAgent.workflows.length}${apps ? ` · Apps · ${apps}` : ''}`"
          :class="homeAgent.graphOpen && 'bg-secondary-background text-base-foreground'"
          @click="homeAgent.graphOpen = !homeAgent.graphOpen"
          ><ComfyWorkflow :size="14" /><template v-if="apps"
            >{{ homeAgent.workflows.length }}<span class="text-subtle-foreground">·</span
            ><AppWindow :size="14" />{{ apps }}</template
          ><template v-else>Workflows · {{ homeAgent.workflows.length }}</template></Button
        >
      </span>
      <!-- B2: the way to ComfyUI, where Mar had New chat; its build's state. -->
      <span v-if="showContinue" class="flex items-center gap-2.5">
        <HomeAgentWorkflowList v-if="showWorkflows" mode="header" />
        <Button variant="secondary" size="sm" @click="continueWhenReady()">
          Continue in ComfyUI<component :is="comfyArrow" :size="13" />
        </Button>
      </span>
    </HomeChatHeader>

    <!-- New chat (sidebar): Mar's agent start, in her words, with this
         chat's composer; sending starts the chat here. -->
    <div
      v-if="!homeAgent.messages.length"
      class="flex flex-1 flex-col items-center justify-center px-6 pb-24"
    >
      <h2 class="mb-6 text-center text-display font-semibold tracking-[-0.02em]">
        What do you want to make?
      </h2>
      <!-- max-w-180's width, without the split's margin rule (it would
           push this centred box off the heading). -->
      <div v-if="m4HomeBox" class="v15-ask" data-testid="agent-m4-box">
        <CreateComposer
          v-model="text"
          class="v15-composer"
          mode="agent"
          placeholder="Describe what you want to make…"
          hero
          send
          external
          @ask="start()"
        >
          <template #end>
            <HomeAgentUsage />
            <MarRunOn v-if="pickerInComposer" :unpicked @picked="pickedBuild()" />
          </template>
        </CreateComposer>
      </div>
      <form
        v-else
        class="mar-composer relative w-full max-w-[45rem]"
        :class="overBox && 'ha-drop-box'"
        @dragover.stop="dragOver($event, true)"
        @dragleave="dragLeave($event, true)"
        @drop.stop="drop"
        @submit.prevent="start()"
      >
        <HomeAgentMention
          ref="mention"
          v-model:text="text"
          v-model:refs="refs"
          :field="() => startBox"
        />
        <p v-if="note" class="text-sm text-subtle-foreground" role="status">{{ note }}</p>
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
          ref="startBox"
          v-model="text"
          rows="2"
          placeholder="Describe an image, or a workflow to build…"
          class="w-full resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
          @input="mention?.onInput()"
          @click="mention?.onInput()"
          @keydown="onKey($event, start)"
        />
        <div class="flex items-center justify-between">
          <span class="flex items-center gap-1.5 text-sm text-subtle-foreground"
            ><HomeAgentAttach v-model:refs="refs" @note="say" /><Button
              variant="ghost"
              size="icon-sm"
              aria-label="Reference"
              title="Reference (@)"
              @click="mention?.openAt()"
              ><AtSign :size="14" /></Button
            >Runs on <MarRunOn :unpicked @picked="pickedBuild()"
          /></span>
          <!-- Free / Using credits, at the right end before send (Alex 11-11). -->
          <span class="flex items-center gap-3">
            <HomeAgentUsage />
            <button type="submit" class="mar-send" :disabled="!text.trim()" aria-label="Send">
              <ArrowUp :size="15" />
            </button>
          </span>
        </div>
      </form>
      <HomeStartLine v-if="homeStart.build" class="mt-3 w-full max-w-[40rem] px-1" />
    </div>

    <template v-else>
      <div ref="scroller" class="min-h-0 flex-1 overflow-y-auto px-6">
        <div class="mx-auto flex w-full max-w-180 flex-col gap-6 pt-2 pb-40">
          <template v-for="m in homeAgent.messages" :key="m.id">
            <!-- Make an app (Alex 11-12, "Yes, merge them"): Mar's builder's
                 turns, here in this chat. -->
            <HomeAgentAppSteps v-if="m.app" />
            <div v-else-if="m.role === 'user'" class="mar-bubble self-end">
              <span v-if="m.refs?.length" class="flex flex-wrap gap-1.5" :class="m.text && 'mb-1.5'"
                ><HomeAgentRefChip v-for="r in m.refs" :key="r.key" :r
              /></span>
              {{ m.text }}
            </div>

            <div v-else class="flex gap-3">
              <span class="mar-avatar"><AgentChat :size="14" /></span>
              <div class="flex min-w-0 flex-1 flex-col gap-3 pt-1">
                <p v-if="m.intro" class="text-sm leading-relaxed">{{ m.intro }}</p>

                <!-- What the agent did, step by step; one line once done. -->
                <template v-if="m.steps?.length">
                  <button
                    v-if="!m.pending && !unfolded.includes(m.id)"
                    type="button"
                    class="flex items-center gap-2 self-start text-sm text-subtle-foreground hover:text-base-foreground"
                    @click="fold(m.id)"
                  >
                    <Check :size="12" class="text-status-running" />{{ m.steps.length }}
                    {{ m.steps.length === 1 ? 'step' : 'steps' }} ·
                    {{
                      m.steps.find((s) => /run on|ran on|tested on/i.test(s)) ??
                      (m.steps.length === 1 ? m.steps[0] : 'done')
                    }}
                    <ChevronDown :size="12" />
                  </button>
                  <ol v-else class="mar-steps" @click="!m.pending && fold(m.id)">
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
                </template>

                <!-- The result is the asset itself (Alex 11-10): no workflow
                     card and no Open in ComfyUI here. The viewer's Open
                     workflow (or, in D, the graph's button) leads in. -->

                <p v-if="!m.pending && m.text" class="text-sm leading-relaxed">
                  <template v-for="(p, i) in parts(m.text)" :key="i">
                    <b v-if="p.bold" class="font-semibold">{{ p.text }}</b
                    ><template v-else>{{ p.text }}</template>
                  </template>
                </p>

                <!-- The card ends the reply; it appears, generating, during the
                     run (MarItem's chip), and the picture fills in. -->
                <HomeAgentResult
                  v-if="m.result"
                  :result="m.result"
                  :promote="promoting && m.id === latestResult"
                  :show-workflow="homeAgent.route === 'result' && m.id === latestResult"
                  :tweak="!m.nudge"
                />
                <!-- B2, once a chat: a one-setting change is yours to make. -->
                <p
                  v-if="m.nudge && !m.pending"
                  class="flex flex-wrap items-center gap-2 text-sm text-muted-foreground"
                >
                  You can also change this directly in ComfyUI.
                  <Button variant="secondary" size="sm" @click="continueWhenReady()">
                    Continue in ComfyUI<component :is="comfyArrow" :size="13" />
                  </Button>
                </p>

                <!-- Free agent turns used up: once, before the first paid
                     turn, the agent asks (Alex 11-11). -->
                <HomeAgentPaidCard v-if="m.setup === 'paid'" :m="m" />

                <!-- Alex 11-11 ("Yes, brief it"): what this chat spent of your
                     credits, under the latest reply only. -->
                <p
                  v-if="spentLine && m.id === latestAgent && !m.pending"
                  class="text-sm text-subtle-foreground tabular-nums"
                >
                  {{ spentLine }}
                </p>
                <!-- One setup card: what's missing, and the one way past it. -->
                <div v-else-if="m.setup" class="mar-card">
                  <div class="flex items-start gap-3 p-3">
                    <span class="mar-avatar"
                      ><component
                        :is="m.setupDone ? Check : m.setup === 'signin' ? LogIn : Laptop"
                        :size="14"
                    /></span>
                    <span class="min-w-0 flex-1">
                      <span class="block text-sm font-medium">{{
                        m.setup === 'signin'
                          ? m.setupDone
                            ? 'Signed in'
                            : 'Sign in to run this'
                          : m.setupDone
                            ? 'Runs on Comfy Cloud'
                            : 'Pick where to run it'
                      }}</span>
                      <span class="block text-sm text-subtle-foreground">{{
                        m.setup === 'signin'
                          ? m.setupDone
                            ? 'Back in. The agent picked up your prompt.'
                            : 'Your prompt is saved. Sign in and the agent starts right away.'
                          : m.setupDone
                            ? 'This chat stays on it. Another build is a new chat.'
                            : "ComfyUI isn't on this computer yet. Cloud works now; this computer takes a few minutes to set up."
                      }}</span>
                      <span v-if="!m.setupDone" class="mt-3 flex flex-wrap gap-2">
                        <template v-if="m.setup === 'signin'">
                          <Button variant="primary" size="sm" @click="signInHomeAgent()"
                            ><LogIn :size="13" />Sign in</Button
                          >
                          <Button variant="ghost" size="sm" @click="toast('Create account')"
                            >Create account</Button
                          >
                        </template>
                        <template v-else>
                          <Button variant="primary" size="sm" @click="pickCloud()"
                            ><Cloud :size="13" />Run on Comfy Cloud</Button
                          >
                          <Button variant="secondary" size="sm" @click="setUpLocal()"
                            ><Laptop :size="13" />Set up this computer</Button
                          >
                        </template>
                      </span>
                      <span
                        v-if="m.setup === 'pick' && !m.setupDone"
                        class="mt-2 block text-sm text-subtle-foreground"
                        >Comfy Cloud · about 6 credits per image · ready now</span
                      >
                    </span>
                  </div>
                </div>
              </div>
            </div>
          </template>
        </div>
      </div>

      <div class="mar-dock">
        <HomeStartLine v-if="homeStart.build" class="mx-auto mb-2 w-full max-w-180 px-1" />
        <form
          class="mar-composer relative mx-auto w-full max-w-180"
          :class="overBox && 'ha-drop-box'"
          @dragover.stop="dragOver($event, true)"
          @dragleave="dragLeave($event, true)"
          @drop.stop="drop"
          @submit.prevent="send()"
        >
          <HomeAgentMention
            ref="mention"
            v-model:text="text"
            v-model:refs="refs"
            :field="() => field"
          />
          <p v-if="note" class="text-sm text-subtle-foreground" role="status">{{ note }}</p>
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
            v-model="text"
            rows="1"
            :placeholder="
              homeAgent.messages.some((m) => m.setup === 'paid' && !m.setupDone)
                ? 'Waiting for your OK…'
                : busy
                  ? 'The agent is working… you can type your next change'
                  : appBuilding
                    ? 'Ask for a change to the app…'
                    : 'Ask for a change…'
            "
            class="w-full resize-none bg-transparent text-sm outline-none placeholder:text-subtle-foreground"
            @input="mention?.onInput()"
            @click="mention?.onInput()"
            @keydown="onKey($event, send)"
          />
          <div class="flex items-center justify-between">
            <!-- Locked to the build it started on (Alex 11-11): said, not
                 picked. Another build is a new chat from Home. -->
            <span
              v-if="locked && chatBuild"
              class="flex items-center gap-1.5 text-sm text-subtle-foreground"
              ><HomeAgentAttach v-model:refs="refs" @note="say" /><Button
                variant="ghost"
                size="icon-sm"
                aria-label="Reference"
                title="Reference (@)"
                @click="mention?.openAt()"
                ><AtSign :size="14" /></Button
              ><template v-if="pickerInComposer"
                >Runs on
                <span class="flex items-center gap-1 text-muted-foreground"
                  ><LocationIcon :kind="chatBuild.kind" :size="14" />{{ chatBuild.name }}</span
                ></template
              ></span
            >
            <span v-else class="flex items-center gap-1.5 text-sm text-subtle-foreground"
              ><HomeAgentAttach v-model:refs="refs" @note="say" /><Button
                variant="ghost"
                size="icon-sm"
                aria-label="Reference"
                title="Reference (@)"
                @click="mention?.openAt()"
                ><AtSign :size="14" /></Button
              ><template v-if="pickerInComposer"
                >Runs on <MarRunOn :unpicked @picked="pickedBuild()" /></template
            ></span>
            <span class="flex items-center gap-3">
              <HomeAgentUsage />
              <button
                type="submit"
                class="mar-send"
                :disabled="(!text.trim() && !refs.length) || busy"
                aria-label="Send"
              >
                <ArrowUp :size="15" />
              </button>
            </span>
          </div>
        </form>
      </div>
      <!-- Route D: the graph grows in beside the chat; its ✕ closes it. -->
      <Transition name="ha-graph">
        <HomeAgentGraph v-if="split && homeAgent.graphOpen" />
      </Transition>
    </template>

    <!-- Route C: Home moves into ComfyUI on its own, deliberately. -->
    <Transition name="ha-move">
      <div v-if="homeAgent.moving === 'fade'" class="ha-move" role="status">
        <ArrowUpRight :size="18" />
        <b>Moving to ComfyUI to run it</b>
        <span>{{ homeAgent.title }} · {{ where }}</span>
      </div>
    </Transition>
    <!-- Add credits (the paid card, Using credits): one dialog. -->
    <HomeAddCreditsDialog />
  </div>
</template>

<style scoped src="../agent/agentThread.css"></style>
<style scoped>
/* Drop to add: a soft fill and a dashed outline over the chat (Mar's tokens). */
.ha-drop {
  position: absolute;
  inset: 8px;
  z-index: 30;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 4px;
  border: 1.5px dashed color-mix(in oklch, var(--color-base-foreground) 30%, transparent);
  border-radius: var(--radius-panel, 16px);
  background: color-mix(in oklch, var(--color-content-background) 80%, transparent);
  backdrop-filter: blur(6px);
  color: var(--color-base-foreground);
  font-size: 15px;
  font-weight: 500;
  pointer-events: none;
}
.ha-drop small {
  color: var(--color-subtle-foreground);
  font-size: var(--text-sm);
  font-weight: 400;
}
/* The composer, as a drop target. */
.ha-drop-box {
  box-shadow:
    0 0 0 1.5px color-mix(in oklch, var(--color-border-focus) 70%, transparent),
    0 18px 48px -20px rgb(0 0 0 / 0.7);
}
.ha-head-split {
  padding-right: calc(46% + 16px);
}
/* Route D: the chat keeps the left side; the graph takes the right.
   The column centres in the left side once it's wider than the column
   (Alex 11-11, wide screens). Closed, the chat widens back to the middle.
   Both as numbers (not auto), so the change is a slide. */
.is-split :deep(.max-w-180) {
  margin-left: max(0px, calc((54% - 48rem) / 2));
  max-width: min(45rem, calc(54% - 3rem));
  transition:
    margin-left 500ms cubic-bezier(0.65, 0, 0.35, 1),
    max-width 500ms cubic-bezier(0.65, 0, 0.35, 1);
}
.is-split.is-graph-closed :deep(.max-w-180) {
  margin-left: calc((100% - min(45rem, 100%)) / 2);
  max-width: 45rem;
}
.ha-graph-enter-active,
.ha-graph-leave-active {
  transition:
    opacity 350ms ease,
    translate 500ms cubic-bezier(0.65, 0, 0.35, 1);
}
.ha-graph-enter-from,
.ha-graph-leave-to {
  opacity: 0;
  translate: 32px 0;
}
@media (prefers-reduced-motion: reduce) {
  .is-split :deep(.max-w-180),
  .ha-graph-enter-active,
  .ha-graph-leave-active {
    transition: none;
  }
}
.ha-move {
  position: absolute;
  inset: 0;
  z-index: 20;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 8px;
  background: var(--color-content-background);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
.ha-move b {
  color: var(--color-base-foreground);
  font-size: 15px;
  font-weight: 500;
}
.ha-move-enter-active {
  transition: opacity 450ms ease;
}
.ha-move-enter-from {
  opacity: 0;
}
</style>
