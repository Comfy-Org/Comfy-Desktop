<script setup lang="ts">
import WorkflowCover from '../brand/WorkflowCover.vue'
import { cover, isBranded, type RecentsCover } from '../cover'
import type { FitRecent } from './homeLayout'

const { item, coverKind } = defineProps<{ item: FitRecent; coverKind?: RecentsCover }>()
</script>

<template>
  <span class="hf-thumb">
    <WorkflowCover
      v-if="!item.app && (coverKind ? coverKind === 'generic' : isBranded(cover.id))"
      :name="item.title"
    />
    <img v-else :src="item.src" alt="" loading="lazy" draggable="false" />
  </span>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .hf-thumb {
  position: relative;
  display: block;
  overflow: hidden;
  background: var(--color-secondary-background);
}
:root .proto-ui.proto-ui.proto-ui .hf-thumb > :is(img, .wfc) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
</style>
