<script setup lang="ts">
import { computed, ref } from 'vue'
import { Check, ChevronDown, Layers } from 'lucide-vue-next'
import { PopoverContent, PopoverPortal, PopoverRoot, PopoverTrigger } from 'reka-ui'
import LocationIcon from '../../ui/LocationIcon.vue'
import { cn } from '../../ui/cn'
import { fieldVariants } from '../../ui/field.variants'
import { floatingSurface, menuItem } from '../../ui/menu.styles'
import { PORTAL_TO } from '../../ui/portal'
import { assetBuildRows, assetBuilds, type AssetBuild, type AssetBuildRow } from './assetBuilds'
import { assetsEverywhere } from './assetsEverywhere'

/** Whose assets (Assets, Phase 2): one build at a time, each with its
 *  state, as the PRD scopes it (browsing across builds is its own
 *  scope; UI Playground › Everywhere in Assets adds every running build
 *  at once). Assets remembers the pick. A stopped build
 *  stays on the list; picking it shows a page that offers to start it,
 *  nothing starts on its own. */
const model = defineModel<string>({ required: true })
const open = ref(false)
const current = (): AssetBuild | undefined => assetBuilds.value.find((b) => b.id === model.value)
const rows = computed<AssetBuildRow[]>(() => [
  ...(assetsEverywhere.id === 'on'
    ? [
        {
          id: 'all',
          name: 'Everywhere',
          cloud: false,
          status: '',
          sub: 'Every running build at once'
        }
      ]
    : []),
  ...assetBuildRows.value
])
const LIVE = ['running', 'launching']
const sameName = (r: AssetBuildRow): boolean =>
  rows.value.filter((x) => x.name === r.name).length > 1
function pick(id: string): void {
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
        aria-label="Build"
      >
        <Layers v-if="model === 'all'" :size="14" class="shrink-0 text-subtle-foreground" />
        <LocationIcon
          v-else-if="current()"
          :kind="current()!.kind === 'cloud' ? 'cloud' : 'local'"
          :size="14"
          class="shrink-0 text-subtle-foreground"
        />
        <span class="truncate">{{
          model === 'all' ? 'Everywhere' : (current()?.name ?? 'Pick a build')
        }}</span>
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
            'abp flex w-max max-w-80 min-w-[max(15rem,var(--reka-popover-trigger-width))] flex-col gap-0.5'
          )
        "
        role="listbox"
        aria-label="Builds"
      >
        <button
          v-for="r in rows"
          :key="r.id"
          type="button"
          role="option"
          :aria-selected="r.id === model"
          :title="r.sub"
          :class="
            cn(
              menuItem,
              'h-8 w-full gap-2 py-0 text-left hover:bg-secondary-background',
              r.id === model && 'bg-secondary-background'
            )
          "
          @click="pick(r.id)"
        >
          <Layers v-if="r.id === 'all'" :size="16" class="text-subtle-foreground" />
          <LocationIcon
            v-else
            :kind="r.cloud ? 'cloud' : 'local'"
            :size="16"
            class="shrink-0 text-subtle-foreground"
          />
          <span class="truncate">{{ r.name }}</span>
          <span v-if="LIVE.includes(r.status)" :class="['abp-dot', `is-${r.status}`]" />
          <span v-if="sameName(r)" class="shrink-0 text-subtle-foreground">{{
            r.cloud ? 'Cloud' : 'Local'
          }}</span>
          <Check v-if="r.id === model" :size="14" class="ml-auto shrink-0 text-base-foreground" />
        </button>
      </PopoverContent>
    </PopoverPortal>
  </PopoverRoot>
</template>

<style>
.abp-dot {
  width: 6px;
  height: 6px;
  flex: none;
  border-radius: 999px;
  background: var(--color-subtle-foreground);
}
.abp-dot.is-running {
  background: var(--color-success-foreground, oklch(0.75 0.15 150));
}
.abp-dot.is-launching {
  background: var(--color-warning-foreground, oklch(0.8 0.14 80));
}
</style>
