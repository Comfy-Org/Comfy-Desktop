<script setup lang="ts">
import { CATALOG_NAME } from '../shell/catalogNames'
import { computed, nextTick, ref } from 'vue'
import { ArrowLeft, GripVertical, House, Plus, RotateCcw, Trash2 } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import MarSeg from '../pages/MarSeg.vue'
import MarSearchField from '../pages/MarSearchField.vue'
import { workflowThumb, type HubWorkflow } from '../explore/hubWorkflows'
import {
  CURATED_ROWS,
  HEAVY_FIRST_GB,
  HOME_ROW_PICKS,
  downloadSize,
  isHeavy
} from '../explore/hubCatalog'
import {
  addCurated,
  addableTo,
  curated,
  curatedAtDefault,
  curatedRowById,
  curatedWorkflows,
  moveCurated,
  removeCurated,
  resetCurated
} from '../explore/curatedRows'
import { ccc, closeCcc, previewHome } from './ccc'

const rows = computed(() =>
  CURATED_ROWS.map((r) => ({ value: r.id, label: r.label, count: curated[r.id].length }))
)
const row = computed(() => curatedRowById(ccc.row))
const items = computed(() => curatedWorkflows(ccc.row))
const MEDIA: Record<HubWorkflow['media'], string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  '3d': '3D'
}

const query = ref('')
const addable = computed(() => {
  const q = query.value.trim().toLowerCase()
  return addableTo(ccc.row).filter(
    (w) => !q || `${w.title} ${w.family} ${w.id}`.toLowerCase().includes(q)
  )
})

const list = ref<HTMLElement>()
const announcement = ref('')
interface Drag {
  id: string
  pointerId: number
  startY: number
  startIndex: number
  pitch: number
}
const drag = ref<Drag | null>(null)
const indexOf = (id: string): number => curated[ccc.row].indexOf(id)

function pitch(): number {
  const all = list.value?.querySelectorAll<HTMLElement>('[data-ccc-row]')
  const a = all?.[0]
  const b = all?.[1]
  if (!a) return 56
  return b ? b.offsetTop - a.offsetTop : a.offsetHeight
}

function announce(id: string): void {
  const w = items.value.find((x) => x.id === id)
  announcement.value = `${w?.title ?? id}, position ${indexOf(id) + 1} of ${items.value.length}`
}

function startDrag(e: PointerEvent, id: string): void {
  if (e.button !== 0) return
  e.preventDefault()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag.value = {
    id,
    pointerId: e.pointerId,
    startY: e.clientY,
    startIndex: indexOf(id),
    pitch: pitch()
  }
}

function moveDrag(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  const wanted = d.startIndex + Math.round((e.clientY - d.startY) / d.pitch)
  const to = Math.max(0, Math.min(curated[ccc.row].length - 1, wanted))
  const from = indexOf(d.id)
  if (to !== from) moveCurated(ccc.row, from, to)
}

function endDrag(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  drag.value = null
  announce(d.id)
}

async function onKey(e: KeyboardEvent, id: string): Promise<void> {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
  e.preventDefault()
  const from = indexOf(id)
  moveCurated(ccc.row, from, from + (e.key === 'ArrowUp' ? -1 : 1))
  announce(id)
  await nextTick()
  list.value?.querySelector<HTMLElement>(`[data-ccc-row="${id}"]`)?.focus()
}

function onEscape(e: KeyboardEvent): void {
  if (e.key === 'Escape' && !drag.value) closeCcc()
}
</script>

<template>
  <div
    class="ccc fixed inset-0 z-60 flex flex-col bg-app-background text-base-foreground"
    role="dialog"
    aria-modal="true"
    aria-label="CCC, Home workflows"
    data-ccc
    @keydown="onEscape"
  >
    <header class="ccc-bar">
      <span class="ccc-mark">CCC</span>
      <span class="text-sm text-muted-foreground">Comfy Control Center</span>
      <span class="text-xs leading-5 text-subtle-foreground" aria-hidden="true">/</span>
      <span class="text-sm text-muted-foreground">Desktop</span>
      <span class="text-xs leading-5 text-subtle-foreground" aria-hidden="true">/</span>
      <span class="text-sm">Home workflows</span>
      <span class="ccc-mock">Mock for reference</span>
      <span class="ml-auto flex items-center gap-2">
        <Button variant="ghost" size="sm" @click="closeCcc"
          ><ArrowLeft :size="14" />Back to prototype</Button
        >
      </span>
    </header>

    <main class="ccc-main">
      <div class="ccc-head">
        <div class="min-w-0">
          <h1 class="ccc-title">Home workflows</h1>
          <p class="text-sm text-muted-foreground">
            Home's {{ CATALOG_NAME }} row takes the first {{ HOME_ROW_PICKS.new }} New models, then
            the first {{ HOME_ROW_PICKS.trending }} Trending picks. The three lists also sort
            Recommended on the {{ CATALOG_NAME }} page. Native workflows only. Over
            {{ HEAVY_FIRST_GB }} GB never leads a row: Home shows the next one first.
          </p>
        </div>
        <div class="flex shrink-0 items-center gap-2">
          <Button
            variant="ghost"
            size="md"
            :disabled="curatedAtDefault()"
            data-ccc-reset
            @click="resetCurated"
            ><RotateCcw :size="14" />Reset</Button
          >
          <Button variant="primary" size="md" data-ccc-preview @click="previewHome"
            ><House :size="14" />Preview Home</Button
          >
        </div>
      </div>

      <MarSeg v-model="ccc.row" :options="rows" label="Home row" />

      <div class="ccc-cols">
        <section class="ccc-panel" :aria-label="`${row.label}, in order`">
          <div class="ccc-panel-head">
            <span>{{ row.label }}</span>
            <span class="text-subtle-foreground">{{ items.length }} workflows</span>
          </div>
          <ol ref="list" class="ccc-list" :class="drag && 'is-dragging'">
            <li
              v-for="(w, i) in items"
              :key="w.id"
              :data-ccc-row="w.id"
              tabindex="0"
              class="ccc-row"
              :class="drag?.id === w.id && 'is-lifted'"
              :aria-label="`${i + 1}. ${w.title}. Alt+Up or Alt+Down moves it.`"
              @keydown="onKey($event, w.id)"
            >
              <span
                class="ccc-grip"
                aria-hidden="true"
                :title="`Drag to move ${w.title}`"
                @pointerdown="startDrag($event, w.id)"
                @pointermove="moveDrag"
                @pointerup="endDrag"
                @pointercancel="endDrag"
                ><GripVertical :size="14"
              /></span>
              <span class="ccc-pos">{{ i + 1 }}</span>
              <img class="ccc-thumb" :src="workflowThumb(w.id)" alt="" loading="lazy" />
              <span class="flex min-w-0 flex-1 flex-col">
                <span class="truncate text-sm font-medium">{{ w.title }}</span>
                <span class="truncate text-xs text-subtle-foreground">{{ w.id }}</span>
              </span>
              <span v-if="i === 0 && isHeavy(w) && items.some((x) => !isHeavy(x))" class="ccc-flag"
                >Not first on Home</span
              >
              <span class="ccc-cell">{{ MEDIA[w.media] }}</span>
              <span class="ccc-cell is-num" :class="isHeavy(w) && 'is-heavy'">{{
                downloadSize(w) ?? 'Nothing to download'
              }}</span>
              <Button
                variant="ghost"
                size="icon-sm"
                :aria-label="`Remove ${w.title} from ${row.label}`"
                @click="removeCurated(ccc.row, w.id)"
                ><Trash2 :size="14"
              /></Button>
            </li>
          </ol>
          <p class="sr-only" aria-live="polite">{{ announcement }}</p>
        </section>

        <section class="ccc-panel" :aria-label="`Add to ${row.label}`">
          <div class="ccc-panel-head">
            <span>Add to {{ row.label }}</span>
          </div>
          <MarSearchField v-model="query" placeholder="Search native workflows" class="mb-2" />
          <ul class="ccc-add">
            <li v-for="w in addable" :key="w.id" class="ccc-add-row">
              <img class="ccc-thumb is-small" :src="workflowThumb(w.id)" alt="" loading="lazy" />
              <span class="min-w-0 flex-1 truncate text-sm">{{ w.title }}</span>
              <span class="ccc-cell is-num">{{ downloadSize(w) ?? '–' }}</span>
              <Button
                variant="subtle"
                size="sm"
                :aria-label="`Add ${w.title} to ${row.label}`"
                @click="addCurated(ccc.row, w.id)"
                ><Plus :size="13" />Add</Button
              >
            </li>
          </ul>
        </section>
      </div>
    </main>
  </div>
</template>

<style scoped>
.ccc-bar {
  display: flex;
  height: 48px;
  flex-shrink: 0;
  align-items: center;
  gap: 8px;
  padding: 0 16px;
  border-bottom: 1px solid var(--color-border-default);
}
.ccc-mark {
  display: inline-grid;
  height: 22px;
  place-items: center;
  padding: 0 6px;
  border-radius: 5px;
  background: var(--color-inverted-background);
  color: var(--color-inverted-foreground);
  font-size: var(--text-xs);
  font-weight: 700;
  letter-spacing: 0.04em;
}
.ccc-mock {
  margin-left: 6px;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
}
.ccc-main {
  display: flex;
  min-height: 0;
  flex: 1;
  flex-direction: column;
  gap: 16px;
  overflow-y: auto;
  padding: 24px 32px 32px;
}
.ccc-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 24px;
}
.ccc-title {
  margin: 0 0 4px;
  font-size: var(--text-xl);
  font-weight: 600;
  line-height: 28px;
}
.ccc-cols {
  display: grid;
  min-height: 0;
  align-items: start;
  grid-template-columns: minmax(0, 1fr) 380px;
  gap: 16px;
}
.ccc-panel {
  display: flex;
  min-width: 0;
  flex-direction: column;
  padding: 12px;
  border: 1px solid var(--color-border-default);
  border-radius: var(--radius-card);
  background: var(--color-card-background);
}
.ccc-panel-head {
  display: flex;
  height: 28px;
  align-items: center;
  justify-content: space-between;
  margin-bottom: 8px;
  padding: 0 4px;
  font-size: var(--text-sm);
  font-weight: 500;
}
.ccc-list,
.ccc-add {
  display: flex;
  flex-direction: column;
  gap: 2px;
  margin: 0;
  padding: 0;
  list-style: none;
}
.ccc-add {
  max-height: 560px;
  overflow-y: auto;
}
.ccc-row {
  display: flex;
  height: 54px;
  align-items: center;
  gap: 10px;
  padding: 0 8px 0 2px;
  border-radius: var(--radius-control);
  outline: none;
}
.ccc-row:hover {
  background: var(--color-secondary-background);
}
.ccc-row:focus-visible {
  box-shadow: inset 0 0 0 2px var(--color-border-focus);
}
.ccc-row.is-lifted {
  position: relative;
  z-index: 1;
  background: var(--color-secondary-background-hover);
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.28);
}
.ccc-list.is-dragging,
.ccc-list.is-dragging .ccc-grip {
  cursor: grabbing;
  user-select: none;
}
.ccc-grip {
  display: grid;
  width: 22px;
  height: 32px;
  flex-shrink: 0;
  place-items: center;
  color: var(--color-subtle-foreground);
  cursor: grab;
  touch-action: none;
}
.ccc-grip:hover {
  color: var(--color-base-foreground);
}
.ccc-pos {
  width: 16px;
  flex-shrink: 0;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.ccc-thumb {
  width: 56px;
  height: 40px;
  flex-shrink: 0;
  border-radius: 6px;
  background: var(--color-secondary-background);
  object-fit: cover;
}
.ccc-thumb.is-small {
  width: 40px;
  height: 30px;
}
.ccc-cell {
  width: 52px;
  flex-shrink: 0;
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
}
.ccc-cell.is-num {
  width: 120px;
  font-variant-numeric: tabular-nums;
  text-align: right;
}
.ccc-add .ccc-cell.is-num {
  width: 60px;
}
.ccc-cell.is-heavy {
  color: var(--color-base-foreground);
}
.ccc-flag {
  flex-shrink: 0;
  padding: 1px 8px;
  border-radius: 999px;
  background: var(--color-secondary-background);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
}
.ccc-add-row {
  display: flex;
  height: 42px;
  align-items: center;
  gap: 10px;
  padding: 0 4px;
  border-radius: var(--radius-control);
}
.ccc-add-row:hover {
  background: var(--color-secondary-background);
}
</style>
