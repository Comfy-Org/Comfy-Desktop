<script setup lang="ts">
import { watchEffect } from 'vue'
import { proto } from '../../useProto'
import CreateMenu from '../CreateMenu.vue'
import MarHomeV10 from '../MarHomeV10.vue'
import HomeQuickRun from './HomeQuickRun.vue'
import { palette, paletteOn } from './palette'

/**
 * Homepage Agent (DES-1328): M4's Home, with the agent's prompt box in place
 * of its search (MarHomeV10 › HomeAgentComposer). Composer P3 runs an app in
 * place of Home. Home is Create's: arriving here leaves the agent's chat list.
 */
watchEffect(() => {
  if (proto.mode === 'agent') proto.mode = 'create'
})
</script>

<template>
  <template v-if="paletteOn && palette.run">
    <div class="mar-top-actions absolute top-3.5 right-4 z-10 flex items-center gap-2">
      <CreateMenu />
    </div>
    <div class="mar-home mx-auto min-h-full w-full max-w-300 px-10 pb-16">
      <HomeQuickRun />
    </div>
  </template>
  <MarHomeV10 v-else />
</template>
