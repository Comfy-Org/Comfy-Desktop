<script setup lang="ts">
import { Check, Coins, X } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { creditsOut, shownCredits } from '../../account'
import { openAddCredits } from './addCredits'
import { cancelPaidTurn, payForTurn, type HomeAgentMessage } from './homeAgent'

/**
 * Free agent turns used up (Alex 11-11): the agent holds the turn until you
 * OK it, once. Out of credits, Add credits; the turn then resumes by
 * itself. Inline in the chat, full screen or ComfyUI's panel (compact).
 */
const { m, compact = false } = defineProps<{ m: HomeAgentMessage; compact?: boolean }>()
</script>

<template>
  <div class="ha-paid" :class="compact && 'is-compact'">
    <div class="flex items-start gap-3" :class="compact ? 'p-2.5' : 'p-3'">
      <span v-if="!compact" class="mar-avatar"
        ><component :is="m.cancelled ? X : m.setupDone ? Check : Coins" :size="14"
      /></span>
      <span class="min-w-0 flex-1">
        <span class="block text-ui font-medium">{{
          m.cancelled
            ? m.midTurn
              ? 'Stopped'
              : 'Not run'
            : m.setupDone
              ? 'Using your credits'
              : creditsOut
                ? "You're out of credits"
                : 'Your free agent credits are used up'
        }}</span>
        <span class="block text-ui text-subtle-foreground">{{
          m.cancelled
            ? m.midTurn
              ? 'Nothing more was spent.'
              : 'Nothing was spent.'
            : m.setupDone
              ? 'Agent turns use credits from now on.'
              : creditsOut
                ? m.midTurn
                  ? 'Add credits to finish this.'
                  : 'Add credits to run this.'
                : m.midTurn
                  ? `Continue to finish this on your credits. You have ${shownCredits ?? '0'}.`
                  : `This one uses your credits. You have ${shownCredits ?? '0'}.`
        }}</span>
        <span v-if="!m.setupDone" class="mt-3 flex flex-wrap gap-2">
          <Button v-if="creditsOut" variant="primary" size="sm" @click="openAddCredits()"
            ><Coins :size="13" />Add credits</Button
          >
          <Button v-else variant="primary" size="sm" @click="payForTurn()">Continue</Button>
          <Button variant="ghost" size="sm" @click="cancelPaidTurn()">Cancel</Button>
        </span>
      </span>
    </div>
  </div>
</template>

<style scoped>
/* Its own surface (the reviewer: in ComfyUI's panel the thread's
   .mar-card styles don't reach it). Same look as .mar-card. */
.ha-paid {
  overflow: hidden;
  border-radius: 14px;
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  backdrop-filter: blur(24px);
  animation: ha-paid-in 320ms cubic-bezier(0.16, 1, 0.3, 1);
}
/* .mar-card's entrance (agentThread.css mar-in), so it arrives like the
   sign-in and pick cards. */
@keyframes ha-paid-in {
  from {
    opacity: 0;
    transform: translateY(6px);
  }
}
@media (prefers-reduced-motion: reduce) {
  .ha-paid {
    animation: none;
  }
}
.ha-paid.is-compact {
  border-radius: 10px;
}
</style>
