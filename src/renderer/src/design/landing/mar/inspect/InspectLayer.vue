<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { can } from '../../milestones'
import { tuner } from '../uiTuner'
import { PARTS, partById, partLabel } from './registry'
import { optionsFor } from './options'
import { chipPosition, type Box } from './placement'
import { closeCard, hint, inspect, isTyping, openCard, setInspect } from './inspectState'
import InspectBar from './InspectBar.vue'
import InspectCard from './InspectCard.vue'
import InspectChanges from './InspectChanges.vue'
import InspectContext from './InspectContext.vue'
import InspectHint from './InspectHint.vue'
import { inspectHintStep, tourOn } from '../tour/tourState'
import './inspect.css'

interface Hit {
  part: string
  el: HTMLElement
}

const OWN_UI = '[data-inspect-ui]'
const OFFSET = 4
const BAR_CLEARANCE = 46

const counts = computed<Record<string, number>>(() =>
  inspect.on ? Object.fromEntries(PARTS.map((p) => [p.id, optionsFor(p).count])) : {}
)
const live = (id: string): boolean => (counts.value[id] ?? 0) > 0

const isShown = (r: DOMRect): boolean =>
  r.width > 2 &&
  r.height > 2 &&
  r.bottom > 0 &&
  r.right > 0 &&
  r.top < window.innerHeight &&
  r.left < window.innerWidth

function topModal(): Element | null {
  const all = [...document.querySelectorAll('[role="dialog"][aria-modal="true"]')].filter(
    (d) => !d.closest(OWN_UI)
  )
  return all[all.length - 1] ?? null
}

function shownHits(): Hit[] {
  const modal = topModal()
  const seen = new Set<Element>()
  const hits: Hit[] = []
  for (const p of PARTS) {
    if (!live(p.id)) continue
    for (const el of document.querySelectorAll<HTMLElement>(p.target)) {
      if (seen.has(el) || el.closest(OWN_UI) || !isShown(el.getBoundingClientRect())) continue
      if (modal && !modal.contains(el) && !el.closest('[role="menu"]')) continue
      seen.add(el)
      hits.push({ part: p.id, el })
    }
  }
  return hits.sort((a, b) =>
    a.el.compareDocumentPosition(b.el) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1
  )
}

function partFrom(start: Element): Hit | null {
  for (let n: Element | null = start; n && n !== document.body; n = n.parentElement) {
    const p = PARTS.find((x) => live(x.id) && n?.matches(x.target))
    if (p) return { part: p.id, el: n as HTMLElement }
  }
  return null
}

const area = (el: Element): number => {
  const r = el.getBoundingClientRect()
  return r.width * r.height
}

let hitsCache: { at: number; hits: Hit[] } = { at: 0, hits: [] }
const HITS_TTL = 120

function cachedHits(): Hit[] {
  const now = performance.now()
  if (now - hitsCache.at > HITS_TTL) hitsCache = { at: now, hits: shownHits() }
  return hitsCache.hits
}

function partInside(start: Element, x: number, y: number): Hit | null {
  const inside = cachedHits().filter((h) => {
    if (h.el === start || !start.contains(h.el)) return false
    const r = h.el.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  })
  return inside.sort((a, b) => area(a.el) - area(b.el))[0] ?? null
}

function partAt(e: Event): Hit | null {
  const start = e.target
  if (!(start instanceof Element) || start.closest(OWN_UI)) return null
  const deep = partFrom(start)
  if (!(e instanceof MouseEvent)) return deep
  return partInside(deep?.el ?? start, e.clientX, e.clientY) ?? deep
}

const hover = ref<Hit | null>(null)
const focused = ref<Hit | null>(null)
const boxes = ref<{ hover?: Box; focused?: Box; card?: Box }>({})
let lastCardBox: Box | undefined
let revealed: HTMLElement | null = null

const toBox = (r: DOMRect): Box => ({ left: r.left, top: r.top, width: r.width, height: r.height })

function reanchor(): HTMLElement | null {
  const part = partById(inspect.part)
  if (!part) return null
  const near = lastCardBox
  const candidates = [...document.querySelectorAll<HTMLElement>(part.target)].filter((el) =>
    isShown(el.getBoundingClientRect())
  )
  if (!near) return candidates[0] ?? null
  const dist = (el: HTMLElement): number => {
    const r = el.getBoundingClientRect()
    return Math.abs(r.left - near.left) + Math.abs(r.top - near.top)
  }
  return candidates.sort((a, b) => dist(a) - dist(b))[0] ?? null
}

function measure(): void {
  const next: typeof boxes.value = {}
  if (hover.value?.el.isConnected) next.hover = toBox(hover.value.el.getBoundingClientRect())
  else hover.value = null
  if (focused.value?.el.isConnected) next.focused = toBox(focused.value.el.getBoundingClientRect())
  if (inspect.part) {
    if (!inspect.anchor?.isConnected) inspect.anchor = reanchor()
    if (inspect.anchor) {
      const r = inspect.anchor.getBoundingClientRect()
      if (isShown(r)) revealed = null
      else if (inspect.anchor !== revealed) {
        revealed = inspect.anchor
        inspect.anchor.scrollIntoView({ block: 'nearest', inline: 'nearest' })
      }
      lastCardBox = toBox(inspect.anchor.getBoundingClientRect())
    }
    next.card = lastCardBox
  }
  if (JSON.stringify(boxes.value) === JSON.stringify(next)) return
  boxes.value = next
}

let frame = 0
function loop(): void {
  measure()
  frame = requestAnimationFrame(loop)
}

const announce = ref('')
const describe = (h: Hit): string => {
  const p = partById(h.part)
  const n = counts.value[h.part] ?? 0
  return `${p ? partLabel(p, can.value.library) : h.part}, ${n} ${n === 1 ? 'option' : 'options'}. Press Enter to see them.`
}

function select(h: Hit, by: 'pointer' | 'keyboard'): void {
  focused.value = null
  openCard(h.part, h.el, by)
  lastCardBox = toBox(h.el.getBoundingClientRect())
  measure()
}

let pointer = { x: -1, y: -1 }

function onMove(e: Event): void {
  const h = partAt(e)
  if (e.type === 'pointermove' && e instanceof MouseEvent) {
    const moved = pointer.x >= 0 && (e.clientX !== pointer.x || e.clientY !== pointer.y)
    pointer = { x: e.clientX, y: e.clientY }
    if (h?.el !== hover.value?.el) hover.value = h
    if (h && moved) focused.value = null
    document.documentElement.classList.toggle('ins-over', !!h)
  }
  if (h && !(e as MouseEvent).altKey) e.stopPropagation()
}

const HOVERS = ['pointermove', 'mousemove', 'pointerover', 'mouseover']

const BLOCKED = ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']

function onPointer(e: Event): void {
  if ((e as MouseEvent).altKey) return
  const t = e.target
  if (t instanceof Element && t.closest(OWN_UI)) return
  const h = partAt(e)
  if (!h) {
    if (e.type === 'pointerdown') {
      closeCard()
      inspect.popover = ''
      focused.value = null
    }
    return
  }
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()
  if (e.type === 'click') select(h, 'pointer')
}

function onContext(e: Event): void {
  if (partAt(e)) e.preventDefault()
}

function cycle(back: boolean): void {
  const hits = shownHits()
  if (!hits.length) {
    announce.value = 'Nothing on this screen has options.'
    return
  }
  const at = focused.value ? hits.findIndex((h) => h.el === focused.value?.el) : -1
  const next =
    at < 0 ? (back ? hits.length - 1 : 0) : (at + (back ? -1 : 1) + hits.length) % hits.length
  const h = hits[next]
  if (!h) return
  focused.value = h
  hover.value = null
  h.el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  announce.value = describe(h)
}

const inOwnUi = (t: EventTarget | null): boolean => t instanceof Element && !!t.closest(OWN_UI)
const typingField = (t: EventTarget | null): boolean =>
  isTyping(t) &&
  !(
    t instanceof HTMLInputElement &&
    ['checkbox', 'radio', 'button', 'range', 'submit'].includes(t.type)
  )

function stop(e: Event): void {
  e.preventDefault()
  e.stopPropagation()
  e.stopImmediatePropagation()
}

function onKey(e: KeyboardEvent): void {
  const plain = !e.metaKey && !e.ctrlKey && !e.altKey
  if (plain && (e.key === 'i' || e.key === 'I') && !typingField(e.target) && can.value.design) {
    stop(e)
    toggle()
    return
  }
  if (!inspect.on) return
  if (e.key === 'Escape') {
    if (e.target instanceof Element && e.target.closest('[role="listbox"]')) return
    stop(e)
    if (inspect.popover) inspect.popover = ''
    else if (inspect.part) {
      const part = inspect.part
      const el = inspect.anchor
      closeCard()
      if (el) focused.value = { part, el }
    } else if (focused.value) focused.value = null
    else exit()
    return
  }
  if (inspect.part || inspect.popover || inOwnUi(e.target)) return
  if (e.key === 'Tab') {
    stop(e)
    cycle(e.shiftKey)
  } else if ((e.key === 'Enter' || e.key === ' ') && focused.value) {
    stop(e)
    select(focused.value, 'keyboard')
  }
}

function toggle(): void {
  if (inspect.on) exit()
  else enter()
}

function enter(): void {
  tuner.open = false
  setInspect(true)
  announce.value =
    'Inspect on. Click an outlined part, or press Tab to move between parts and Enter to see their options. Escape exits.'
}

function exit(): void {
  setInspect(false)
  hover.value = null
  focused.value = null
  announce.value = 'Inspect off.'
}

function listen(on: boolean): void {
  const fn = on ? window.addEventListener : window.removeEventListener
  for (const type of BLOCKED) fn(type, onPointer, { capture: true })
  fn('contextmenu', onContext, { capture: true })
  for (const type of HOVERS) fn(type, onMove, { capture: true, passive: true })
  document.documentElement.classList.toggle('ins-on', on)
  if (!on) document.documentElement.classList.remove('ins-over')
  cancelAnimationFrame(frame)
  if (on) loop()
}

watch(
  () => inspect.on,
  (on) => listen(on)
)
watch(
  () => tuner.open,
  (open) => open && inspect.on && exit()
)

const root = ref<HTMLElement>()
let unhide: MutationObserver | undefined
onMounted(() => {
  window.addEventListener('keydown', onKey, { capture: true })
  unhide = new MutationObserver(() => {
    if (root.value?.hasAttribute('aria-hidden')) root.value.removeAttribute('aria-hidden')
  })
  if (root.value) unhide.observe(root.value, { attributes: true, attributeFilter: ['aria-hidden'] })
  if (inspect.on) listen(true)
})
onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKey, { capture: true })
  unhide?.disconnect()
  listen(false)
})

const ring = computed(() => {
  const h = focused.value ?? hover.value
  const box = focused.value ? boxes.value.focused : boxes.value.hover
  if (!h || !box || h.el === inspect.anchor) return null
  return { h, box }
})

const outlineStyle = (b: Box): Record<string, string> => ({
  left: `${b.left - OFFSET}px`,
  top: `${b.top - OFFSET}px`,
  width: `${b.width + OFFSET * 2}px`,
  height: `${b.height + OFFSET * 2}px`
})

const CHIP = { width: 160, height: 22 }
const chipStyle = (b: Box): Record<string, string> => {
  const view = { width: window.innerWidth, height: window.innerHeight }
  const p = chipPosition(b, CHIP, view, OFFSET, BAR_CLEARANCE)
  return { left: `${p.left}px`, top: `${p.top}px` }
}
const chipText = (id: string): string => {
  const part = partById(id)
  return `${part ? partLabel(part, can.value.library) : id} · ${counts.value[id] ?? 0}`
}
</script>

<template>
  <Teleport to="body">
    <div
      ref="root"
      class="proto-ui ins-layer"
      data-inspect-ui
      @pointerdown.stop
      @mousedown.stop
      @focusin.stop
    >
      <div class="sr-only" aria-live="polite" data-ins-announce>{{ announce }}</div>
      <template v-if="inspect.on">
        <template v-if="ring">
          <div
            class="ins-outline"
            :class="focused && 'is-focus'"
            :style="outlineStyle(ring.box)"
            data-ins-outline
          />
          <div class="ins-chip" :style="chipStyle(ring.box)" data-ins-chip aria-hidden="true">
            {{ chipText(ring.h.part) }}
          </div>
        </template>
        <template v-if="inspect.part && boxes.card">
          <div
            class="ins-outline is-selected"
            :style="outlineStyle(boxes.card)"
            data-ins-selected
          />
          <div class="ins-chip is-selected" :style="chipStyle(boxes.card)" aria-hidden="true">
            {{ chipText(inspect.part) }}
          </div>
        </template>
        <InspectBar @exit="exit" />
        <InspectChanges v-if="inspect.popover === 'changes'" @close="inspect.popover = ''" />
        <InspectContext v-else-if="inspect.popover === 'context'" @close="inspect.popover = ''" />
        <InspectCard
          v-if="inspect.part && boxes.card"
          :key="inspect.part"
          :part-id="inspect.part"
          :box="boxes.card"
          @close="closeCard"
          @left="closeCard"
        />
      </template>
      <InspectHint
        v-else-if="!hint.seen && can.design && (!tourOn || inspectHintStep)"
        @dismiss="hint.seen = true"
      />
    </div>
  </Teleport>
</template>
