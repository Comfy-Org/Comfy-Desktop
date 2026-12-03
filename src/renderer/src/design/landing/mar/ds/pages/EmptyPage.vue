<script setup lang="ts">
import { Box, CloudOff, RotateCw, SearchX, Server } from 'lucide-vue-next'
import Button from '../../../ui/Button.vue'
import { ComfyWorkflow } from '../../icons/comfyIcons'
import MarEmpty from '../../pages/MarEmpty.vue'
import { EMPTY_PICS } from '../../pages/emptyArt'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
</script>

<template>
  <Section
    title="A page with nothing yet"
    note="A fan of three pictures of what will live here, the place's icon on a round badge, a title, one line, and the one action that fills it (a quieter second is optional). Every page of items uses it."
  >
    <Cells :min="440">
      <Cell label="one action" fill>
        <MarEmpty
          :icon="ComfyWorkflow"
          title="No workflows yet"
          text="Start from a workflow template, or open ComfyUI and save what you make."
          action="Browse templates"
          :pics="EMPTY_PICS.workflows"
        />
      </Cell>
      <Cell label="with a second action" fill>
        <MarEmpty
          :icon="Server"
          title="Set up where your work runs"
          text="Install ComfyUI on this computer, or run on Comfy Cloud with nothing to install."
          action="Install on this computer"
          second="Use Comfy Cloud"
          :pics="EMPTY_PICS.apps"
        />
      </Cell>
    </Cells>
  </Section>
  <Section
    title="Inside a page"
    note="`compact`: an empty tab inside a page. No pictures shows the badge alone."
  >
    <Cells :min="300">
      <Cell label="compact, with pictures" fill>
        <MarEmpty
          :icon="ComfyWorkflow"
          title="No workflows yet"
          text="Workflows you save show up here."
          action="New workflow"
          :pics="EMPTY_PICS.workflows"
          compact
        />
      </Cell>
      <Cell label="compact, badge alone" fill>
        <MarEmpty
          :icon="Box"
          title="No 3D files yet"
          text="Models your runs make land here."
          compact
        />
      </Cell>
    </Cells>
  </Section>
  <Section
    title="No results and errors"
    note='`tone="error"`: the badge reads as a problem, not an invitation. The action clears or retries.'
  >
    <Cells :min="300">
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
          title="Couldn't load your workflows"
          text="Check your connection and try again."
          tone="error"
        >
          <Button><RotateCw :size="14" />Try again</Button>
        </MarEmpty>
      </Cell>
    </Cells>
  </Section>
</template>
