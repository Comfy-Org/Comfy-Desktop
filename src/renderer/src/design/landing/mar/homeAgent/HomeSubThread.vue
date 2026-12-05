<script setup lang="ts">
import { computed, ref } from 'vue'
import { ChevronDown, CornerLeftUp } from 'lucide-vue-next'
import { ComfyWorkflow } from '../icons/comfyIcons'
import MarItemMenu from '../pages/MarItemMenu.vue'
import type { MenuLine } from '../pages/menu'
import HomeStartLine from './HomeStartLine.vue'
import { homeStart, whenBuildReady } from './homeAsk'
import { AgentChat } from '../icons/agentChat'
import Button from '../../ui/Button.vue'
import MarGraph from '../graph/MarGraph.vue'
import CreateComposer from '../create/looks/CreateComposer.vue'
import HomeSubActors from './HomeSubActors.vue'
import HomeSubStatus from './HomeSubStatus.vue'
import HomeChatHeader from './HomeChatHeader.vue'
import { comfyArrow, homeAgent } from './homeAgent'
import HomeSubBody from './HomeSubBody.vue'
import HomeSubResult from './HomeSubResult.vue'
import {
  paneWorkflow,
  replyToSub,
  selectSubChat,
  selectedSub,
  subagents,
  runWorkflows,
  sortedSubs,
  showWorkflow,
  subBuild,
  openSubWorkflow
} from './subagents'

/**
 * M3 · subagents (DES-1328): the Agent page while a lead chat runs
 * subchats. The lead stays thin, TapNow's front desk: your request, its
 * plan, a "Started" line per subchat (each opens it) and a summary. A
 * subchat shows where its work came from, its steps, its question and its
 * result. Beside the chat, the selected chat's workflow in ComfyUI, with
 * the agents working on it (HomeSubActors).
 */
const text = ref('')
const sub = computed(() => selectedSub.value)
const waiting = computed(() => subagents.subs.filter((s) => s.status === 'needs'))
const nameOf = (id?: string) => subagents.subs.find((s) => s.id === id)

const STATUS: Record<string, string> = {
  needs: 'Needs you',
  working: 'Working',
  done: 'Done',
  failed: 'Failed'
}
/** Workflows ⌄: the orchestrator's workflow chats, needs-you first. M2
 *  opens the chat; M3 shows its workflow in the canvas pane. */
const workflowLines = computed<MenuLine[]>(() =>
  sortedSubs.value.map((x) => ({
    label: x.task,
    hint: STATUS[x.status],
    checked: homeAgent.canvas ? paneWorkflow.value === x.workflow : sub.value?.id === x.id,
    run: () => (homeAgent.canvas ? showWorkflow(x.workflow) : selectSubChat(x.id))
  }))
)
/** One workflow: Continue in ComfyUI; several: it names the current one. */
const continueLabel = computed(() =>
  runWorkflows.value.length > 1 ? `Open ${paneWorkflow.value} in ComfyUI` : 'Continue in ComfyUI'
)
function continueWhenReady(): void {
  whenBuildReady('Continue in ComfyUI', openSubWorkflow, {
    build: subBuild.value,
    kind: 'action',
    keepStart: true
  })
}

function send(): void {
  const t = text.value.trim()
  if (!t) return
  text.value = ''
  if (sub.value) return replyToSub(sub.value.id, t)
  subagents.lead.push({ kind: 'you', text: t })
  setTimeout(
    () => subagents.lead.push({ kind: 'agent', text: "Noted. I'll pass that to the agents." }),
    600
  )
}
</script>

<template>
  <div class="hst" data-testid="sub-thread">
    <HomeChatHeader
      :title="sub ? sub.task : subagents.title"
      :build="subBuild"
      locked
      :renamable="!sub"
      @rename="(t) => (subagents.title = t)"
    >
      <template #lead>
        <template v-if="sub">
          <Button
            variant="ghost"
            size="sm"
            class="hst-crumb"
            :aria-label="`Back to ${subagents.title}`"
            data-testid="sub-crumb"
            @click="selectSubChat('lead')"
          >
            <CornerLeftUp :size="14" /><span class="max-w-48 truncate">{{ subagents.title }}</span>
          </Button>
          <span class="text-subtle-foreground" aria-hidden="true">/</span>
        </template>
        <span v-if="sub" class="hst-dot" :style="{ '--h': String(sub.hue) }" aria-hidden="true" />
      </template>
      <HomeSubStatus v-if="sub" :status="sub.status" :hue="sub.hue" />
      <MarItemMenu :lines="workflowLines" label="Workflows" align="end">
        <template #trigger>
          <Button variant="ghost" size="sm" class="gap-1.5" data-testid="workflows-menu">
            <ComfyWorkflow :size="14" />Workflows · {{ subagents.subs.length
            }}<ChevronDown :size="13" />
          </Button>
        </template>
      </MarItemMenu>
      <Button variant="secondary" size="sm" @click="continueWhenReady()">
        {{ continueLabel }}<component :is="comfyArrow" :size="13" />
      </Button>
    </HomeChatHeader>
    <div class="hst-body">
      <section class="hst-chat" :class="!homeAgent.canvas && 'is-wide'">
        <div class="hst-scroll">
          <div class="mx-auto flex w-full max-w-180 flex-col gap-4 px-6 pb-6">
            <template v-if="!sub">
              <template v-for="(l, i) in subagents.lead" :key="i">
                <div v-if="l.kind === 'you'" class="mar-bubble self-end">{{ l.text }}</div>
                <div v-else-if="l.kind === 'agent' || l.kind === 'summary'" class="flex gap-3">
                  <span class="mar-avatar"><AgentChat :size="14" /></span>
                  <p class="m-0 pt-1 text-sm leading-relaxed">{{ l.text }}</p>
                </div>
                <div
                  v-else-if="l.kind === 'done' && nameOf(l.sub)"
                  class="flex gap-3"
                  data-testid="lead-done"
                >
                  <span class="mar-avatar"><AgentChat :size="14" /></span>
                  <div class="flex min-w-0 flex-1 flex-col gap-2 pt-1 text-sm">
                    <p class="m-0">{{ nameOf(l.sub)!.task }} is ready.</p>
                    <HomeSubResult lead :sub="nameOf(l.sub)!" />
                  </div>
                </div>
                <button
                  v-else-if="nameOf(l.sub)"
                  type="button"
                  class="hst-started"
                  :data-started="l.sub"
                  @click="selectSubChat(l.sub!)"
                >
                  <span class="hst-dot" :style="{ '--h': String(nameOf(l.sub)!.hue) }" />
                  <span class="text-subtle-foreground">Started</span>
                  <span class="min-w-0 truncate text-base-foreground">{{
                    nameOf(l.sub)!.task
                  }}</span>
                  <HomeSubStatus
                    class="ml-auto"
                    :status="nameOf(l.sub)!.status"
                    :hue="nameOf(l.sub)!.hue"
                  />
                </button>
              </template>
            </template>

            <HomeSubBody v-else :sub="sub" />
          </div>
        </div>

        <div class="mx-auto flex w-full max-w-180 flex-col gap-2 px-6 pb-5">
          <button
            v-for="w in sub ? [] : waiting"
            :key="w.id"
            type="button"
            class="hst-waiting"
            @click="selectSubChat(w.id)"
          >
            <span class="hst-dot" :style="{ '--h': String(w.hue) }" />
            <span class="shrink-0 text-base-foreground">{{ w.task }}</span>
            <span class="min-w-0 truncate text-subtle-foreground">{{ w.question?.text }}</span>
            <span class="ml-auto shrink-0 text-base-foreground">Answer</span>
          </button>
          <HomeStartLine v-if="homeStart.build" class="px-1" />
          <CreateComposer
            v-model="text"
            class="v15-composer"
            mode="agent"
            :placeholder="sub ? `Message ${sub.task}…` : 'Ask for a change…'"
            send
            external
            @ask="send()"
          />
        </div>
      </section>

      <section v-if="homeAgent.canvas" class="hst-pane" aria-label="Workflow">
        <header class="hst-pane-head">
          <span class="min-w-0 truncate">{{ paneWorkflow }}</span>
        </header>
        <div class="hst-pane-body">
          <div class="hst-canvas" aria-hidden="true">
            <MarGraph :key="paneWorkflow" :workflow="paneWorkflow" />
          </div>
          <HomeSubActors :key="paneWorkflow" :workflow="paneWorkflow" />
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped src="../agent/agentThread.css"></style>
<style scoped>
.hst-crumb {
  margin-left: -8px;
  color: var(--color-muted-foreground);
}
.hst {
  display: flex;
  height: 100%;
  min-height: 0;
  flex-direction: column;
}
.hst-body {
  position: relative;
  display: flex;
  min-height: 0;
  flex: 1;
}
.hst-chat {
  display: flex;
  width: 52%;
  min-width: 0;
  flex-direction: column;
}
.hst-chat.is-wide {
  width: 100%;
}
.hst-scroll {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
}
.hst-dot {
  width: 8px;
  height: 8px;
  flex: none;
  border-radius: 999px;
  background: oklch(0.68 0.13 var(--h));
}
:root .proto-ui.proto-ui.proto-ui .hst-started,
:root .proto-ui.proto-ui.proto-ui .hst-waiting {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: 40px;
  padding: 8px 12px;
  border-radius: var(--radius-control, 10px);
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
  font-size: var(--text-sm);
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .hst-waiting {
  margin-left: 0;
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hst-started:hover,
:root .proto-ui.proto-ui.proto-ui .hst-waiting:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.hst-pane {
  position: absolute;
  top: 0;
  right: 16px;
  bottom: 16px;
  left: 54%;
  display: flex;
  flex-direction: column;
  overflow: hidden;
  border-radius: var(--radius-panel, 16px);
  background: var(--color-content-background);
  box-shadow: 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
.hst-pane-head {
  display: flex;
  height: 40px;
  flex: none;
  align-items: center;
  gap: 6px;
  padding: 0 12px 0 16px;
  border-bottom: 1px solid color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-sm);
}
.hst-pane-body {
  position: relative;
  flex: 1;
  min-height: 0;
  overflow: hidden;
}
.hst-canvas {
  position: absolute;
  top: 0;
  left: 0;
  width: 200%;
  height: 200%;
  transform: scale(0.5);
  transform-origin: 0 0;
  pointer-events: none;
}
.hst-canvas > :deep(.mg) {
  height: 100%;
}
.hst-pane :deep(:is(.mg-rail, .mg-runblock, .mg-agent-btn, .ag, .mg-map, .mg-tools, .mg-topbar)) {
  display: none !important;
}
</style>
