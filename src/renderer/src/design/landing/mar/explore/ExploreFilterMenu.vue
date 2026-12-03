<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'
import { Check, ChevronDown, ListFilter, Search } from 'lucide-vue-next'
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
  subQuery.value = ''
}

const subQuery = ref('')
const pluralOf = (g: FilterGroup): string => g.plural ?? `${g.title.toLowerCase()}s`
const available = (g: FilterGroup): FilterGroup['items'] =>
  g.items.filter((x) => x.count || isOn(g, x.value))
const SEARCH_THRESHOLD = 6
const searchable = (g: FilterGroup): boolean =>
  g.key !== 'runs' && available(g).length > SEARCH_THRESHOLD
const subItems = (g: FilterGroup): FilterGroup['items'] => {
  const q = subQuery.value.trim().toLowerCase()
  const all = available(g)
  return q && searchable(g)
    ? all.filter((x) => `${x.label} ${x.value}`.toLowerCase().includes(q))
    : all
}
const sectioned = (g: FilterGroup): boolean => g.items.some((i) => i.section)
const sectionsOf = (g: FilterGroup): { section: string; items: FilterGroup['items'] }[] => {
  const parts: { section: string; items: FilterGroup['items'] }[] = []
  for (const i of subItems(g)) {
    const section = i.section ?? ''
    const part = parts.find((p) => p.section === section)
    if (part) part.items.push(i)
    else parts.push({ section, items: [i] })
  }
  return parts
}
const focusFind = (): void =>
  void nextTick(() =>
    document.querySelector<HTMLInputElement>('.mar-ex-filter-find input')?.focus()
  )
function onFindKey(e: KeyboardEvent, g: FilterGroup): void {
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Tab') return
  e.stopPropagation()
  if (e.key !== 'Escape') return
  e.preventDefault()
  if (subQuery.value) {
    subQuery.value = ''
    return
  }
  sub.value = ''
  document.querySelector<HTMLElement>(`[data-filter-sub="${g.key}"]`)?.focus()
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
          <DropdownMenuSubTrigger class="alm-row" :data-filter-sub="g.key"
            ><span class="alm-cap flex-1">{{ g.title }}</span
            ><span class="alm-val">{{ valueOf(g) }}</span></DropdownMenuSubTrigger
          >
          <DropdownMenuPortal :to="PORTAL_TO">
            <DropdownMenuSubContentRaw
              :side-offset="8"
              :align-offset="-4"
              :class="
                cn(
                  floatingSurface,
                  'mar-ex-filter mar-ex-filter-sub',
                  sectioned(g) ? 'w-68' : 'w-56'
                )
              "
              @open-auto-focus="searchable(g) && focusFind()"
            >
              <label v-if="searchable(g)" class="mar-ex-filter-find">
                <Search :size="14" />
                <input
                  v-model="subQuery"
                  type="search"
                  :placeholder="`Search ${pluralOf(g)}`"
                  :aria-label="`Search ${pluralOf(g)}`"
                  @keydown="onFindKey($event, g)"
                />
              </label>
              <p v-if="searchable(g) && !subItems(g).length" class="mar-ex-filter-none">
                No {{ pluralOf(g) }} match “{{ subQuery.trim() }}”.
              </p>
              <template v-for="part in sectionsOf(g)" :key="part.section">
                <DropdownMenuLabel v-if="part.section" class="mar-ex-filter-label">{{
                  part.section
                }}</DropdownMenuLabel>
                <DropdownMenuItem
                  v-for="i in part.items"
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
              </template>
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
  font-size: var(--text-xs);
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
  font-size: var(--text-xs);
  font-variant-numeric: tabular-nums;
}
</style>

<style>
.mar-ex-filter-sub {
  max-height: min(360px, var(--reka-dropdown-menu-content-available-height, 360px));
  overflow-y: auto;
  overscroll-behavior: contain;
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-filter-find,
.mar-ex-filter-find {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  height: 32px;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
  padding: 0 10px;
  border-radius: var(--mar-tab-radius, 10px);
  background-color: color-mix(
    in oklch,
    color-mix(in oklch, var(--color-base-foreground) 9%, var(--color-card-background)) 82%,
    transparent
  );
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-ex-filter-find input,
.mar-ex-filter-find input {
  min-width: 0;
  height: 100%;
  flex: 1;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-base-foreground);
  font-size: var(--text-sm);
  outline: none;
}
.mar-ex-filter-find input::-webkit-search-cancel-button {
  display: none;
}
.mar-ex-filter-none {
  margin: 0;
  padding: 6px 8px 8px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  line-height: 16px;
}
.mar-ex-filter .mar-ex-filter-row[aria-checked='true'] {
  background-color: var(--color-secondary-background);
}
</style>
