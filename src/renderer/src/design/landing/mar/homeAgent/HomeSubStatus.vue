<script setup lang="ts">
import { Check, CircleAlert, LoaderCircle } from 'lucide-vue-next'
import type { SubStatus } from './subagents'

/** A subagent's status, as a 14px icon: working, needs you, done, failed. */
const { status, hue } = defineProps<{ status: SubStatus; hue: number }>()
const LABEL: Record<SubStatus, string> = {
  working: 'Working',
  needs: 'Needs you',
  done: 'Done',
  failed: 'Failed'
}
</script>

<template>
  <span class="hss" :style="{ '--h': String(hue) }" role="img" :aria-label="LABEL[status]">
    <LoaderCircle
      v-if="status === 'working'"
      :size="14"
      class="text-muted-foreground motion-safe:animate-spin"
    />
    <span v-else-if="status === 'needs'" class="hss-needs">?</span>
    <Check v-else-if="status === 'done'" :size="14" class="text-status-running" />
    <CircleAlert v-else :size="14" class="text-status-danger" />
  </span>
</template>

<style scoped>
.hss {
  display: inline-grid;
  width: 16px;
  height: 16px;
  flex: none;
  place-items: center;
}
.hss-needs {
  display: grid;
  width: 15px;
  height: 15px;
  place-items: center;
  border-radius: 999px;
  background: oklch(0.68 0.13 var(--h));
  color: white;
  font-size: 10px;
  font-weight: 700;
}
</style>
