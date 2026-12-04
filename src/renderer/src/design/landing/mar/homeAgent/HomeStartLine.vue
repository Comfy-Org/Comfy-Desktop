<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next'
import Button from '../../ui/Button.vue'
import { cancelHomeStart, homeStart, homeStartLeft } from './homeAsk'

/**
 * Homepage Agent (DES-1328) · M1: the picked build is starting, and the
 * message waits for it. Under Home's box, where Runs on sits.
 */
</script>

<template>
  <div
    v-if="homeStart.build"
    role="status"
    data-testid="home-start-line"
    class="flex min-w-0 items-center gap-2 text-sm text-subtle-foreground"
  >
    <LoaderCircle :size="14" class="shrink-0 motion-safe:animate-spin" />
    <span class="shrink-0 text-base-foreground">Starting {{ homeStart.build.name }}…</span>
    <span class="shrink-0">about {{ homeStartLeft }} s</span>
    <span v-if="homeStart.kind === 'message'" class="min-w-0 truncate"
      >· “{{ homeStart.prompt }}” sends when it's ready</span
    >
    <span v-else class="min-w-0 truncate">· {{ homeStart.prompt }} when it's ready</span>
    <Button variant="link" size="sm" class="ml-auto shrink-0" @click="cancelHomeStart()">
      Cancel
    </Button>
  </div>
</template>
