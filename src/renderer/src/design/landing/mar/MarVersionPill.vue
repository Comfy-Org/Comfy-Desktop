<script setup lang="ts">
import { computed } from 'vue'
import {
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuRoot,
  DropdownMenuTrigger
} from 'reka-ui'
import { Check, ChevronDown } from 'lucide-vue-next'
import DropdownMenuContent from '../ui/DropdownMenuContent.vue'
import { cn } from '../ui/cn'
import { menuItem } from '../ui/menu.styles'
import { VERSION_CHOICES, currentChoice, currentVersion, pickVersion } from './versionMenu'
import { hint } from './inspect/inspectState'
import { flowsHint } from './tour/tourState'

const short = computed(() => currentChoice.value?.short ?? currentVersion.value)
const title = computed(() => `Prototype version: ${currentChoice.value?.name ?? short.value}`)
const model = computed({
  get: () => currentVersion.value,
  set: pickVersion
})

function opened(open: boolean): void {
  if (!open) return
  hint.seen = true
  flowsHint.seen = true
}

const row = cn(menuItem, 'items-start gap-2 py-2 pr-8 data-[state=checked]:bg-secondary-background')
</script>

<template>
  <DropdownMenuRoot :modal="false" @update:open="opened">
    <DropdownMenuTrigger
      class="mar-version-pill"
      :aria-label="title"
      :title="title"
      data-proto-version
      data-inspect-ui
    >
      <span class="tabular-nums">{{ short }}</span>
      <ChevronDown :size="12" aria-hidden="true" />
    </DropdownMenuTrigger>
    <DropdownMenuContent align="end" class="w-64" aria-label="Prototype version">
      <div data-proto-version-menu data-inspect-ui>
        <DropdownMenuLabel
          class="px-2.5 pt-1.5 pb-1 text-xs font-semibold tracking-[0.06em] text-subtle-foreground uppercase"
          >Version</DropdownMenuLabel
        >
        <DropdownMenuRadioGroup v-model="model" class="flex flex-col gap-0.5">
          <DropdownMenuRadioItem
            v-for="c in VERSION_CHOICES"
            :key="c.value"
            :value="c.value"
            :class="row"
            :data-proto-version-item="c.value"
          >
            <span class="flex min-w-0 flex-1 flex-col">
              <span class="font-medium">{{ c.name }}</span>
              <span class="text-xs leading-4 text-subtle-foreground">{{ c.note }}</span>
            </span>
            <Check
              v-if="c.value === currentVersion"
              :size="14"
              class="absolute top-2.5 right-2.5 text-base-foreground"
              aria-hidden="true"
            />
          </DropdownMenuRadioItem>
        </DropdownMenuRadioGroup>
      </div>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>

<style scoped>
:root .proto-ui.proto-ui.proto-ui .mar-version-pill {
  display: inline-flex;
  height: 24px;
  align-items: center;
  gap: 3px;
  padding: 0 6px 0 8px;
  border-radius: 7px;
  box-shadow: inset 0 0 0 1px color-mix(in oklch, var(--color-base-foreground) 13%, transparent);
  color: var(--color-muted-foreground);
  font-size: var(--text-xs);
  font-weight: 500;
  line-height: 1;
  white-space: nowrap;
}
:root .proto-ui.proto-ui.proto-ui .mar-version-pill:hover,
:root .proto-ui.proto-ui.proto-ui .mar-version-pill[data-state='open'] {
  background: color-mix(in oklch, var(--color-base-foreground) 11%, transparent);
  color: var(--color-base-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-version-pill:focus-visible {
  outline: 2px solid var(--color-border-focus);
  outline-offset: 1px;
}
:root .proto-ui.proto-ui.proto-ui .mar-version-pill svg {
  color: var(--color-subtle-foreground);
}
:root .proto-ui.proto-ui.proto-ui .mar-version-pill:hover svg,
:root .proto-ui.proto-ui.proto-ui .mar-version-pill[data-state='open'] svg {
  color: inherit;
}
</style>
