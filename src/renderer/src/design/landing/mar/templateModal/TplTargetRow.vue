<script setup lang="ts">
import { ChevronDown } from 'lucide-vue-next'
import LocationIcon from '../../ui/LocationIcon.vue'
import type { ProtoInstance } from '../../mock'

const {
  inst,
  status,
  open = false
} = defineProps<{
  inst: ProtoInstance
  status: string
  open?: boolean
}>()
</script>

<template>
  <button
    type="button"
    class="mar-tpl-on mar-tpl3-target"
    :aria-label="`Opens in ${inst.name}. ${status}. Change build`"
    :aria-expanded="open"
    data-tpl-check="build"
    data-tpl-m3-picker
    data-tpl-m3-target
  >
    <span class="mar-tpl-glyph">
      <LocationIcon :kind="inst.kind === 'cloud' ? 'cloud' : 'local'" :size="18" />
      <i v-if="inst.state === 'running'" />
    </span>
    <span class="mar-tpl-row-text">
      <span class="mar-tpl-row-name">{{ inst.name }}</span>
      <span v-if="status" class="mar-tpl-row-status">{{ status }}</span>
    </span>
    <span />
    <ChevronDown :size="14" class="mar-tpl-chev" />
  </button>
</template>
