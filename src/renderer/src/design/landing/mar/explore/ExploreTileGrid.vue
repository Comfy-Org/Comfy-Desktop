<script setup lang="ts">
import { computed } from 'vue'
import AppRhythmTile from '../apps/AppRhythmTile.vue'
import type { AssetView } from '../assets/AssetLayoutMenu.vue'
import type { Tile } from './hubBrowse'

const { tiles, view, size } = defineProps<{ tiles: Tile[]; view: AssetView; size: number }>()
const emit = defineEmits<{ open: [id: string] }>()

const COLS = [0, 5, 4, 3]
const cols = computed(() => COLS[size] ?? 4)
const rows = computed(() => {
  const out: { big: boolean; cols: number; items: Tile[] }[] = []
  for (let i = 0, big = true; i < tiles.length; big = !big) {
    const n = big ? cols.value - 1 : cols.value
    out.push({ big, cols: n, items: tiles.slice(i, i + n) })
    i += n
  }
  return out
})
</script>

<template>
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
        :big="row.big"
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
      v-for="t in tiles"
      :key="t.id"
      :name="t.name"
      :blurb="t.blurb"
      :thumb="t.thumb"
      :preview="t.preview"
      :video="t.video"
      role="button"
      tabindex="0"
      :aria-label="`Open ${t.name}`"
      @click="emit('open', t.id)"
      @keydown.enter="emit('open', t.id)"
      @keydown.space.prevent="emit('open', t.id)"
    />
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
</style>
