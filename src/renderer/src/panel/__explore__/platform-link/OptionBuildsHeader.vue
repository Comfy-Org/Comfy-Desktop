<script setup lang="ts">
import { ArrowUpRight } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import Tooltip from '../../../components/ui/Tooltip.vue'
import { CONSOLE_NAME, openPlatform } from './variant'
</script>

<template>
  <Tooltip
    :text="`Advanced build settings and usage data, in ${CONSOLE_NAME}.`"
    side="bottom"
    align="end"
    class="-mr-4 ml-auto shrink-0"
  >
    <Button
      type="button"
      variant="secondary"
      size="md"
      class="gap-1 px-3 text-[13px]/5 font-medium"
      data-testid="explore-platform-builds-button"
      @click="openPlatform"
    >
      Manage in {{ CONSOLE_NAME }}
      <ArrowUpRight :size="14" aria-hidden="true" />
    </Button>
  </Tooltip>
</template>
