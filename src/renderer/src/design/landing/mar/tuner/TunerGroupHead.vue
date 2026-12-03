<script setup lang="ts">
import { ChevronRight } from 'lucide-vue-next'

const {
  title,
  note,
  count,
  changed = 0,
  open,
  foldable = true
} = defineProps<{
  title: string
  note?: string
  count?: number
  changed?: number
  open: boolean
  foldable?: boolean
}>()
defineEmits<{ toggle: []; reset: [] }>()
</script>

<template>
  <div class="flex h-8 items-center gap-1">
    <button
      type="button"
      :disabled="!foldable"
      :aria-expanded="open"
      class="-ml-1 flex min-w-0 flex-1 items-center gap-1 rounded-[5px] px-1 py-1 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus enabled:cursor-pointer enabled:hover:text-base-foreground"
      @click="$emit('toggle')"
    >
      <ChevronRight
        v-if="foldable"
        :size="13"
        :class="[
          'shrink-0 text-subtle-foreground transition-transform duration-150 motion-reduce:transition-none',
          open && 'rotate-90'
        ]"
        aria-hidden="true"
      />
      <span
        class="shrink-0 text-xs font-medium tracking-[0.06em] text-muted-foreground uppercase"
        >{{ title }}</span
      >
      <span v-if="note" class="min-w-0 truncate text-xs leading-5 text-subtle-foreground">{{
        note
      }}</span>
      <span
        v-if="!open && count !== undefined"
        class="shrink-0 text-xs leading-5 text-subtle-foreground tabular-nums"
        >{{ count }}</span
      >
      <span
        v-if="changed"
        role="img"
        :aria-label="`${changed} changed`"
        :title="`${changed} changed`"
        class="ml-0.5 size-1.5 shrink-0 rounded-full bg-muted-foreground"
      />
    </button>
    <button
      v-if="changed"
      type="button"
      class="shrink-0 rounded-[5px] px-1 text-xs leading-5 text-subtle-foreground outline-none hover:text-base-foreground focus-visible:ring-2 focus-visible:ring-border-focus"
      @click="$emit('reset')"
    >
      Reset
    </button>
  </div>
</template>
