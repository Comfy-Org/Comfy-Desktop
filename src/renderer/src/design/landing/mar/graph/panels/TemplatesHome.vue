<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Template } from '../../../mock'
import CreateComposer from '../../create/looks/CreateComposer.vue'
import MarSeg from '../../pages/MarSeg.vue'
import MarNoResults from '../../pages/MarNoResults.vue'
import AssetLayoutMenu, { type AssetView } from '../../assets/AssetLayoutMenu.vue'
import ExploreFilterMenu from '../../explore/ExploreFilterMenu.vue'
import ExploreTileGrid from '../../explore/ExploreTileGrid.vue'
import { HUB_WORKFLOWS, hubById, hubTemplate, type HubWorkflow } from '../../explore/hubWorkflows'
import { WF_SORTS, hubSearched, hubTile, useHubFilters } from '../../explore/hubBrowse'

const emit = defineEmits<{ pick: [t: Template] }>()

type Media = 'all' | HubWorkflow['media']
const MEDIA: { value: Media; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: '3d', label: '3D' },
  { value: 'audio', label: 'Audio' }
]

const media = ref<Media>('all')
const query = ref('')
const view = ref<AssetView>('rhythm')
const size = ref(2)

const searched = computed(() =>
  hubSearched(
    query.value,
    HUB_WORKFLOWS.filter((w) => media.value === 'all' || w.media === media.value)
  )
)
const { list, groups, sort, clear: clearFacets } = useHubFilters(searched)
const tiles = computed(() => list.value.map(hubTile))

function clearFilters(): void {
  query.value = ''
  clearFacets()
}
function open(id: string): void {
  const w = hubById(id)
  if (w) emit('pick', hubTemplate(w))
}
</script>

<template>
  <div class="tdh" data-comfy-tpl-home>
    <div class="tdh-search">
      <CreateComposer
        v-model="query"
        mode="search"
        hero
        placeholder="Search templates and workflows"
      />
    </div>
    <div class="tdh-bar">
      <MarSeg v-model="media" :options="MEDIA" label="Template type" />
      <div class="tdh-tools">
        <ExploreFilterMenu :groups="groups" @clear="clearFilters" />
        <AssetLayoutMenu
          v-model:view="view"
          v-model:size="size"
          v-model:sort="sort"
          :sorts="WF_SORTS"
          :views="['rhythm', 'grid']"
        />
      </div>
    </div>
    <ExploreTileGrid v-if="tiles.length" :tiles :view :size data-comfy-tpl-grid @open="open" />
    <MarNoResults v-else @clear="clearFilters" />
  </div>
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .tdh {
  display: flex;
  flex-direction: column;
}
:root .proto-ui.proto-ui.proto-ui .tdh-search {
  width: min(640px, 100%);
  margin: 0 auto 24px;
}
:root .proto-ui.proto-ui.proto-ui .tdh-bar {
  display: flex;
  min-height: 32px;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 20px;
}
:root .proto-ui.proto-ui.proto-ui .tdh-tools {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-left: auto;
}
</style>
