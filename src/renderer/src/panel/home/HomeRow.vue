<script
  setup
  lang="ts"
  generic="Card extends Pick<AppCard, 'id' | 'title' | 'description' | 'badges'>"
>
import { onBeforeUnmount, reactive, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useEventListener, usePreferredReducedMotion } from '@vueuse/core'
import { ArrowUpRight, ImageOff } from '@lucide/vue'
import AppBadges from '../AppBadges.vue'
import { badgeDescriptionIds, glassPictureOf } from '../appCardBadges'
import CoverRotation from '../../components/CoverRotation.vue'
import type { AppCard, AppCover } from '../../types/ipc'

const DRAG_START_PIXELS = 6
const EDGE_TOLERANCE_PIXELS = 1
const WHEEL_LINE_PIXELS = 40
const HOVER_SCROLLBAR_CLASS =
  'pb-1.5 [--row-thumb:transparent] focus-within:[--row-thumb:rgb(255_255_255/0.25)] hover:[--row-thumb:rgb(255_255_255/0.25)] [&::-webkit-scrollbar]:h-1.5 [&::-webkit-scrollbar]:bg-transparent [&::-webkit-scrollbar-thumb]:rounded-full [&::-webkit-scrollbar-thumb]:bg-(--row-thumb) [&::-webkit-scrollbar-thumb:hover]:bg-white/45 [&::-webkit-scrollbar-track]:bg-transparent'
const EASE_OUT = 'ease-[cubic-bezier(0.22,1,0.36,1)]'

const {
  cards,
  kind,
  label,
  picturesOf,
  sizeOf = () => null
} = defineProps<{
  cards: readonly Card[]
  kind: 'apps' | 'workflows'
  label: string
  picturesOf: (card: Card) => readonly AppCover[]
  sizeOf?: (card: Card) => string | null
}>()

const emit = defineEmits<{ open: [card: Card] }>()

const { t } = useI18n()
const motion = usePreferredReducedMotion()

const track = useTemplateRef<HTMLUListElement>('track')
const cardButtons = useTemplateRef<HTMLButtonElement[]>('cardButtons')
const brokenPictures = ref(new Set<string>())
const pictureShowing = reactive(new Map<string, number | null>())
const activeId = ref<string | null>(null)
const keyboardFocusedId = ref<string | null>(null)
const badgeIdPrefix = useId()

function badgeIdPrefixFor(card: Card): string {
  return `${badgeIdPrefix}-${card.id}`
}

function showsPicture(card: Card): boolean {
  return picturesOf(card).length > 0 && !brokenPictures.value.has(card.id)
}

function markPictureBroken(card: Card): void {
  brokenPictures.value = new Set(brokenPictures.value).add(card.id)
}

function openLabel(card: Card): string {
  return kind === 'apps'
    ? t('home.openApp', { title: card.title })
    : t('home.openWorkflow', { title: card.title })
}

function noteCardFocus(card: Card, event: FocusEvent): void {
  activeId.value = card.id
  const button = event.currentTarget
  keyboardFocusedId.value =
    button instanceof HTMLElement && button.matches(':focus-visible') ? card.id : null
}

function stopPlaying(card: Card): void {
  if (activeId.value === card.id) activeId.value = null
}

function forgetCard(card: Card): void {
  stopPlaying(card)
  if (keyboardFocusedId.value === card.id) keyboardFocusedId.value = null
}

function scrollBehavior(): ScrollBehavior {
  return motion.value === 'reduce' ? 'auto' : 'smooth'
}

function focusNeighbour(event: KeyboardEvent, direction: 1 | -1): void {
  const buttons = cardButtons.value ?? []
  const from = buttons.findIndex((button) => button === event.target)
  if (from < 0) return
  const target = buttons[Math.min(Math.max(from + direction, 0), buttons.length - 1)]
  if (!target || target === event.target) return
  event.preventDefault()
  scrollGoal = null
  wheelRaw = null
  target.focus({ preventScroll: true })
  target.scrollIntoView({ behavior: scrollBehavior(), block: 'nearest', inline: 'nearest' })
}

const dragging = ref(false)
let pressed = false
let dragStartX = 0
let scrollStart = 0
let clickBelongsToDrag = false

function pressesScrollbar(event: PointerEvent, el: HTMLElement): boolean {
  return event.clientY > el.getBoundingClientRect().top + el.clientHeight
}

function startDrag(event: PointerEvent): void {
  if (event.pointerType !== 'mouse' || event.button !== 0 || !track.value) return
  if (pressesScrollbar(event, track.value)) return
  pressed = true
  scrollGoal = null
  wheelRaw = null
  dragStartX = event.clientX
  scrollStart = track.value.scrollLeft
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

function onDragMove(event: PointerEvent): void {
  const el = track.value
  if (!pressed || !el) return
  const distance = event.clientX - dragStartX
  if (!dragging.value && Math.abs(distance) < DRAG_START_PIXELS) return
  dragging.value = true
  el.scrollLeft = scrollStart - distance
}

function nearestCardStart(el: HTMLElement): number {
  const origin = el.getBoundingClientRect().left - el.scrollLeft
  const furthest = Math.max(0, el.scrollWidth - el.clientWidth)
  const starts = (cardButtons.value ?? []).map((button) =>
    Math.min(furthest, Math.max(0, button.getBoundingClientRect().left - origin))
  )
  return starts.reduce(
    (best, start) =>
      Math.abs(start - el.scrollLeft) < Math.abs(best - el.scrollLeft) ? start : best,
    0
  )
}

function stopDrag(): void {
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  pressed = false
  if (!dragging.value) return
  dragging.value = false
  clickBelongsToDrag = true
  setTimeout(() => {
    clickBelongsToDrag = false
  }, 0)
  const el = track.value
  if (el) el.scrollTo({ left: nearestCardStart(el), behavior: scrollBehavior() })
}

onBeforeUnmount(stopDrag)

interface CardSpan {
  start: number
  end: number
}

let scrollGoal: number | null = null

function furthestOf(el: HTMLElement): number {
  return Math.max(0, el.scrollWidth - el.clientWidth)
}

function cardSpans(el: HTMLElement): CardSpan[] {
  const origin = el.getBoundingClientRect().left - el.scrollLeft
  return (cardButtons.value ?? [])
    .map((button) => {
      const box = button.getBoundingClientRect()
      return { start: box.left - origin, end: box.right - origin }
    })
    .toSorted((a, b) => a.start - b.start)
}

function firstStartFrom(el: HTMLElement, position: number): number {
  const furthest = furthestOf(el)
  const start = cardSpans(el).find((span) => span.start >= position - EDGE_TOLERANCE_PIXELS)
  return Math.min(furthest, start?.start ?? furthest)
}

function lastStartUpTo(el: HTMLElement, position: number): number {
  const start = cardSpans(el).findLast((span) => span.start <= position + EDGE_TOLERANCE_PIXELS)
  return Math.min(furthestOf(el), Math.max(0, start?.start ?? 0))
}

function scrollRowTo(el: HTMLElement, left: number): void {
  const alreadyThere = Math.abs(left - el.scrollLeft) <= EDGE_TOLERANCE_PIXELS
  if (alreadyThere && scrollGoal === null) return
  scrollGoal = alreadyThere ? null : left
  el.scrollTo({ left, behavior: scrollBehavior() })
}

function wheelPixels(event: WheelEvent, el: HTMLElement): number {
  if (event.deltaMode === WheelEvent.DOM_DELTA_LINE) return event.deltaY * WHEEL_LINE_PIXELS
  if (event.deltaMode === WheelEvent.DOM_DELTA_PAGE) return event.deltaY * el.clientWidth
  return event.deltaY
}

let wheelRaw: number | null = null

function scrollWithWheel(event: WheelEvent): void {
  const el = track.value
  if (!el || event.ctrlKey || Math.abs(event.deltaX) >= Math.abs(event.deltaY)) return
  const furthest = furthestOf(el)
  if (furthest <= 0) return
  const delta = wheelPixels(event, el)
  const raw = Math.min(furthest, Math.max(0, (wheelRaw ?? el.scrollLeft) + delta))
  const target = delta > 0 ? firstStartFrom(el, raw) : lastStartUpTo(el, raw)
  const settled =
    scrollGoal === null || Math.abs(scrollGoal - el.scrollLeft) <= EDGE_TOLERANCE_PIXELS
  const atEndInWheelDirection =
    delta > 0
      ? el.scrollLeft >= furthest - EDGE_TOLERANCE_PIXELS
      : el.scrollLeft <= EDGE_TOLERANCE_PIXELS
  if (settled && atEndInWheelDirection) {
    wheelRaw = null
    return
  }
  event.preventDefault()
  wheelRaw = raw
  if (target !== scrollGoal) scrollRowTo(el, target)
}

function forgetScrollGoal(): void {
  scrollGoal = null
  wheelRaw = null
}

useEventListener(track, 'scrollend', forgetScrollGoal)

function open(card: Card): void {
  if (clickBelongsToDrag) return
  emit('open', card)
}
</script>

<template>
  <ul
    ref="track"
    class="m-0 flex list-none gap-2.5 overflow-x-auto overscroll-x-contain px-0 pt-0 outline-none select-none"
    :class="[
      HOVER_SCROLLBAR_CLASS,
      dragging ? 'cursor-grabbing' : 'cursor-grab snap-x snap-mandatory'
    ]"
    role="list"
    :aria-label="label"
    data-testid="home-row"
    :data-row-kind="kind"
    @pointerdown="startDrag"
    @wheel="scrollWithWheel"
    @keydown.left="focusNeighbour($event, -1)"
    @keydown.right="focusNeighbour($event, 1)"
  >
    <li v-for="card in cards" :key="card.id" class="shrink-0 snap-start">
      <button
        ref="cardButtons"
        type="button"
        class="group/card relative block aspect-[4/5] h-[clamp(220px,28vh,260px)] cursor-[inherit] overflow-hidden rounded-card border-0 bg-[rgb(235_235_235/0.05)] p-0 text-left outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
        :aria-label="openLabel(card)"
        :aria-describedby="badgeDescriptionIds(badgeIdPrefixFor(card), card.badges)"
        data-testid="home-row-card"
        @click="open(card)"
        @pointerenter="activeId = card.id"
        @pointerleave="stopPlaying(card)"
        @focus="noteCardFocus(card, $event)"
        @blur="forgetCard(card)"
      >
        <span
          class="absolute inset-0 block transition-[scale] duration-500 group-hover/card:scale-103 group-focus-visible/card:scale-103 motion-reduce:transition-none motion-reduce:group-hover/card:scale-100 motion-reduce:group-focus-visible/card:scale-100"
          :class="EASE_OUT"
          data-testid="home-row-picture"
        >
          <CoverRotation
            v-if="showsPicture(card)"
            :pictures="picturesOf(card)"
            :paused="activeId !== card.id"
            load-on-play
            @broken="markPictureBroken(card)"
            @showing="pictureShowing.set(card.id, $event)"
          />
          <span
            v-else
            class="absolute inset-0 flex items-center justify-center text-subtle-foreground"
          >
            <ImageOff :size="22" aria-hidden="true" />
          </span>
        </span>
        <span
          class="pointer-events-none absolute inset-x-0 top-0 h-[45%] bg-linear-to-b from-black/62 via-black/28 via-55% to-transparent"
          aria-hidden="true"
        />
        <span
          class="pointer-events-none absolute inset-0 bg-linear-to-t from-black/75 via-black/40 via-30% to-transparent to-55%"
          aria-hidden="true"
        />
        <AppBadges
          v-if="card.badges?.length"
          :badges="card.badges"
          :description-id-prefix="badgeIdPrefixFor(card)"
          :revealed="keyboardFocusedId === card.id"
          :glass-picture="
            showsPicture(card)
              ? glassPictureOf(picturesOf(card), pictureShowing.get(card.id))
              : null
          "
          class="absolute top-3 left-3 max-w-[calc(100%-4.25rem)]"
        />
        <span
          class="absolute top-3 right-3 grid size-8 scale-90 place-items-center rounded-[9px] bg-white/20 text-white opacity-0 backdrop-blur-[14px] backdrop-saturate-150 transition-[opacity,scale] duration-300 group-hover/card:scale-100 group-hover/card:opacity-100 group-hover/card:delay-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100 motion-reduce:transition-none"
          :class="EASE_OUT"
          aria-hidden="true"
          data-testid="home-row-cta"
        >
          <ArrowUpRight :size="16" :stroke-width="2.25" />
        </span>
        <span
          class="absolute bottom-4 left-3.5 grid"
          :class="sizeOf(card) ? 'right-19' : 'right-3.5'"
          data-testid="home-row-name"
        >
          <span
            class="truncate text-sm/[17px] font-semibold text-white transition-[translate] duration-300 [grid-area:1/1] motion-reduce:transition-none"
            :class="[
              EASE_OUT,
              card.description &&
                'group-hover/card:-translate-y-[18px] group-focus-visible/card:-translate-y-[18px]'
            ]"
            data-testid="home-row-title"
          >
            {{ card.title }}
          </span>
          <span
            v-if="card.description"
            class="translate-y-1.5 self-end truncate text-[13px]/[18px] text-white/70 opacity-0 transition-[opacity,translate] duration-300 [grid-area:1/1] group-hover/card:translate-y-0 group-hover/card:opacity-100 group-focus-visible/card:translate-y-0 group-focus-visible/card:opacity-100 motion-reduce:transition-none"
            :class="EASE_OUT"
            data-testid="home-row-description"
          >
            {{ card.description }}
          </span>
        </span>
        <span
          v-if="sizeOf(card)"
          class="pointer-events-none absolute right-3.5 bottom-4 text-xs/[17px] whitespace-nowrap text-white/62 tabular-nums"
          data-testid="home-row-size"
        >
          {{ sizeOf(card) }}
        </span>
      </button>
    </li>
  </ul>
</template>
