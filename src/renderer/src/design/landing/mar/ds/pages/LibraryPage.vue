<script setup lang="ts">
import { computed } from 'vue'
import AppShot from '../kit/AppShot.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const { page } = defineProps<{ page: string }>()
const STATES = [
  { value: 'live', note: 'The mock data.' },
  { value: 'loading', note: 'Skeletons in the shape of what comes.' },
  { value: 'empty', note: 'First use, with the one action that fills it.' },
  { value: 'error', note: 'Offline, with Try again.' }
] as const
const catalog = page.startsWith('hub-')
const shown = computed(() => (page === 'settings' || catalog ? STATES.slice(0, 1) : STATES))
const milestone = page === 'workflows' ? '8.7' : undefined
</script>

<template>
  <Section
    title="Page states"
    :note="
      catalog
        ? 'The real page, live. The catalog is always there: no empty or error state of its own.'
        : 'The real page in each state: the header (title, tabs, Filters, search, Layout) stays; only the content changes. Live frames.'
    "
  >
    <Cells :min="520">
      <AppShot
        v-for="s in shown"
        :key="s.value"
        :label="`${s.value} · ${s.note}`"
        :page
        :milestone
        :page-state="s.value"
      />
      <AppShot v-if="catalog" label="Filters open" :page run="hub-filters" />
    </Cells>
  </Section>
</template>
