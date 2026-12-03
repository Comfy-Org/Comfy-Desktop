<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { DropdownMenuRadioGroup, DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { Check, ChevronDown, CircleAlert, Laptop } from 'lucide-vue-next'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import Tooltip from '../../ui/Tooltip.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import type { ProtoInstance } from '../../mock'
import { hostActions } from '../../useProto'
import { runOnMeta, runOnPickHint, runOnShort } from '../runOn/runOn'
import BuildMenuRow from './BuildMenuRow.vue'
import { chooseBuild, chosenBuild, cloudBuildChoices, localBuildChoices } from './buildChoice'

const {
  builds,
  hint = runOnPickHint,
  meta = runOnMeta,
  blocked,
  trigger = 'pill',
  align = 'start',
  side = 'bottom',
  selectedId,
  disabled = false,
  widthOf
} = defineProps<{
  builds?: ProtoInstance[]
  hint?: (i: ProtoInstance) => string
  meta?: (i: ProtoInstance) => string
  blocked?: (i: ProtoInstance) => string | undefined
  trigger?: 'pill' | 'field'
  align?: 'start' | 'center' | 'end'
  side?: 'top' | 'bottom'
  selectedId?: string
  disabled?: boolean
  widthOf?: string
}>()
const emit = defineEmits<{ pick: [build: ProtoInstance] }>()
defineSlots<{
  trigger?: (props: { build: ProtoInstance | undefined; open: boolean }) => unknown
  top?: () => unknown
}>()

const open = ref(false)
const anchor = ref<HTMLElement>()
const matched = ref(0)
watch(open, (now) => {
  if (!now || !widthOf) return
  matched.value = anchor.value?.closest<HTMLElement>(widthOf)?.offsetWidth ?? 0
})
const menuStyle = computed(() =>
  matched.value && widthOf
    ? {
        width: `${matched.value}px`,
        minWidth: `${matched.value}px`,
        maxWidth: `${matched.value}px`
      }
    : undefined
)
const allowed = (i: ProtoInstance): boolean => !builds || builds.some((b) => b.id === i.id)
const local = computed(() => localBuildChoices.value.filter(allowed))
const cloud = computed(() => cloudBuildChoices.value.filter(allowed))
const rows = computed(() => [...local.value, ...cloud.value])
const current = computed(() => {
  const id = selectedId ?? chosenBuild.value?.id
  return rows.value.find((i) => i.id === id)
})

const tipOf = (i: ProtoInstance): string =>
  [blocked?.(i) ? '' : hint(i), meta(i)].filter(Boolean).join(' · ')

function choose(i: ProtoInstance): void {
  chooseBuild(i.id)
  emit('pick', i)
}
</script>

<template>
  <span ref="anchor" class="contents" />
  <DropdownMenuRoot v-model:open="open" :modal="false">
    <DropdownMenuTrigger as-child :disabled="disabled">
      <slot name="trigger" :build="current" :open="open">
        <button
          type="button"
          :class="
            trigger === 'field'
              ? cn(
                  fieldVariants({}),
                  'mar-bsel-field w-auto max-w-64 cursor-pointer gap-2 pr-2 outline-none focus-visible:border-border-focus data-[state=open]:border-border-strong'
                )
              : 'mar-bsel-pill'
          "
          :aria-label="current ? `Build: ${current.name}. Change build` : 'Pick a build'"
          data-build-select
        >
          <span class="mar-bsel-glyph">
            <LocationIcon
              :kind="current?.kind === 'cloud' ? 'cloud' : 'local'"
              :size="14"
              class="shrink-0"
            />
            <span v-if="current?.state === 'running'" class="mar-bsel-dot is-running" />
          </span>
          <span class="mar-bsel-trigger-name">{{
            current ? runOnShort(current) : 'Pick a build'
          }}</span>
          <ChevronDown :size="13" class="mar-bsel-quiet ml-auto shrink-0" />
        </button>
      </slot>
    </DropdownMenuTrigger>
    <DropdownMenuContent
      :align="align"
      :side="side"
      class="mar-bsel-menu w-max max-w-[340px] min-w-[max(260px,var(--reka-dropdown-menu-trigger-width))]"
      :style="menuStyle"
      aria-label="Builds"
      data-build-menu
    >
      <slot name="top" />
      <Tooltip v-if="!local.length" content="Your own GPU, works offline" side="right">
        <DropdownMenuItem class="group w-full pr-5" @select="hostActions.newInstance()">
          <Laptop :size="14" />
          <span class="min-w-0 flex-1 truncate">Set up this computer</span>
        </DropdownMenuItem>
      </Tooltip>
      <DropdownMenuRadioGroup
        :model-value="current?.id"
        class="flex flex-col"
        data-inspect="build-menu"
      >
        <BuildMenuRow
          v-for="i in rows"
          :key="i.id"
          :build="i"
          :disabled="Boolean(blocked?.(i))"
          :tip="tipOf(i)"
          tip-side="right"
          @select="choose(i)"
        >
          <span v-if="blocked?.(i)" class="mar-bsel-hint">{{ blocked(i) }}</span>
          <span v-else-if="hint(i)" class="mar-bsel-flag" data-build-flag>
            <span class="mar-bsel-flag-text">{{ hint(i) }}</span>
            <CircleAlert :size="14" aria-hidden="true" />
          </span>
          <Check v-if="i.id === current?.id" :size="14" class="mar-bsel-check" />
          <span v-else class="mar-bsel-check-slot" aria-hidden="true" />
        </BuildMenuRow>
      </DropdownMenuRadioGroup>
    </DropdownMenuContent>
  </DropdownMenuRoot>
</template>

<style>
.mar-bsel-pill {
  display: inline-flex;
  height: 28px;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  border-radius: var(--mar-tab-radius, 10px);
  padding: 0 8px 0 7px;
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
  color: var(--color-base-foreground);
  line-height: 1;
  outline: none;
  transition: background-color 120ms ease;
}
:root .proto-ui.proto-ui.proto-ui .mar-bsel-pill {
  font-size: var(--text-sm);
  font-weight: 500;
}
.mar-bsel-pill:hover,
.mar-bsel-pill[data-state='open'] {
  background: color-mix(in oklch, var(--color-base-foreground) 11%, transparent);
}
.mar-bsel-pill:focus-visible {
  box-shadow: 0 0 0 2px var(--color-border-focus);
}
.mar-bsel-trigger-name {
  max-width: 160px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-bsel-quiet {
  color: var(--color-subtle-foreground);
}
.mar-bsel-glyph {
  position: relative;
  display: inline-flex;
}
.mar-bsel-glyph .mar-bsel-dot {
  position: absolute;
  right: -3px;
  bottom: -2px;
  margin: 0;
}
.mar-bsel-menu {
  max-width: calc(100vw - 32px);
}
.mar-bsel-hint {
  flex-shrink: 0;
  padding-left: 8px;
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  white-space: nowrap;
}
.mar-bsel-flag {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 6px;
  padding-left: 8px;
  color: var(--color-status-warning, #f5b14c);
}
[data-ds-theme='light'] .mar-bsel-flag {
  color: var(--color-status-warning, #b86e00);
}
.mar-bsel-flag > svg {
  flex-shrink: 0;
}
.mar-bsel-flag-text {
  color: var(--color-subtle-foreground);
  font-size: var(--text-xs);
  white-space: nowrap;
  opacity: 0;
  transition: opacity 120ms ease;
}
:is([data-highlighted], :focus-visible) > .mar-bsel-flag > .mar-bsel-flag-text {
  opacity: 1;
}
.mar-bsel-check-slot {
  width: 14px;
  flex-shrink: 0;
}
.mar-bsel-check {
  flex-shrink: 0;
  color: var(--color-base-foreground);
}
.mar-bsel-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  border-radius: 999px;
}
.mar-bsel-dot.is-running {
  background: var(--color-status-running, #22c55e);
}
</style>
