<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'
import { ArrowDown, ArrowUp, CornerDownLeft } from 'lucide-vue-next'
import '../search/search.css'
import { buildFor, cycleBuild, palette, rowsFor, whereText, type Row } from './palette'

/**
 * Milestone 12 · the Home box as a command palette (palette.ts): one list
 * under the prompt, in Mar's search palette's rows, group titles and glass
 * (search/search.css). The prompt keeps the focus; PromptBox hands its keys
 * here first (`intercept`).
 */
const rows = computed(() => rowsFor(palette.text, palette.composer))
const router = computed(() => palette.composer === 'router')
const typing = computed(() => !!palette.text.trim())

const groups = computed(() => {
  const out: { name: string; items: (Row & { index: number })[] }[] = []
  rows.value.forEach((r, index) => {
    const last = out[out.length - 1]
    if (last?.name === r.group) last.items.push({ ...r, index })
    else out.push({ name: r.group, items: [{ ...r, index }] })
  })
  return out
})

// P3 highlights its best guess; P2 starts with nothing (Enter = the agent).
watch(
  () => [palette.text.trim() === '', palette.composer, rows.value[0]?.key],
  () => (palette.active = router.value && typing.value ? 0 : -1),
  { immediate: true }
)

// Under the box's full height: Mar's box (marShell.css) opens to three
// lines, up to six, over what's below, so the slot's height isn't its own.
const root = ref<HTMLElement>()
const top = ref(60)
let seen: ResizeObserver | undefined
onMounted(() => {
  const box = root.value?.parentElement?.querySelector<HTMLElement>('.mar-prompt')
  if (!box) return
  seen = new ResizeObserver(() => (top.value = box.offsetHeight + 6))
  seen.observe(box)
})
onBeforeUnmount(() => seen?.disconnect())

const list = ref<HTMLElement>()
watch(
  () => palette.active,
  (i) =>
    void nextTick(() =>
      list.value?.querySelector(`[data-i="${i}"]`)?.scrollIntoView({ block: 'nearest' })
    )
)

function choose(r: Row): void {
  r.run(palette.text, buildFor(r))
}

/** PromptBox's keys, first. True: taken. */
function onKey(e: KeyboardEvent): boolean {
  if (e.isComposing) return false
  const n = rows.value.length
  if (!palette.open) {
    if (e.key === 'ArrowDown') {
      palette.open = true
      return true
    }
    return false
  }
  if (e.key === 'ArrowDown') palette.active = palette.active < 0 ? 0 : (palette.active + 1) % n
  else if (e.key === 'ArrowUp') palette.active = palette.active <= 0 ? n - 1 : palette.active - 1
  else if (e.key === 'Escape') palette.open = false
  else if (e.key === 'Enter' && !e.shiftKey) {
    const r = rows.value[palette.active]
    if (!r) return false
    choose(r)
  } else if (e.key === 'Tab' && !e.shiftKey) {
    const r = rows.value[palette.active]
    if (r?.credits === undefined) return false
    cycleBuild(r)
  } else return false
  return true
}
defineExpose({ onKey })

const enterHint = computed(() => {
  if (palette.active >= 0) return 'Choose'
  return typing.value ? 'Ask agent' : 'Choose'
})
const optionId = (i: number): string => `ha-pal-opt-${i}`
</script>

<template>
  <span ref="root" hidden />
  <div
    v-if="palette.open"
    class="mar-search ha-pal"
    :style="{ top: `${top}px` }"
    @mousedown.prevent
  >
    <div
      id="ha-pal-list"
      ref="list"
      class="mar-search-list"
      role="listbox"
      :aria-label="typing ? 'Results' : 'Quick actions and recent'"
    >
      <section v-for="g in groups" :key="g.name" class="mar-search-group">
        <div class="mar-search-head">
          {{ g.name }}
          <span v-if="g.name === 'Best match'" class="ha-pal-why">Enter runs it</span>
        </div>
        <div
          v-for="it in g.items"
          :id="optionId(it.index)"
          :key="it.key"
          role="option"
          :aria-selected="palette.active === it.index"
          :data-i="it.index"
          class="mar-search-row"
          :class="palette.active === it.index && 'is-on'"
          @pointermove="palette.active = it.index"
          @click="choose(it)"
        >
          <span class="mar-search-lead" :class="!it.image && 'is-icon'">
            <img v-if="it.image" :src="it.image" alt="" />
            <component :is="it.icon" v-else :size="15" />
          </span>
          <span class="mar-search-label">{{ it.label }}</span>
          <span v-if="it.sub" class="mar-search-sub">{{ it.sub }}</span>
          <span class="mar-search-fill" />
          <!-- Where it runs: the focused row's is a chip (Tab changes it). -->
          <template v-if="it.credits !== undefined">
            <button
              v-if="palette.active === it.index"
              type="button"
              class="ha-pal-build"
              title="Change where this runs (Tab)"
              @click.stop="cycleBuild(it)"
            >
              {{ whereText(it) }}<kbd>Tab</kbd>
            </button>
            <span v-else class="ha-pal-where">{{ whereText(it) }}</span>
          </template>
          <span v-else-if="palette.active === it.index" class="mar-search-keys">
            <kbd><CornerDownLeft :size="11" /></kbd>
          </span>
        </div>
      </section>
    </div>
    <!-- Hints, as Magnific's palette has them. -->
    <div class="ha-pal-foot" aria-hidden="true">
      <span
        ><kbd><ArrowUp :size="11" /></kbd><kbd><ArrowDown :size="11" /></kbd>Move</span
      >
      <span
        ><kbd><CornerDownLeft :size="11" /></kbd>{{ enterHint }}</span
      >
      <span><kbd>Tab</kbd>Change build</span>
      <span><kbd>Esc</kbd>Close</span>
      <span class="ha-pal-foot-end"><kbd>⌘</kbd><kbd>K</kbd>Focus from anywhere</span>
    </div>
  </div>
</template>

<style>
/* Under the prompt box, its width; Mar's search palette's surface. */
.mar-search.ha-pal {
  position: absolute;
  right: 0;
  left: 0;
  z-index: 30;
  width: auto;
  max-height: min(440px, 60vh);
  text-align: left;
}
.ha-pal .mar-search-list {
  border-top: 0;
  padding-top: var(--s-pad);
}
.ha-pal-why {
  margin-left: 8px;
  color: var(--color-subtle-foreground);
  font-weight: 400;
  letter-spacing: 0;
  text-transform: none;
}
.ha-pal-where {
  flex-shrink: 0;
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
:root .proto-ui.proto-ui.proto-ui .ha-pal-build,
.ha-pal-build {
  display: inline-flex;
  height: 24px;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding: 0 4px 0 8px;
  border: 0;
  border-radius: calc(var(--s-row) - 2px);
  background: color-mix(in oklch, var(--s-ink) 8%, transparent);
  color: var(--s-ink);
  font-size: 12px;
}
.ha-pal-build:hover {
  background: color-mix(in oklch, var(--s-ink) 12%, transparent);
}
.ha-pal-foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 14px;
  padding: 8px var(--s-edge);
  border-top: 1px solid var(--color-border-default);
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
.ha-pal-foot > span {
  display: inline-flex;
  align-items: center;
  gap: 3px;
}
.ha-pal-foot > span > kbd:last-of-type {
  margin-right: 3px;
}
.ha-pal-foot-end {
  margin-left: auto;
}
</style>
