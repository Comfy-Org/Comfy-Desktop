<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Choice } from './accessors'

const { choices, label, value } = defineProps<{
  choices: Choice[]
  label: string
  value: string
}>()
const emit = defineEmits<{ pick: [value: string] }>()

const SEGMENT_MAX = 3
const SEGMENT_CHARS = 24
const SHORT_MAX = 6
const SHORT_CHARS = 2
const segmented = computed(
  () =>
    choices.every((c) => !c.hint) &&
    ((choices.length <= SEGMENT_MAX &&
      choices.reduce((n, c) => n + c.label.length, 0) <= SEGMENT_CHARS) ||
      (choices.length <= SHORT_MAX && choices.every((c) => c.label.length <= SHORT_CHARS)))
)

const GRID_FROM = 7
const twoColumns = computed(() => choices.length >= GRID_FROM && choices.every((c) => !c.hint))

const root = ref<HTMLElement>()
const current = computed(() => {
  const i = choices.findIndex((c) => c.value === value)
  return i < 0 ? 0 : i
})

function focusAt(i: number): void {
  root.value?.querySelectorAll<HTMLElement>('[role="radio"]')[i]?.focus()
}

const ACROSS: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1 }
const ALL: Record<string, number> = { ...ACROSS, ArrowDown: 1, ArrowUp: -1 }

function onKey(e: KeyboardEvent): void {
  const step = (segmented.value ? ACROSS : ALL)[e.key]
  const edge = e.key === 'Home' ? 0 : e.key === 'End' ? choices.length - 1 : undefined
  if (step === undefined && edge === undefined) return
  e.preventDefault()
  e.stopPropagation()
  const i = edge ?? (current.value + (step ?? 0) + choices.length) % choices.length
  const c = choices[i]
  if (!c) return
  emit('pick', c.value)
  focusAt(i)
}
</script>

<template>
  <div
    ref="root"
    role="radiogroup"
    :aria-label="label"
    :class="segmented ? 'ins-seg' : ['ins-list', twoColumns && 'is-grid']"
    @keydown="onKey"
  >
    <button
      v-for="(c, i) in choices"
      :key="c.value"
      type="button"
      role="radio"
      :aria-checked="c.value === value"
      :tabindex="i === current ? 0 : -1"
      :title="c.hint ? `${c.label} · ${c.hint}` : c.label"
      :class="segmented ? 'ins-seg-item' : 'ins-list-item'"
      @click="emit('pick', c.value)"
    >
      <span v-if="!segmented" class="ins-radio" aria-hidden="true" />
      <span class="min-w-0 truncate">{{ c.label }}</span>
      <span v-if="c.hint && !segmented" class="ins-list-hint">{{ c.hint }}</span>
    </button>
  </div>
</template>
