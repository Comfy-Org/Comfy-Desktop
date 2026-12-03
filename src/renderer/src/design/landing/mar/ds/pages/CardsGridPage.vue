<script setup lang="ts">
import ShotsPage, { type Shot } from './ShotsPage.vue'
import { NAMES } from '../names'

const GRID: [number, number, number, number] = [276, 263, 972, 520]
const SHOTS: Shot[] = [
  { label: `${NAMES.own} (M4)`, page: 'workflows', milestone: '8.7', crop: GRID },
  { label: 'Assets', page: 'assets', crop: GRID }
]
</script>

<template>
  <ShotsPage
    title="Grids"
    note="Equal cards on one rhythm; the toolbar above; hover never moves the grid."
    :shots="SHOTS"
  />
</template>
