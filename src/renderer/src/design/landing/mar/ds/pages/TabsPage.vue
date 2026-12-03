<script setup lang="ts">
import { ref } from 'vue'
import { Box } from 'lucide-vue-next'
import MarEmpty from '../../pages/MarEmpty.vue'
import MarSeg from '../../pages/MarSeg.vue'
import '../../pages/MarAssetsPage.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'

const WHERE = [
  { value: 'all', label: 'All' },
  { value: 'local', label: 'This computer' },
  { value: 'cloud', label: 'Cloud' }
]
const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: '3d', label: '3D' },
  { value: 'audio', label: 'Audio' }
]
const where = ref('all')
const kind = ref('all')
const empty3d = ref('3d')
</script>

<template>
  <Section
    title="Tabs"
    note="mar/pages/MarSeg.vue: the one tab control. A soft track, no border; a pill slides to the picked tab (280ms, out-expo; reduced motion jumps). Use it to switch a page's scope (All, This computer, Cloud) or type. Not for moving between pages: that is the sidebar."
  >
    <Cells :min="320">
      <Cell label="Builds · where"><MarSeg v-model="where" :options="WHERE" label="Where" /></Cell>
    </Cells>
  </Section>

  <Section
    title="States"
    note="Grey labels at rest, the picked one white on the pill. Hover brightens a label; focus is the 2px ring on that tab. Each tab is its own Tab stop."
  >
    <Cells :min="320">
      <Cell label="idle"><MarSeg v-model="where" :options="WHERE" label="Where" /></Cell>
      <Cell label="a tab · hover" force="hover" target="button:nth-of-type(2)">
        <MarSeg v-model="where" :options="WHERE" label="Where" />
      </Cell>
      <Cell label="a tab · focus" force="focus" target="button:nth-of-type(2)">
        <MarSeg v-model="where" :options="WHERE" label="Where" />
      </Cell>
    </Cells>
  </Section>

  <Section
    title="Tabs stay"
    note="Every tab always shows, empty or not, so the bar never shifts; no counts. An empty tab says what lands there (“No 3D files yet”); Nothing matches is only for a search or a filter."
  >
    <Cells :min="420">
      <Cell label="Assets · type tabs">
        <MarSeg v-model="kind" :options="KINDS" label="Type" class="mar-asset-seg" />
      </Cell>
      <Cell label="an empty type, picked" fill>
        <div class="flex w-full flex-col items-start gap-4">
          <MarSeg v-model="empty3d" :options="KINDS" label="Type" class="mar-asset-seg" />
          <MarEmpty
            :icon="Box"
            title="No 3D files yet"
            text="Models your runs make land here. Upload one to start."
            compact
          />
        </div>
      </Cell>
    </Cells>
  </Section>
</template>
