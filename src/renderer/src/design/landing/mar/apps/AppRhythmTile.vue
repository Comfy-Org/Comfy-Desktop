<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import { ArrowUpRight, Workflow } from 'lucide-vue-next'
import PremiumCrown from '../PremiumCrown.vue'
import CardBadges from '../CardBadges.vue'
import { cardBadge } from '../cardBadge'

/**
 * One app in the Apps gallery's Rhythm layout (Firefly's Quick actions):
 * a square picture with the app's name on it, bottom left. On hover the
 * picture grows a little inside its frame and turns into what the app
 * made (a video plays), the name rises and its one line fades in under
 * it, and Home's corner arrow fades in at the top right. Opacity and
 * transform only.
 */
const {
  name,
  blurb,
  thumb,
  preview,
  video,
  big = false,
  wide = false,
  download,
  premium = false,
  meta,
  place
} = defineProps<{
  name: string
  blurb: string
  thumb: string
  /** What the app made: shown on hover over the thumbnail. */
  preview?: string
  video?: string
  big?: boolean
  wide?: boolean
  download?: string
  premium?: boolean
  meta?: string
  /** Its place in the catalog grid, for the Card badges tweak. */
  place?: number
}>()

const RETRY_MS = 1500
const loaded = ref(false)
const failed = ref(false)
const attempt = ref(0)
let retry: ReturnType<typeof setTimeout> | undefined
function coverFailed(): void {
  if (attempt.value > 0) {
    failed.value = true
    return
  }
  retry = setTimeout(() => attempt.value++, RETRY_MS)
}
onBeforeUnmount(() => clearTimeout(retry))

function play(e: MouseEvent, on: boolean): void {
  const v = (e.currentTarget as HTMLElement).querySelector('video')
  if (!v) return
  if (on && !matchMedia('(prefers-reduced-motion: reduce)').matches) void v.play().catch(() => {})
  else {
    v.pause()
    v.currentTime = 0
  }
}
</script>

<template>
  <div
    :class="['mar-rt', big && 'is-big', wide && 'is-wide', loaded && 'is-loaded']"
    @mouseenter="play($event, true)"
    @mouseleave="play($event, false)"
  >
    <span class="mar-rt-pic">
      <img
        :key="attempt"
        class="mar-rt-cover"
        :src="thumb"
        alt=""
        loading="lazy"
        @load="loaded = true"
        @error="coverFailed"
      />
      <Workflow v-if="failed" class="mar-rt-broken" :size="24" aria-hidden="true" />
      <img v-if="preview" class="mar-rt-after" :src="preview" alt="" loading="lazy" />
      <video v-if="video" class="mar-rt-after" :src="video" muted loop playsinline preload="none" />
    </span>
    <span class="mar-rt-go" aria-hidden="true"
      ><ArrowUpRight :size="16" :stroke-width="2.25"
    /></span>
    <CardBadges v-if="place !== undefined && cardBadge.id !== 'off'" :index="place" />
    <span v-else-if="premium" class="mar-rt-crown"><PremiumCrown /></span>
    <span class="mar-rt-text" :class="[download && 'has-size', meta && 'has-meta']">
      <span class="mar-rt-name" :title="name">{{ name }}</span>
      <span v-if="meta" class="mar-rt-meta" data-card-meta>{{ meta }}</span>
      <span v-else class="mar-rt-blurb" :title="blurb">{{ blurb }}</span>
    </span>
    <span
      v-if="download"
      class="mar-rt-size"
      :title="`Downloads ${download} of models`"
      data-download-size
      >{{ download }}</span
    >
  </div>
</template>

<style scoped>
.mar-rt {
  --ease: cubic-bezier(0.22, 1, 0.36, 1);
  position: relative;
  display: block;
  overflow: hidden;
  aspect-ratio: 1;
  border-radius: var(--radius-card);
  background: var(--color-secondary-background);
  color: #fff;
  cursor: pointer;
  outline: none;
}
.mar-rt.is-wide {
  aspect-ratio: 505 / 316;
}
.mar-rt:not(.is-loaded) .mar-rt-pic {
  animation: mar-rt-pulse 1.6s ease-in-out infinite;
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
@keyframes mar-rt-pulse {
  50% {
    opacity: 0.5;
  }
}
.mar-rt-cover {
  opacity: 0;
  transition: opacity 300ms var(--ease);
}
.mar-rt.is-loaded .mar-rt-cover {
  opacity: 1;
}
.mar-rt-pic > .mar-rt-broken {
  inset: 50% auto auto 50%;
  width: 24px;
  height: 24px;
  color: var(--color-subtle-foreground);
  transform: translate(-50%, -50%);
}
.mar-rt::after {
  position: absolute;
  inset: 0;
  background: linear-gradient(to top, rgb(0 0 0 / 0.66), transparent 46%);
  content: '';
  pointer-events: none;
}
.mar-rt:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.mar-rt-pic {
  position: absolute;
  inset: 0;
  transition: transform 600ms var(--ease);
}
.mar-rt-pic > * {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  object-fit: cover;
}
.mar-rt-after {
  opacity: 0;
  transition: opacity 450ms var(--ease);
}
.mar-rt:is(:hover, :focus-visible) .mar-rt-pic {
  transform: scale(1.04);
}
.mar-rt:is(:hover, :focus-visible) .mar-rt-after {
  opacity: 1;
}
/* Home's corner arrow (the workflow carousel's front card). */
.mar-rt-go {
  position: absolute;
  z-index: 1;
  top: 12px;
  right: 12px;
  display: grid;
  width: 32px;
  height: 32px;
  place-items: center;
  border-radius: 9px;
  background: rgb(255 255 255 / 0.2);
  backdrop-filter: blur(14px) saturate(1.5);
  color: #fff;
  opacity: 0;
  transform: scale(0.9);
  transition:
    opacity 300ms var(--ease),
    transform 300ms var(--ease);
}
.mar-rt:is(:hover, :focus-visible) .mar-rt-go {
  opacity: 1;
  transform: none;
  transition-delay: 100ms;
}
.mar-rt-text {
  position: absolute;
  z-index: 1;
  right: 14px;
  bottom: 12px;
  left: 14px;
  display: grid;
}
.mar-rt.is-big .mar-rt-text {
  right: 16px;
  bottom: 14px;
  left: 16px;
}
.mar-rt-text.has-size {
  right: 72px;
}
.mar-rt-size {
  position: absolute;
  z-index: 1;
  right: 14px;
  bottom: 12px;
  color: rgb(255 255 255 / 0.62);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  line-height: 1.3;
  white-space: nowrap;
}
.mar-rt.is-big .mar-rt-size {
  right: 16px;
  bottom: 14px;
  font-size: var(--text-xs);
}
.mar-rt-name,
.mar-rt-blurb {
  grid-area: 1 / 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  transition:
    opacity 300ms var(--ease),
    transform 300ms var(--ease);
}
.mar-rt-name {
  font-size: var(--text-sm);
  font-weight: 600;
  line-height: 1.3;
}
.mar-rt.is-big .mar-rt-name {
  font-size: var(--text-base);
}
.mar-rt-blurb {
  align-self: end;
  color: rgb(255 255 255 / 0.78);
  font-size: var(--text-xs);
  opacity: 0;
  transform: translateY(6px);
}
.mar-rt:is(:hover, :focus-visible) .mar-rt-text:not(.has-meta) .mar-rt-name {
  transform: translateY(-17px);
}
.mar-rt-text.has-meta {
  gap: 2px;
}
.mar-rt-text.has-meta .mar-rt-name {
  grid-area: auto;
}
.mar-rt-meta {
  overflow: hidden;
  color: rgb(255 255 255 / 0.72);
  font-size: var(--text-xs);
  line-height: 1.3;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-rt.is-big .mar-rt-meta {
  font-size: var(--text-xs);
}
.mar-rt-crown {
  display: flex;
  position: absolute;
  z-index: 1;
  top: 12px;
  left: 12px;
}
.mar-rt:is(:hover, :focus-visible) .mar-rt-blurb {
  opacity: 1;
  transform: none;
}
@media (prefers-reduced-motion: reduce) {
  .mar-rt:not(.is-loaded) .mar-rt-pic {
    animation: none;
  }
  .mar-rt-pic,
  .mar-rt-cover,
  .mar-rt-go,
  .mar-rt-after,
  .mar-rt-name,
  .mar-rt-blurb {
    transition-duration: 0.01ms;
  }
}
</style>
