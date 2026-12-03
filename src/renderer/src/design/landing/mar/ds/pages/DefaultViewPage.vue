<script setup lang="ts">
import LandingPrototypes from '../../../LandingPrototypes.vue'
import HomeSectionHeader from '../../HomeSectionHeader.vue'
import WorkflowCard from '../../WorkflowCard.vue'
import portraitSun from '../../assets/portrait-sun.jpg'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import Window from '../kit/Window.vue'
import { NAMES } from '../names'

const LINK = [
  { label: 'idle', force: '' },
  { label: 'See all · hover', force: 'hover' },
  { label: 'See all · focus', force: 'focus' }
]
const HOME_ROWS: [number, number, number, number] = [260, 380, 1020, 420]
</script>

<template>
  <Section
    title="Home"
    :note="`The whole prototype at 1280 × 800 as it opens (M3): the greeting, the search, a ${NAMES.catalog} row, then an Apps row, then Builds. Live.`"
  >
    <Window><LandingPrototypes standalone /></Window>
  </Section>

  <Section
    title="Row header"
    :note="`One header for every Home row: the uppercase label on the left, See all › on the right (it opens that page: ${NAMES.catalog}, Apps). The Builds row has a + for New build instead.`"
  >
    <Cells :min="320">
      <Cell v-for="s in LINK" :key="s.label" :label="s.label" fill :force="s.force" target="button">
        <HomeSectionHeader
          :title="NAMES.catalog"
          :link-tip="`All ${NAMES.catalog.toLowerCase()}`"
          add-label=""
          see-all="See all"
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Rows"
    :note="`${NAMES.catalog} first, then Apps, each a full-width row that scrolls sideways; arrows page it, the cards never grow. Card: Workflow card's picture with the name and, for workflows, the download size.`"
  >
    <Cells :min="520">
      <AppShot label="M3 · the two rows" :crop="HOME_ROWS" />
      <AppShot
        label="first run · the same rows"
        :seed="{ 'comfy.design.mar.user': { user: 'first', local: 'none' } }"
        :crop="HOME_ROWS"
      />
    </Cells>
  </Section>

  <Section
    title="Recently used (M4)"
    note="M4 only, and still open: your own recent workflows, compact (short times like 12m, 1d, so the build name fits), above the rows. A click opens the workflow in its tab, no modal."
  >
    <Cells :min="200">
      <Cell label="idle" fill>
        <WorkflowCard :src="portraitSun" title="hero-shot-v4" meta="My Local 1" right="12m" />
      </Cell>
      <Cell label="hover" fill force="hover" target="[role='button'], button, article">
        <WorkflowCard :src="portraitSun" title="hero-shot-v4" meta="My Local 1" right="12m" />
      </Cell>
    </Cells>
    <Cells :min="520">
      <AppShot label="M4 · Home" milestone="8.7" :crop="[260, 100, 1020, 560]" />
    </Cells>
  </Section>
</template>
