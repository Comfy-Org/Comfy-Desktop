<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { Cloud } from '@lucide/vue'
import { useI18n } from 'vue-i18n'

const { expands = false } = defineProps<{ expands?: boolean }>()
const emit = defineEmits<{ run: [] }>()
const { t } = useI18n()
</script>

<template>
  <Button
    v-if="expands"
    type="button"
    variant="secondary"
    size="md"
    class="run-on-cloud group/cloud relative shrink-0 gap-0 px-2 text-[13px]/5 transition-[padding] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] hover:pr-3 focus-visible:pr-3 motion-reduce:transition-none"
    :aria-label="t('devPlatform.managedBuilds.runOnCloud')"
    data-testid="managed-build-run-on-cloud"
    @click.stop="emit('run')"
  >
    <Cloud :size="16" class="shrink-0" aria-hidden="true" />
    <span
      class="grid grid-cols-[0fr] opacity-0 transition-[grid-template-columns,margin,opacity] duration-240 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover/cloud:ml-1.5 group-hover/cloud:grid-cols-[1fr] group-hover/cloud:opacity-100 group-focus-visible/cloud:ml-1.5 group-focus-visible/cloud:grid-cols-[1fr] group-focus-visible/cloud:opacity-100 motion-reduce:transition-none"
      aria-hidden="true"
    >
      <span class="min-w-0 overflow-hidden whitespace-nowrap">{{
        t('devPlatform.managedBuilds.runOnCloud')
      }}</span>
    </span>
  </Button>
  <Button
    v-else
    type="button"
    variant="secondary"
    size="md"
    class="run-on-cloud relative shrink-0 gap-1.5 px-3 text-[13px]/5"
    data-testid="managed-build-run-on-cloud"
    @click.stop="emit('run')"
  >
    <Cloud :size="16" aria-hidden="true" />
    {{ t('devPlatform.managedBuilds.runOnCloud') }}
  </Button>
</template>
