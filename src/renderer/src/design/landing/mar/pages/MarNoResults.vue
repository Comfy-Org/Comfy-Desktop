<script setup lang="ts">
import { SearchX } from 'lucide-vue-next'
import MarEmpty from './MarEmpty.vue'

const emit = defineEmits<{ clear: [] }>()
</script>

<template>
  <MarEmpty
    :icon="SearchX"
    title="Nothing matches"
    text="Try another word, or clear the filters to see everything."
    compact
    tone="error"
    action="Clear filters"
    @action="emit('clear')"
  />
</template>
