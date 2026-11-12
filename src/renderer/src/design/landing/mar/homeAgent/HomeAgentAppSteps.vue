<script setup lang="ts">
import { computed } from 'vue'
import { Check } from 'lucide-vue-next'
import { AgentChat } from '../icons/agentChat'
import Button from '../../ui/Button.vue'
import MediaChip from '../MediaChip.vue'
import {
  chooseLayout,
  finishLook,
  flow,
  LAYOUTS,
  next,
  publish,
  send as flowSend,
  suggestions as flowSuggestions
} from '../../appFlow'
import { thumb } from '../../mock'

/**
 * Milestone 12 · Make an app, in the Home chat (Alex 11-12, "Yes, merge
 * them"): Mar's app builder's turns (appFlow.ts), drawn as her Agent draws
 * them (MarAgent.vue, its markup and agentThread.css), in this chat's
 * thread instead of her own: her steps, her text, her app card with the
 * inputs as chips and the next step (layout, Continue, Keep the default
 * look, Publish), and her suggestions. Her rule stays: agents prepare,
 * people publish. Copied from her template, so her milestones are untouched.
 */
// Her card on the latest turn that has one (hers: the latest turn). Here a
// short reply after it ("Noted: …") keeps the card and its next step.
const lastAgent = computed(() =>
  [...flow.messages].reverse().find((m) => m.role === 'agent' && m.artifact)
)
const chips = computed(() => flowSuggestions())

// "Make an app from <workflow>": the card above says which one.
const said = (t: string): string => (/^Make an app from /.test(t) ? 'Make an app' : t)

function parts(t: string): { text: string; bold: boolean }[] {
  return t.split(/\*\*(.+?)\*\*/g).map((s, i) => ({ text: s, bold: i % 2 === 1 }))
}

const ARTIFACT_LABEL: Record<string, string> = {
  layout: 'Layout',
  inputs: 'Inputs',
  look: 'Look',
  preview: 'Preview',
  publish: 'Publish',
  live: 'Live'
}
</script>

<template>
  <template v-for="m in flow.messages" :key="`app-${m.id}`">
    <div v-if="m.role === 'user'" class="mar-bubble self-end">{{ said(m.text) }}</div>

    <div v-else class="flex gap-3" data-app-turn>
      <span class="mar-avatar"><AgentChat :size="14" /></span>
      <div class="flex min-w-0 flex-1 flex-col gap-3 pt-1">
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

        <p v-if="!m.pending" class="text-ui leading-relaxed">
          <template v-for="(p, i) in parts(m.text)" :key="i">
            <b v-if="p.bold" class="font-semibold">{{ p.text }}</b
            ><template v-else>{{ p.text }}</template>
          </template>
        </p>

        <!-- The app taking shape (her card): the latest one only. -->
        <div
          v-if="!m.pending && m.artifact && m === lastAgent && flow.draft"
          class="mar-card ha-app-card"
        >
          <div class="flex items-center gap-3 p-3">
            <img
              :src="thumb(flow.draft.thumbId)"
              alt=""
              class="size-12 rounded-control object-cover"
            />
            <span class="min-w-0 flex-1">
              <span class="block truncate text-ui font-medium">{{ flow.draft.name }}</span>
              <span class="block truncate text-ui text-subtle-foreground">{{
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
          <!-- The next step, right here. -->
          <div v-if="!flow.busy" class="flex flex-wrap gap-2 px-3 pb-3">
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

  <!-- What to say next (hers). -->
  <div
    v-if="!flow.busy && chips.length && flow.stage !== 'live'"
    class="flex flex-wrap gap-2 pl-10"
  >
    <!-- Her chip's look, as utilities (the shell's button reset wins
         over scoped CSS on buttons). -->
    <button
      v-for="c in chips"
      :key="c"
      type="button"
      class="rounded-control bg-base-foreground/5 px-3 py-1.5 text-ui text-muted-foreground transition-colors hover:bg-base-foreground/9 hover:text-base-foreground"
      @click="flowSend(c)"
    >
      {{ c }}
    </button>
  </div>
</template>

<style scoped src="../agent/agentThread.css"></style>
