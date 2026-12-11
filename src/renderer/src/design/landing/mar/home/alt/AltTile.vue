<script setup lang="ts">
import { ref } from 'vue'
import { ArrowUpRight } from 'lucide-vue-next'
import { reducedMotion } from '../../userStates/examples'
import type { ArcItem } from '../../userStates/arcItems'
import { isClip } from './altFit'

const {
  item,
  tag = '',
  active = false,
  quiet = false
} = defineProps<{
  item: ArcItem
  tag?: string
  active?: boolean
  quiet?: boolean
}>()
const emit = defineEmits<{ hover: [item: ArcItem] }>()

const on = ref(false)
const el = ref<HTMLElement>()

function play(yes: boolean): void {
  on.value = yes
  const video = el.value?.querySelector('video')
  if (!video) return
  if (yes && !reducedMotion()) void video.play().catch(() => {})
  else {
    video.pause()
    video.currentTime = 0
  }
}
function enter(): void {
  play(true)
  emit('hover', item)
}
</script>

<template>
  <button
    ref="el"
    type="button"
    class="at"
    :class="[active && 'is-active', quiet && 'is-quiet']"
    :aria-label="`Open ${item.label}: ${item.does}`"
    @click="item.open()"
    @pointerenter="enter"
    @pointerleave="play(false)"
    @focus="enter"
    @blur="play(false)"
  >
    <video
      v-if="isClip(item.src)"
      :src="item.src"
      muted
      loop
      playsinline
      preload="metadata"
      draggable="false"
    />
    <img
      v-else
      :src="item.src"
      alt=""
      draggable="false"
      loading="lazy"
      :style="item.focus && { objectPosition: `${item.focus[0]} 50%` }"
    />
    <img
      v-if="item.after && !isClip(item.src)"
      :src="item.after"
      alt=""
      draggable="false"
      loading="lazy"
      class="at-after"
      :class="on && 'is-on'"
      :style="item.focus && { objectPosition: `${item.focus[1]} 50%` }"
    />
    <span class="at-scrim" aria-hidden="true" />
    <span class="at-top" aria-hidden="true" />
    <span v-if="tag" class="at-tag">{{ tag }}</span>
    <span class="at-cta" aria-hidden="true"><ArrowUpRight :size="16" :stroke-width="2.25" /></span>
    <span v-if="!quiet" class="at-name">
      <span class="at-title">{{ item.label }}</span>
      <span class="at-does">{{ item.does }}</span>
    </span>
  </button>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .at {
  position: relative;
  display: block;
  width: 100%;
  aspect-ratio: 1;
  overflow: hidden;
  padding: 0;
  border-radius: var(--radius-card);
  background: var(--color-card-background);
  outline: none;
  cursor: pointer;
  isolation: isolate;
}
:root .proto-ui.proto-ui.proto-ui .at:focus-visible::after {
  position: absolute;
  inset: 0;
  z-index: 3;
  border-radius: inherit;
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
  content: '';
}
.at > :is(img, video) {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
  pointer-events: none;
  transition: scale 500ms cubic-bezier(0.22, 1, 0.36, 1);
}
.at:is(:hover, :focus-visible, .is-active) > :is(img, video) {
  scale: 1.03;
}
@property --at-sweep {
  syntax: '<percentage>';
  inherits: false;
  initial-value: -40%;
}
.at > .at-after {
  --at-sweep: -40%;
  mask-image: linear-gradient(
    100deg,
    #000 calc(var(--at-sweep) - 18%),
    transparent calc(var(--at-sweep) + 18%)
  );
  transition:
    --at-sweep 900ms cubic-bezier(0.645, 0.045, 0.355, 1),
    scale 500ms cubic-bezier(0.22, 1, 0.36, 1);
}
.at > .at-after.is-on {
  --at-sweep: 140%;
}
.at-scrim {
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgb(0 0 0 / 0.75), rgb(0 0 0 / 0.4) 30%, transparent 55%);
  pointer-events: none;
}
.at.is-quiet .at-scrim {
  opacity: 0;
}
.at-top {
  position: absolute;
  inset: 0 0 auto;
  height: 45%;
  background: linear-gradient(to bottom, rgb(0 0 0 / 0.5), rgb(0 0 0 / 0.2) 55%, transparent);
  opacity: 0;
  pointer-events: none;
  transition: opacity 300ms ease;
}
.at:is(:hover, :focus-visible, .is-active) .at-top {
  opacity: 1;
}
.at-tag {
  position: absolute;
  top: 10px;
  left: 10px;
  padding: 3px 8px;
  border-radius: 999px;
  background: rgb(0 0 0 / 0.42);
  backdrop-filter: blur(12px);
  color: rgb(255 255 255 / 0.86);
  font-size: 11px;
  font-weight: 500;
  line-height: 14px;
  pointer-events: none;
}
.at-cta {
  position: absolute;
  top: 10px;
  right: 10px;
  display: grid;
  width: 30px;
  height: 30px;
  place-items: center;
  border-radius: 9px;
  background: rgb(255 255 255 / 0.2);
  backdrop-filter: blur(14px) saturate(1.5);
  color: #fff;
  opacity: 0;
  scale: 0.9;
  pointer-events: none;
  transition:
    opacity 300ms cubic-bezier(0.22, 1, 0.36, 1),
    scale 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.at:is(:hover, :focus-visible, .is-active) .at-cta {
  opacity: 1;
  scale: 1;
  transition-delay: 100ms;
}
.at-name {
  position: absolute;
  right: 12px;
  bottom: 12px;
  left: 12px;
  display: grid;
  color: #fff;
  text-align: left;
  pointer-events: none;
}
.at-name > span {
  grid-area: 1 / 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.at-title {
  font-size: var(--text-sm);
  font-weight: 500;
  line-height: 18px;
  transition: translate 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.at-does {
  align-self: end;
  color: rgb(255 255 255 / 0.7);
  font-size: var(--text-xs);
  line-height: 16px;
  opacity: 0;
  translate: 0 6px;
  transition:
    opacity 300ms cubic-bezier(0.22, 1, 0.36, 1),
    translate 300ms cubic-bezier(0.22, 1, 0.36, 1);
}
.at:is(:hover, :focus-visible, .is-active) .at-title {
  translate: 0 -17px;
}
.at:is(:hover, :focus-visible, .is-active) .at-does {
  opacity: 1;
  translate: 0 0;
}
@media (prefers-reduced-motion: reduce) {
  .at > :is(img, video),
  .at > .at-after,
  .at-cta,
  .at-name > span {
    transition: none;
  }
}
</style>
