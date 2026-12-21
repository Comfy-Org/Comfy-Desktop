<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { Plus } from 'lucide-vue-next'
import { useElementSize } from '@vueuse/core'
import AppRhythmTile from '../apps/AppRhythmTile.vue'
import type { AssetView } from '../assets/AssetLayoutMenu.vue'
import type { Tile } from './hubBrowse'

const {
  tiles,
  view,
  size,
  wide = false,
  request = false
} = defineProps<{
  tiles: Tile[]
  view: AssetView
  size: number
  wide?: boolean
  request?: boolean
}>()
const emit = defineEmits<{ open: [id: string]; request: [] }>()

const NARROW_PX = 900
const root = useTemplateRef<HTMLElement>('root')
const { width } = useElementSize(root)
const narrow = computed(() => width.value > 0 && width.value < NARROW_PX)

const COLS = [0, 5, 4, 3]
const cols = computed(() => COLS[size] ?? 4)
const rows = computed(() => {
  const out: { big: boolean; cols: number; items: Tile[] }[] = []
  for (let i = 0, big = true; i < tiles.length; big = !big) {
    const n = big || narrow.value ? cols.value - 1 : cols.value
    out.push({ big: big && !narrow.value, cols: n, items: tiles.slice(i, i + n) })
    i += n
  }
  return out
})
const requestThumbs = computed(() => tiles.slice(0, 3).map((t) => t.thumb))
</script>

<template>
  <div ref="root">
    <div v-if="view === 'rhythm'" class="mar-ex-rhythm">
      <div
        v-for="(row, r) in rows"
        :key="r"
        class="mar-ex-rhythm-row"
        :style="{ '--cols': row.cols }"
      >
        <AppRhythmTile
          v-for="t in row.items"
          :key="t.id"
          :name="t.name"
          :blurb="t.blurb"
          :thumb="t.thumb"
          :preview="t.preview"
          :video="t.video"
          :download="t.download"
          :premium="t.premium"
          :meta="t.meta"
          :place="tiles.indexOf(t)"
          :big="row.big"
          :wide
          role="button"
          tabindex="0"
          :aria-label="`Open ${t.name}`"
          @click="emit('open', t.id)"
          @keydown.enter="emit('open', t.id)"
          @keydown.space.prevent="emit('open', t.id)"
        />
      </div>
    </div>
    <div v-else class="mar-ex-rhythm-row is-grid" :style="{ '--cols': cols }">
      <AppRhythmTile
        v-for="(t, i) in tiles"
        :key="t.id"
        :name="t.name"
        :blurb="t.blurb"
        :thumb="t.thumb"
        :preview="t.preview"
        :video="t.video"
        :download="t.download"
        :premium="t.premium"
        :meta="t.meta"
        :place="i"
        :wide
        role="button"
        tabindex="0"
        :aria-label="`Open ${t.name}`"
        @click="emit('open', t.id)"
        @keydown.enter="emit('open', t.id)"
        @keydown.space.prevent="emit('open', t.id)"
      />
    </div>
    <button v-if="request" type="button" class="mar-ex-request" @click="emit('request')">
      <span class="mar-ex-request-thumbs" aria-hidden="true">
        <img v-for="src in requestThumbs" :key="src" :src="src" alt="" />
        <span class="mar-ex-request-plus"><Plus :size="16" :stroke-width="2" /></span>
      </span>
      <span class="flex min-w-0 flex-1 flex-col">
        <span class="text-sm font-semibold text-base-foreground">Missing an app?</span>
        <span class="text-sm text-muted-foreground"
          >Your ideas decide which apps we build next.</span
        >
      </span>
      <span class="mar-ex-request-ask">Ask for an app</span>
    </button>
  </div>
</template>

<style scoped>
.mar-ex-rhythm {
  display: flex;
  flex-direction: column;
  gap: 14px;
}
.mar-ex-rhythm-row {
  display: grid;
  grid-template-columns: repeat(var(--cols), minmax(0, 1fr));
  gap: 14px;
}
@media (max-width: 1100px) {
  .mar-ex-rhythm-row.is-grid {
    grid-template-columns: repeat(3, minmax(0, 1fr));
  }
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-request {
  display: flex;
  width: 100%;
  align-items: center;
  gap: 14px;
  margin-top: 24px;
  padding: 16px 18px;
  border-radius: var(--radius-card);
  background: color-mix(in oklch, var(--color-base-foreground) 5%, transparent);
  text-align: left;
  cursor: pointer;
  transition: background-color 200ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-request:hover {
  background: color-mix(in oklch, var(--color-base-foreground) 8%, transparent);
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-request:focus-visible {
  outline: none;
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.mar-ex-request-thumbs {
  display: flex;
  flex-shrink: 0;
}
.mar-ex-request-thumbs > * {
  width: 32px;
  height: 32px;
  border-radius: 999px;
}
.mar-ex-request-thumbs > img {
  margin-right: -8px;
  object-fit: cover;
  mask-image: radial-gradient(ellipse 58% 58% at 125% 50%, transparent 99%, #000 100%);
}
.mar-ex-request-plus {
  display: grid;
  place-items: center;
  background: color-mix(
    in oklch,
    var(--color-base-foreground) 24%,
    var(--color-content-background)
  );
  color: var(--color-base-foreground);
}
.mar-ex-request-ask {
  display: inline-flex;
  height: 32px;
  flex-shrink: 0;
  align-items: center;
  padding: 0 12px;
  border-radius: 9px;
  background: color-mix(in oklch, var(--color-base-foreground) 10%, transparent);
  font-size: var(--text-sm);
  font-weight: 500;
  white-space: nowrap;
}
.mar-ex-request:hover .mar-ex-request-ask {
  background: color-mix(in oklch, var(--color-base-foreground) 16%, transparent);
}
</style>
