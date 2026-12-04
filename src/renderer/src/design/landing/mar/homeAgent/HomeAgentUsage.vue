<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { ArrowRight, Coins } from 'lucide-vue-next'
import { Astroid } from '../icons/comfyIcons'
import { PopoverRoot, PopoverTrigger } from 'reka-ui'
import Button from '../../ui/Button.vue'
import Meter from '../../ui/Meter.vue'
import PopoverContent from '../../ui/PopoverContent.vue'
import { shownCredits } from '../../account'
import { go, hostActions, proto } from '../../useProto'
import { openAddCredits } from './addCredits'
import { agentFree, ALMOST, homeAgent, onFree } from './homeAgent'

/**
 * Free agent credits (Alex 11-11): one word beside the build picker, inside
 * the box. "Free" with ✦, or, once the free pot runs low (≥75%), a ring
 * that fills as it's used (warning
 * tone when almost used), or "Using credits". No counts: the grant is
 * credits, not turns. Hover or focus opens the detail, like Claude's usage
 * popover. Signed out: "Sign in to run".
 */
const used = computed(() => Math.min(100, Math.round(agentFree.used)))
const almost = computed(() => used.value >= ALMOST)
// The ring: a 14px circle, its arc the share used.
const R = 5.25
const C = 2 * Math.PI * R
const dash = computed(() => `${(C * used.value) / 100} ${C}`)

// Hover or focus opens it; a short delay so moving onto it keeps it open.
const open = ref(false)
let t: ReturnType<typeof setTimeout> | undefined
const show = (): void => {
  clearTimeout(t)
  open.value = true
}
const hide = (): void => {
  clearTimeout(t)
  t = setTimeout(() => (open.value = false), 140)
}
onBeforeUnmount(() => clearTimeout(t))
</script>

<template>
  <span v-if="!proto.signedIn || homeAgent.creditsPopover" class="inline-flex">
    <button
      v-if="!proto.signedIn"
      type="button"
      class="ha-usage inline-flex items-center gap-1.5 rounded-control text-sm whitespace-nowrap text-subtle-foreground hover:text-base-foreground focus-visible:text-base-foreground"
      @click="hostActions.signIn()"
    >
      Sign in to run
    </button>
    <PopoverRoot v-else v-model:open="open">
      <PopoverTrigger as-child>
        <button
          type="button"
          class="ha-usage inline-flex items-center gap-1.5 rounded-control text-sm whitespace-nowrap text-subtle-foreground hover:text-base-foreground focus-visible:text-base-foreground"
          :aria-label="
            onFree ? `Free agent credits, ${used}% used` : 'Using credits for agent turns'
          "
          @mouseenter="show"
          @mouseleave="hide"
          @focus="show"
          @blur="hide"
        >
          <!-- ✦ (Mar's Astroid; she hides lucide's sparkles) while there's plenty; the ring only when it runs low (Alex
               11-11: "Ring only when low"), in the warning tone. -->
          <svg v-if="onFree && almost" class="ha-ring is-almost" viewBox="0 0 14 14">
            <circle cx="7" cy="7" :r="R" class="ha-ring-track" />
            <circle cx="7" cy="7" :r="R" class="ha-ring-fill" :stroke-dasharray="dash" />
          </svg>
          <Astroid v-else-if="onFree" :size="13" />
          <Coins v-else :size="13" />
          {{ onFree ? 'Free' : 'Using credits' }}
        </button>
      </PopoverTrigger>
      <PopoverContent
        side="top"
        align="end"
        class="w-64 p-0"
        @open-auto-focus.prevent
        @close-auto-focus.prevent
      >
        <!-- Hover keeps it open (the listeners on a real element). -->
        <div class="p-3" @mouseenter="show" @mouseleave="hide">
          <template v-if="onFree">
            <p class="text-sm font-medium">Free agent credits</p>
            <Meter :value="used" :max="100" :class="almost ? 'mt-2.5 ha-meter-almost' : 'mt-2.5'" />
            <p class="mt-1.5 text-sm text-muted-foreground tabular-nums">{{ used }}% used</p>
            <p class="mt-2 text-sm text-muted-foreground">
              After that, agent turns use your credits ({{ shownCredits ?? '0' }}).
            </p>
            <Button variant="link" size="sm" class="mt-2" @click="go('billing')"
              >See credits<ArrowRight :size="12"
            /></Button>
          </template>
          <template v-else>
            <p class="text-sm font-medium">Agent turns use your credits</p>
            <p class="mt-1 text-sm text-muted-foreground tabular-nums">
              {{ shownCredits ?? '0' }} credits left
            </p>
            <p v-if="homeAgent.spent" class="mt-0.5 text-sm text-muted-foreground tabular-nums">
              This chat: {{ homeAgent.spent.toLocaleString('en-US') }} credit{{
                homeAgent.spent === 1 ? '' : 's'
              }}
            </p>
            <Button variant="secondary" size="sm" class="mt-3" @click="openAddCredits()"
              ><Coins :size="13" />Add credits</Button
            >
          </template>
        </div>
      </PopoverContent>
    </PopoverRoot>
  </span>
</template>

<style scoped>
/* The label is utilities only (tokens.css: never scoped CSS on buttons). */
.ha-ring {
  width: 14px;
  height: 14px;
  transform: rotate(-90deg);
}
.ha-ring circle {
  fill: none;
  stroke-width: 1.75;
}
.ha-ring-track {
  stroke: color-mix(in oklch, currentColor 30%, transparent);
}
.ha-ring-fill {
  stroke: currentColor;
  stroke-linecap: round;
}
/* Almost used: Mar's warning tone (her pattern: the token, with its
   fallback, as in ModelDeleteDialog). */
.ha-ring.is-almost .ha-ring-fill {
  stroke: var(--color-status-warning, #f5b14c);
}
.ha-meter-almost :deep(> div) {
  background: var(--color-status-warning, #f5b14c);
}
</style>
