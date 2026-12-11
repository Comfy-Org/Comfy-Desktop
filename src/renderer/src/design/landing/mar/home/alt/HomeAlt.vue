<script setup lang="ts">
import { computed, ref, type Component } from 'vue'
import HomeFit from '../HomeFit.vue'
import { offline } from '../../offline/connection'
import type { AltLayout, FitRecent } from '../homeLayout'
import type { RecentsCover } from '../../cover'
import { usePaneHeight, px } from './altFit'
import AltToday from './AltToday.vue'
import AltCommand from './AltCommand.vue'
import AltSplit from './AltSplit.vue'
import AltDock from './AltDock.vue'
import AltAccordion from './AltAccordion.vue'
import AltFilmstrip from './AltFilmstrip.vue'
import AltFeed from './AltFeed.vue'
import AltColumns from './AltColumns.vue'
import AltNodes from './AltNodes.vue'
import AltIcons from './AltIcons.vue'
import './alt.css'

const { mode, greeting, sections, recent, coverKind } = defineProps<{
  mode: AltLayout
  greeting: string
  sections: string[]
  recent: FitRecent[]
  coverKind?: RecentsCover
}>()

const VIEWS: Record<AltLayout, Component> = {
  today: AltToday,
  command: AltCommand,
  split: AltSplit,
  dock: AltDock,
  accordion: AltAccordion,
  filmstrip: AltFilmstrip,
  feed: AltFeed,
  columns: AltColumns,
  nodes: AltNodes,
  icons: AltIcons
}

const root = ref<HTMLElement>()
const pane = usePaneHeight(root)
const style = computed(() => ({ '--ha-h': px(pane.value || 800) }))
</script>

<template>
  <HomeFit v-if="offline" mode="compact" :greeting :sections :recent :cover-kind="coverKind">
    <template #search><slot name="search" /></template>
  </HomeFit>
  <div v-else ref="root" class="ha" :class="`is-${mode}`" :style>
    <component :is="VIEWS[mode]" :greeting :sections :recent :cover-kind="coverKind">
      <template #search><slot name="search" /></template>
    </component>
  </div>
</template>

<style>
.ha {
  container: ha / inline-size;
  display: flex;
  height: max(var(--ha-h), 600px);
  min-width: 0;
  flex-direction: column;
}
.ha > * {
  min-height: 0;
  flex: 1 1 auto;
}
</style>
