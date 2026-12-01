<script setup lang="ts">
import { computed } from 'vue'
import { assetFolderLayout } from '../assets/assetFolderLayout'
import { ratingStyle } from '../assets/ratingStyle'
import { folderPicker } from '../assets/folderPicker'
import { fullAssets } from '../graph/fullAssets'
import { comfyLook } from '../graph/comfyLook'
import { EDGE_CASES, edgeCase } from '../edge/edgeStore'
import { composerSearch } from '../create/composerSearch'
import { agentEntry } from '../create/agentEntry'
import { tplM3Look } from '../templateModal/tplM3Look'
import { sidebarSections } from '../shell/sidebarSections'
import { assetDetailLook } from '../assets/assetDetailLook'

const { k } = defineProps<{ k: string }>()

const HELP: Record<string, () => string> = {
  edgeCase: () => EDGE_CASES.find((c) => c.value === edgeCase.id)?.where ?? '',
  tplM3Look: () =>
    tplM3Look.id === 'new'
      ? 'Calmer panel: Open split button with the build menu, Inputs as badges, Details.'
      : 'The panel before the redesign: build picker row above Open.',
  sidebarSections: () =>
    sidebarSections.id === 'yourWork'
      ? 'Your work (Workflows, Assets); Builds and Settings at the sidebar foot.'
      : 'Library section with Builds in it, as before.',
  assetDetailLook: () =>
    assetDetailLook.id === 'aligned'
      ? 'File name as the title, one meta line, shared model rows.'
      : 'As the app ships (#2421): Details title bar and chips.',
  syncPrevious: () => 'Adds what Builds already has: Settings, build problems and Remote.',
  assetsEverywhere: () => 'Adds Everywhere to the build picker: every running build at once.',
  assetFolders: () => "Folders in Assets, on Desktop and in ComfyUI's Assets tab.",
  simonAgent: () => 'The last row of Home search, after See all results.',
  simonSearch: () =>
    "Home search rows carry what Simon's engine returns: category, downloads, inputs, Partner, weak-match figure, and a short wait.",
  graphHover: () => 'Pointing at a template or a recent shows its graph on the canvas.',
  composerSearch: () =>
    ({
      router: 'Results as you type; Enter opens the highlighted row. M1 to M3 use this.',
      smart: 'Ranked template cards with the agent mixed into the results.',
      simple: 'A plain field: search or ask, set by Simple field.'
    })[composerSearch.id],
  agentEntry: () =>
    ({
      current: 'Router: a row only when nothing matches. Smart: a row in the results.',
      canvas: 'Only from the agent button on the canvas.',
      fallback: 'A link when nothing matches, plus the canvas button.'
    })[agentEntry.id],
  agentOpens: () => 'Where asking the agent goes: the Create screen or a ComfyUI tab.',
  createInput: () => 'What the Simple field does: ask the agent or search.',
  assetFolderLayout: () =>
    assetFolderLayout.id === 'tree'
      ? 'Tree sidebar: on Assets the sidebar folds to its rail, the folder tree beside it.'
      : 'Folders stay in Filters, as today.',
  rating: () =>
    ratingStyle.id === 'favorite'
      ? 'The star Assets has today: on or off.'
      : 'Tap the star, pick how many. Keys 1–5 rate the selection.',
  folderPicker: () =>
    folderPicker.id === 'filters'
      ? 'The folder sits with the other filters, as proposed.'
      : 'Its own pill beside the build, out of Filters: the first milestone.',
  viewerShortcut: () =>
    "EXR and 3D: a Controls button and the V key switch to the Controls tab and back; the button stays pressed while the tab is open. In the bottom bar by the zoom, or on the picture's corner.",
  fullAssets: () =>
    fullAssets.id === 'home'
      ? "The panel's expand opens Home's Assets, on this build."
      : 'The panel grows into a tab beside the workflows.',
  comfyLook: () =>
    comfyLook.id === 'production'
      ? 'As it ships, plus Better Assets Phase 1. Inspect asset opens a tab.'
      : 'Our take on the new structure.'
}

const text = computed(() => HELP[k]?.() ?? '')
</script>

<template>
  <p v-if="text" class="line-clamp-2 text-ui text-subtle-foreground" :title="text">{{ text }}</p>
</template>
