<script setup lang="ts">
import AppRhythmTile from '../../apps/AppRhythmTile.vue'
import PremiumCrown from '../../PremiumCrown.vue'
import { hubTile } from '../../explore/hubBrowse'
import { HUB_WORKFLOWS } from '../../explore/hubWorkflows'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import { NAMES } from '../names'

const local = hubTile(HUB_WORKFLOWS.find((w) => w.runs !== 'cloud' && w.sizeGb > 0)!)
const partner = hubTile(HUB_WORKFLOWS.find((w) => w.runs === 'cloud')!)
const STATES = [
  { label: 'idle', force: '' },
  { label: 'hover · the picture grows inside, the arrow fades in', force: 'hover' },
  { label: 'focus', force: 'focus' }
]
const BROKEN = 'data:image/png;base64,AAAA'
</script>

<template>
  <Section
    title="Workflow card"
    :note="`A ${NAMES.catalog.toLowerCase().replace(/s$/, '')} on the ${NAMES.catalog} page and in ComfyUI's Templates dialog: the picture to the edges, the name, one line saying what it makes and with which model (Video · Wan 2.2), and what a local build downloads on the right. A premium one (partner model, runs with credits) gets the crown, top left.`"
  >
    <Cells :min="300">
      <Cell :label="`local · downloads ${local.download}`" on="bare">
        <div class="ds-wc"><AppRhythmTile v-bind="local" wide /></div>
      </Cell>
      <Cell label="premium · runs on Cloud with credits" on="bare">
        <div class="ds-wc"><AppRhythmTile v-bind="partner" wide /></div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="States"
    note="The whole card is the button: a click opens Workflow details. Hover and focus never move the card: the picture zooms 4% inside its frame (or plays what it made) and the corner arrow fades in. Loading pulses the frame; a cover that fails twice shows the workflow icon."
  >
    <Cells :min="280">
      <Cell
        v-for="s in STATES"
        :key="s.label"
        :label="s.label"
        on="bare"
        :force="s.force"
        target=".mar-rt"
      >
        <div class="ds-wc"><AppRhythmTile v-bind="local" wide tabindex="0" /></div>
      </Cell>
      <Cell label="cover failed" on="bare">
        <div class="ds-wc">
          <AppRhythmTile v-bind="local" :thumb="BROKEN" :preview="undefined" wide />
        </div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Premium crown"
    note="ComfyUI's crown in a 28px glass square, credits gold (#e9c422), icon only; hover says “Premium, runs with credits”. Top left of the picture, a corner nothing else uses. Free workflows and apps get nothing. The same glass in both themes: it sits on a picture."
  >
    <Cells :min="160">
      <Cell label="on its own" on="bare"
        ><span class="ds-wc-pic"><PremiumCrown /></span
      ></Cell>
    </Cells>
  </Section>

  <Section
    title="In the app"
    :note="`The ${NAMES.catalog} page: rows of 3 then 4 at the default size, Filters, search and Layout in the header. Live.`"
  >
    <Cells :min="520">
      <AppShot :label="`${NAMES.catalog} page`" page="hub-workflows" />
      <AppShot
        label="Filters open"
        page="hub-workflows"
        run="hub-filters"
        :crop="[560, 60, 720, 320]"
      />
    </Cells>
  </Section>
</template>

<style>
.ds-wc {
  width: 100%;
  max-width: 420px;
}
.ds-wc-pic {
  display: grid;
  width: 120px;
  height: 80px;
  place-items: start;
  padding: 12px;
  border-radius: 14px;
  background: linear-gradient(135deg, #6b5b4a, #2d3a4a);
}
</style>
