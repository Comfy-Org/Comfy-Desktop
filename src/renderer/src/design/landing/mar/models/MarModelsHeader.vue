<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'

const {
  count,
  label = 'Models',
  labelId,
  controls,
  collapsible = true
} = defineProps<{
  count: number
  label?: string
  labelId?: string
  controls?: string
  collapsible?: boolean
}>()
const open = defineModel<boolean>('open', { default: true })
defineSlots<{ summary?: () => unknown; actions?: () => unknown }>()

function toggle(): void {
  if (collapsible) open.value = !open.value
}
</script>

<template>
  <h3 class="mar-models-head" :class="collapsible && 'is-toggle'" data-models-head @click="toggle">
    <component
      :is="collapsible ? 'button' : 'span'"
      :type="collapsible ? 'button' : undefined"
      class="mar-models-toggle"
      :aria-expanded="collapsible ? open : undefined"
      :aria-controls="collapsible ? controls : undefined"
      data-models-toggle
    >
      <span :id="labelId" class="mar-models-label">{{ label }}</span>
      <span class="mar-models-count">{{ count }}</span>
      <span v-if="$slots.summary" class="mar-models-sum" data-models-sum
        ><slot name="summary"
      /></span>
    </component>
    <span v-if="$slots.actions" class="mar-models-actions" @click.stop
      ><slot name="actions"
    /></span>
    <ChevronDown
      v-if="collapsible"
      :size="14"
      class="mar-models-chev"
      :class="open && 'is-open'"
      aria-hidden="true"
    />
  </h3>
</template>

<style>
.mar-models-head {
  display: flex;
  min-height: 36px;
  align-items: center;
  gap: 8px;
  margin: 0 0 2px;
}
.mar-models-head.is-toggle {
  padding: 0 8px;
  margin-right: -8px;
  margin-left: -8px;
  border-radius: 8px;
  cursor: pointer;
  transition: background-color 120ms ease;
}
.mar-models-head.is-toggle:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 4%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mar-models-toggle {
  display: flex;
  min-width: 0;
  flex: 1;
  height: 24px;
  align-items: center;
  gap: 8px;
  padding: 0;
  background: transparent;
  color: var(--color-muted-foreground);
  text-align: left;
}
.mar-models-toggle:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 2px;
  border-radius: 4px;
}
.mar-models-label {
  color: color-mix(in oklch, var(--color-muted-foreground) 85%, transparent);
  font-size: var(--text-xs);
  font-weight: 500;
  letter-spacing: 0.06em;
  text-transform: uppercase;
}
.mar-models-head.is-toggle:hover .mar-models-label,
.mar-models-head.is-toggle:hover .mar-models-chev {
  color: var(--color-base-foreground);
}
.mar-models-count {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  font-variant-numeric: tabular-nums;
}
.mar-models-sum {
  display: inline-flex;
  margin-left: auto;
  align-items: center;
  gap: 6px;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
.mar-models-sum > i {
  display: inline-block;
  width: 3px;
  height: 3px;
  flex: none;
  border-radius: 50%;
  background: currentColor;
  opacity: 0.6;
}
.mar-models-actions {
  display: inline-flex;
  align-items: center;
}
.mar-models-chev {
  flex: none;
  margin-left: 2px;
  color: var(--color-muted-foreground);
  transition: rotate 160ms ease;
}
.mar-models-chev.is-open {
  rotate: 180deg;
}
@media (prefers-reduced-motion: reduce) {
  .mar-models-chev {
    transition: none;
  }
}
</style>
