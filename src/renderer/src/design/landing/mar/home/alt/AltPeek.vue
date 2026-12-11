<script setup lang="ts">
import { isClip } from './altFit'

const { src } = defineProps<{ src: string }>()
</script>

<template>
  <span class="apk" aria-hidden="true">
    <video v-if="isClip(src)" :src muted playsinline preload="metadata" draggable="false" />
    <img v-else :src alt="" loading="lazy" draggable="false" />
  </span>
</template>

<style>
.apk {
  position: relative;
  display: block;
  overflow: hidden;
  aspect-ratio: 1;
  border-radius: 8px;
  background: var(--color-secondary-background);
}
.apk > :is(img, video) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
}
</style>
