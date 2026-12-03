<script setup lang="ts">
import Tooltip from '../ui/Tooltip.vue'

const { label = 'Premium · runs with credits', tip = true } = defineProps<{
  label?: string
  tip?: boolean
}>()
</script>

<template>
  <Tooltip :content="label" :disabled="!tip" side="bottom">
    <span class="mar-crown" role="img" :aria-label="label" data-premium-crown>
      <svg viewBox="0 0 24 24" width="16" height="16" aria-hidden="true">
        <path
          fill="currentColor"
          d="M19 19H5c-.5 0-.9-.3-1-.8l-2-10c0-.4.1-.8.5-1.1c.4-.2.8-.2 1.1 0l4.1 3.3l3.4-5.1c.4-.6 1.3-.6 1.7 0l3.4 5.1l4.1-3.3c.3-.3.8-.3 1.1 0c.4.2.5.6.5 1.1l-2 10c0 .5-.5.8-1 .8z"
        />
      </svg>
    </span>
  </Tooltip>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mar-crown {
  --mar-crown-gold: #e9c422;
  display: inline-grid;
  width: 28px;
  height: 28px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 8px;
  background: rgb(14 14 16 / 0.28);
  backdrop-filter: blur(14px) saturate(1.5);
  box-shadow: inset 0 0 0 1px rgb(255 255 255 / 0.08);
  color: var(--mar-crown-gold);
}
</style>
