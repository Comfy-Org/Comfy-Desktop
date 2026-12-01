<script setup lang="ts">
import { SlidersHorizontal } from 'lucide-vue-next'
import { tuner } from './uiTuner'
import { inspect } from './inspect/inspectState'
import ProtoEntryMenu from './inspect/ProtoEntryMenu.vue'
</script>

<template>
  <span class="relative flex">
    <ProtoEntryMenu>
      <button
        type="button"
        aria-label="Prototype"
        title="Prototype: Inspect (I) or Playground (⌘.)"
        data-proto-entry
        :class="[
          'hover:text-base-foreground',
          (tuner.open || inspect.on) && 'text-base-foreground'
        ]"
      >
        <SlidersHorizontal :size="15" />
      </button>
    </ProtoEntryMenu>
  </span>
</template>
