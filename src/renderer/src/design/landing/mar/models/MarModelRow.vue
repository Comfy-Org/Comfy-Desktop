<script setup lang="ts">
import { computed } from 'vue'

const {
  filename,
  type,
  size,
  usedBy,
  as = 'li',
  compact = false
} = defineProps<{
  filename: string
  type: string
  size: string
  usedBy?: string
  as?: string
  compact?: boolean
}>()
defineSlots<{ default?: () => unknown }>()

const TAIL_CHARS = 6
const stem = computed(() => {
  const dot = filename.lastIndexOf('.')
  return dot > 0 ? filename.slice(0, dot) : filename
})
const head = computed(() => stem.value.slice(0, -TAIL_CHARS))
const tail = computed(() => stem.value.slice(-TAIL_CHARS))
const detail = computed(() =>
  [type, size, usedBy ? `Used by ${usedBy}` : ''].filter(Boolean).join(' · ')
)
const fullTitle = computed(() => `${filename}\n${detail.value}`)
</script>

<template>
  <component :is="as" class="mar-model-row" :class="compact && 'is-compact'" data-model-row>
    <span class="mar-model-text" :title="fullTitle">
      <span class="mar-model-name"
        ><span class="mar-model-head">{{ head }}</span
        ><span class="mar-model-tail">{{ tail }}</span></span
      >
      <span class="mar-model-sub">{{ compact ? size : detail }}</span>
    </span>
    <span v-if="$slots.default" class="mar-model-end"><slot /></span>
  </component>
</template>

<style>
.mar-model-row {
  display: grid;
  min-height: 48px;
  grid-template-columns: minmax(0, 1fr) auto;
  align-items: center;
  column-gap: 12px;
  padding: 4px 0;
}
.mar-model-text {
  display: flex;
  min-width: 0;
  flex-direction: column;
  gap: 2px;
}
.mar-model-name {
  display: flex;
  min-width: 0;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
  white-space: nowrap;
}
.mar-model-head {
  overflow: hidden;
  text-overflow: ellipsis;
}
.mar-model-tail {
  flex: none;
}
.mar-model-sub {
  overflow: hidden;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  line-height: 16px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-model-row.is-compact {
  min-height: 28px;
  padding: 0;
}
.mar-model-row.is-compact .mar-model-text {
  flex-direction: row;
  align-items: center;
  gap: 8px;
}
.mar-model-row.is-compact .mar-model-name {
  flex: 1;
  font-weight: 400;
}
.mar-model-row.is-compact .mar-model-sub {
  flex: none;
  line-height: 18px;
}
.mar-model-end {
  display: inline-flex;
  align-items: center;
  margin-right: -6px;
}
</style>
