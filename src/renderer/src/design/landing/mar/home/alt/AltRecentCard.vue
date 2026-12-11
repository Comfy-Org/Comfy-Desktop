<script setup lang="ts">
import { ArrowUpRight } from 'lucide-vue-next'
import FitThumb from '../FitThumb.vue'
import type { RecentsCover } from '../../cover'
import type { FitRecent } from '../homeLayout'

const { item, coverKind } = defineProps<{ item: FitRecent; coverKind?: RecentsCover }>()
const line = (r: FitRecent): string => [r.meta, r.when].filter(Boolean).join(' · ')
</script>

<template>
  <button
    type="button"
    class="arc"
    :aria-label="`Open ${item.title}, ${line(item)}`"
    @click="item.open()"
  >
    <FitThumb :item :cover-kind="coverKind" class="arc-thumb" />
    <span class="arc-text">
      <span class="arc-name">{{ item.title }}</span>
      <span class="arc-meta">{{ line(item) }}</span>
    </span>
    <span class="arc-go" aria-hidden="true"><ArrowUpRight :size="14" :stroke-width="2.25" /></span>
  </button>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .arc {
  position: relative;
  display: grid;
  min-width: 0;
  gap: 10px;
  padding: 6px 6px 10px;
  border-radius: 14px;
  background: var(--color-card-background);
  text-align: left;
  outline: none;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .arc:hover {
  background: color-mix(
    in oklab,
    var(--color-card-background-hover) 45%,
    var(--color-card-background)
  );
}
:root .proto-ui.proto-ui.proto-ui .arc:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .arc-thumb {
  width: 100%;
  aspect-ratio: 16 / 10;
  border-radius: 9px;
}
.arc-text {
  display: grid;
  min-width: 0;
  gap: 2px;
  padding: 0 6px;
}
.arc-name,
.arc-meta {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.arc-name {
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
}
.arc-meta {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
.arc-go {
  position: absolute;
  top: 12px;
  right: 12px;
  display: grid;
  width: 28px;
  height: 28px;
  place-items: center;
  border-radius: 8px;
  background: rgb(255 255 255 / 0.2);
  backdrop-filter: blur(14px) saturate(1.5);
  color: #fff;
  opacity: 0;
  scale: 0.9;
  transition:
    opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.arc:is(:hover, :focus-visible) .arc-go {
  opacity: 1;
  scale: 1;
}
@media (prefers-reduced-motion: reduce) {
  .arc-go {
    transition: none;
  }
}
</style>
