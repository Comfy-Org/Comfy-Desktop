<script setup lang="ts">
import { computed } from 'vue'
import { EDGE_CASES, edgeCase } from '../edge/edgeStore'

const { k } = defineProps<{ k: string }>()

const HELP: Record<string, () => string> = {
  edgeCase: () => EDGE_CASES.find((c) => c.value === edgeCase.id)?.where ?? ''
}

const text = computed(() => HELP[k]?.() ?? '')
</script>

<template>
  <p v-if="text" class="truncate text-[11px] leading-4 text-subtle-foreground" :title="text">
    {{ text }}
  </p>
</template>
