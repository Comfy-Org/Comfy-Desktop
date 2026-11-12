<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, CornerDownLeft } from 'lucide-vue-next'
import '../search/search.css'
import { refSections, type RefItem } from './refs'
import type { AgentRef } from './homeAgent'

/**
 * Milestone 12 · the composer's @ list (Alex 11-12, "brief the prototyper
 * on @"; he'd rather reuse the Home search palette than a Claude-style
 * list): the palette's rows, section heads, glass and ↑↓ / ↵ / Esc footer
 * (search/search.css, as HomePalette), anchored to the composer, opening
 * upward when there's no room below. "@" typed (or the @ button) opens it;
 * the text after it filters; ↵ or a click adds the item as a chip (the
 * "@query" leaves the text); Esc closes and leaves the "@" as text.
 * Backspace at the start of an empty field removes the last chip.
 * Put it inside the composer's (relative) form.
 */
const { field, panel = false } = defineProps<{
  field: () => HTMLTextAreaElement | HTMLInputElement | null | undefined
  /** ComfyUI's Agent panel: a Nodes section too, as prod has. */
  panel?: boolean
}>()
const text = defineModel<string>('text', { required: true })
const refs = defineModel<AgentRef[]>('refs', { required: true })

const open = ref(false)
const query = ref('')
const at = ref(-1)
const active = ref(0)
const up = ref(true)
const room = ref(380)
// Esc leaves the "@" as text: that one stays closed.
let dismissed = -1

const sections = computed(() => refSections(query.value, panel))
const flat = computed(() => sections.value.flatMap((s) => s.items))
const indexed = computed(() => {
  let i = 0
  return sections.value.map((s) => ({ ...s, items: s.items.map((it) => ({ ...it, index: i++ })) }))
})

function place(): void {
  const form = field()?.closest('form')
  if (!form) return
  const r = form.getBoundingClientRect()
  const below = window.innerHeight - r.bottom
  // Under the box when there's room for a few rows; else over it.
  up.value = below < 260 && r.top > below
  room.value = Math.min(380, (up.value ? r.top : below) - 16)
}

/** After each edit: is the caret right after an "@word"? */
function onInput(): void {
  const el = field()
  if (!el) return
  const caret = el.selectionStart ?? text.value.length
  const m = /(?:^|\s)@([^\s@]*)$/.exec(text.value.slice(0, caret))
  // No "@" token here any more: a new one opens the list again (reviewer).
  if (!m) {
    dismissed = -1
    return close()
  }
  const start = caret - m[1]!.length - 1
  if (start === dismissed) return
  dismissed = -1
  if (!open.value) place()
  open.value = true
  at.value = start
  query.value = m[1]!
  active.value = 0
}
function close(): void {
  open.value = false
  at.value = -1
  query.value = ''
}

/** The @ button: an "@" at the caret, and the list. */
function openAt(): void {
  const el = field()
  if (!el) return
  const caret = el.selectionStart ?? text.value.length
  const before = text.value.slice(0, caret)
  const pad = before && !/\s$/.test(before) ? ' ' : ''
  text.value = `${before}${pad}@${text.value.slice(caret)}`
  dismissed = -1
  void nextTick(() => {
    el.focus()
    const c = caret + pad.length + 1
    el.setSelectionRange(c, c)
    onInput()
  })
}

function choose(it: RefItem): void {
  const el = field()
  const caret = el?.selectionStart ?? text.value.length
  const start = at.value
  text.value = text.value.slice(0, start) + text.value.slice(caret)
  if (!refs.value.some((r) => r.key === it.key)) {
    const { kind, key, label, image, wf } = it
    refs.value = [...refs.value, { kind, key, label, image, wf }]
  }
  close()
  void nextTick(() => {
    el?.focus()
    el?.setSelectionRange(start, start)
  })
}

/** The field's keys, first. True: taken. */
function onKey(e: KeyboardEvent): boolean {
  if (e.isComposing) return false
  const el = field()
  if (!open.value) {
    // Backspace at the very start: the last chip goes.
    if (
      e.key === 'Backspace' &&
      refs.value.length &&
      el?.selectionStart === 0 &&
      el.selectionEnd === 0
    ) {
      refs.value = refs.value.slice(0, -1)
      return true
    }
    return false
  }
  const n = flat.value.length
  if (e.key === 'ArrowDown') active.value = n ? (active.value + 1) % n : 0
  else if (e.key === 'ArrowUp') active.value = n ? (active.value - 1 + n) % n : 0
  else if (e.key === 'Escape') {
    dismissed = at.value
    close()
  } else if ((e.key === 'Enter' || e.key === 'Tab') && !e.shiftKey) {
    const it = flat.value[active.value]
    if (!it) return e.key === 'Enter'
    choose(it)
  } else return false
  return true
}
defineExpose({ onKey, onInput, openAt, close })

const list = ref<HTMLElement>()
watch(active, (i) =>
  nextTick(() => list.value?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' }))
)
</script>

<template>
  <div
    v-if="open"
    class="mar-search ha-at"
    :class="up ? 'is-up' : 'is-down'"
    :style="{ maxHeight: `${room}px` }"
    role="dialog"
    aria-label="Reference"
    @mousedown.prevent
  >
    <div ref="list" class="mar-search-list" role="listbox" aria-label="Reference">
      <section v-for="g in indexed" :key="g.name" class="mar-search-group">
        <div class="mar-search-head">{{ g.name }}</div>
        <div
          v-for="it in g.items"
          :key="it.key"
          role="option"
          :aria-selected="active === it.index"
          :data-i="it.index"
          class="mar-search-row"
          :class="active === it.index && 'is-on'"
          @pointermove="active = it.index"
          @click="choose(it)"
        >
          <span class="mar-search-lead" :class="!it.image && 'is-icon'">
            <img v-if="it.image" :src="it.image" alt="" />
            <component :is="it.icon" v-else :size="15" />
          </span>
          <span class="mar-search-label">{{ it.label }}</span>
          <span class="mar-search-sub">{{ it.sub }}</span>
          <span class="mar-search-fill" />
          <span v-if="active === it.index" class="mar-search-keys">
            <kbd><CornerDownLeft :size="11" /></kbd>
          </span>
        </div>
      </section>
      <div v-if="!flat.length" class="mar-search-row ha-at-none">No matches</div>
    </div>
    <div class="ha-at-foot" aria-hidden="true">
      <span
        ><kbd><ArrowUp :size="11" /></kbd><kbd><ArrowDown :size="11" /></kbd>Move</span
      >
      <span
        ><kbd><CornerDownLeft :size="11" /></kbd>Add</span
      >
      <span><kbd>Esc</kbd>Close</span>
    </div>
  </div>
</template>

<style>
/* The Home palette's surface, its width, anchored to the composer. */
.mar-search.ha-at {
  position: absolute;
  right: 0;
  left: 0;
  z-index: 40;
  width: auto;
  max-height: min(380px, 50vh);
  text-align: left;
}
.mar-search.ha-at.is-up {
  bottom: calc(100% + 6px);
}
.mar-search.ha-at.is-down {
  top: calc(100% + 6px);
}
.ha-at .mar-search-list {
  border-top: 0;
  padding-top: var(--s-pad);
}
.ha-at-none {
  color: var(--color-subtle-foreground);
}
.ha-at-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  padding: 8px var(--s-edge);
  border-top: 1px solid var(--color-border-default);
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
.ha-at-foot > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.ha-at-foot > span > kbd:last-of-type {
  margin-right: 3px;
}
</style>
