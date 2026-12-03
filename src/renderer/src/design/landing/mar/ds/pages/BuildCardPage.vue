<script setup lang="ts">
import { CircleAlert } from 'lucide-vue-next'
import BuildTile from '../../build/BuildTile.vue'
import NewBuildTile from '../../build/NewBuildTile.vue'
import { instanceMenu } from '../../build/buildMenu'
import { START_COPY } from '../../build/comfyStart'
import '../../setup/setup.css'
import { instances } from '../../../useProto'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const local = instances.value.find((i) => i.kind === 'local')!
const lines = instanceMenu(local)
const STATES = [
  {
    label: 'ready · update waiting',
    place: 'local',
    status: { label: 'Ready' },
    meta: 'Stable · v0.37.4',
    note: 'Update'
  },
  {
    label: 'running',
    place: 'local',
    status: { label: 'Running', live: true },
    meta: 'Nightly · v0.38.0-dev'
  },
  {
    label: 'starting',
    place: 'local',
    status: { label: START_COPY.homeStatus, starting: true },
    meta: 'Stable · v0.37.4'
  },
  {
    label: 'installing · bar along the bottom',
    place: 'local',
    status: { label: 'Installing ComfyUI · 40%', busy: true },
    meta: 'Stable · v0.37.4',
    percent: 40
  },
  {
    label: 'didn’t start',
    place: 'local',
    status: { label: START_COPY.didntStart, bad: true, icon: CircleAlert },
    meta: 'Stable · v0.37.4'
  },
  {
    label: 'Comfy Cloud · always on',
    place: 'cloud',
    status: { label: 'Always on' },
    meta: 'cloud.comfy.org'
  }
] as const
</script>

<template>
  <Section
    title="Build card"
    note="One build: the machine drawn in its hue (a laptop for this computer, a cloud for Comfy Cloud), the state on top, the name, one line (channel and version, or the address). No buttons: the whole card is the action. Ready starts it, running opens it, starting or installing opens its logs; the hover hint says which. ⋯ on hover, and a right-click, open the build menu."
  >
    <Cells :min="420">
      <Cell label="ready" on="bare" fill>
        <BuildTile
          place="local"
          :name="local.name"
          meta="Stable · v0.37.4"
          note="Update"
          hint="Click to start"
          :status="{ label: 'Ready' }"
          :lines
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="States"
    note="One height in every state. Live is a green dot, starting an amber pulse, busy a spinner with its percent and the bar along the bottom, a problem red text. An update waiting is a grey note after the version; Update itself is in ⋯."
  >
    <Cells :min="380">
      <Cell v-for="s in STATES" :key="s.label" :label="s.label" on="bare" fill>
        <BuildTile
          :place="s.place"
          :name="s.place === 'cloud' ? 'Comfy Cloud' : local.name"
          :meta="s.meta"
          :note="'note' in s ? s.note : undefined"
          :status="s.status"
          :percent="'percent' in s ? s.percent : null"
          :lines
        />
      </Cell>
      <Cell label="hover · ⋯ shows, the glow grows" on="bare" fill force="hover" target=".mbr-card">
        <BuildTile
          place="local"
          :name="local.name"
          meta="Stable · v0.37.4"
          :status="{ label: 'Ready' }"
          :lines
        />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="New build"
    note="Same size as a card, the whole tile the action. On Home it ends the Builds row while there is room; the row's header also has a + (New build), and the Builds page has New build in its header."
  >
    <Cells :min="380">
      <Cell label="idle" on="bare" fill><NewBuildTile /></Cell>
      <Cell label="hover" on="bare" fill force="hover" target=".mbr-new"><NewBuildTile /></Cell>
      <Cell label="focus" on="bare" fill force="focus" target=".mbr-new"><NewBuildTile /></Cell>
    </Cells>
  </Section>

  <Section
    title="In the app"
    note="Builds (under My work): two columns of cards, New build in the header. Live."
  >
    <Cells :min="520">
      <AppShot label="Builds" page="environments" />
      <AppShot
        label="New build · its menu"
        page="environments"
        run="builds-new-menu"
        :crop="[760, 60, 520, 220]"
      />
    </Cells>
  </Section>
</template>
