<script setup lang="ts">
import type { Component } from 'vue'
import Button from '../../ui/Button.vue'

const {
  icon,
  title,
  text,
  action,
  second,
  compact = false,
  tone
} = defineProps<{
  icon: Component
  title: string
  text: string
  action?: string
  second?: string
  compact?: boolean
  tone?: 'error'
}>()
const emit = defineEmits<{ action: []; second: [] }>()
</script>

<template>
  <section class="mar-empty" :class="[compact && 'is-compact', tone && `is-${tone}`]">
    <span class="mar-empty-badge" aria-hidden="true"
      ><component :is="icon" :size="14" :stroke-width="2.25"
    /></span>
    <div class="flex flex-col gap-1">
      <h2 class="mar-empty-h">{{ title }}</h2>
      <p class="mar-empty-p">{{ text }}</p>
    </div>
    <div v-if="action || second || $slots.default" class="flex items-center gap-2">
      <slot>
        <Button v-if="action" variant="secondary" @click="emit('action')">{{ action }}</Button>
        <Button v-if="second" variant="ghost" @click="emit('second')">{{ second }}</Button>
      </slot>
    </div>
  </section>
</template>

<style>
.mar-empty {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 12px;
  padding: 96px 0 64px;
  text-align: center;
}
.mar-empty.is-compact {
  padding: 44px 0 36px;
}
.mar-empty-badge {
  display: grid;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  place-items: center;
  border-radius: 999px;
  background: color-mix(
    in oklch,
    var(--color-base-foreground) 12%,
    var(--color-content-background)
  );
  color: var(--color-base-foreground);
}
.mar-empty.is-error .mar-empty-badge {
  background: var(--color-card-background);
  color: var(--color-muted-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-empty-h {
  margin: 0;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 1.25rem;
}
:root .proto-ui.proto-ui.proto-ui .mar-empty-p {
  max-width: 22.5rem;
  margin: 0;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  line-height: 1.125rem;
  text-wrap: balance;
}
</style>
