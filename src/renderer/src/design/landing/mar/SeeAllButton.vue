<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'

const { label = 'See all', ariaLabel } = defineProps<{ label?: string; ariaLabel?: string }>()
const emit = defineEmits<{ click: [] }>()
</script>

<template>
  <button type="button" class="mar-see-all" :aria-label="ariaLabel" @click="emit('click')">
    {{ label }}<ChevronRight :size="13" aria-hidden="true" />
  </button>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all {
  display: inline-flex;
  width: auto;
  height: 32px;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  margin: -4px -6px -4px 0;
  padding: 0 6px 0 10px;
  border-radius: 8px;
  background: transparent;
  color: var(--color-subtle-foreground);
  font-family: inherit;
  font-size: var(--text-xs);
  font-weight: 400;
  outline: none;
  transition: color 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all:hover {
  background: transparent;
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all > svg {
  transition: translate 160ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all:hover > svg {
  translate: 2px 0;
}
:root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .mar-see-all.mar-see-all:hover > svg {
    translate: none;
  }
}
</style>
