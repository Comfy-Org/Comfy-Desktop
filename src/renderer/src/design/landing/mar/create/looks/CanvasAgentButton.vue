<script setup lang="ts">
import { Bot } from 'lucide-vue-next'
</script>

<template>
  <button type="button" class="ca-canvas-agent"><Bot :size="15" />Agent</button>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .ca-canvas-agent {
  position: absolute;
  bottom: 16px;
  left: 16px;
  z-index: 6;
  display: inline-flex;
  height: 36px;
  align-items: center;
  gap: 8px;
  padding: 0 14px 0 12px;
  border-radius: var(--mar-tab-radius);
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
  backdrop-filter: blur(24px) saturate(1.2);
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  transition: background-color 140ms ease;
}
:root .proto-ui.proto-ui.proto-ui .ca-canvas-agent:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 12%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .ca-canvas-agent:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .ca-canvas-agent {
    transition: none;
  }
}
</style>
