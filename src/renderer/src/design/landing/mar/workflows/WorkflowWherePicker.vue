<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Layers } from 'lucide-vue-next'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import LocationIcon from '../../ui/LocationIcon.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import { floatingSurface, menuItem } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'

type Where = 'all' | 'local' | 'cloud'
const { counts } = defineProps<{ counts: Record<Where, number> }>()
const model = defineModel<Where>({ required: true })
const open = ref(false)
type Row = { id: Where; name: string }
const EVERYWHERE: Row = { id: 'all', name: 'Everywhere' }
const ROWS: Row[] = [
  EVERYWHERE,
  { id: 'local', name: 'This computer' },
  { id: 'cloud', name: 'Comfy Cloud' }
]
const current = computed(() => ROWS.find((r) => r.id === model.value) ?? EVERYWHERE)
function pick(id: Where): void {
  model.value = id
  open.value = false
}
</script>

<template>
  <PopoverRoot v-model:open="open">
    <PopoverTrigger as-child>
      <button
        type="button"
        :class="
          cn(
            fieldVariants({}),
            'w-auto max-w-64 cursor-pointer gap-2 pr-2 outline-none focus-visible:border-border-focus data-[state=open]:border-border-strong'
          )
        "
        aria-label="Where"
      >
        <Layers v-if="current.id === 'all'" :size="14" class="shrink-0 text-subtle-foreground" />
        <LocationIcon
          v-else
          :kind="current.id === 'cloud' ? 'cloud' : 'local'"
          :size="14"
          class="shrink-0 text-subtle-foreground"
        />
        <span class="truncate">{{ current.name }}</span>
        <ChevronDown :size="13" class="ml-auto shrink-0 text-subtle-foreground" />
      </button>
    </PopoverTrigger>
    <PopoverPortal :to="PORTAL_TO">
      <PopoverContent
        align="start"
        :side-offset="6"
        :class="
          cn(
            floatingSurface,
            'flex w-max max-w-80 min-w-[max(15rem,var(--reka-popover-trigger-width))] flex-col gap-0.5'
          )
        "
        role="listbox"
        aria-label="Where"
      >
        <button
          v-for="r in ROWS"
          :key="r.id"
          type="button"
          role="option"
          :aria-selected="r.id === model"
          :class="
            cn(
              menuItem,
              'h-8 w-full gap-2 py-0 text-left hover:bg-secondary-background',
              r.id === model && 'bg-secondary-background'
            )
          "
          @click="pick(r.id)"
        >
          <Layers v-if="r.id === 'all'" :size="16" class="shrink-0 text-subtle-foreground" />
          <LocationIcon
            v-else
            :kind="r.id === 'cloud' ? 'cloud' : 'local'"
            :size="16"
            class="shrink-0 text-subtle-foreground"
          />
          <span class="truncate">{{ r.name }}</span>
          <span class="ml-auto shrink-0 text-subtle-foreground tabular-nums">{{
            counts[r.id]
          }}</span>
          <Check
            :size="14"
            :class="['shrink-0 text-base-foreground', r.id !== model && 'invisible']"
          />
        </button>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>
