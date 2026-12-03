<script setup lang="ts">
import { Plus } from 'lucide-vue-next'

const { label = 'New build', meta = 'Run ComfyUI on this computer' } = defineProps<{
  label?: string
  meta?: string
}>()
const emit = defineEmits<{ open: [] }>()
</script>

<template>
  <button type="button" class="mbr-card mbr-new" @click="emit('open')">
    <span class="mbr-new-plus" aria-hidden="true"><Plus :size="20" :stroke-width="2.25" /></span>
    <span class="mbr-text grid min-w-0 flex-1 gap-0.5">
      <span class="mbr-new-name">{{ label }}</span>
      <span class="mbr-new-meta">{{ meta }}</span>
    </span>
  </button>
</template>
