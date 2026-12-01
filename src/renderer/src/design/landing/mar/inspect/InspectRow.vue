<script setup lang="ts">
import { computed } from 'vue'
import { RotateCcw } from 'lucide-vue-next'
import TunerControl from '../tuner/TunerControl.vue'
import TunerHelp from '../tuner/TunerHelp.vue'
import InspectChoice from './InspectChoice.vue'
import type { OptionRow } from './options'

const { row } = defineProps<{ row: OptionRow }>()

const changed = computed(() => !row.isDefault())
const value = computed(() => row.get())
</script>

<template>
  <div class="ins-row" :data-ins-key="row.key" :data-changed="changed || undefined">
    <div class="ins-row-head">
      <span class="ins-row-label">{{ row.label }}</span>
      <button
        v-if="changed"
        type="button"
        class="ins-dot-reset"
        :aria-label="`${row.label} is changed. Reset to default`"
        title="Changed · reset to default"
        @click="row.reset()"
      >
        <span class="ins-dot" aria-hidden="true" />
        <RotateCcw :size="12" aria-hidden="true" />
      </button>
    </div>
    <InspectChoice
      v-if="row.choices"
      :choices="row.choices"
      :label="row.label"
      :value="value"
      @pick="row.set"
    />
    <div v-else class="ins-row-custom"><TunerControl :k="row.key" /></div>
    <TunerHelp :k="row.key" />
  </div>
</template>
