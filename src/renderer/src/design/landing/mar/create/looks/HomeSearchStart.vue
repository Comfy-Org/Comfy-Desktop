<script setup lang="ts">
import { computed } from 'vue'
import { History, X } from 'lucide-vue-next'
import { forget, ranSearches, RAN_CAP } from '../routerSearch'

const emit = defineEmits<{ fill: [text: string] }>()

const recents = computed(() => ranSearches.value.slice(0, RAN_CAP))
</script>

<template>
  <div v-if="recents.length" class="hsd hss" @mousedown.prevent>
    <p class="hss-head">Recent searches</p>
    <ul class="hss-group" aria-label="Recent searches">
      <li v-for="r in recents" :key="r" class="hss-recent">
        <button type="button" class="hss-recent-text" :title="r" @click="emit('fill', r)">
          <History :size="14" aria-hidden="true" />
          <span>{{ r }}</span>
        </button>
        <button
          type="button"
          class="hss-forget"
          :aria-label="`Remove “${r}” from recent searches`"
          @click="forget(r)"
        >
          <X :size="13" />
        </button>
      </li>
    </ul>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hss-head {
  margin: 0;
  padding: 6px 8px 4px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
:root .proto-ui.proto-ui.proto-ui .hss-group {
  display: grid;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent {
  display: flex;
  min-width: 0;
  height: 36px;
  align-items: center;
  border-radius: calc(var(--hsd-radius) - var(--hsd-pad));
  color: var(--color-muted-foreground);
  transition:
    background-color 100ms ease,
    color 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent:hover,
:root .proto-ui.proto-ui.proto-ui .hss-recent:focus-within {
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss-recent-text {
  display: flex;
  min-width: 0;
  height: 100%;
  flex: 1;
  align-items: center;
  gap: 10px;
  padding: 0 8px;
  color: inherit;
  font-size: var(--text-sm);
  text-align: left;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent-text > svg {
  flex: none;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss-recent-text > span {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .hss-forget {
  display: grid;
  width: 26px;
  height: 26px;
  flex: none;
  place-items: center;
  margin-right: 5px;
  border-radius: 6px;
  color: var(--color-subtle-foreground);
  opacity: 0;
  transition: opacity 100ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent:is(:hover, :focus-within) .hss-forget {
  opacity: 1;
}
:root .proto-ui.proto-ui.proto-ui .hss-forget:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss button:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
</style>
