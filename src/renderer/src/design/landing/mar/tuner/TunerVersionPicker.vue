<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import {
  DropdownMenuItem,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from 'reka-ui'
import { Check, ChevronDown, ChevronRight, ExternalLink } from 'lucide-vue-next'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import { menuItem } from '../../ui/menu.styles'
import { proto } from '../../useProto'
import { MILESTONES, OTHER_VERSIONS } from '../../milestones'

const PROTOTYPE_LINKS_URL = './design-index.html'

const main = MILESTONES.filter((m) => m.group !== OTHER_VERSIONS)
const others = MILESTONES.filter((m) => m.group === OTHER_VERSIONS)

const current = computed({
  get: () => String(proto.milestone),
  set: (v: string) => (proto.milestone = Number(v))
})
const currentLabel = computed(
  () => MILESTONES.find((m) => m.value === current.value)?.label ?? current.value
)
const currentIsOther = computed(() => others.some((m) => m.value === current.value))

const open = ref(false)
const othersOpen = ref(false)
watch(open, (isOpen) => {
  if (isOpen) othersOpen.value = currentIsOther.value
})

function toggleOthers(e: Event): void {
  e.preventDefault()
  othersOpen.value = !othersOpen.value
}

const radioItem = cn(
  menuItem,
  'pr-8 data-[state=checked]:bg-secondary-background data-[state=checked]:font-medium'
)
</script>

<template>
  <DropdownMenuRoot v-model:open="open" :modal="false">
    <DropdownMenuTrigger
      aria-label="Milestone"
      data-testid="version-picker"
      :class="
        cn(
          fieldVariants(),
          'w-full cursor-pointer gap-1.5 pr-2 outline-none focus-visible:border-border-focus focus-visible:ring-2 focus-visible:ring-border-focus/30 data-[state=open]:border-border-strong'
        )
      "
    >
      <span class="text-subtle-foreground">Milestone</span>
      <span class="truncate">{{ currentLabel }}</span>
      <ChevronDown :size="13" class="ml-auto shrink-0 text-subtle-foreground" />
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="start"
      class="flex max-h-[min(420px,var(--reka-dropdown-menu-content-available-height))] min-w-(--reka-dropdown-menu-trigger-width) flex-col overflow-y-auto"
    >
      <DropdownMenuRadioGroup v-model="current" class="flex flex-col gap-0.5">
        <DropdownMenuRadioItem v-for="m in main" :key="m.value" :value="m.value" :class="radioItem">
          {{ m.label }}
          <Check
            v-if="m.value === current"
            :size="14"
            class="absolute right-2.5"
            aria-hidden="true"
          />
        </DropdownMenuRadioItem>
        <DropdownMenuSeparator class="mx-1 my-1 h-px bg-border-default" />
        <DropdownMenuItem
          :class="cn(menuItem, 'text-muted-foreground')"
          :aria-expanded="othersOpen"
          data-testid="version-picker-others"
          @select="toggleOthers"
        >
          <ChevronRight
            :size="14"
            aria-hidden="true"
            :class="cn('transition-transform duration-150', othersOpen && 'rotate-90')"
          />
          {{ OTHER_VERSIONS }}
          <span class="ml-auto text-subtle-foreground">{{ others.length }}</span>
        </DropdownMenuItem>
        <template v-if="othersOpen">
          <DropdownMenuRadioItem
            v-for="m in others"
            :key="m.value"
            :value="m.value"
            :class="cn(radioItem, 'pl-8')"
          >
            {{ m.label }}
            <Check
              v-if="m.value === current"
              :size="14"
              class="absolute right-2.5"
              aria-hidden="true"
            />
          </DropdownMenuRadioItem>
        </template>
      </DropdownMenuRadioGroup>
      <DropdownMenuSeparator class="mx-1 my-1 h-px bg-border-default" />
      <DropdownMenuItem as-child :class="menuItem">
        <a
          :href="PROTOTYPE_LINKS_URL"
          target="_blank"
          rel="noopener"
          data-testid="version-picker-links"
        >
          <ExternalLink :size="14" aria-hidden="true" />
          All prototype links
        </a>
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>
