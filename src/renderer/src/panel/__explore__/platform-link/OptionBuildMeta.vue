<script setup lang="ts">
import { ArrowUpRight } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import { openPlatformBuilds } from './variant'
</script>

<template>
  <span class="shrink-0 text-subtle-foreground" aria-hidden="true">·</span>
  <Button
    type="button"
    variant="link"
    size="unset"
    class="shrink-0 gap-0.5 p-0 text-[13px]/5 font-normal"
    data-testid="explore-platform-build-meta"
    @click="openPlatformBuilds"
  >
    Deployments and usage
    <ArrowUpRight :size="13" aria-hidden="true" />
  </Button>
</template>
