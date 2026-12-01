<script setup lang="ts">
import { computed } from 'vue'
import { History, X } from 'lucide-vue-next'
import { forget, ranSearches, RAN_CAP, TASK_CHIPS } from '../routerSearch'

const emit = defineEmits<{ fill: [text: string] }>()

const SUGGESTIONS_MIN = 1
const recents = computed(() => ranSearches.value.slice(0, RAN_CAP))
const suggestions = computed(() =>
  TASK_CHIPS.slice(0, Math.max(SUGGESTIONS_MIN, TASK_CHIPS.length - recents.value.length))
)
</script>

<template>
  <div class="hss" @mousedown.prevent>
    <ul v-if="recents.length" class="hss-group" aria-label="Recent searches">
      <li v-for="r in recents" :key="r" class="hss-recent">
        <button type="button" class="hss-recent-text" :title="r" @click="emit('fill', r)">
          <History :size="13" aria-hidden="true" />
          <span>{{ r }}</span>
        </button>
        <button
          type="button"
          class="hss-forget"
          :aria-label="`Remove “${r}” from recent searches`"
          @click="forget(r)"
        >
          <X :size="12" />
        </button>
      </li>
    </ul>
    <ul class="hss-group" aria-label="Suggestions">
      <li v-for="c in suggestions" :key="c">
        <button type="button" class="hss-chip" @click="emit('fill', c)">{{ c }}</button>
      </li>
    </ul>
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hss {
  position: absolute;
  top: calc(100% + 12px);
  left: 0;
  display: flex;
  width: 100%;
  align-items: center;
  justify-content: flex-start;
  gap: 6px;
  padding: 0 18px;
  overflow: hidden;
  animation: cc-fade 160ms ease both;
}
:root .proto-ui.proto-ui.proto-ui .hss-group {
  display: flex;
  min-width: 0;
  gap: 6px;
  margin: 0;
  padding: 0;
  list-style: none;
}
:root .proto-ui.proto-ui.proto-ui .hss-chip,
:root .proto-ui.proto-ui.proto-ui .hss-recent {
  height: 26px;
  border-radius: 999px;
  background: transparent;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-subtle-foreground);
  font-size: 12px;
  white-space: nowrap;
  transition:
    background-color 120ms ease,
    color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hss-chip {
  padding: 0 10px;
}
:root .proto-ui.proto-ui.proto-ui .hss-chip:hover,
:root .proto-ui.proto-ui.proto-ui .hss-recent:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss-recent {
  display: flex;
  min-width: 0;
  align-items: center;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent-text {
  display: flex;
  min-width: 0;
  max-width: 180px;
  height: 100%;
  align-items: center;
  gap: 6px;
  padding: 0 2px 0 10px;
  color: inherit;
}
:root .proto-ui.proto-ui.proto-ui .hss-recent-text > span {
  overflow: hidden;
  text-overflow: ellipsis;
}
:root .proto-ui.proto-ui.proto-ui .hss-forget {
  display: grid;
  width: 22px;
  height: 22px;
  flex: none;
  place-items: center;
  margin-right: 2px;
  border-radius: 999px;
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss-forget:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .hss button:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .hss {
    animation: none;
  }
}
</style>
