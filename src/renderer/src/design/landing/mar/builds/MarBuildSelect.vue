<script setup lang="ts">
import { computed, ref } from 'vue'
import { DropdownMenuRoot, DropdownMenuTrigger } from 'reka-ui'
import { ArrowRight, Check, ChevronDown, Laptop, Settings2 } from 'lucide-vue-next'
import ComfyCLogo from '../../../../components/icons/ComfyCLogo.vue'
import DropdownMenuContent from '../../ui/DropdownMenuContent.vue'
import DropdownMenuItem from '../../ui/DropdownMenuItem.vue'
import DropdownMenuLabel from '../../ui/DropdownMenuLabel.vue'
import DropdownMenuSeparator from '../../ui/DropdownMenuSeparator.vue'
import LocationIcon from '../../ui/LocationIcon.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import type { ProtoInstance } from '../../mock'
import { go, hostActions } from '../../useProto'
import { runOnHint, runOnMeta, runOnShort } from '../runOn/runOn'
import {
  chooseBuild,
  chosenBuild,
  cloudBuildChoices,
  fallbackBuild,
  localBuildChoices,
  workspaceName
} from './buildChoice'

const {
  builds,
  hint = runOnHint,
  meta = runOnMeta,
  blocked,
  trigger = 'pill',
  align = 'start',
  side = 'bottom',
  selectedId,
  disabled = false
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
}>()
const emit = defineEmits<{ pick: [build: ProtoInstance] }>()
defineSlots<{
  trigger?: (props: { build: ProtoInstance | undefined; open: boolean }) => unknown
  top?: () => unknown
}>()

const open = ref(false)
const allowed = (i: ProtoInstance): boolean => !builds || builds.some((b) => b.id === i.id)
const local = computed(() => localBuildChoices.value.filter(allowed))
const cloud = computed(() => cloudBuildChoices.value.filter(allowed))
const current = computed(() => {
  const id = selectedId ?? chosenBuild.value?.id ?? fallbackBuild.value?.id
  return [...local.value, ...cloud.value].find((i) => i.id === id)
})
const isComfyCloud = (i: ProtoInstance): boolean => i.kind === 'cloud' && !i.deployment
const dotOf = (i: ProtoInstance): string | undefined =>
  i.kind === 'local' || i.deployment
    ? i.state === 'running'
      ? 'is-running'
      : 'is-stopped'
    : undefined

function choose(i: ProtoInstance): void {
  chooseBuild(i.id)
  emit('pick', i)
}
</script>

<template>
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
            <span
              v-if="current && dotOf(current) === 'is-running'"
              class="mar-bsel-dot is-running"
            />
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
      class="mar-bsel-menu w-[max(320px,var(--reka-dropdown-menu-trigger-width))]"
    >
      <p class="mar-bsel-head" data-build-menu>
        Builds in <b>{{ workspaceName }}</b>
      </p>
      <slot name="top" />
      <DropdownMenuLabel>This computer</DropdownMenuLabel>
      <DropdownMenuItem
        v-if="!local.length"
        class="mar-bsel-row is-setup"
        @select="hostActions.newInstance()"
      >
        <span class="mar-bsel-tile"><Laptop :size="16" /></span>
        <span class="mar-bsel-text">
          <span class="mar-bsel-top">
            <span class="mar-bsel-name">Set up this computer</span>
            <span class="mar-bsel-hint is-action">Set up<ArrowRight :size="13" /></span>
          </span>
          <span class="mar-bsel-meta">Your own GPU, works offline</span>
        </span>
      </DropdownMenuItem>
      <DropdownMenuItem
        v-for="i in local"
        :key="i.id"
        class="mar-bsel-row"
        :class="i.id === current?.id && 'is-on'"
        :disabled="Boolean(blocked?.(i))"
        :data-build="i.id"
        @select="choose(i)"
      >
        <span class="mar-bsel-tile"><LocationIcon kind="local" :size="18" /></span>
        <span class="mar-bsel-text">
          <span class="mar-bsel-top">
            <span class="mar-bsel-name">{{ i.name }}</span>
            <span v-if="blocked?.(i)" class="mar-bsel-hint is-blocked">{{ blocked(i) }}</span>
            <span v-else-if="hint(i)" class="mar-bsel-hint">{{ hint(i) }}</span>
          </span>
          <span class="mar-bsel-meta"
            ><span v-if="dotOf(i)" :class="['mar-bsel-dot', dotOf(i)]" />{{ meta(i) }}</span
          >
        </span>
        <Check v-if="i.id === current?.id" :size="14" class="mar-bsel-check" />
        <span v-else class="mar-bsel-check-slot" aria-hidden="true" />
      </DropdownMenuItem>
      <template v-if="cloud.length">
        <DropdownMenuLabel>Cloud</DropdownMenuLabel>
        <DropdownMenuItem
          v-for="i in cloud"
          :key="i.id"
          class="mar-bsel-row"
          :class="i.id === current?.id && 'is-on'"
          :disabled="Boolean(blocked?.(i))"
          :data-build="i.id"
          @select="choose(i)"
        >
          <span class="mar-bsel-tile">
            <ComfyCLogo v-if="isComfyCloud(i)" :size="16" />
            <LocationIcon v-else kind="cloud" :size="18" />
          </span>
          <span class="mar-bsel-text">
            <span class="mar-bsel-top">
              <span class="mar-bsel-name">{{ i.name }}</span>
              <span v-if="blocked?.(i)" class="mar-bsel-hint is-blocked">{{ blocked(i) }}</span>
              <span v-else-if="hint(i)" class="mar-bsel-hint">{{ hint(i) }}</span>
            </span>
            <span class="mar-bsel-meta"
              ><span v-if="dotOf(i)" :class="['mar-bsel-dot', dotOf(i)]" />{{ meta(i) }}</span
            >
          </span>
          <Check v-if="i.id === current?.id" :size="14" class="mar-bsel-check" />
          <span v-else class="mar-bsel-check-slot" aria-hidden="true" />
        </DropdownMenuItem>
      </template>
      <DropdownMenuSeparator />
      <DropdownMenuItem @select="go('environments')"
        ><Settings2 :size="15" class="text-subtle-foreground" />Manage builds</DropdownMenuItem
      >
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
  font-size: 13px;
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
.mar-bsel-head {
  padding: 6px 10px 2px;
  color: var(--color-subtle-foreground);
  font-size: 12px;
}
.mar-bsel-head > b {
  color: var(--color-base-foreground);
  font-weight: 500;
}
.mar-bsel-row {
  min-height: 48px;
  gap: 10px;
  padding-block: 7px;
}
.mar-bsel-row.is-on {
  background: color-mix(in oklch, var(--color-base-foreground) 6%, transparent);
}
.mar-bsel-tile {
  position: relative;
  display: inline-flex;
  width: 32px;
  height: 32px;
  flex-shrink: 0;
  align-items: center;
  justify-content: center;
  border-radius: calc(var(--mar-menu-radius, 14px) - var(--mar-menu-pad, 6px));
  background: color-mix(in oklch, var(--color-base-foreground) 7%, transparent);
  color: var(--color-muted-foreground);
}
.mar-bsel-dot {
  display: inline-block;
  width: 6px;
  height: 6px;
  flex-shrink: 0;
  margin-right: 6px;
  border-radius: 999px;
  vertical-align: 1px;
}
.mar-bsel-dot.is-running {
  background: var(--color-status-running, #22c55e);
}
.mar-bsel-dot.is-stopped {
  background: color-mix(in oklch, var(--color-base-foreground) 30%, transparent);
}
.mar-bsel-text {
  display: flex;
  min-width: 0;
  flex: 1;
  flex-direction: column;
  gap: 1px;
}
.mar-bsel-top {
  display: flex;
  min-width: 0;
  align-items: baseline;
  gap: 8px;
}
.mar-bsel-top .mar-bsel-hint {
  margin-left: auto;
}
.mar-bsel-name {
  min-width: 0;
  overflow: hidden;
  font-weight: 500;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-bsel-meta {
  overflow: hidden;
  color: var(--color-subtle-foreground);
  font-size: 12px;
  text-overflow: ellipsis;
  white-space: nowrap;
}
.mar-bsel-hint {
  display: inline-flex;
  flex-shrink: 0;
  align-items: center;
  gap: 4px;
  color: var(--color-subtle-foreground);
  font-size: 12px;
  white-space: nowrap;
}
.mar-bsel-hint.is-action {
  color: var(--color-base-foreground);
  font-weight: 500;
}
.mar-bsel-hint.is-blocked {
  color: var(--color-muted-foreground);
}
.mar-bsel-check-slot {
  width: 14px;
  flex-shrink: 0;
}
.mar-bsel-check {
  flex-shrink: 0;
  color: var(--color-base-foreground);
}
.mar-bsel-row.is-setup .mar-bsel-tile {
  border: 1px dashed color-mix(in oklch, var(--color-base-foreground) 22%, transparent);
  background: transparent;
}
.mar-bsel-row[data-disabled] {
  opacity: 1;
}
.mar-bsel-row[data-disabled] :is(.mar-bsel-tile, .mar-bsel-text) {
  opacity: 0.45;
}
</style>
