<script setup lang="ts">
import { proto } from '../../useProto'
import { agentTurns, turnNote } from './homeAgent'

/**
 * Free agent turns (Alex 11-11): a quiet note beside the build picker,
 * inside the box, so it stays when the palette opens. "2 free turns left",
 * then the credit balance. Signed out there's no account to count yet.
 */
</script>

<template>
  <span
    v-if="proto.signedIn"
    class="ha-turns"
    :title="
      agentTurns.free > 0
        ? 'Agent turns are free for now. After these, each one uses credits.'
        : 'Each agent turn uses credits.'
    "
    >{{ turnNote }}</span
  >
</template>

<style scoped>
.ha-turns {
  font-size: var(--text-ui);
  color: var(--color-subtle-foreground);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}
</style>
