<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { can } from '../../milestones'
import { tuner } from '../uiTuner'
import { hint, inspect, isTyping } from '../inspect/inspectState'
import type { Box } from '../inspect/placement'
import { badgeSpots, grow, placeCoach, type CoachSide } from './panelPlace'
import { TOUR_UI, resolve, typedByTour } from './runner'
import { actionOf, primaryOf, targetName } from './coach'
import { trackName } from './labels'
import FlowsIndex from './FlowsIndex.vue'
import FlowsBar from './FlowsBar.vue'
import FlowsSteps from './FlowsSteps.vue'
import FlowsCoach, { type CalloutSeen } from './FlowsCoach.vue'
import FlowsHint from './FlowsHint.vue'
import FlowsCard from './FlowsCard.vue'
import FlowsOverview from '../flowsOverview/FlowsOverview.vue'
import { overview } from '../flowsOverview/overviewState'
import {
  advanceByPress,
  card,
  cardToIndex,
  bootTour,
  closeIndex,
  currentKey,
  currentStep,
  currentTrack,
  exitTour,
  flowsHint,
  markDirty,
  move,
  prime,
  screenOnly,
  setMinimized,
  toggleNotes,
  tour,
  tourOn,
  view,
  walking
} from './tourState'
import '../inspect/inspect.css'
import './tour.css'

const OFFSET = 4
const SPOT_PAD = 5
const BADGE = 22
const RESOLVE_MS = 700
const BIG = { width: 720, height: 480 }
const CLICKABLE =
  'button, a[href], [role="button"], [role^="menuitem"], [role="option"], [role="tab"], [role="checkbox"], input, textarea, [data-model-row], [tabindex="0"]'
const CONTEXT = '[role="menu"], [role="listbox"], [role="dialog"], aside, [data-node]'
const CONTEXT_MAX_SHARE = 0.45
const inspectHintSeenAtLoad = hint.seen

interface Mark {
  n: number
  box: Box
  badge: Box
}

const marks = ref<Mark[]>([])
const seen = ref<Record<number, CalloutSeen>>({})
const spot = ref<Box | null>(null)
const coachAt = ref<{ left: number; top: number; side: CoachSide; arrow: number | null } | null>(
  null
)
const coach = ref<{ root?: HTMLElement }>()
const cache = new Map<string, { el: HTMLElement | null; at: number }>()
const hintFor = ref('')
let hitEl: HTMLElement | null = null
let userTyped = false

const guiding = computed(() => walking.value && !tour.index && !card.kind)
const showCoach = computed(() => guiding.value && !view.minimized)
const lowBar = computed(() => inspect.on)
const primary = computed(() =>
  currentTrack.value
    ? primaryOf(currentTrack.value, tour.step)
    : { target: null, press: '' as const, advance: '', primes: '' }
)
const away = ref(false)
const targetLabel = ref('')
const showHint = computed(
  () =>
    can.value.design &&
    inspectHintSeenAtLoad &&
    !flowsHint.seen &&
    !tourOn.value &&
    !overview.open &&
    !inspect.on &&
    !tuner.open
)
const coachHint = computed(() => hintFor.value !== '' && hintFor.value === currentKey.value)

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height })

const BLOCKS = new Set(['block', 'flex', 'grid', 'list-item'])

function rectOf(el: HTMLElement): DOMRect {
  const r = el.getBoundingClientRect()
  if (el.children.length || !el.textContent?.trim() || !BLOCKS.has(getComputedStyle(el).display))
    return r
  const range = document.createRange()
  range.selectNodeContents(el)
  const t = range.getBoundingClientRect()
  return t.width > 0 && t.width < r.width ? t : r
}

function cached(id: string, find: () => HTMLElement | null): HTMLElement | null {
  const now = performance.now()
  const hit = cache.get(id)
  if (hit && hit.el?.isConnected && now - hit.at < RESOLVE_MS) return hit.el
  const el = find()
  cache.set(id, { el, at: now })
  return el
}

function callout(n: number): HTMLElement | null {
  const c = currentStep.value?.callouts.find((x) => x.n === n)
  return c ? cached(`c${n}`, () => resolve(c.target)) : null
}

function pressable(el: HTMLElement): HTMLElement {
  const up = el.closest<HTMLElement>(CLICKABLE)
  if (!up || up.closest(TOUR_UI)) return el
  const r = up.getBoundingClientRect()
  return r.width <= BIG.width && r.height <= BIG.height ? up : el
}

function primaryEl(): HTMLElement | null {
  const t = primary.value.target
  if (!t) return null
  return cached('primary', () => {
    const el = resolve(t)
    return el ? pressable(el) : null
  })
}

const inView = (r: Box, view: { width: number; height: number }): boolean =>
  r.top + r.height > 0 && r.left + r.width > 0 && r.top < view.height && r.left < view.width

function chromeBoxes(): Box[] {
  return [
    ...document.querySelectorAll<HTMLElement>('[data-tour-bar], [data-tour-steps], [data-ins-bar]')
  ].map((el) => grow(toBox(el.getBoundingClientRect()), 6))
}

function measure(): void {
  const step = currentStep.value
  const view_ = { width: window.innerWidth, height: window.innerHeight }
  const ready = showCoach.value && !!step && tour.phase === 'ready'
  hitEl = ready ? primaryEl() : null
  const box = hitEl ? grow(toBox(rectOf(hitEl)), SPOT_PAD) : null
  const nextSpot = box && inView(box, view_) ? box : null
  if (JSON.stringify(nextSpot) !== JSON.stringify(spot.value)) spot.value = nextSpot
  contextBox = nextSpot && hitEl ? contextOf(hitEl, view_) : null
  measureCallouts(ready, view_)
  const label = hitEl ? targetName(primary.value.target, hitEl) : ''
  if (label !== targetLabel.value) targetLabel.value = label
  const lost = ready && tour.dirty && lostScreen(step)
  if (lost !== away.value) away.value = lost
  placeCoachCard(view_)
}

function lostScreen(step: NonNullable<typeof currentStep.value>): boolean {
  if (primary.value.target) return !hitEl || !spot.value
  if (step.callouts.length) return !Object.values(seen.value).includes('shown')
  return true
}

let calloutBoxes: Box[] = []
let contextBox: Box | null = null

function contextOf(el: HTMLElement, view_: { width: number; height: number }): Box | null {
  const around = el.parentElement?.closest<HTMLElement>(CONTEXT)
  if (!around || around.closest(TOUR_UI)) return null
  const box = toBox(around.getBoundingClientRect())
  return box.width * box.height < view_.width * view_.height * CONTEXT_MAX_SHARE ? box : null
}

function measureCallouts(on: boolean, view_: { width: number; height: number }): void {
  const step = currentStep.value
  if (!on || !step) {
    calloutBoxes = []
    if (marks.value.length) marks.value = []
    return
  }
  const found: { n: number; box: Box }[] = []
  const nextSeen: Record<number, CalloutSeen> = {}
  for (const c of step.callouts) {
    const el = callout(c.n)
    if (!el) {
      nextSeen[c.n] = 'missing'
      continue
    }
    const box = toBox(rectOf(el))
    const shown = inView(box, view_)
    nextSeen[c.n] = shown ? 'shown' : 'off'
    if (shown) found.push({ n: c.n, box: grow(box, OFFSET) })
  }
  calloutBoxes = found.map((f) => f.box)
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen.value)) seen.value = nextSeen
  if (!view.notes) {
    if (marks.value.length) marks.value = []
    return
  }
  const badges = badgeSpots(
    found.map((f) => f.box),
    BADGE,
    view_
  )
  const next = found.map((f, i) => ({ ...f, badge: badges[i]! }))
  if (JSON.stringify(next) !== JSON.stringify(marks.value)) marks.value = next
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen.value)) seen.value = nextSeen
}

function placeCoachCard(view_: { width: number; height: number }): void {
  const el = coach.value?.root
  if (!el) return
  const bar = document.querySelector<HTMLElement>('[data-tour-bar]')?.getBoundingClientRect()
  const insBar = document.querySelector<HTMLElement>('[data-ins-bar]')?.getBoundingClientRect()
  const top = !lowBar.value && bar ? bar.bottom + 10 : insBar ? insBar.bottom + 10 : 12
  const bottom = lowBar.value && bar ? view_.height - bar.top + 10 : 12
  const notes = marks.value.flatMap((m) => [m.box, m.badge])
  const at = placeCoach(spot.value, { width: el.offsetWidth, height: el.offsetHeight }, view_, {
    top,
    bottom,
    avoid: chromeBoxes(),
    soft: [...calloutBoxes, ...notes, ...(contextBox ? [contextBox] : [])],
    prefer: coachAt.value?.side
  })
  const next = { left: at.left, top: at.top, side: at.side, arrow: at.arrow }
  if (JSON.stringify(next) !== JSON.stringify(coachAt.value)) coachAt.value = next
}

let frame = 0
let last = 0
function loop(t: number): void {
  if (t - last > 90) {
    last = t
    measure()
  }
  frame = requestAnimationFrame(loop)
}

function reveal(n: number): void {
  const el = callout(n)
  if (!el) return
  tour.focus = n
  el.scrollIntoView({ block: 'center', inline: 'nearest' })
}

function revealPrimary(): void {
  const el = primaryEl() ?? (currentStep.value?.callouts[0] ? callout(1) : null)
  if (!el) return
  const r = el.getBoundingClientRect()
  if (r.bottom <= 0 || r.top >= window.innerHeight) el.scrollIntoView({ block: 'center' })
}

watch(
  () => [tour.track, tour.step, tour.phase] as const,
  ([, , phase]) => {
    cache.clear()
    userTyped = false
    if (phase === 'ready') void nextTick(() => setTimeout(revealPrimary, 60))
  }
)

watch(
  () => [currentKey.value, tour.phase, showCoach.value] as const,
  ([key, phase, shown]) => {
    if (hintFor.value && hintFor.value !== key) hintFor.value = ''
    if (!view.hintSeen && shown && phase === 'ready' && key) {
      hintFor.value = key
      view.hintSeen = true
    }
  },
  { immediate: true }
)

const announce = computed(() => {
  const t = currentTrack.value
  const s = currentStep.value
  if (!t || !s || !guiding.value) return ''
  return `${trackName(t)}, step ${tour.step + 1} of ${t.steps.length}: ${s.title}. ${actionOf(s)}`
})

function stop(e: Event): void {
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()
}

const OWN_KEYS = ['ArrowLeft', 'ArrowRight', 'Escape', 'n', 'N', 'm', 'M']

function onEscape(e: KeyboardEvent): void {
  if (inspect.on) return
  stop(e)
  if (view.steps) view.steps = false
  else if (!view.minimized) setMinimized(true)
  else exitTour()
}

function onKey(e: KeyboardEvent): void {
  if (screenOnly.value) return
  if (!e.isTrusted || !tourOn.value || e.metaKey || e.ctrlKey || e.altKey) return
  if (card.kind) {
    if (e.key === 'Escape') {
      stop(e)
      cardToIndex()
    }
    return
  }
  if (tour.index) {
    if (e.key === 'Escape') {
      stop(e)
      closeIndex()
    }
    return
  }
  if (e.key === 'Escape') {
    onEscape(e)
    return
  }
  const t = e.target
  const typing = isTyping(t) && !(t && typedByTour.has(t))
  if (e.key === 'n' || e.key === 'N' || e.key === 'm' || e.key === 'M') {
    if (isTyping(t)) return
    stop(e)
    if (e.key.toLowerCase() === 'n') toggleNotes()
    else setMinimized(!view.minimized)
    return
  }
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
  if (typing && userTyped) return
  stop(e)
  move(e.key === 'ArrowRight' ? 1 : -1)
}

function onPrimary(t: EventTarget | null): boolean {
  const p = primary.value
  if ((!p.advance && !p.primes) || !showCoach.value || !(t instanceof Node)) return false
  if (!hitEl?.isConnected) {
    cache.delete('primary')
    hitEl = primaryEl()
  }
  return !!hitEl && hitEl.contains(t)
}

function onUserInput(e: Event): void {
  if (!e.isTrusted || !walking.value) return
  if (e.target instanceof Element && e.target.closest(TOUR_UI)) return
  if (e instanceof KeyboardEvent && OWN_KEYS.includes(e.key)) return
  if (onPrimary(e.target)) {
    if (!(e instanceof KeyboardEvent)) {
      if (primary.value.primes) prime(primary.value.primes)
      return
    }
    if (e.key === 'Enter' || e.key === ' ') return
  }
  if (e instanceof KeyboardEvent && isTyping(e.target)) userTyped = true
  markDirty()
}

const opens = (press: string, type: string): boolean =>
  type === press || (press === 'dblclick' && type === 'click')

function onPress(e: MouseEvent): void {
  if (screenOnly.value) return
  if (!e.isTrusted || !guiding.value || tour.phase !== 'ready') return
  const p = primary.value
  if (p.primes && e.type === 'click' && onPrimary(e.target)) {
    prime(p.primes)
    return
  }
  if (!p.advance || !opens(p.press, e.type) || !onPrimary(e.target)) return
  advanceByPress(p.advance, currentStep.value?.at)
}

function onOutside(e: PointerEvent): void {
  if (!view.steps) return
  const t = e.target
  if (t instanceof Element && t.closest('[data-tour-steps], [data-tour-steps-toggle]')) return
  view.steps = false
}

onMounted(() => {
  window.addEventListener('keydown', onKey, { capture: true })
  window.addEventListener('pointerdown', onUserInput, { capture: true })
  window.addEventListener('pointerdown', onOutside, { capture: true })
  window.addEventListener('keydown', onUserInput, { capture: true })
  window.addEventListener('click', onPress, { capture: true })
  window.addEventListener('dblclick', onPress, { capture: true })
  frame = requestAnimationFrame(loop)
  void bootTour()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, { capture: true })
  window.removeEventListener('pointerdown', onUserInput, { capture: true })
  window.removeEventListener('pointerdown', onOutside, { capture: true })
  window.removeEventListener('keydown', onUserInput, { capture: true })
  window.removeEventListener('click', onPress, { capture: true })
  window.removeEventListener('dblclick', onPress, { capture: true })
  cancelAnimationFrame(frame)
})

const boxStyle = (b: Box): Record<string, string> => ({
  left: `${b.left}px`,
  top: `${b.top}px`,
  width: `${b.width}px`,
  height: `${b.height}px`
})
const isEdge = computed(() => currentTrack.value?.group === 'edge')
</script>

<template>
  <Teleport to="body">
    <div
      v-if="!screenOnly"
      class="proto-ui tour-layer"
      :class="{ 'is-edge': isEdge }"
      data-tour-ui
      data-inspect-ui
      @pointerdown.stop
      @mousedown.stop
      @focusin.stop
    >
      <div class="sr-only" aria-live="polite">{{ announce }}</div>
      <template v-if="walking && !tour.index">
        <template v-if="showCoach">
          <div
            v-if="spot"
            class="tour-spot"
            :class="{ 'is-press': !!primary.advance }"
            :style="boxStyle(spot)"
            data-tour-spot
            aria-hidden="true"
          />
          <template v-for="m in view.notes ? marks : []" :key="m.n">
            <div
              class="tour-outline"
              :class="{
                'is-dim': tour.focus && tour.focus !== m.n,
                'is-focus': tour.focus === m.n
              }"
              :style="boxStyle(m.box)"
              :data-tour-outline="m.n"
            />
            <div
              class="tour-badge"
              :class="{ 'is-dim': tour.focus && tour.focus !== m.n }"
              :style="boxStyle(m.badge)"
              :data-tour-badge="m.n"
              aria-hidden="true"
            >
              {{ m.n }}
            </div>
          </template>
          <FlowsCoach
            ref="coach"
            :press="primary.press"
            :notes="view.notes"
            :hint="coachHint"
            :found="!!spot"
            :side="coachAt?.side ?? 'free'"
            :arrow="coachAt?.arrow ?? null"
            :seen="seen"
            :away="away"
            :target-label="targetLabel"
            :style="
              coachAt
                ? { left: `${coachAt.left}px`, top: `${coachAt.top}px` }
                : { visibility: 'hidden' }
            "
            @reveal="reveal"
            @dismiss-hint="hintFor = ''"
          />
        </template>
        <FlowsBar :low="lowBar" />
        <FlowsSteps v-if="view.steps && !view.minimized" :low="lowBar" />
      </template>
      <FlowsIndex v-if="tour.index && !card.kind" />
      <FlowsCard v-if="card.kind" />
      <FlowsOverview v-if="overview.open && !tourOn" />
      <FlowsHint v-if="showHint" @dismiss="flowsHint.seen = true" />
    </div>
  </Teleport>
</template>
