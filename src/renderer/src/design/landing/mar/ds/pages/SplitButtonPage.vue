<script setup lang="ts">
import { Cloud, FolderOpen, History, Laptop, Plus } from 'lucide-vue-next'
import MarSplitButton from '../../pages/MarSplitButton.vue'
import type { MenuLine } from '../../pages/menu'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const NEW_LINES: MenuLine[] = [
  { label: 'Add existing build', icon: FolderOpen },
  { label: 'Load snapshot', icon: History }
]
const STATES = [
  { label: 'idle', force: '', target: undefined },
  { label: 'main half · hover', force: 'hover', target: '.mar-split-main' },
  { label: 'chevron half · hover', force: 'hover', target: '.mar-split-more' },
  { label: 'main half · focus', force: 'focus', target: '.mar-split-main' }
]
const DETAILS: [number, number, number, number] = [780, 260, 500, 540]
</script>

<template>
  <Section
    title="Split button"
    note="One main action and its close relatives. The main half runs it; the chevron half (30px, a 1px divider, the chevron never rotates) opens a menu 6px below. Each half hovers on its own; an open menu keeps the chevron lit. With nothing to pick it is a plain button."
  >
    <Cells :min="240">
      <Cell label="New build · Builds page header">
        <MarSplitButton
          label="New build"
          :icon="Plus"
          :lines="NEW_LINES"
          menu-label="More build options"
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="States"
    note="Primary is white (one per surface); secondary is the 12% fill, for a card whose page has its primary elsewhere. Disabled dims the main half only; the menu still opens."
  >
    <Cells :min="220">
      <Cell v-for="s in STATES" :key="s.label" :label="s.label" :force="s.force" :target="s.target">
        <MarSplitButton
          label="New build"
          :icon="Plus"
          :lines="NEW_LINES"
          menu-label="More build options"
        />
      </Cell>
      <Cell label="secondary">
        <MarSplitButton
          label="Open"
          :icon="Cloud"
          tone="secondary"
          :lines="NEW_LINES"
          menu-label="Open on"
        />
      </Cell>
      <Cell label="disabled">
        <MarSplitButton
          label="Open"
          :icon="Laptop"
          disabled
          :lines="NEW_LINES"
          menu-label="Open on"
        />
      </Cell>
      <Cell label="label with its place">
        <MarSplitButton
          label="Open"
          suffix="on My Local 1"
          :icon="Laptop"
          :lines="NEW_LINES"
          menu-label="Open on"
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Build menu"
    note="Open in Workflow details is a split button whose chevron opens the build menu: exactly as wide as the button, opening upward from the foot. Local builds first, then Cloud; the place icon with a green dot when running; the pick fills its row with a check; a build that can't open stays, greyed, with its reason on hover."
  >
    <Cells :min="420">
      <AppShot label="the menu, as wide as Open" run="workflow-details-menu" :crop="DETAILS" />
    </Cells>
  </Section>
</template>
