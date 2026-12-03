<script setup lang="ts">
import { Box, CloudOff, RotateCw, SearchX, Server } from 'lucide-vue-next'
import Button from '../../../ui/Button.vue'
import MarEmpty from '../../pages/MarEmpty.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
</script>

<template>
  <Section
    title="Empty state"
    note="The one empty state, as production draws it (EmptyState): the place's icon on a small round badge, a title, one line, and the action that fills it when there is one. No pictures."
  >
    <Cells :min="360">
      <Cell label="nothing here yet" fill>
        <MarEmpty
          :icon="Server"
          title="No cloud builds"
          text="Set one up to run on Comfy Cloud with nothing to install."
          action="Set up a cloud build"
          compact
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="States"
    note="Empty, no results and couldn't load use the same layout. With nothing to do, no button. A problem uses the error tone: the badge reads as a problem, and the action retries."
  >
    <Cells :min="300">
      <Cell label="empty, no action · an empty tab" fill>
        <MarEmpty
          :icon="Box"
          title="No 3D files yet"
          text="Models your runs make land here."
          compact
        />
      </Cell>
      <Cell label="no results" fill>
        <MarEmpty
          :icon="SearchX"
          title="Nothing matches"
          text="Try another word, or clear the filters to see everything."
          action="Clear filters"
          compact
          tone="error"
        />
      </Cell>
      <Cell label="couldn't load" fill>
        <MarEmpty
          :icon="CloudOff"
          title="Couldn't load your builds"
          text="Check your connection and try again."
          compact
          tone="error"
        >
          <Button><RotateCw :size="14" />Try again</Button>
        </MarEmpty>
      </Cell>
    </Cells>
  </Section>
</template>
