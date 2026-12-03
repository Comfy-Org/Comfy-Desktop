<script setup lang="ts">
import { CREDITS_STATES } from '../../credits'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import Stage from '../kit/Stage.vue'
</script>

<template>
  <Section
    title="Summary first"
    note="Where you are, or what you have, on a raised panel; then the actions."
  >
    <Cells :min="560">
      <Stage id="workspace-menu" label="workspace" />
      <Stage id="credits-flyout" label="credits" />
    </Cells>
  </Section>
  <Section
    title="Credits states"
    note="The credits flyout from the sidebar's foot, in each state the account can be in."
  >
    <Cells :min="560">
      <Stage
        v-for="c in CREDITS_STATES"
        id="credits-flyout"
        :key="c.value"
        :label="c.label"
        :seed="{ 'comfy.design.mar.creditsState': c.value }"
      />
    </Cells>
  </Section>
</template>
