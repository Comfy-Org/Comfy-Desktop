<script setup lang="ts">
import { X } from 'lucide-vue-next'
import { REF_ICON } from './refs'
import type { AgentRef } from './homeAgent'

/**
 * Milestone 12 · one reference in a message (Alex 11-12, @ and
 * attachments): "@Upscale images" with its icon, or an asset's thumbnail,
 * and (in the composer) an × that removes it.
 */
const { r, removable = false } = defineProps<{ r: AgentRef; removable?: boolean }>()
const emit = defineEmits<{ remove: [] }>()
</script>

<template>
  <span
    class="inline-flex h-6 max-w-56 items-center gap-1.5 rounded-control bg-base-foreground/8 pr-1 pl-1 text-ui text-base-foreground"
    :class="!removable && 'pr-2'"
    :data-ref="r.kind"
  >
    <img
      v-if="r.image"
      :src="r.image"
      alt=""
      class="size-4.5 shrink-0 rounded-[4px] object-cover"
    />
    <component
      :is="REF_ICON[r.kind]"
      v-else
      :size="13"
      class="ml-0.5 shrink-0 text-muted-foreground"
    />
    <span class="truncate">{{ r.kind === 'file' ? r.label : `@${r.label}` }}</span>
    <button
      v-if="removable"
      type="button"
      class="inline-flex size-4.5 shrink-0 items-center justify-center rounded-[4px] text-muted-foreground hover:bg-base-foreground/10 hover:text-base-foreground"
      :aria-label="`Remove ${r.label}`"
      @click="emit('remove')"
    >
      <X :size="12" />
    </button>
  </span>
</template>
