<script setup lang="ts">
import { ArrowUpRight } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import { openPlatform } from './variant'
</script>

<template>
  <Button
    type="button"
    variant="secondary"
    size="md"
    class="-mr-4 ml-auto shrink-0 gap-1 px-3 text-[13px]/5 font-medium"
    data-testid="explore-platform-builds-button"
    @click="openPlatform"
  >
    Developer platform
    <ArrowUpRight :size="14" aria-hidden="true" />
  </Button>
</template>
