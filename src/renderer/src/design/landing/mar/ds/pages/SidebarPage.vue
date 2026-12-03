<script setup lang="ts">
import MarCreateSquare from '../../create/MarCreateSquare.vue'
import MarPanelsHead from '../../shell/MarPanelsHead.vue'
import MarSignIn from '../../shell/MarSignIn.vue'
import ModeNav from '../../../parts/env/ModeNav.vue'
import WorkspaceMenu from '../../../parts/WorkspaceMenu.vue'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import { NAMES } from '../names'

const SIDEBAR: [number, number, number, number] = [0, 36, 268, 764]
const RAIL: [number, number, number, number] = [0, 36, 120, 764]
const COLLAPSED = { 'comfy.design.mar.nav.v3': { id: 'panels', collapsed: true } }
const row = (label: string): string => `button::text(${label})`
</script>

<template>
  <Section
    title="Put together"
    :note="`The sidebar as M3 draws it, from its real parts: the Comfy wordmark and collapse toggle, Create, then Home, ${NAMES.catalog} and Apps, then the ${NAMES.myWork} group with Assets and Builds (Builds keeps its list of builds), and credits and the workspace at the foot.`"
  >
    <Cells :min="260">
      <Cell on="sidebar" class="ds-sidebar">
        <div class="flex w-55 flex-col">
          <MarPanelsHead />
          <MarCreateSquare />
          <ModeNav mode="create" />
          <div class="mt-6 flex flex-col gap-2"><WorkspaceMenu /></div>
        </div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Anatomy"
    :note="`Top to bottom: head (wordmark, collapse), Create (split button: + Create, chevron for its other ways in), the pages (Home, ${NAMES.catalog}, Apps), the ${NAMES.myWork} caption, Assets, Builds and its builds (status dot on the icon), then the foot: credits, then the workspace. Rows are 32px, 13px text, 15px icons, 10px gap; build rows 28px, 12.5px, 16px icons.`"
  >
    <Cells :min="240">
      <Cell label="pages · Home current" on="sidebar" fill><ModeNav mode="create" /></Cell>
      <Cell label="foot · credits and workspace" on="sidebar" fill><WorkspaceMenu /></Cell>
      <Cell label="foot · signed out" on="sidebar" fill><MarSignIn /></Cell>
    </Cells>
  </Section>

  <Section
    title="Row states"
    note="Grey at rest; hover and the current page fill the row a step lighter and turn the text white. Focus is the 2px ring. Build rows are quieter (subtle text) until hovered or current."
  >
    <Cells :min="240">
      <Cell
        :label="`${NAMES.catalog} · hover`"
        on="sidebar"
        fill
        force="hover"
        :target="row(NAMES.catalog)"
      >
        <ModeNav mode="create" />
      </Cell>
      <Cell
        :label="`${NAMES.catalog} · focus`"
        on="sidebar"
        fill
        force="focus"
        :target="row(NAMES.catalog)"
      >
        <ModeNav mode="create" />
      </Cell>
      <Cell label="Assets · pressed" on="sidebar" fill force="active" :target="row('Assets')">
        <ModeNav mode="create" />
      </Cell>
      <Cell label="a build row · hover" on="sidebar" fill force="hover" :target="row('Video Lab')">
        <ModeNav mode="create" />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="In the app"
    note="Live frames of the whole app, cropped to the sidebar: the default, a page current, and the sidebar collapsed to its rail. Collapsed, the My work caption becomes a thin line, so no icon moves; every row keeps a tooltip with its name."
  >
    <Cells :min="200">
      <AppShot label="M3 · Home (default)" :crop="SIDEBAR" />
      <AppShot label="M3 · Builds current" page="environments" :crop="SIDEBAR" />
      <AppShot label="collapsed · the caption is a line" :crop="RAIL" :seed="COLLAPSED" />
    </Cells>
  </Section>

  <Section
    title="By version"
    note="What each version lists. M4 adds My workflows to the My work group, first. M1 and M2 are the releases as shipped: no My work group and no Workflows page."
  >
    <Cells :min="200">
      <AppShot label="M1 · First launch" milestone="8.3" :crop="SIDEBAR" />
      <AppShot label="M2 · Production" milestone="8.4" :crop="SIDEBAR" />
      <AppShot label="M3 · Latest (default)" :crop="SIDEBAR" />
      <AppShot label="M4 · My workflows joins My work" milestone="8.7" :crop="SIDEBAR" />
    </Cells>
  </Section>

  <Section
    title="Inspect options"
    note="Kept only to compare (Inspect › Sidebar): Library names everything “My …” under a Library caption; Templates on top puts the catalog first and Builds and Settings at the foot. Neither is a default."
  >
    <Cells :min="200">
      <AppShot label="My work (default)" :crop="SIDEBAR" />
      <AppShot label="Library" sidebar="library" :crop="SIDEBAR" />
      <AppShot label="Templates on top" sidebar="templates" :crop="SIDEBAR" />
    </Cells>
  </Section>
</template>
