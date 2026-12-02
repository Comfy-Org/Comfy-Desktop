<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { can } from '../../milestones'
import { tuner } from '../uiTuner'
import { hint, inspect, isTyping } from '../inspect/inspectState'
import type { Box } from '../inspect/placement'
import { badgeSpots, grow, placePanel, type Corner } from './panelPlace'
import { TOUR_UI, resolve, typedByTour } from './runner'
import FlowsIndex from './FlowsIndex.vue'
import FlowsPanel, { type CalloutSeen } from './FlowsPanel.vue'
import FlowsHint from './FlowsHint.vue'
import {
  bootTour,
  currentStep,
  currentTrack,
  exitTour,
  flowsHint,
  markDirty,
  move,
  openIndex,
  tour,
  tourOn,
  walking
} from './tourState'
import './tour.css'

const OFFSET = 4
const BADGE = 22
const RESOLVE_MS = 700
const inspectHintSeenAtLoad = hint.seen

interface Mark {
  n: number
  box: Box
  badge: Box
}

const marks = ref<Mark[]>([])
const seen = ref<Record<number, CalloutSeen>>({})
const spot = ref<{ left: number; top: number; corner: Corner } | null>(null)
const compact = ref(false)
const keepOpen = ref(false)
const panel = ref<{ root?: HTMLElement }>()
const cache = new Map<number, { el: HTMLElement | null; at: number }>()
let userTyped = false

const showPanel = computed(() => walking.value && !tour.index)
const showHint = computed(
  () =>
    can.value.design &&
    inspectHintSeenAtLoad &&
    !flowsHint.seen &&
    !tourOn.value &&
    !inspect.on &&
    !tuner.open
)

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

function element(n: number): HTMLElement | null {
  const c = currentStep.value?.callouts.find((x) => x.n === n)
  if (!c) return null
  const now = performance.now()
  const hit = cache.get(n)
  if (hit && hit.el?.isConnected && now - hit.at < RESOLVE_MS) return hit.el
  const el = resolve(c.target)
  cache.set(n, { el, at: now })
  return el
}

function measure(): void {
  const step = currentStep.value
  const view = { width: window.innerWidth, height: window.innerHeight }
  if (!showPanel.value || !step || tour.phase !== 'ready') {
    if (marks.value.length) marks.value = []
    if (showPanel.value) place(view, [])
    return
  }
  const found: { n: number; box: Box }[] = []
  const nextSeen: Record<number, CalloutSeen> = {}
  for (const c of step.callouts) {
    const el = element(c.n)
    if (!el) {
      nextSeen[c.n] = 'missing'
      continue
    }
    const r = rectOf(el)
    const inView = r.bottom > 0 && r.right > 0 && r.top < view.height && r.left < view.width
    nextSeen[c.n] = inView ? 'shown' : 'off'
    if (inView) found.push({ n: c.n, box: grow(toBox(r), OFFSET) })
  }
  const badges = badgeSpots(
    found.map((f) => f.box),
    BADGE,
    view
  )
  const next = found.map((f, i) => ({ ...f, badge: badges[i]! }))
  if (JSON.stringify(next) !== JSON.stringify(marks.value)) marks.value = next
  if (JSON.stringify(nextSeen) !== JSON.stringify(seen.value)) seen.value = nextSeen
  place(view, [...next.map((m) => m.box), ...next.map((m) => m.badge)])
}

function place(view: { width: number; height: number }, keep: Box[]): void {
  const el = panel.value?.root
  if (!el) return
  const size = { width: el.offsetWidth, height: el.offsetHeight }
  const best = placePanel(keep, size, view, spot.value ?? undefined)
  if (best.covers > 0 && !compact.value && !keepOpen.value) {
    compact.value = true
    return
  }
  const s = { left: best.left, top: best.top, corner: best.corner }
  if (JSON.stringify(s) !== JSON.stringify(spot.value)) spot.value = s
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

function expand(): void {
  keepOpen.value = true
  compact.value = false
}

function reveal(n: number): void {
  const el = element(n)
  if (!el) return
  tour.focus = n
  el.scrollIntoView({ block: 'center', inline: 'nearest' })
}

function revealFirst(): void {
  const step = currentStep.value
  if (!step) return
  for (const c of step.callouts) {
    const el = element(c.n)
    if (!el) continue
    const r = el.getBoundingClientRect()
    if (r.bottom <= 0 || r.top >= window.innerHeight) el.scrollIntoView({ block: 'center' })
    return
  }
}

watch(
  () => [tour.track, tour.step, tour.phase] as const,
  ([, , phase]) => {
    cache.clear()
    userTyped = false
    compact.value = false
    keepOpen.value = false
    if (phase === 'ready') void nextTick(() => setTimeout(revealFirst, 60))
  }
)

const announce = computed(() => {
  const t = currentTrack.value
  const s = currentStep.value
  if (!t || !s || !showPanel.value) return ''
  return `${t.title}, ${tour.step + 1} of ${t.steps.length}: ${s.title}`
})

function stop(e: Event): void {
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()
}

function onKey(e: KeyboardEvent): void {
  if (!e.isTrusted || !tourOn.value || e.metaKey || e.ctrlKey || e.altKey) return
  if (tour.index) {
    if (e.key === 'Escape') {
      stop(e)
      exitTour()
    }
    return
  }
  if (e.key === 'Escape') {
    stop(e)
    openIndex()
    return
  }
  if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return
  const t = e.target
  if (isTyping(t) && userTyped && !(t && typedByTour.has(t))) return
  stop(e)
  move(e.key === 'ArrowRight' ? 1 : -1)
}

function onUserInput(e: Event): void {
  if (!e.isTrusted || !walking.value) return
  if (e.target instanceof Element && e.target.closest(TOUR_UI)) return
  if (e instanceof KeyboardEvent && ['ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) return
  if (e instanceof KeyboardEvent && isTyping(e.target)) userTyped = true
  markDirty()
}

onMounted(() => {
  window.addEventListener('keydown', onKey, { capture: true })
  window.addEventListener('pointerdown', onUserInput, { capture: true })
  window.addEventListener('keydown', onUserInput, { capture: true })
  frame = requestAnimationFrame(loop)
  void bootTour()
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, { capture: true })
  window.removeEventListener('pointerdown', onUserInput, { capture: true })
  window.removeEventListener('keydown', onUserInput, { capture: true })
  cancelAnimationFrame(frame)
})

const outline = (b: Box): Record<string, string> => ({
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
      class="proto-ui tour-layer"
      :class="{ 'is-edge': isEdge }"
      data-tour-ui
      data-inspect-ui
      @pointerdown.stop
      @mousedown.stop
      @focusin.stop
    >
      <div class="sr-only" aria-live="polite">{{ announce }}</div>
      <template v-if="showPanel">
        <template v-for="m in marks" :key="m.n">
          <div
            class="tour-outline"
            :class="{ 'is-dim': tour.focus && tour.focus !== m.n, 'is-focus': tour.focus === m.n }"
            :style="outline(m.box)"
            :data-tour-outline="m.n"
          />
          <div
            class="tour-badge"
            :class="{ 'is-dim': tour.focus && tour.focus !== m.n }"
            :style="outline(m.badge)"
            :data-tour-badge="m.n"
            aria-hidden="true"
          >
            {{ m.n }}
          </div>
        </template>
        <FlowsPanel
          ref="panel"
          :seen="seen"
          :compact="compact"
          :style="
            spot ? { left: `${spot.left}px`, top: `${spot.top}px` } : { visibility: 'hidden' }
          "
          :data-corner="spot?.corner"
          @reveal="reveal"
          @expand="expand"
        />
      </template>
      <FlowsIndex v-if="tour.index" />
      <FlowsHint v-if="showHint" @dismiss="flowsHint.seen = true" />
    </div>
  </Teleport>
</template>
