<script setup lang="ts">
import { computed } from 'vue'
import { ArrowLeft, Check, Loader2, MessageSquare } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { hostActions } from '../../useProto'
import HomeAgentResult from './HomeAgentResult.vue'
import { palette } from './palette'
import { startHomeAgent } from './homeAgent'

/**
 * Milestone 12 · the palette's quick run (P3's Enter on an app, or an app
 * row in P2): the app runs the prompt as it is, no agent turn. A short
 * "Running …" first, then the same result card as the agent's, in a light
 * view without the chat. "Ask the agent instead" stays in sight.
 */
const run = computed(() => palette.run!)
const where = computed(() =>
  run.value.build.kind === 'cloud' ? 'Comfy Cloud' : run.value.build.name
)
const cost = computed(() =>
  run.value.build.kind === 'cloud'
    ? `~${run.value.credits} credit${run.value.credits === 1 ? '' : 's'}`
    : 'free on your GPU'
)
const done = computed(() => run.value.result?.progress === null)

function askAgent(): void {
  const t = run.value.prompt
  palette.run = null
  startHomeAgent(t)
}
function back(): void {
  palette.run = null
}
</script>

<template>
  <div class="ha-qr mx-auto w-full max-w-180 pt-16">
    <Button variant="ghost" size="sm" class="-ml-2" @click="back"
      ><ArrowLeft :size="14" />Home</Button
    >
    <p class="mt-6 text-sm text-subtle-foreground">{{ run.app }} · an app</p>
    <h1 class="mt-1 text-[22px] leading-tight font-medium text-base-foreground">
      “{{ run.prompt }}”
    </h1>

    <div
      class="mar-surface mt-5 flex items-center gap-2.5 rounded-card px-3.5 py-2.5 text-sm"
      role="status"
    >
      <Check v-if="done" :size="15" class="text-status-running" />
      <Loader2 v-else :size="15" class="ha-qr-spin text-muted-foreground" />
      <span v-if="done" class="text-base-foreground">Ran {{ run.app }} · {{ cost }}</span>
      <span v-else class="text-base-foreground"
        >Running {{ run.app }} with your prompt · {{ cost }}</span
      >
      <span class="text-subtle-foreground">· on {{ where }}</span>
    </div>

    <div v-if="run.result" class="mt-5">
      <HomeAgentResult
        :result="run.result"
        :cost="run.credits"
        :on-workflow="() => hostActions.launch(run.build, run.result!.title)"
      />
    </div>

    <p class="mt-6 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground">
      <MessageSquare :size="14" />Want changes, or more than one step?
      <Button variant="link" size="sm" class="px-0" @click="askAgent">Ask the agent instead</Button>
    </p>
  </div>
</template>

<style scoped>
.ha-qr-spin {
  animation: ha-qr-spin 1s linear infinite;
}
@keyframes ha-qr-spin {
  to {
    rotate: 360deg;
  }
}
@media (prefers-reduced-motion: reduce) {
  .ha-qr-spin {
    animation: none;
  }
}
</style>
