<script setup lang="ts">
import { computed } from 'vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import Tooltip from '../../ui/Tooltip.vue'
import type { ProtoInstance } from '../../mock'
import { buildNowOf, retryStart, startLeft } from './homeAsk'

/**
 * The chat's build in the Agent page header, once the chat has started
 * (Alex 12-04): its icon, name and a status dot (green running, grey
 * stopped, pulsing while it starts). Starting says how long; a failed start
 * says so with Retry. No menu: another build is a new chat (sidebar).
 */
const { build, bare = false } = defineProps<{
  build: ProtoInstance
  /** Status only, beside the picker before the first message. */
  bare?: boolean
}>()
const now = computed(() => buildNowOf(build))
const tip = computed(() => {
  if (build.kind !== 'local') return `${build.name} · always ready`
  if (now.value === 'running') return `Running · ${build.name}`
  if (now.value === 'starting') return `Starting · about ${startLeft(build)} s`
  if (now.value === 'failed') return "Couldn't start · try again"
  return 'Stopped · starts when you continue'
})
</script>

<template>
  <span class="hbc" :data-now="now" data-testid="build-chip">
    <Tooltip :content="tip">
      <span class="hbc-chip" tabindex="0" :aria-label="`${build.name}: ${tip}`">
        <LocationIcon v-if="!bare" :kind="build.kind" :size="14" />
        <span v-if="now === 'starting'">{{ bare ? 'Starting…' : `Starting ${build.name}…` }}</span>
        <span v-else-if="!bare">{{ build.name }}</span>
        <span class="hbc-dot" :class="`is-${now}`" aria-hidden="true" />
        <span v-if="now === 'starting'" class="text-subtle-foreground tabular-nums"
          >about {{ startLeft(build) }} s</span
        >
      </span>
    </Tooltip>
    <template v-if="now === 'failed'">
      <span class="text-status-danger">Couldn't start</span>
      <button type="button" class="hbc-retry" @click="retryStart(build)">Retry</button>
    </template>
  </span>
</template>

<style scoped>
.hbc {
  display: inline-flex;
  min-width: 0;
  align-items: center;
  gap: 8px;
  font-size: var(--text-sm);
}
.hbc-chip {
  white-space: nowrap;
  display: inline-flex;
  height: 28px;
  align-items: center;
  gap: 6px;
  padding: 0 8px;
  border-radius: var(--radius-control, 8px);
  color: var(--color-muted-foreground);
  outline: none;
}
.hbc-chip:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.hbc-dot {
  width: 7px;
  height: 7px;
  border-radius: 999px;
  background: var(--color-subtle-foreground);
}
.hbc-dot.is-running {
  background: var(--color-status-running);
}
.hbc-dot.is-starting {
  background: var(--color-status-running);
  animation: hbc-pulse 1.1s ease-in-out infinite;
}
.hbc-dot.is-failed {
  background: var(--color-status-danger);
}
:root .proto-ui.proto-ui.proto-ui .hbc-retry {
  padding: 2px 8px;
  border-radius: 999px;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
}
:root .proto-ui.proto-ui.proto-ui .hbc-retry:hover {
  background: var(--color-secondary-background-hover);
}
@keyframes hbc-pulse {
  50% {
    opacity: 0.3;
  }
}
@media (prefers-reduced-motion: reduce) {
  .hbc-dot.is-starting {
    animation: none;
    opacity: 0.6;
  }
}
</style>
