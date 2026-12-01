<script setup lang="ts">
import AppStrip from '../../home/AppStrip.vue'
import { seeAllRow, type ResultRow } from '../resultRows'

const { rows, active, query, slideId } = defineProps<{
  rows: ResultRow[]
  active: string
  query: string
  slideId: (id: string) => string
}>()
const emit = defineEmits<{ hover: [id: string] }>()
</script>

<template>
  <section v-for="row in rows" :key="row.id" class="v15-section result-row">
    <AppStrip
      :items="row.items"
      all-label=""
      :title="row.name"
      :heading="row.name"
      corner
      see-all="See all"
      :active
      :slide-id="slideId"
      enter-key
      @heading="seeAllRow(row.id, query)"
      @hover="emit('hover', $event)"
    />
  </section>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .result-row {
  width: 100%;
  animation: v15-fade 200ms ease both;
}
@media (prefers-reduced-motion: reduce) {
  :root .proto-ui.proto-ui.proto-ui .result-row {
    animation: none;
  }
}
</style>
