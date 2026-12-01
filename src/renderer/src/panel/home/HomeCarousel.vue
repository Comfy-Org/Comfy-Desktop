<script
  setup
  lang="ts"
  generic="Card extends Pick<AppCard, 'id' | 'title' | 'description' | 'badges'>"
>
import {
  computed,
  nextTick,
  onBeforeUnmount,
  reactive,
  ref,
  useId,
  useTemplateRef,
  watch
} from 'vue'
import { useI18n } from 'vue-i18n'
import { ArrowUpRight, ChevronLeft, ChevronRight, ImageOff } from '@lucide/vue'
import AppBadges from '../AppBadges.vue'
import { badgeDescriptionIds, glassPictureOf } from '../appCardBadges'
import CoverRotation from '../../components/CoverRotation.vue'
import type { AppCard, AppCover } from '../../types/ipc'

interface ArcSlot {
  x: number
  turn: number
  scale: number
  opacity: number
  dim: number
  layer: number
}

const STEP_CLASS =
  'absolute top-[150px] z-10 grid size-9 -translate-y-1/2 place-items-center rounded-[8px] border-0 bg-transparent p-0 text-muted-foreground opacity-50 outline-none transition-[opacity,background-color,color] duration-200 group-hover/arc:opacity-90 hover:bg-foreground/7 hover:text-foreground hover:opacity-100 focus-visible:bg-foreground/7 focus-visible:text-foreground focus-visible:opacity-100 active:scale-94 disabled:pointer-events-none disabled:opacity-0 motion-reduce:transition-none'

const ARC_REACH = 2
const OFFSTAGE = ARC_REACH + 1
const PIXELS_PER_CARD = 150
const DRAG_START_PIXELS = 6
const TURN_AT_LEAST_PIXELS = 40
const EDGE_GIVE = 0.25
const WHEEL_PIXELS_PER_CARD = 40
const WHEEL_GESTURE_GAP_MS = 180
const SWIPE_SETTLE_MS = 120
const SETTLE_MS = 420
const ARC_SLOTS: ArcSlot[] = [
  { x: 0, turn: 0, scale: 1, opacity: 1, dim: 0, layer: 3 },
  { x: 240, turn: 26, scale: 0.945, opacity: 0.76, dim: 0.36, layer: 2 },
  { x: 396, turn: 54, scale: 0.84, opacity: 0.17, dim: 0.72, layer: 1 },
  { x: 500, turn: 72, scale: 0.74, opacity: 0, dim: 0.9, layer: 0 }
]

const { cards, kind, picturesOf } = defineProps<{
  cards: readonly Card[]
  kind: 'apps' | 'workflows'
  picturesOf: (card: Card) => readonly AppCover[]
}>()

const emit = defineEmits<{ open: [card: Card] }>()

const { t } = useI18n()

const frontPosition = ref(0)
const restingPosition = ref(0)
const jumpedAcross = ref(new Set<string>())
const brokenPictures = ref(new Set<string>())
const pictureShowing = reactive(new Map<string, number | null>())
const keyboardFocusedId = ref<string | null>(null)
const badgeIdPrefix = useId()

function badgeIdPrefixFor(card: Card): string {
  return `${badgeIdPrefix}-${card.id}`
}

function badgesDescribing(card: Card): string | undefined {
  return badgeDescriptionIds(badgeIdPrefixFor(card), card.badges)
}

function noteCardFocus(card: Card, event: FocusEvent): void {
  const button = event.currentTarget
  keyboardFocusedId.value =
    button instanceof HTMLElement && button.matches(':focus-visible') ? card.id : null
}

const listsApps = computed(() => kind === 'apps')
const wraps = computed(() => cards.length > ARC_REACH * 2)
const atFirst = computed(() => !wraps.value && frontPosition.value === 0)
const atLast = computed(() => !wraps.value && frontPosition.value === cards.length - 1)

const arc = useTemplateRef<HTMLUListElement>('arc')
const stepButtons = useTemplateRef<HTMLButtonElement[]>('stepButtons')

const steps = computed(() => [
  {
    direction: -1,
    label: listsApps.value ? t('home.previousApp') : t('home.previousWorkflow'),
    icon: ChevronLeft,
    side: 'left-[max(8px,calc(50%-420px))]',
    disabled: atFirst.value,
    testId: 'home-carousel-previous'
  },
  {
    direction: 1,
    label: listsApps.value ? t('home.nextApp') : t('home.nextWorkflow'),
    icon: ChevronRight,
    side: 'right-[max(8px,calc(50%-420px))]',
    disabled: atLast.value,
    testId: 'home-carousel-next'
  }
])

function offsetFrom(position: number, index: number): number {
  const count = cards.length
  const distance = index - position
  if (!wraps.value) return distance
  const turned = ((distance % count) + count) % count
  return turned > count / 2 ? turned - count : turned
}

const follow = ref(0)
const settling = ref(false)
const following = computed(
  () => follow.value !== 0 || dragging.value || swiping.value || settling.value
)

function clampedFollow(amount: number): number {
  if (wraps.value) return amount
  const lowest = -frontPosition.value - EDGE_GIVE
  const highest = cards.length - 1 - frontPosition.value + EDGE_GIVE
  return Math.min(Math.max(amount, lowest), highest)
}

const arcCards = computed(() =>
  cards.map((card, index) => {
    const offset = offsetFrom(frontPosition.value, index)
    const place = offsetFrom(frontPosition.value + follow.value, index)
    return { card, offset, place, onStage: Math.abs(place) <= ARC_REACH + 0.5 }
  })
)

function moveFrom(before: number, position: number): void {
  const last = cards.length - 1
  const next = wraps.value ? position : Math.min(Math.max(position, 0), last)
  jumpedAcross.value = new Set(
    cards
      .filter(
        (_card, index) => Math.abs(offsetFrom(next, index) - offsetFrom(before, index)) > ARC_REACH
      )
      .map((card) => card.id)
  )
  frontPosition.value = next
  if (!settling.value) restingPosition.value = next
}

function moveTo(position: number): void {
  if (swiping.value) dropSwipe()
  if (settling.value) {
    stopSettling()
    follow.value = 0
  }
  if (position === frontPosition.value) return
  moveFrom(frontPosition.value, position)
}

watch(
  () => cards.length,
  () => {
    jumpedAcross.value = new Set(cards.map((card) => card.id))
    frontPosition.value = 0
    restingPosition.value = 0
  }
)

function slotStyle(place: number): Record<string, string> {
  const reach = Math.min(Math.abs(place), OFFSTAGE)
  const near = ARC_SLOTS[Math.floor(reach)]!
  const far = ARC_SLOTS[Math.min(Math.ceil(reach), OFFSTAGE)]!
  const mix = reach - Math.floor(reach)
  const between = (from: number, to: number): number => from + (to - from) * mix
  const side = place < 0 ? -1 : 1
  return {
    transform: `translateX(${side * between(near.x, far.x)}px) rotateY(${side * between(near.turn, far.turn)}deg) scale(${between(near.scale, far.scale)})`,
    opacity: String(between(near.opacity, far.opacity)),
    zIndex: String(mix < 0.5 ? near.layer : far.layer),
    '--arc-dim': String(between(near.dim, far.dim))
  }
}

function showsPicture(card: Card): boolean {
  return picturesOf(card).length > 0 && !brokenPictures.value.has(card.id)
}

function markPictureBroken(card: Card): void {
  brokenPictures.value = new Set(brokenPictures.value).add(card.id)
}

function labelFor(placed: { card: Card; offset: number }): string {
  const { title } = placed.card
  if (placed.offset !== 0) {
    return listsApps.value ? t('home.showApp', { title }) : t('home.showWorkflow', { title })
  }
  return listsApps.value ? t('home.openApp', { title }) : t('home.openWorkflow', { title })
}

const dragging = ref(false)
const swiping = ref(false)
let dragStartX = 0
let dragLastX = 0
let gestureBase = 0
let gestureFrom = 0
let clickBelongsToDrag = false

function landingCard(gesturePixels: number): number {
  const nearest = Math.round(frontPosition.value + follow.value)
  if (Math.abs(gesturePixels) < TURN_AT_LEAST_PIXELS || nearest !== Math.round(gestureFrom)) {
    return nearest
  }
  return nearest + Math.sign(gesturePixels)
}

function takeOverGesture(): number {
  if (settling.value) stopSettling()
  if (swiping.value) {
    clearTimeout(swipeTimer)
    swiping.value = false
    swipeDistance = 0
  }
  gestureFrom = frontPosition.value + follow.value
  return follow.value
}

let settleFrame = 0

function stopSettling(): void {
  cancelAnimationFrame(settleFrame)
  if (settling.value) restingPosition.value = frontPosition.value
  settling.value = false
}

function settle(gesturePixels: number): void {
  stopSettling()
  const before = frontPosition.value + follow.value
  const wanted = landingCard(gesturePixels)
  const last = cards.length - 1
  const target = wraps.value ? wanted : Math.min(Math.max(wanted, 0), last)
  jumpedAcross.value = new Set()
  frontPosition.value = target
  const from = before - target
  follow.value = from
  if (from === 0 || window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
    follow.value = 0
    restingPosition.value = target
    return
  }
  settling.value = true
  const start = performance.now()
  const step = (now: number): void => {
    const progress = Math.min((now - start) / SETTLE_MS, 1)
    const eased = 1 - Math.pow(1 - progress, 3)
    follow.value = from * (1 - eased)
    if (progress < 1) settleFrame = requestAnimationFrame(step)
    else {
      follow.value = 0
      settling.value = false
      restingPosition.value = target
    }
  }
  settleFrame = requestAnimationFrame(step)
}

function onDragMove(event: PointerEvent): void {
  dragLastX = event.clientX
  const distance = event.clientX - dragStartX
  if (!dragging.value && Math.abs(distance) < DRAG_START_PIXELS) return
  dragging.value = true
  follow.value = clampedFollow(gestureBase - distance / PIXELS_PER_CARD)
}

function stopDrag(): void {
  window.removeEventListener('pointermove', onDragMove)
  window.removeEventListener('pointerup', stopDrag)
  window.removeEventListener('pointercancel', stopDrag)
  if (!dragging.value) {
    if (follow.value !== 0) settle(0)
    return
  }
  const distance = dragLastX - dragStartX
  dragging.value = false
  settle(-distance)
  clickBelongsToDrag = true
  setTimeout(() => {
    clickBelongsToDrag = false
  }, 0)
}

function startDrag(event: PointerEvent): void {
  if (event.button !== 0) return
  gestureBase = takeOverGesture()
  dragStartX = event.clientX
  dragLastX = event.clientX
  window.addEventListener('pointermove', onDragMove)
  window.addEventListener('pointerup', stopDrag)
  window.addEventListener('pointercancel', stopDrag)
}

let wheelTurned = false
let wheelGestureTimer: ReturnType<typeof setTimeout> | undefined

function endWheelGesture(): void {
  wheelTurned = false
}

function wheelPixels(delta: number, mode: number): number {
  return mode === WheelEvent.DOM_DELTA_PIXEL ? delta : delta * WHEEL_PIXELS_PER_CARD
}

let swipeDistance = 0
let swipeTimer: ReturnType<typeof setTimeout> | undefined

function endSwipe(): void {
  if (!swiping.value) return
  swiping.value = false
  const distance = swipeDistance
  swipeDistance = 0
  settle(distance)
}

function dropSwipe(): void {
  clearTimeout(swipeTimer)
  swiping.value = false
  swipeDistance = 0
  follow.value = 0
}

function onWheel(event: WheelEvent): void {
  const deltaX = wheelPixels(event.deltaX, event.deltaMode)
  const deltaY = wheelPixels(event.deltaY, event.deltaMode)
  const upOrDown = deltaX === 0
  const sideways = upOrDown ? deltaY : deltaX
  if (sideways === 0 || (!event.shiftKey && Math.abs(deltaY) > Math.abs(sideways))) return
  if (upOrDown && !event.shiftKey && !wheelTurned && (sideways < 0 ? atFirst.value : atLast.value))
    return
  event.preventDefault()
  if (!upOrDown && event.deltaMode === WheelEvent.DOM_DELTA_PIXEL) {
    if (!swiping.value) {
      gestureBase = takeOverGesture()
      swiping.value = true
    }
    swipeDistance += sideways
    follow.value = clampedFollow(gestureBase + swipeDistance / PIXELS_PER_CARD)
    clearTimeout(swipeTimer)
    swipeTimer = setTimeout(endSwipe, SWIPE_SETTLE_MS)
    return
  }
  if (swiping.value) dropSwipe()
  clearTimeout(wheelGestureTimer)
  wheelGestureTimer = setTimeout(endWheelGesture, WHEEL_GESTURE_GAP_MS)
  if (wheelTurned) return
  wheelTurned = true
  moveTo(frontPosition.value + Math.sign(sideways))
}

onBeforeUnmount(() => {
  stopDrag()
  clearTimeout(wheelGestureTimer)
  clearTimeout(swipeTimer)
  stopSettling()
})

async function turn(direction: number): Promise<void> {
  const focused = document.activeElement
  const cardHadFocus = arc.value?.contains(focused) ?? false
  const focusedArrow = stepButtons.value?.find((button) => button === focused)
  moveTo(frontPosition.value + direction)
  await nextTick()
  if (cardHadFocus) arc.value?.querySelector<HTMLButtonElement>('[aria-current="true"]')?.focus()
  else if (focusedArrow?.disabled) stepButtons.value?.find((button) => !button.disabled)?.focus()
}

function activate(placed: { card: Card; offset: number }): void {
  if (clickBelongsToDrag) return
  if (placed.offset === 0) emit('open', placed.card)
  else moveTo(frontPosition.value + placed.offset)
}
</script>

<template>
  <div
    class="group/arc relative"
    @keydown.left.prevent="turn(-1)"
    @keydown.right.prevent="turn(1)"
    @wheel="onWheel"
  >
    <ul
      ref="arc"
      class="relative m-0 h-75 w-full touch-pan-y list-none p-0 select-none [perspective:3000px]"
      :class="dragging ? 'cursor-grabbing' : 'cursor-grab'"
      data-testid="home-carousel"
      :data-home-tour="listsApps ? 'apps-carousel' : undefined"
      @pointerdown="startDrag"
    >
      <li v-for="placed in arcCards" :key="placed.card.id" class="contents">
        <button
          type="button"
          class="group/card absolute top-0 left-1/2 -ml-32 h-75 w-64 cursor-[inherit] overflow-hidden rounded-[18px] border-0 bg-[#1d1d1d] p-0 text-left shadow-[0_28px_56px_rgb(0_0_0/0.8)] outline-none focus-visible:ring-2 focus-visible:ring-ring"
          :class="[
            following || jumpedAcross.has(placed.card.id)
              ? 'transition-none'
              : 'transition-[transform,opacity] duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none',
            !placed.onStage && 'pointer-events-none'
          ]"
          :style="slotStyle(placed.place)"
          :aria-label="labelFor(placed)"
          :aria-describedby="badgesDescribing(placed.card)"
          :aria-current="placed.offset === 0 ? 'true' : undefined"
          :aria-hidden="placed.onStage ? undefined : 'true'"
          :tabindex="placed.onStage ? undefined : -1"
          data-testid="home-carousel-card"
          :data-arc-offset="placed.offset"
          @click="activate(placed)"
          @focus="noteCardFocus(placed.card, $event)"
          @blur="keyboardFocusedId = null"
        >
          <CoverRotation
            v-if="showsPicture(placed.card)"
            :pictures="picturesOf(placed.card)"
            :paused="offsetFrom(restingPosition, cards.indexOf(placed.card)) !== 0"
            @broken="markPictureBroken(placed.card)"
            @showing="pictureShowing.set(placed.card.id, $event)"
          />
          <span
            v-else
            class="absolute inset-0 flex items-center justify-center text-subtle-foreground"
          >
            <ImageOff :size="22" aria-hidden="true" />
          </span>
          <span
            class="absolute inset-x-0 top-0 h-[45%] bg-linear-to-b from-black/62 via-black/28 via-55% to-transparent"
            aria-hidden="true"
          />
          <span
            class="absolute inset-0 bg-linear-to-t from-black/75 via-black/40 via-30% to-transparent to-55%"
            aria-hidden="true"
          />
          <AppBadges
            v-if="placed.card.badges?.length"
            :badges="placed.card.badges"
            :description-id-prefix="badgeIdPrefixFor(placed.card)"
            :revealed="keyboardFocusedId === placed.card.id"
            :glass-picture="
              showsPicture(placed.card)
                ? glassPictureOf(picturesOf(placed.card), pictureShowing.get(placed.card.id))
                : null
            "
            class="absolute top-3 left-3 max-w-[calc(100%-4.25rem)]"
          />
          <span
            class="absolute top-3 right-3 grid size-8 place-items-center rounded-[9px] bg-white/20 text-white opacity-0 backdrop-blur-[14px] backdrop-saturate-150 transition-[opacity,scale] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] motion-reduce:transition-none"
            :class="
              placed.offset === 0
                ? 'scale-90 group-hover/card:scale-100 group-hover/card:opacity-100 group-hover/card:delay-100 group-focus-visible/card:scale-100 group-focus-visible/card:opacity-100'
                : 'scale-90'
            "
            aria-hidden="true"
            data-testid="home-carousel-cta"
          >
            <ArrowUpRight :size="16" :stroke-width="2.25" />
          </span>
          <span class="absolute inset-x-3.5 bottom-4 grid" data-testid="home-carousel-name">
            <span
              class="truncate text-sm/[17px] font-medium text-white transition-[translate] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] [grid-area:1/1] motion-reduce:transition-none"
              :class="
                placed.offset === 0 &&
                placed.card.description &&
                'group-hover/card:-translate-y-[18px] group-focus-visible/card:-translate-y-[18px]'
              "
              data-testid="home-carousel-title"
            >
              {{ placed.card.title }}
            </span>
            <span
              v-if="placed.card.description"
              class="translate-y-1.5 self-end truncate text-[13px]/[18px] text-white/70 opacity-0 transition-[opacity,translate] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] [grid-area:1/1] motion-reduce:transition-none"
              :class="
                placed.offset === 0 &&
                'group-hover/card:translate-y-0 group-hover/card:opacity-100 group-focus-visible/card:translate-y-0 group-focus-visible/card:opacity-100'
              "
              data-testid="home-carousel-description"
            >
              {{ placed.card.description }}
            </span>
          </span>
          <span
            class="pointer-events-none absolute inset-0 bg-[#090909] opacity-(--arc-dim) motion-reduce:transition-none"
            :class="following ? 'transition-none' : 'transition-opacity duration-500'"
            aria-hidden="true"
          />
        </button>
      </li>
    </ul>
    <template v-if="cards.length > 1">
      <button
        v-for="arrow in steps"
        :key="arrow.direction"
        ref="stepButtons"
        type="button"
        :class="[STEP_CLASS, arrow.side]"
        :aria-label="arrow.label"
        :disabled="arrow.disabled"
        :data-testid="arrow.testId"
        @click="turn(arrow.direction)"
      >
        <component :is="arrow.icon" :size="20" aria-hidden="true" />
      </button>
    </template>
  </div>
</template>
