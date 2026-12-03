<script setup lang="ts">
import MarStatus, { type ItemStatus } from '../../pages/MarStatus.vue'
import portraitSun from '../../assets/portrait-sun.jpg'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const RUNS: ItemStatus[] = ['executing', 'queued', 'completed', 'failed']
</script>

<template>
  <Section
    title="Runs"
    note="As in production: Running spins, Completed is a check, Failed an octagon. No percentage."
  >
    <Cells :min="140">
      <Cell v-for="s in RUNS" :key="s" :label="s"><MarStatus :status="s" /></Cell>
    </Cells>
  </Section>
  <Section
    title="On a picture"
    note="The same tint in the words' colour, over the picture blurred and dimmed, in both themes. On cards they sit bottom left."
  >
    <Cells :min="140">
      <Cell v-for="s in RUNS" :key="s" :label="s" on="bare">
        <div class="ds-photo" :style="{ backgroundImage: `url(${portraitSun})` }">
          <MarStatus :status="s" on-media />
        </div>
      </Cell>
    </Cells>
  </Section>
  <Section
    title="Unsaved"
    note="A workflow with changes not saved yet (My work › Workflows, M4): a hollow dot, as production marks it."
  >
    <Cells :min="140">
      <Cell label="draft"><MarStatus status="draft" label="Unsaved" /></Cell>
    </Cells>
  </Section>
</template>
