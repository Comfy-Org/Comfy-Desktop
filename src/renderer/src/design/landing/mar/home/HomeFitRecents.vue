<script setup lang="ts">
import { computed } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import ScrollRow from '../../ui/ScrollRow.vue'
import WorkflowCard from '../WorkflowCard.vue'
import FitThumb from './FitThumb.vue'
import type { RecentsCover } from '../cover'
import type { FitRecent } from './homeLayout'

const {
  items,
  look,
  coverKind,
  max = 8,
  columns,
  min = 150
} = defineProps<{
  items: FitRecent[]
  look: 'mini' | 'list' | 'stack' | 'cards'
  coverKind?: RecentsCover
  max?: number
  columns?: number
  min?: number
}>()

const shown = computed(() => items.slice(0, max))
const line = (r: FitRecent): string => [r.meta, r.when].filter(Boolean).join(' · ')
</script>

<template>
  <ScrollRow v-if="look === 'cards'" :columns="columns ?? 6" :min class="hf-rec-cards">
    <WorkflowCard
      v-for="r in shown"
      :key="r.id"
      :src="r.src"
      :title="r.title"
      :meta="r.meta"
      :right="r.when"
      :app="r.app"
      :cover-kind="coverKind"
      @open="r.open()"
    />
  </ScrollRow>
  <div v-else-if="look === 'mini'" class="hf-mini-row">
    <button
      v-for="r in shown"
      :key="r.id"
      type="button"
      class="hf-mini"
      :aria-label="`Open ${r.title}, ${line(r)}`"
      @click="r.open()"
    >
      <FitThumb :item="r" :cover-kind="coverKind" class="hf-mini-thumb" />
      <span class="hf-mini-text">
        <span class="hf-rec-name">{{ r.title }}</span>
        <span class="hf-rec-meta">{{ line(r) }}</span>
      </span>
      <span class="hf-rec-go" aria-hidden="true"
        ><ArrowUpRight :size="14" :stroke-width="2.25"
      /></span>
    </button>
  </div>
  <ul v-else class="hf-rec-list" :class="`is-${look}`" :style="{ '--hf-rec-cols': columns ?? 1 }">
    <li v-for="r in shown" :key="r.id">
      <button
        type="button"
        class="hf-rec-item"
        :aria-label="`Open ${r.title}, ${line(r)}`"
        @click="r.open()"
      >
        <FitThumb :item="r" :cover-kind="coverKind" class="hf-rec-thumb" />
        <span class="hf-rec-text">
          <span class="hf-rec-name">{{ r.title }}</span>
          <span v-if="look === 'stack'" class="hf-rec-meta">{{ r.meta }}</span>
        </span>
        <span v-if="look === 'list'" class="hf-rec-build">{{ r.meta }}</span>
        <span class="hf-rec-end">
          <span class="hf-rec-when">{{ r.when }}</span>
          <span class="hf-rec-go" aria-hidden="true"
            ><ArrowUpRight :size="14" :stroke-width="2.25"
          /></span>
        </span>
      </button>
    </li>
  </ul>
</template>

<style>
.hf-mini-row {
  display: grid;
  grid-auto-columns: var(--hf-mini-w, clamp(208px, 21%, 264px));
  grid-auto-flow: column;
  gap: 10px;
  overflow-x: auto;
  overscroll-behavior-x: contain;
  scroll-snap-type: x mandatory;
  scrollbar-width: none;
}
.hf-mini-row::-webkit-scrollbar {
  display: none;
}
:root .proto-ui.proto-ui.proto-ui .hf-mini {
  position: relative;
  display: grid;
  height: 60px;
  min-width: 0;
  grid-template-columns: 64px minmax(0, 1fr);
  align-items: center;
  gap: 12px;
  padding: 6px 12px 6px 6px;
  border-radius: 12px;
  background: var(--color-card-background);
  text-align: left;
  outline: none;
  scroll-snap-align: start;
  transition: background-color 150ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hf-mini:hover {
  background: color-mix(
    in oklab,
    var(--color-card-background-hover) 40%,
    var(--color-card-background)
  );
}
:root .proto-ui.proto-ui.proto-ui .hf-mini:focus-visible,
:root .proto-ui.proto-ui.proto-ui .hf-rec-item:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
:root .proto-ui.proto-ui.proto-ui .hf-mini-thumb {
  width: 64px;
  height: 48px;
  border-radius: 8px;
}
.hf-mini-text,
.hf-rec-text {
  display: grid;
  min-width: 0;
  gap: 2px;
}
.hf-mini-text {
  padding-right: 18px;
}
.hf-rec-name,
.hf-rec-meta,
.hf-rec-build {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.hf-rec-name {
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
}
.hf-rec-meta,
.hf-rec-build,
.hf-rec-when {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
.hf-rec-when {
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
  transition: opacity 150ms ease;
}
.hf-rec-go {
  display: grid;
  width: 24px;
  height: 24px;
  place-items: center;
  border-radius: 7px;
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  color: var(--color-base-foreground);
  opacity: 0;
  scale: 0.9;
  transition:
    opacity 200ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 200ms cubic-bezier(0.22, 1, 0.36, 1);
}
.hf-mini .hf-rec-go {
  position: absolute;
  top: 6px;
  right: 6px;
}
:is(.hf-mini, .hf-rec-item):is(:hover, :focus-visible) .hf-rec-go {
  opacity: 1;
  scale: 1;
}
.hf-rec-list {
  display: grid;
  grid-template-columns: repeat(var(--hf-rec-cols), minmax(0, 1fr));
  column-gap: 20px;
  row-gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
:root .proto-ui.proto-ui.proto-ui .hf-rec-item {
  display: grid;
  width: 100%;
  height: 44px;
  grid-template-columns: 44px minmax(0, 1fr) minmax(0, 38%) auto;
  align-items: center;
  gap: 12px;
  padding: 0 8px 0 4px;
  border-radius: 10px;
  text-align: left;
  outline: none;
  transition: background-color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .hf-rec-list.is-stack .hf-rec-item {
  height: var(--hf-rec-row, 52px);
  grid-template-columns: 52px minmax(0, 1fr) auto;
}
:root .proto-ui.proto-ui.proto-ui .hf-rec-item:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .hf-rec-thumb {
  width: 44px;
  height: 32px;
  border-radius: 6px;
  box-shadow: inset 0 0 0 1px var(--color-border-default);
}
:root .proto-ui.proto-ui.proto-ui .hf-rec-list.is-stack .hf-rec-thumb {
  width: 52px;
  height: 38px;
  border-radius: 8px;
}
.hf-rec-end {
  display: grid;
  min-width: 24px;
  justify-items: end;
}
.hf-rec-end > * {
  grid-area: 1 / 1;
  align-self: center;
}
:is(.hf-rec-item):is(:hover, :focus-visible) .hf-rec-when {
  opacity: 0;
}
@media (prefers-reduced-motion: reduce) {
  .hf-rec-go,
  .hf-rec-when {
    transition: none;
  }
}
</style>
