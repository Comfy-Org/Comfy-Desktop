<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { ArrowUpRight, Check, Coins, LoaderCircle, Plus } from 'lucide-vue-next'
import { AgentChat } from '../icons/agentChat'
import Button from '../../ui/Button.vue'
import Input from '../../ui/Input.vue'
import {
  addBriefContext,
  answerSub,
  selectSubChat,
  subagents,
  subScenario,
  undoSub,
  type SubAgent
} from './subagents'

/**
 * A workflow chat's thread (Alex 12-04), the same on Desktop (nested under
 * its orchestrator) and in its workflow's ComfyUI Agent panel. It opens
 * with the orchestrator's brief: the task and what you said, quoted, with
 * Add context. Then its steps, its question, its result, and the replies.
 * A request for another workflow goes up: "Asked the orchestrator to
 * start …", and that sibling chat opens from the link.
 */
const { sub, compact = false } = defineProps<{ sub: SubAgent; compact?: boolean }>()

const adding = ref(false)
const draft = ref('')
const field = ref<InstanceType<typeof Input>>()
async function startAdding(): Promise<void> {
  adding.value = true
  await nextTick()
  field.value?.focus()
}
function saveContext(): void {
  addBriefContext(sub.id, draft.value)
  draft.value = ''
  adding.value = false
}
const nameOf = (id?: string): SubAgent | undefined => subagents.subs.find((s) => s.id === id)
</script>

<template>
  <div class="hsb" :class="compact && 'is-compact'" data-testid="sub-body">
    <section class="hsb-brief" data-testid="sub-brief">
      <p class="m-0 text-sm text-subtle-foreground">
        Brief from <span class="text-base-foreground">{{ subagents.title }}</span>
      </p>
      <p class="m-0 text-base-foreground">{{ sub.task }}</p>
      <blockquote class="hsb-quote">“{{ subScenario?.prompt }}”</blockquote>
      <p v-if="sub.brief !== subScenario?.prompt" class="m-0 text-muted-foreground">
        {{ sub.brief }}
      </p>
      <p v-for="(x, i) in sub.extra" :key="i" class="m-0 text-muted-foreground">+ {{ x }}</p>
      <Input
        v-if="adding"
        ref="field"
        v-model="draft"
        size="md"
        aria-label="Add context to the brief"
        placeholder="Add context for this workflow"
        @keydown.enter.prevent="saveContext"
        @keydown.esc.prevent="adding = false"
        @blur="draft.trim() ? saveContext() : (adding = false)"
      />
      <Button v-else variant="ghost" size="sm" class="self-start" @click="startAdding">
        <Plus :size="13" />Add context
      </Button>
    </section>

    <div class="flex gap-3">
      <span class="mar-avatar"><AgentChat :size="14" /></span>
      <div class="flex min-w-0 flex-col gap-2 pt-1 text-sm">
        <ul class="m-0 flex list-none flex-col gap-1.5 p-0">
          <li v-for="(s, i) in sub.log" :key="i" class="flex items-center gap-2">
            <Check :size="13" class="text-status-running" />{{ s }}
          </li>
          <li
            v-if="sub.status === 'working' && sub.step"
            class="flex items-center gap-2 text-muted-foreground"
          >
            <LoaderCircle :size="13" class="motion-safe:animate-spin" />{{ sub.step }}
          </li>
        </ul>
        <div v-if="sub.status === 'needs' && sub.question" class="hsb-ask">
          <p class="m-0 text-base-foreground">{{ sub.question.text }}</p>
          <button
            v-for="c in sub.question.choices"
            :key="c.label"
            type="button"
            class="hsb-choice"
            @click="answerSub(sub.id, c.label)"
          >
            <span class="text-base-foreground">{{ c.label }}</span>
            <span v-if="c.note" class="text-subtle-foreground">{{ c.note }}</span>
            <span v-if="c.cost" class="ml-auto flex items-center gap-1 tabular-nums"
              ><Coins :size="12" />{{ c.cost }}</span
            >
          </button>
        </div>
        <p v-if="sub.status === 'done'" class="m-0 flex items-center gap-2 text-base-foreground">
          <Check :size="14" class="text-status-running" />{{ sub.undone ? 'Undone' : sub.result }}
          <Button v-if="!sub.undone" variant="ghost" size="sm" class="ml-1" @click="undoSub(sub.id)"
            >Undo</Button
          >
        </p>
      </div>
    </div>

    <template v-for="(r, i) in sub.replies" :key="`r${i}`">
      <div v-if="r.from === 'you'" class="mar-bubble self-end">{{ r.text }}</div>
      <div v-else class="flex gap-3">
        <span class="mar-avatar"><AgentChat :size="14" /></span>
        <p class="m-0 pt-1 text-sm">
          {{ r.text
          }}<template v-if="nameOf(r.startedSub)">
            <button
              type="button"
              class="hsb-link"
              data-testid="flow-up-link"
              @click="selectSubChat(r.startedSub!)"
            >
              <em>{{ nameOf(r.startedSub)!.task }}</em
              ><ArrowUpRight :size="13" />
            </button>
          </template>
        </p>
      </div>
    </template>
  </div>
</template>

<style scoped src="../agent/agentThread.css"></style>
<style scoped>
.hsb {
  display: flex;
  flex-direction: column;
  gap: 16px;
}
.hsb-brief {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px 14px;
  border-radius: var(--radius-card, 12px);
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
  font-size: var(--text-sm);
}
.hsb-quote {
  margin: 0;
  padding-left: 10px;
  border-left: 2px solid color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
  color: var(--color-muted-foreground);
}
.hsb-ask {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 12px;
  border-radius: var(--radius-card, 12px);
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsb-choice {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 7px 10px;
  border-radius: var(--radius-control, 8px);
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  color: var(--color-muted-foreground);
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .hsb-choice:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hsb-link {
  display: inline-flex;
  align-items: center;
  gap: 2px;
  margin-left: 4px;
  color: var(--color-base-foreground);
  text-decoration: underline;
  text-underline-offset: 3px;
}
</style>
