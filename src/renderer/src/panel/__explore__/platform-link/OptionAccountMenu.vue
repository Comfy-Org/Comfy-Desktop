<script setup lang="ts">
import { ArrowUpRight, CodeXml } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import { CONSOLE_NAME, openPlatform } from './variant'
</script>

<template>
  <Button
    type="button"
    variant="textonly"
    size="unset"
    class="mx-2 h-10 justify-start gap-2 rounded-md px-2 font-normal"
    data-testid="explore-platform-account-row"
    @click="openPlatform"
  >
    <CodeXml class="text-muted-foreground" :size="16" aria-hidden="true" />
    <span class="min-w-0 flex-1 truncate text-left">{{ CONSOLE_NAME }}</span>
    <ArrowUpRight class="text-muted-foreground" :size="16" aria-hidden="true" />
  </Button>
</template>
