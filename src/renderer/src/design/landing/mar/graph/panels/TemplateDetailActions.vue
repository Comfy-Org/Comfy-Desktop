<script setup lang="ts">
import { LoaderCircle } from 'lucide-vue-next'

const { offerDownload, busy, primaryLabel, justOpenLabel } = defineProps<{
  offerDownload: boolean
  busy: boolean
  primaryLabel: string
  justOpenLabel: string
}>()
const emit = defineEmits<{ primary: []; justOpen: [] }>()
</script>

<template>
  <div class="ctd-actions" data-comfy-tpl-actions>
    <button
      v-if="offerDownload || busy"
      type="button"
      class="rp-btn ctd-btn"
      :aria-disabled="busy"
      data-comfy-tpl-just-open
      @click="emit('justOpen')"
    >
      {{ justOpenLabel }}
    </button>
    <button
      type="button"
      class="rp-btn is-inverted ctd-btn is-primary"
      :disabled="busy"
      data-comfy-tpl-primary
      @click="emit('primary')"
    >
      <LoaderCircle v-if="busy" :size="15" class="ctd-spin" />{{ primaryLabel }}
    </button>
  </div>
</template>
