<script setup lang="ts">
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { Check, Route, ScanSearch, SlidersHorizontal } from 'lucide-vue-next'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import { tuner } from '../uiTuner'
import { hint, inspect, lastEntry, setInspect, type EntryChoice } from './inspectState'
import { exitTour, flowsHint, tourOn } from '../tour/tourState'
import { closeOverview, openOverview, overview } from '../flowsOverview/overviewState'

const ITEMS = [
  {
    id: 'inspect',
    label: 'Inspect',
    note: 'Tap a part, see its options',
    key: 'I',
    icon: ScanSearch
  },
  {
    id: 'playground',
    label: 'Playground',
    note: 'Every option in one panel',
    key: '⌘.',
    icon: SlidersHorizontal
  },
  {
    id: 'flows',
    label: 'Flows',
    note: 'Every flow, as in Figma',
    key: '',
    icon: Route
  }
] as const

function choose(id: EntryChoice): void {
  lastEntry.value = id
  if (id === 'flows') {
    if (tourOn.value) exitTour()
    else if (overview.open) closeOverview()
    else openOverview()
  } else if (id === 'inspect') {
    tuner.open = false
    setInspect(!inspect.on)
  } else {
    setInspect(false)
    tuner.open = !tuner.open
  }
}
const isOn = (id: EntryChoice): boolean =>
  id === 'inspect' ? inspect.on : id === 'flows' ? tourOn.value || overview.open : tuner.open

function keepFocus(e: Event): void {
  if (overview.open) e.preventDefault()
}

function opened(open: boolean): void {
  if (!open) return
  hint.seen = true
  flowsHint.seen = true
}
</script>

<template>
  <DropdownMenuRoot :modal="false" @update:open="opened">
    <DropdownMenuTrigger as-child>
      <slot />
    </DropdownMenuTrigger>
    <DropdownMenuContent
      align="end"
      class="w-64"
      aria-label="Prototype tools"
      data-proto-menu
      @close-auto-focus="keepFocus"
    >
      <DropdownMenuItem
        v-for="item in ITEMS"
        :key="item.id"
        class="items-start py-2"
        :data-last="lastEntry === item.id || undefined"
        :data-proto-entry-item="item.id"
        @select="choose(item.id)"
      >
        <component :is="item.icon" :size="15" class="mt-0.5" />
        <span class="flex min-w-0 flex-1 flex-col">
          <span class="flex items-center gap-1.5">
            {{ item.label }}
            <Check
              v-if="lastEntry === item.id"
              :size="12"
              class="text-muted-foreground"
              aria-label="Last used"
            />
          </span>
          <span class="text-[12px] leading-4 text-subtle-foreground">{{
            isOn(item.id) ? 'On · select to turn off' : item.note
          }}</span>
        </span>
        <kbd
          v-if="item.key"
          class="mt-0.5 rounded-[5px] bg-secondary-background px-1.5 py-px font-sans text-[11px] text-subtle-foreground"
          >{{ item.key }}</kbd
        >
      </DropdownMenuItem>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>
