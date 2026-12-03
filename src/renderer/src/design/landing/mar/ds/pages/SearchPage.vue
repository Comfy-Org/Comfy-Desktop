<script setup lang="ts">
import { onBeforeUnmount, ref } from 'vue'
import SmartSearch from '../../create/SmartSearch.vue'
import HomeSearchDrop from '../../create/looks/HomeSearchDrop.vue'
import HomeSearchStart from '../../create/looks/HomeSearchStart.vue'
import { homeRows } from '../../create/homeSearch'
import { ranSearches, route } from '../../create/routerSearch'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import { NAMES } from '../names'

const empty = ref('')
const typed = ref('upscale')
const none = ref('zzqx')
const found = route('upscale')
const nothing = route('zzqx')
const foundRows = homeRows(found)
const noneRows = homeRows(nothing)
const allAt = foundRows.findIndex((r) => r.kind === 'all')
const agentAt = foundRows.findIndex((r) => r.kind === 'agent')
const before = [...ranSearches.value]
ranSearches.value = ['upscale old family photo', 'wan 2.2', 'product shot on white marble']
onBeforeUnmount(() => (ranSearches.value = before))
const HOME: [number, number, number, number] = [380, 220, 680, 480]
const CREATE: [number, number, number, number] = [300, 60, 680, 520]
</script>

<template>
  <Section
    title="Search"
    note="One field on Home and in Create. It searches as you type (after a 200ms pause), Enter opens the first result, and the list ends in a footer: See all results on the left, Ask the agent on the right."
  >
    <Cells :min="680">
      <Cell label="typing · first result picked" :height="520">
        <div class="ds-sf">
          <SmartSearch v-model="typed" list-id="ds-sf-hero" compact />
          <HomeSearchDrop :answer="found" :rows="foundRows" :active="0" list-id="ds-sf-hero" />
        </div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Field"
    note="A rounded field with a faint edge and no shadow: the agent icon, the placeholder, ⌘/ (Ctrl /) to focus it. Focus brightens the edge; typed, a × clears it. It is not focused when the page opens."
  >
    <Cells :min="420">
      <Cell label="idle">
        <div class="ds-sf"><SmartSearch v-model="empty" list-id="ds-sf-1" compact /></div>
      </Cell>
      <Cell label="focus" force="focus" target=".cc-field">
        <div class="ds-sf"><SmartSearch v-model="empty" list-id="ds-sf-2" compact /></div>
      </Cell>
      <Cell label="typed">
        <div class="ds-sf"><SmartSearch v-model="typed" list-id="ds-sf-3" compact /></div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Results"
    :note="`Under the field, in the menu glass. The best match first (Best match, ↵), then results grouped under small uppercase headers (${NAMES.catalog}, Apps; Recent in M4). Each row: picture, name, then what it is and what it needs. ↑↓ move, the highlighted row shows ↵. While the engine answers: Finding templates…. With no match, Ask the agent leads, then Start with a blank canvas and Browse all templates: never empty.`"
  >
    <Cells :min="680">
      <Cell label="keyboard · a row highlighted" :height="520">
        <div class="ds-sf">
          <SmartSearch v-model="typed" list-id="ds-sf-4" compact />
          <HomeSearchDrop :answer="found" :rows="foundRows" :active="2" list-id="ds-sf-4" />
        </div>
      </Cell>
      <Cell label="footer · See all results highlighted" :height="520">
        <div class="ds-sf">
          <SmartSearch v-model="typed" list-id="ds-sf-5" compact />
          <HomeSearchDrop :answer="found" :rows="foundRows" :active="allAt" list-id="ds-sf-5" />
        </div>
      </Cell>
      <Cell v-if="agentAt >= 0" label="footer · Ask the agent highlighted" :height="520">
        <div class="ds-sf">
          <SmartSearch v-model="typed" list-id="ds-sf-6" compact />
          <HomeSearchDrop :answer="found" :rows="foundRows" :active="agentAt" list-id="ds-sf-6" />
        </div>
      </Cell>
      <Cell label="no match" :height="300">
        <div class="ds-sf">
          <SmartSearch v-model="none" list-id="ds-sf-7" compact />
          <HomeSearchDrop :answer="nothing" :rows="noneRows" :active="0" list-id="ds-sf-7" />
        </div>
      </Cell>
      <Cell label="loading · Finding templates…" :height="200">
        <div class="ds-sf">
          <SmartSearch v-model="typed" list-id="ds-sf-8" compact />
          <HomeSearchDrop :answer="null" :rows="[]" :active="0" list-id="ds-sf-8" finding />
        </div>
      </Cell>
      <Cell label="focused, empty · recent searches" :height="260">
        <div class="ds-sf">
          <SmartSearch v-model="empty" list-id="ds-sf-9" compact />
          <HomeSearchStart />
        </div>
      </Cell>
    </Cells>
  </Section>

  <Section
    title="In the app"
    note="Live frames: Home and Create, typed into, and the recent searches a focused empty field offers (up to three, each with × to forget it)."
  >
    <Cells :min="420">
      <AppShot label="Home · typing" run="home-search-typed" :crop="HOME" />
      <AppShot label="Home · ↓ twice" run="home-search-keys" :crop="HOME" />
      <AppShot label="Home · no match" run="home-search-none" :crop="HOME" />
      <AppShot label="Create · recent searches" run="create-recent" :crop="CREATE" />
    </Cells>
  </Section>
</template>

<style>
.ds-sf {
  position: relative;
  width: 640px;
  max-width: 100%;
  align-self: flex-start;
}
:root .proto-ui.proto-ui.proto-ui .ds-sf > .v15-ask {
  width: 100%;
  margin-top: 0;
}
</style>
