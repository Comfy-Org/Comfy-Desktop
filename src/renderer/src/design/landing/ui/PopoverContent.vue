<script setup lang="ts">
import {
  PopoverContent,
  PopoverPortal,
  type PopoverContentEmits,
  type PopoverContentProps,
  useForwardPropsEmits
} from 'reka-ui'
import type { HTMLAttributes } from 'vue'
import { cn } from './cn'
import { floatingSurface } from './menu.styles'
import { PORTAL_TO } from './portal'

const {
  class: className,
  sideOffset = 6,
  ...rest
} = defineProps<PopoverContentProps & { class?: HTMLAttributes['class'] }>()
// Emits too (open-auto-focus, …), so a caller can keep focus where it is.
const emits = defineEmits<PopoverContentEmits>()
const forwarded = useForwardPropsEmits(rest, emits)
</script>

<template>
  <PopoverPortal :to="PORTAL_TO" defer>
    <PopoverContent
      v-bind="forwarded"
      :side-offset="sideOffset"
      :class="cn(floatingSurface, className)"
    >
      <slot />
    </PopoverContent>
  </PopoverPortal>
</template>
