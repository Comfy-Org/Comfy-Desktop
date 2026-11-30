<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, ListFilter } from 'lucide-vue-next'
import {
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuSub,
  DropdownMenuSubContent as DropdownMenuSubContentRaw,
  DropdownMenuTrigger
} from 'reka-ui'
import { useEventListener } from '@vueuse/core'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '../../ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '../../ui/DropdownMenuSeparator.vue'
import DropdownMenuSubTrigger from '../../ui/DropdownMenuSubTrigger.vue'
import { floatingSurface } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import type { FilterGroup } from './hubBrowse'

const { groups } = defineProps<{ groups: FilterGroup[] }>()
const emit = defineEmits<{ clear: [] }>()

const MOD = /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘' : 'Ctrl+'
const isOn = (g: FilterGroup, v: string): boolean => g.list.value.includes(v)
const flip = (g: FilterGroup, v: string): void => {
  g.list.value = isOn(g, v) ? g.list.value.filter((x) => x !== v) : [...g.list.value, v]
}
const sub = ref('')
const only = (key: string, open: boolean): void => {
  if (open) sub.value = key
  else if (sub.value === key) sub.value = ''
}
const valueOf = (g: FilterGroup): string =>
  g.list.value.length
    ? g.items
        .filter((i) => isOn(g, i.value))
        .map((i) => i.label)
        .join(', ')
    : 'All'
const picked = computed(() =>
  groups.flatMap((g) => g.items.filter((i) => g.list.value.includes(i.value)))
)
useEventListener(window, 'keydown', (e: KeyboardEvent) => {
  if (e.key !== 'Backspace' || !(e.metaKey || e.ctrlKey) || !picked.value.length) return
  const t = e.target as HTMLElement | null
  if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
  e.preventDefault()
  emit('clear')
})
</script>

<template>
  <DropdownMenuRoot :modal="false">
    <DropdownMenuTrigger
      :class="
        cn(
          fieldVariants(),
          'w-auto cursor-pointer gap-2 pr-2 outline-none focus-visible:border-border-focus focus-visible:ring-2 focus-visible:ring-border-focus/30 data-[state=open]:border-border-strong'
        )
      "
    >
      <ListFilter :size="14" class="shrink-0 text-subtle-foreground" />
      <span>Filters</span>
      <span v-if="picked.length" class="mar-ex-badge">{{ picked.length }}</span>
      <ChevronDown :size="13" class="ml-1 shrink-0 text-subtle-foreground" />
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="end"
      :class="cn('mar-ex-filter', groups.length > 1 ? 'alm w-64' : 'w-60')"
    >
      <template v-if="groups.length === 1">
        <template v-for="g in groups" :key="g.key">
          <DropdownMenuLabel class="mar-ex-filter-label">{{ g.title }}</DropdownMenuLabel>
          <DropdownMenuItem
            v-for="i in g.items"
            :key="i.value"
            role="menuitemcheckbox"
            :aria-checked="isOn(g, i.value)"
            :disabled="!i.count && !isOn(g, i.value)"
            class="mar-ex-filter-row"
            @select.prevent="flip(g, i.value)"
          >
            <component :is="i.icon" v-if="i.icon" :size="15" />
            <span class="min-w-0 flex-1 truncate">{{ i.label }}</span>
            <Check v-if="isOn(g, i.value)" :size="14" class="mar-ex-filter-on" />
            <span v-else class="text-subtle-foreground tabular-nums">{{ i.count }}</span>
          </DropdownMenuItem>
        </template>
      </template>
      <template v-else>
        <DropdownMenuSub
          v-for="g in groups"
          :key="g.key"
          :open="sub === g.key"
          @update:open="only(g.key, $event)"
        >
          <DropdownMenuSubTrigger class="alm-row"
            ><span class="alm-cap flex-1">{{ g.title }}</span
            ><span class="alm-val">{{ valueOf(g) }}</span></DropdownMenuSubTrigger
          >
          <DropdownMenuPortal :to="PORTAL_TO">
            <DropdownMenuSubContentRaw
              :side-offset="8"
              :align-offset="-4"
              :class="cn(floatingSurface, 'mar-ex-filter mar-ex-filter-sub w-56')"
            >
              <DropdownMenuItem
                v-for="i in g.items.filter((x) => x.count || isOn(g, x.value))"
                :key="i.value"
                role="menuitemcheckbox"
                :aria-checked="isOn(g, i.value)"
                class="mar-ex-filter-row"
                @select.prevent="flip(g, i.value)"
              >
                <component :is="i.icon" v-if="i.icon" :size="15" />
                <span class="min-w-0 flex-1 truncate">{{ i.label }}</span>
                <Check v-if="isOn(g, i.value)" :size="14" class="mar-ex-filter-on" />
                <span v-else class="text-subtle-foreground tabular-nums">{{ i.count }}</span>
              </DropdownMenuItem>
            </DropdownMenuSubContentRaw>
          </DropdownMenuPortal>
        </DropdownMenuSub>
      </template>
      <template v-if="picked.length">
        <DropdownMenuSeparator class="mar-ex-filter-sep" />
        <DropdownMenuItem @select="emit('clear')"
          ><span class="flex-1">Clear filters</span
          ><kbd class="mar-menu-hint">{{ MOD }}⌫</kbd></DropdownMenuItem
        >
      </template>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>

<style scoped>
:root .mar-ex-filter .mar-ex-filter-sep {
  height: 6px;
  margin: 0;
  background: transparent;
}
:root .mar-ex-filter .mar-ex-filter-on {
  color: var(--color-base-foreground);
}
:root .mar-ex-filter .mar-ex-filter-label {
  font-size: 11px;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}
.mar-ex-badge {
  display: inline-flex;
  min-width: 18px;
  height: 18px;
  align-items: center;
  justify-content: center;
  padding: 0 5px;
  border-radius: 999px;
  background: color-mix(in oklch, var(--color-base-foreground) 14%, transparent);
  font-size: 11px;
  font-variant-numeric: tabular-nums;
}
</style>

<style>
.mar-ex-filter-sub {
  max-height: min(360px, var(--reka-dropdown-menu-content-available-height, 360px));
  overflow-y: auto;
  overscroll-behavior: contain;
}
.mar-ex-filter .mar-ex-filter-row[aria-checked='true'] {
  background-color: var(--color-secondary-background);
}
</style>
