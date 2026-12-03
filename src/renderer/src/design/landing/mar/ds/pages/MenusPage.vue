<script setup lang="ts">
import { CREDITS_STATES } from '../../credits'
import type { AppAction } from '../appActions'
import AppShot from '../kit/AppShot.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import Stage from '../kit/Stage.vue'
import { NAMES } from '../names'

const CATALOG: { label: string; run: AppAction; crop: [number, number, number, number] }[] = [
  { label: `${NAMES.catalog} · Filters`, run: 'hub-filters', crop: [700, 90, 540, 220] },
  { label: `${NAMES.catalog} · a row open`, run: 'hub-filter-rows', crop: [700, 90, 540, 460] }
]
</script>

<template>
  <Section
    title="Rows with values"
    note="A menu of groups (Assets' Layout, the Filters menus): the uppercase group name on the left, what's picked on the right (All, or the names), a chevron opening its list beside. One level. A lone group (Type) just lists its choices; each choice shows how many it would leave, and one that leaves none is left out."
  >
    <Cells :min="420">
      <Stage id="layout-menu" label="Layout · Assets (assets/AssetLayoutMenu.vue)" />
      <AppShot
        v-for="e in CATALOG.slice(0, 1)"
        :key="e.label"
        :label="e.label"
        page="hub-workflows"
        :run="e.run"
        :crop="e.crop"
      />
    </Cells>
  </Section>
  <Section
    title="One submenu open at a time"
    note="Every submenu is controlled (DropdownMenuSub with :open): opening one closes the last, so a quick sweep down the list never leaves two side by side."
  >
    <Cells :min="420">
      <Stage id="layout-menu-sub" label="Layout · Sort by open" />
      <AppShot
        v-for="e in CATALOG.slice(1)"
        :key="e.label"
        :label="e.label"
        page="hub-workflows"
        :run="e.run"
        :crop="e.crop"
      />
    </Cells>
  </Section>
  <Section
    title="Confirm inside the menu"
    note="A destructive line that asks first turns the same menu into the question (confirm on a MenuLine, pages/MarItemMenu.vue), so the answer sits where the click was. Never a box in the page. Nothing to lose (a tag on no file), no question."
  >
    <Cells :min="300">
      <Stage id="item-menu" label="a tag's ⋯" />
      <Stage id="item-menu-ask" label="Delete tag · asking" />
    </Cells>
  </Section>
  <Section
    title="A red line has a divider over it"
    note="Delete, Remove, Stop: anything red sits last, under a hairline, the one line inside a menu that No lines allows. MarItemMenu adds it on its own for a danger line."
  >
    <Cells :min="300">
      <Stage id="item-menu-card" label="a card's ⋯" />
      <Stage id="item-menu" label="a tag's ⋯" />
    </Cells>
  </Section>
  <Section
    title="One choice marks its row"
    note="A single-choice dropdown fills the picked row and puts a check at its end, so the saved choice reads apart from the keyboard highlight (the highlight wins). A multi-select checks each pick (Assets' Filters › More types)."
  >
    <Cells :min="420">
      <Stage id="select-menu" label="single choice · the row filled" />
      <AppShot
        label="multi-select · a check per pick"
        page="assets"
        run="assets-filters"
        :crop="[600, 180, 560, 320]"
      />
    </Cells>
  </Section>
  <Section
    title="Workspace"
    note="From the sidebar's foot, upwards. The summary (workspace, credits, Add credits) is a raised panel at the top."
  >
    <Cells :min="300">
      <Stage id="workspace-menu" label="open" />
      <Stage id="workspace-menu-hover" label="row highlighted" />
    </Cells>
  </Section>
  <Section
    title="Credits flyout"
    note="Opens from Credits in the sidebar. Every one of Alex's states (UI Playground › Credits state)."
  >
    <Cells :min="560">
      <Stage
        v-for="s in CREDITS_STATES"
        id="credits-flyout"
        :key="s.value"
        :label="s.label"
        :seed="{ 'comfy.design.mar.creditsState': s.value }"
      />
    </Cells>
  </Section>
</template>
