<script setup lang="ts">
import { computed } from 'vue'
import { fileNameParts } from './fileName'

const { name } = defineProps<{ name: string }>()
const parts = computed(() => fileNameParts(name))
</script>

<template>
  <template v-for="(part, i) in parts" :key="i"
    >{{ part }}<wbr v-if="i < parts.length - 1"
  /></template>
</template>
