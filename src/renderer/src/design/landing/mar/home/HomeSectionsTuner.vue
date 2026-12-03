<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ChevronRight, GripVertical } from 'lucide-vue-next'
import Switch from '../../ui/Switch.vue'
import {
  homeSectionLabel,
  homeSectionSlots,
  moveHomeSection,
  setHomeSectionShown,
  type HomeSectionId
} from './homeSections'

const root = ref<HTMLElement>()

const OPEN_KEY = 'comfy.design.mar.homeSectionsOpen'
function readOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1'
  } catch {
    return false
  }
}
const open = ref(readOpen())
watch(open, (v) => {
  try {
    localStorage.setItem(OPEN_KEY, v ? '1' : '0')
  } catch {
    return
  }
})
const summary = computed(() =>
  homeSectionSlots.value
    .filter((s) => s.shown)
    .map((s) => homeSectionLabel(s.id))
    .join(' · ')
)
const announcement = ref('')

interface Drag {
  id: HomeSectionId
  pointerId: number
  startY: number
  startIndex: number
  pitch: number
  y: number
}
const drag = ref<Drag | null>(null)

const indexOf = (id: HomeSectionId): number => homeSectionSlots.value.findIndex((s) => s.id === id)

function rowPitch(): number {
  const rows = root.value?.querySelectorAll<HTMLElement>('[data-section-row]')
  const first = rows?.[0]
  const second = rows?.[1]
  if (!first) return 34
  if (!second) return first.offsetHeight
  return second.offsetTop - first.offsetTop
}

function announce(id: HomeSectionId): void {
  const total = homeSectionSlots.value.length
  announcement.value = `${homeSectionLabel(id)}, position ${indexOf(id) + 1} of ${total}`
}

function startDrag(e: PointerEvent, id: HomeSectionId): void {
  if (e.button !== 0) return
  e.preventDefault()
  ;(e.currentTarget as HTMLElement).setPointerCapture(e.pointerId)
  drag.value = {
    id,
    pointerId: e.pointerId,
    startY: e.clientY,
    startIndex: indexOf(id),
    pitch: rowPitch(),
    y: e.clientY
  }
}

function moveDrag(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  d.y = e.clientY
  const from = indexOf(d.id)
  const wanted = d.startIndex + Math.round((d.y - d.startY) / d.pitch)
  const to = Math.max(0, Math.min(homeSectionSlots.value.length - 1, wanted))
  if (to !== from) moveHomeSection(from, to)
}

function endDrag(e: PointerEvent): void {
  const d = drag.value
  if (!d || e.pointerId !== d.pointerId) return
  drag.value = null
  announce(d.id)
}

async function focusRow(id: HomeSectionId): Promise<void> {
  await nextTick()
  root.value?.querySelector<HTMLElement>(`[data-section-row="${id}"]`)?.focus()
}

function onKey(e: KeyboardEvent, id: HomeSectionId): void {
  if (!e.altKey || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
  e.preventDefault()
  const from = indexOf(id)
  moveHomeSection(from, from + (e.key === 'ArrowUp' ? -1 : 1))
  announce(id)
  void focusRow(id)
}
</script>

<template>
  <div ref="root" class="flex flex-col gap-1.5">
    <button
      type="button"
      class="hs-toggle flex h-8 w-full items-center gap-1.5 rounded-[7px] bg-secondary-background pr-2 pl-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
      :aria-expanded="open"
      data-testid="home-sections-toggle"
      @click="open = !open"
    >
      <ChevronRight
        :size="14"
        class="hs-chev shrink-0 text-subtle-foreground"
        :class="open && 'is-open'"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 truncate text-sm text-muted-foreground">{{ summary }}</span>
    </button>
    <TransitionGroup
      v-if="open"
      tag="ul"
      name="hs-move"
      aria-label="Home sections, in order. Alt+Up or Alt+Down moves the focused section."
      class="hs-list flex flex-col gap-0.5"
      :class="drag && 'is-dragging'"
    >
      <li
        v-for="s in homeSectionSlots"
        :key="s.id"
        :data-section-row="s.id"
        tabindex="0"
        :aria-label="`${homeSectionLabel(s.id)}, ${s.shown ? 'shown' : 'hidden'}`"
        :data-testid="`home-section-${s.id}`"
        class="hs-row flex h-8 items-center gap-1.5 rounded-[7px] bg-secondary-background pr-2 pl-0.5 outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
        :class="drag?.id === s.id && 'is-lifted'"
        @keydown="onKey($event, s.id)"
      >
        <span
          class="hs-grip grid h-7 w-6 shrink-0 cursor-grab touch-none place-items-center rounded-[5px] text-subtle-foreground hover:text-base-foreground"
          :aria-hidden="true"
          :title="`Drag to move ${homeSectionLabel(s.id)}`"
          @pointerdown="startDrag($event, s.id)"
          @pointermove="moveDrag"
          @pointerup="endDrag"
          @pointercancel="endDrag"
        >
          <GripVertical :size="14" />
        </span>
        <span
          class="min-w-0 flex-1 truncate text-sm"
          :class="s.shown ? 'text-base-foreground' : 'text-subtle-foreground line-through'"
          >{{ homeSectionLabel(s.id) }}</span
        >
        <Switch
          :model-value="s.shown"
          :aria-label="`Show ${homeSectionLabel(s.id)}`"
          @update:model-value="setHomeSectionShown(s.id, $event)"
        />
      </li>
    </TransitionGroup>
    <p v-if="open" class="text-xs leading-5 text-subtle-foreground">
      Drag to reorder. The greeting stays on top.
    </p>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.hs-chev {
  transition: transform 160ms ease;
}
.hs-chev.is-open {
  transform: rotate(90deg);
}
.hs-move-move {
  transition: transform 160ms cubic-bezier(0.2, 0, 0, 1);
}
.hs-list.is-dragging,
.hs-list.is-dragging .hs-grip {
  cursor: grabbing;
  user-select: none;
}
.hs-row.is-lifted {
  position: relative;
  z-index: 1;
  background: var(--color-secondary-background-hover);
  box-shadow: 0 6px 18px rgb(0 0 0 / 0.28);
}
@media (prefers-reduced-motion: reduce) {
  .hs-move-move {
    transition: none;
  }
}
</style>
