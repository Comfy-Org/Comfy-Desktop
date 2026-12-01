<script setup lang="ts">
import { computed } from 'vue'
import { DropdownMenuRadioItem } from 'reka-ui'
import LocationIcon from '../../ui/LocationIcon.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { cn } from '../../ui/cn'
import { menuItem } from '../../ui/menu.styles'
import { envStatus } from '../../parts/env/env'
import type { ProtoInstance } from '../../mock'
import { errorOf } from '../build/buildErrors'

const {
  build,
  disabled = false,
  tip = '',
  tipSide = 'left'
} = defineProps<{
  build: ProtoInstance
  disabled?: boolean
  tip?: string
  tipSide?: 'left' | 'right'
}>()
const emit = defineEmits<{ select: [] }>()
defineSlots<{ default?: () => unknown }>()

const tone = computed<'live' | 'danger' | undefined>(() =>
  errorOf(build.id) ? 'danger' : envStatus(build).live ? 'live' : undefined
)
const row = cn(
  menuItem,
  'group w-full pr-5 aria-checked:bg-secondary-background-hover data-disabled:pointer-events-auto data-disabled:cursor-default'
)
</script>

<template>
  <Tooltip :content="tip" :disabled="!tip" :side="tipSide">
    <DropdownMenuRadioItem
      :value="build.id"
      :disabled
      :class="row"
      :data-build="build.id"
      @select="emit('select')"
    >
      <span class="relative flex shrink-0">
        <LocationIcon :kind="build.kind === 'cloud' ? 'cloud' : 'local'" :size="14" />
        <span
          v-if="tone"
          class="absolute -right-0.5 -bottom-0.5 size-2 rounded-full border-2 border-card-background bg-clip-padding group-aria-checked:border-secondary-background-hover"
          :class="tone === 'danger' ? 'bg-status-danger' : 'bg-status-running'"
          :data-tone="tone"
          aria-hidden="true"
        />
      </span>
      <span class="min-w-0 flex-1 truncate text-left" :title="tip ? undefined : build.name">{{
        build.name
      }}</span>
      <slot />
    </DropdownMenuRadioItem>
  </Tooltip>
</template>
