<script setup lang="ts">
import type { Component } from 'vue'
import { DropdownMenuRadioGroup } from 'reka-ui'
import { Cloud, Laptop } from 'lucide-vue-next'
import { envStatus } from '../parts/env/env'
import { hostActions, isUsable, recentInstances } from '../useProto'
import type { ProtoInstance } from '../mock'
import { errorOf } from './build/buildErrors'
import BuildMenuRow from './builds/BuildMenuRow.vue'
import MarSplitButton from './pages/MarSplitButton.vue'

/**
 * Home's Open ComfyUI, as Desktop ships it (Comfy-Desktop#2030): the main
 * half opens ComfyUI in `target`, its mark says local or Cloud and the
 * tooltip names it; the chevron lists every build, most recent first. The
 * status is a dot on the mark (green live, red didn't start); the build
 * the main half opens fills its row. A build that can't open is greyed,
 * with the reason on hover. With one build it is a plain button.
 */
const {
  target,
  label = 'Open ComfyUI',
  icon,
  pickOnly = false,
  run,
  tooltip,
  menuLabel = 'Choose the build to open'
} = defineProps<{
  target: ProtoInstance
  label?: string
  icon?: Component
  pickOnly?: boolean
  run?: () => void
  tooltip?: string
  menuLabel?: string
}>()
const emit = defineEmits<{ pick: [build: ProtoInstance] }>()

function choose(i: ProtoInstance): void {
  if (pickOnly) emit('pick', i)
  else hostActions.launch(i)
}

const blocked = (i: ProtoInstance): string | undefined =>
  isUsable(i) ? undefined : envStatus(i).label
const problem = (i: ProtoInstance): string | undefined =>
  blocked(i) ?? (errorOf(i.id) ? "Didn't start" : undefined)
</script>

<template>
  <MarSplitButton
    :label
    :icon="icon ?? (target.kind === 'cloud' ? Cloud : Laptop)"
    :tooltip="tooltip ?? `Opens in ${target.name}`"
    :menu-label="menuLabel"
    @run="run ? run() : hostActions.launch(target)"
  >
    <template v-if="recentInstances.length > 1" #menu>
      <DropdownMenuRadioGroup
        :model-value="target.id"
        class="flex flex-col gap-0.5"
        data-inspect="build-menu"
      >
        <BuildMenuRow
          v-for="i in recentInstances"
          :key="i.id"
          :build="i"
          :disabled="blocked(i) !== undefined"
          :tip="problem(i)"
          @select="choose(i)"
        />
      </DropdownMenuRadioGroup>
    </template>
  </MarSplitButton>
</template>
