<script setup lang="ts">
import { ref } from 'vue'
import AssetLayoutMenu from '../../assets/AssetLayoutMenu.vue'
import { noFilter, type AssetFilter } from '../../assets/assetFilters'
import AssetFilterMenu from '../../graph/AssetFilterMenu.vue'
import MarSeg from '../../pages/MarSeg.vue'
import MarSearchField from '../../pages/MarSearchField.vue'
import '../../pages/MarAssetsPage.vue'
import AppShot from '../kit/AppShot.vue'
import Cell from '../kit/Cell.vue'
import Cells from '../kit/Cells.vue'
import Section from '../kit/Section.vue'
import Stage from '../kit/Stage.vue'
import { NAMES } from '../names'

const KINDS = [
  { value: 'all', label: 'All' },
  { value: 'image', label: 'Images' },
  { value: 'video', label: 'Videos' },
  { value: '3d', label: '3D' },
  { value: 'audio', label: 'Audio' }
]
const MORE_TYPES = [
  { value: 'text', label: 'Text' },
  { value: 'other', label: 'Other' }
] as const
const TAGS = ['output', 'draft', 'lighting', 'portrait']
const SORTS = [
  { value: 'newest', label: 'Newest first' },
  { value: 'name', label: 'Name (A → Z)' }
]
const kind = ref('all')
const none = ref(noFilter())
const two = ref<AssetFilter>({ ...noFilter(), types: ['text'], from: '2026-11-04' })
const folder = ref('')
const view = ref<'masonry' | 'rows' | 'grid'>('masonry')
const size = ref(2)
const sort = ref('newest')
const query = ref('')
const TUNING = 'comfy.design.uiTuning.v5'
const TOOLBAR: [number, number, number, number] = [290, 172, 960, 60]
const TITLE_ROW: [number, number, number, number] = [290, 80, 960, 80]
</script>

<template>
  <Section
    title="Toolbar"
    note="A page's toolbar. Tabs (where the page has scopes) on the left; Filters, search and Layout on the right, Layout last. All share one corner: --mar-tab-radius on the track and --mar-tab-item-radius on what sits in it. No chips under it: the Filters badge says what's on."
  >
    <Cells :min="900">
      <Cell label="as on Assets" fill>
        <div class="mar-page is-embedded w-full">
          <div class="ds-tf-bar">
            <MarSeg v-model="kind" :options="KINDS" label="Type" class="mar-asset-seg" />
            <div class="ml-auto flex items-center gap-2">
              <AssetFilterMenu
                v-model="two"
                v-model:folder="folder"
                field
                source
                range
                types-label="More types"
                :types="MORE_TYPES"
                :tags="TAGS"
              />
              <MarSearchField v-model="query" placeholder="Search" shortcut />
              <AssetLayoutMenu
                v-model:view="view"
                v-model:size="size"
                v-model:sort="sort"
                :sorts="SORTS"
                :views="['masonry', 'rows', 'grid']"
              />
            </div>
          </div>
        </div>
      </Cell>
      <AppShot label="in place · Assets" page="assets" :crop="TOOLBAR" />
      <AppShot :label="`in place · ${NAMES.catalog}`" page="hub-workflows" :crop="TITLE_ROW" />
    </Cells>
  </Section>

  <Section
    title="Filters"
    note="One Filters field (graph/AssetFilterMenu.vue; the Workflows and Apps pages draw the same in explore/MarExplore.vue): an icon, Filters, a badge with how many are on, a chevron. No chips: the badge says what's on, and Clear filters (⌘⌫) is the menu's last line. On Workflows its groups are rows with values (Model, Tasks, Collection); see Menus."
  >
    <Cells :min="220">
      <Cell label="idle">
        <AssetFilterMenu v-model="none" field :types="MORE_TYPES" :tags="TAGS" />
      </Cell>
      <Cell label="two on · badge">
        <AssetFilterMenu v-model="two" field :types="MORE_TYPES" :tags="TAGS" />
      </Cell>
      <Cell label="hover" force="hover" target="button">
        <AssetFilterMenu v-model="none" field :types="MORE_TYPES" :tags="TAGS" />
      </Cell>
    </Cells>
    <Cells :min="420">
      <AppShot
        label="open · Assets (Clear filters last)"
        page="assets"
        run="assets-filters"
        :crop="[600, 180, 560, 520]"
      />
      <AppShot
        :label="`open · ${NAMES.catalog} (rows with values)`"
        page="hub-workflows"
        run="hub-filters"
        :crop="[560, 60, 720, 320]"
      />
    </Cells>
  </Section>

  <Section
    title="Layout"
    note="Last in the bar (assets/AssetLayoutMenu.vue): Layout as icon tabs, Size as − a stepped bar +, then Sort by, Group by and Show where the page has them, each a row with its value. It replaces the Sort select and the view menu; the Workflows and Apps grids keep Size and Sort by."
  >
    <Cells :min="220">
      <Cell label="idle">
        <AssetLayoutMenu
          v-model:view="view"
          v-model:size="size"
          v-model:sort="sort"
          :sorts="SORTS"
        />
      </Cell>
      <Cell label="hover" force="hover" target="button">
        <AssetLayoutMenu
          v-model:view="view"
          v-model:size="size"
          v-model:sort="sort"
          :sorts="SORTS"
        />
      </Cell>
    </Cells>
    <Cells :min="420">
      <Stage id="layout-menu" label="open" />
      <Stage id="layout-menu-sub" label="Sort by open" />
    </Cells>
  </Section>

  <Section
    title="Corners"
    note="UI Playground › Corners moves every tab, filter and search together: Default (10 / 7, the default) or Soft (14 / 11). The tab track sits 2px above the control radius."
  >
    <Cells :min="520">
      <AppShot
        label="Soft · 14 / 11"
        page="assets"
        :crop="TOOLBAR"
        :seed="{ [TUNING]: { radius: 'soft' } }"
      />
      <AppShot
        label="Default · 10 / 7 (default)"
        page="assets"
        :crop="TOOLBAR"
        :seed="{ [TUNING]: { radius: 'default' } }"
      />
    </Cells>
  </Section>
</template>

<style>
/* The page bar's row (MarPage's own style is scoped): tabs left, tools right. */
.ds-tf-bar {
  display: flex;
  align-items: center;
  gap: 8px;
}
.ds-tf-empty {
  display: flex;
  width: 100%;
  flex-direction: column;
  align-items: flex-start;
  gap: 8px;
}
</style>
