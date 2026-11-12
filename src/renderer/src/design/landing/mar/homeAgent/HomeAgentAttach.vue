<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue'
import { Images, Plus, Upload } from 'lucide-vue-next'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import Button from '../../ui/Button.vue'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import { assetItems, type RefItem } from './refs'
import { dragRef, filesToRefs, withRefs } from './attach'
import type { AgentRef } from './homeAgent'

/**
 * Milestone 12 · the composer's + (Alex 11-12, "Yes, all three"): Mar's
 * DropdownMenu with Upload from computer (a file picker) and From your
 * assets: a small picker anchored to the composer (a search field, a
 * 3-column grid of recent assets, this chat's first; ↑↓←→ move, ↵ adds,
 * Esc closes). A click adds the chip and closes; thumbnails can also be
 * dragged into the composer. Put it inside the composer's (relative) form.
 */
const refs = defineModel<AgentRef[]>('refs', { required: true })
const emit = defineEmits<{ note: [text: string] }>()

const input = ref<HTMLInputElement>()
function picked(): void {
  const { refs: add, note } = filesToRefs(input.value?.files ?? [])
  refs.value = withRefs(refs.value, add)
  if (note) emit('note', note)
  if (input.value) input.value.value = ''
}

const open = ref(false)
const query = ref('')
const active = ref(0)
const up = ref(true)
const room = ref(420)
const root = ref<HTMLElement>()
const search = ref<HTMLInputElement>()
const items = computed(() => {
  const q = query.value.trim().toLowerCase()
  const all = assetItems()
  return q ? all.filter((a) => a.label.toLowerCase().includes(q)) : all.slice(0, 24)
})
watch(query, () => (active.value = 0))

function openPicker(): void {
  const form = root.value?.closest('form')
  if (form) {
    const r = form.getBoundingClientRect()
    const below = window.innerHeight - r.bottom
    up.value = below < 300 && r.top > below
    room.value = Math.min(420, (up.value ? r.top : below) - 16)
  }
  query.value = ''
  active.value = 0
  open.value = true
  void nextTick(() => search.value?.focus())
}
function close(): void {
  open.value = false
  root.value?.closest('form')?.querySelector<HTMLElement>('textarea, input[type="text"]')?.focus()
}
function add(it: RefItem): void {
  const { kind, key, label, image } = it
  refs.value = withRefs(refs.value, [{ kind, key, label, image }])
  close()
}
function onKey(e: KeyboardEvent): void {
  const n = items.value.length
  const step: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: 3, ArrowUp: -3 }
  if (e.key in step) {
    e.preventDefault()
    if (n) active.value = Math.min(n - 1, Math.max(0, active.value + step[e.key]!))
    void nextTick(() =>
      root.value?.querySelector(`[data-i="${active.value}"]`)?.scrollIntoView({ block: 'nearest' })
    )
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const it = items.value[active.value]
    if (it) add(it)
  } else if (e.key === 'Escape') {
    e.preventDefault()
    close()
  }
}
defineExpose({ openPicker })
</script>

<template>
  <span ref="root" class="contents">
    <input
      ref="input"
      type="file"
      accept="image/*,video/*"
      multiple
      hidden
      aria-hidden="true"
      @change="picked"
    />
    <DropdownMenuRoot :modal="false">
      <DropdownMenuTrigger as-child>
        <Button variant="ghost" size="icon-sm" class="-ml-1.5" aria-label="Attach" title="Attach"
          ><Plus :size="14"
        /></Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" side="top" class="w-56">
        <DropdownMenuItem @select="input?.click()"
          ><Upload :size="14" />Upload from computer</DropdownMenuItem
        >
        <DropdownMenuItem @select="openPicker()"
          ><Images :size="14" />From your assets</DropdownMenuItem
        >
      </DropdownMenuContent>
    </DropdownMenuRoot>

    <!-- From your assets: the palette's glass, anchored to the composer. -->
    <div
      v-if="open"
      class="mar-search ha-at ha-pick"
      :class="up ? 'is-up' : 'is-down'"
      :style="{ maxHeight: `${room}px` }"
      role="dialog"
      aria-label="Your assets"
      title="Or drag one into the box"
      @keydown="onKey"
      @focusout="(e) => !root?.contains(e.relatedTarget as Node) && (open = false)"
    >
      <div class="px-3 pt-3 pb-2">
        <input
          ref="search"
          v-model="query"
          type="text"
          placeholder="Search your assets"
          aria-label="Search your assets"
          class="h-8 w-full rounded-control bg-base-foreground/6 px-2.5 text-ui outline-none placeholder:text-subtle-foreground"
        />
      </div>
      <div class="min-h-0 flex-1 overflow-y-auto px-3 pb-3" role="listbox" aria-label="Your assets">
        <div class="grid grid-cols-3 gap-2">
          <button
            v-for="(it, i) in items"
            :key="it.key"
            type="button"
            role="option"
            :aria-selected="active === i"
            :data-i="i"
            draggable="true"
            class="group flex min-w-0 flex-col gap-1 rounded-control p-1 text-left outline-none"
            :class="active === i ? 'bg-base-foreground/10' : 'hover:bg-base-foreground/6'"
            :title="it.label"
            @pointermove="active = i"
            @click="add(it)"
            @dragstart="
              (e) => dragRef(e, { kind: it.kind, key: it.key, label: it.label, image: it.image })
            "
          >
            <img
              :src="it.image"
              alt=""
              class="aspect-square w-full rounded-[6px] object-cover"
              draggable="false"
            />
            <span class="truncate text-[12px] text-muted-foreground">{{ it.label }}</span>
          </button>
        </div>
        <p v-if="!items.length" class="py-6 text-center text-ui text-subtle-foreground">
          No matches
        </p>
      </div>
      <div class="ha-at-foot" aria-hidden="true">
        <span><kbd>↑↓←→</kbd>Move</span><span><kbd>↵</kbd>Add</span><span><kbd>Esc</kbd>Close</span>
      </div>
    </div>
  </span>
</template>

<style>
/* A small picker at the composer's left edge (Alex 11-12: "a small picker
   anchored above the composer"), not the @ list's full width. */
.mar-search.ha-at.ha-pick {
  right: auto;
  width: min(360px, 100%);
}
</style>
