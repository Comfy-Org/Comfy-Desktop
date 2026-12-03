<script setup lang="ts">
import AppShot from '../kit/AppShot.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import { NAMES } from '../names'

const TOP: [number, number, number, number] = [180, 40, 920, 300]
const DROP: [number, number, number, number] = [180, 40, 920, 480]
</script>

<template>
  <Section
    title="Create"
    :note="`Create opens a New tab for every user, from the sidebar's Create: the title “What do you want to make?”, the search, “or start with a blank canvas” under it, then the ${NAMES.catalogLong} row. Live.`"
  >
    <Cells :min="680">
      <AppShot label="New tab" run="create" />
    </Cells>
  </Section>

  <Section
    title="Blank canvas"
    note="A quiet link under the search, never a card or a button: “or start with a blank canvas”. Esc does the same while the canvas is behind (the key hint shows then). It opens an empty canvas on the current build."
  >
    <Cells :min="520">
      <AppShot label="the link under the search" run="create" :crop="TOP" />
      <AppShot label="focused · recent searches drop down" run="create-recent" :crop="DROP" />
      <AppShot label="typing · results drop down" run="create-typed" :crop="DROP" />
    </Cells>
  </Section>

  <Section
    title="By version"
    note="M4 adds a Recents row (your own workflows) under the templates. Whether it stays is open."
  >
    <Cells :min="520">
      <AppShot label="M3" run="create" />
      <AppShot label="M4 · with Recents" milestone="8.7" run="create" />
    </Cells>
  </Section>
</template>
