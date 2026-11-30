<script setup lang="ts">
import { ArrowUpRight, CodeXml } from '@lucide/vue'
import Button from '@comfyorg/design-system/button/Button'
import Tooltip from '../../../components/ui/Tooltip.vue'
import { openPlatform } from './variant'

const { collapsed } = defineProps<{ collapsed: boolean }>()
</script>

<template>
  <Tooltip
    :text="collapsed ? 'Developer platform' : undefined"
    side="right"
    class="shrink-0 transition-[width,margin] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
    :class="collapsed ? 'ml-1 w-8 duration-300' : 'ml-0 w-full duration-260'"
  >
    <Button
      variant="muted-textonly"
      size="unset"
      class="group/platform h-8 w-full justify-start rounded-lg px-0 text-[13px]/5 font-normal hover:bg-secondary/80 hover:text-foreground"
      aria-label="Developer platform"
      data-testid="explore-platform-sidebar-row"
      @click="openPlatform"
    >
      <span
        class="flex size-full items-center gap-2.5 transition-[padding] ease-[cubic-bezier(0.4,0,0.2,1)] motion-reduce:transition-none"
        :class="collapsed ? 'pr-0 pl-2 duration-300' : 'px-3 duration-260'"
      >
        <CodeXml :size="15" class="shrink-0" aria-hidden="true" />
        <span v-if="!collapsed" class="min-w-0 flex-1 overflow-hidden text-left text-nowrap"
          >Developer platform</span
        >
        <ArrowUpRight
          v-if="!collapsed"
          :size="14"
          class="shrink-0 text-subtle-foreground group-hover/platform:text-foreground"
          aria-hidden="true"
        />
      </span>
    </Button>
  </Tooltip>
</template>
