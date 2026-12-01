<script setup lang="ts">
import { History } from 'lucide-vue-next'
import { recentSearches, TASK_CHIPS } from '../routerSearch'

const emit = defineEmits<{ fill: [text: string] }>()
</script>

<template>
  <div class="cc-pop rs" aria-label="Start a search" @mousedown.prevent>
    <div class="rs-chips">
      <span class="cc-chips-label">Try</span>
      <button
        v-for="c in TASK_CHIPS"
        :key="c"
        type="button"
        class="cc-chip"
        @click="emit('fill', c)"
      >
        {{ c }}
      </button>
    </div>
    <template v-if="recentSearches.length">
      <h2 class="rs-label">Recent searches</h2>
      <ul class="rs-recents">
        <li v-for="r in recentSearches" :key="r">
          <button type="button" class="rs-recent" @click="emit('fill', r)">
            <History :size="14" aria-hidden="true" />
            <span class="rs-recent-text">{{ r }}</span>
          </button>
        </li>
      </ul>
    </template>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .cc-pop.rs {
  top: calc(100% + 10px);
  width: 100%;
  padding: 8px;
  border-radius: var(--radius-panel);
  background: color-mix(in oklch, var(--color-card-background) 94%, transparent);
  box-shadow:
    inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent),
    var(--shadow-popover);
  backdrop-filter: blur(var(--blur-glass));
  text-align: left;
  animation: cc-fade 160ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .rs-chips {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 6px;
}
:root .proto-ui.proto-ui.proto-ui .rs-label {
  margin: 12px 0 4px;
  padding: 0 8px;
  color: var(--color-subtle-foreground);
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .rs-recents {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
:root .proto-ui.proto-ui.proto-ui .rs-recent {
  display: flex;
  width: 100%;
  height: 32px;
  align-items: center;
  gap: 10px;
  padding: 0 8px;
  border-radius: var(--radius-control);
  color: var(--color-subtle-foreground);
  font-size: var(--text-ui);
  text-align: left;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .rs-recent:hover,
:root .proto-ui.proto-ui.proto-ui .rs-recent:focus-visible {
  outline: none;
  background: color-mix(in oklch, var(--color-secondary-background) 80%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .rs-recent-text {
  overflow: hidden;
  color: var(--color-muted-foreground);
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .rs-recent:hover .rs-recent-text {
  color: var(--color-base-foreground);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .rs {
    animation: none;
  }
}
</style>
