<script setup lang="ts">
import { computed } from 'vue'
import Button from '../../ui/Button.vue'
import Switch from '../../ui/Switch.vue'
import Select from '../../ui/Select.vue'
import { DIRECTIONS, look } from '../../look'
import { proto } from '../../useProto'
import { prototypeGroups } from '../../prototypeOptions'
import { can } from '../../milestones'
import { KNOBS, tuning, type Tuning } from '../uiTuner'
import { surface } from '../shell/surface'
import { DISPLAYS, SCREENS, ZOOMS, screen } from '../screen'
import { COVERS, RECENTS_COVERS, cover, recentsCover } from '../cover'
import { BUILD_CARDS, buildCard } from '../pages/buildCard'
import { BUILD_PAGES, buildPage } from '../build/buildPage'
import { syncPrevious } from '../build/syncPrevious'
import { assetsEverywhere } from '../assets/assetsEverywhere'
import { FOLDER_PICKERS, folderPicker } from '../assets/folderPicker'
import { FOLDER_VIEWS, folderView } from '../assets/folderView'
import { RATING_STYLES, ratingStyle } from '../assets/ratingStyle'
import { FOLDER_DEPTHS, folderDepth } from '../assets/folderDepth'
import { assetFoldersShown } from '../assets/assetFolderSwitch'
import { VIEWER_SHORTCUTS, viewerShortcut } from '../assets/viewerShortcut'
import { createLook } from '../create/createLook'
import { graphHover } from '../create/graphHover'
import { simonAgent, simonSearch } from '../create/simonSearch'
import { CREATE_LOOKS } from '../create/looks'
import { CREATE_INPUTS, createInput } from '../create/createInput'
import { COMPOSER_SEARCHES, composerSearch } from '../create/composerSearch'
import { AGENT_OPENS, agentOpens } from '../create/agentOpens'
import { AGENT_ENTRIES, agentEntry } from '../create/agentEntry'
import { COMPOSER_POSITIONS, composerPos } from '../create/composerPos'
import { ASSET_FOLDER_LAYOUTS, assetFolderLayout } from '../assets/assetFolderLayout'
import { FULL_ASSETS, fullAssets } from '../graph/fullAssets'
import { APPS_STAGES, appsStage } from '../apps/appsStage'
import { APP_EXAMPLES_AT, APP_PAGE_LOOKS, appExamplesAt, appPage } from '../apps/appPage'
import { APP_TO_COMFY_EXTRAS, OPEN_ANSWERS, appToComfy, openAnswer } from '../apps/appToComfy'
import { APP_RUNS_ON, appRunsOn } from '../apps/openAppInComfy'
import { CREDITS_STATES, creditsState } from '../credits'
import { WF_CASES, tplCase } from '../templateModal/templateData'
import { DOWNLOAD_SCENARIOS, downloadScenario } from '../downloads/templateDownloads'
import { DL_FOOTERS, dlFooter } from '../downloads/dlFooter'
import { CONNECTIONS, connection } from '../offline/connection'
import { BUILD_STARTS, buildStart } from '../build/comfyStart'
import { EDGE_CASES, edgeCase, type EdgeCase } from '../edge/edgeStore'
import { showEdge } from '../edge/showEdge'
import { COMFY_LOOKS, comfyLook } from '../graph/comfyLook'
import {
  AFTER_INSTALLS,
  CARD_ATS,
  MACHINES,
  NODES_AT,
  ONBOARDINGS,
  SETUP_GPUS,
  SETUP_OSES,
  SETUP_SCOPES,
  SETUP_SCREENS,
  localSetup,
  showNodes,
  showScreen
} from '../setup/setupFlow'
import { HOME_ARC_MIXES, homeArcMix } from '../userStates/homeArcMix'
import { EXPLORE_ROWS, exploreRows } from '../home/exploreRows'
import HomeSectionsTuner from '../home/HomeSectionsTuner.vue'
import { HOME_USERS, homeUser } from '../home/homeUser'
import { HOME_WF_ROWS, homeWfRow } from '../home/homeWfRow'
import { NEW_TAB_OPENS, newTabOpens } from '../create/newTabOpens'
import { openCcc } from '../ccc/ccc'
import { TPL_DETAILS, tplDetails } from '../templateModal/tplDetails'
import { TPL_FEEDS, tplFeed } from '../templateModal/tplFeed'
import { TPL_M3_LOOKS, tplM3Look } from '../templateModal/tplM3Look'
import { SIDEBAR_SECTIONS, sidebarSections } from '../shell/sidebarSections'
import { TPL_NAVS, tplNav } from '../shell/tplNav'
import { ASSET_DETAIL_LOOKS, assetDetailLook } from '../assets/assetDetailLook'
import { DETAIL_PANELS, detailPanel } from '../details/detailPanel'
import { COMFY_TPL_LOOKS, comfyTplLook } from '../graph/comfyTplLook'
import { COMFY_TPLS, comfyTpl } from '../graph/comfyTpl'
import { BLANK_STARTS, blankStart } from '../graph/blankStart'
import { MAR_USERS, marUser, setUser } from '../userStates/userState'
import { PAGE_STATES, pageState } from '../pages/pageState'
import { LOOKS, marLook } from '../looks/looks'
import { SCENARIOS, dep, scenarioPick, type Scenario } from '../deploy/deployData'
import { HOME_TOUR_MODES, homeTour, replayHomeTour } from '../homeTour/homeTour'
import { replayOnboarding } from '../setup/replayOnboarding'
import NavOptionsTuner from '../NavOptionsTuner.vue'
import TplCasePick from '../templateModal/TplCasePick.vue'
import Seg from './TunerSeg.vue'
import { START_AT, setupScreen, startAt } from './startAt'

const { k } = defineProps<{ k: string }>()

const ACCOUNTS = [
  { value: 'in', label: 'Signed in' },
  { value: 'out', label: 'Signed out' }
] as const
const account = computed({
  get: () => (proto.signedIn ? 'in' : 'out'),
  set: (v: 'in' | 'out') => (proto.signedIn = v === 'in')
})
const SURFACE_OPTIONS = [
  { value: 'desktop', label: 'Desktop' },
  { value: 'cloud', label: 'Cloud' }
] as const
const catalogPage = computed(
  () =>
    proto.page === 'explore' ||
    proto.page === 'hub-workflows' ||
    proto.page === 'hub-apps' ||
    (proto.page === 'apps' && can.value.onboarding)
)
const pageStates = computed(() =>
  PAGE_STATES.filter((s) => s.value !== 'empty' || !catalogPage.value)
)
const EDGE_OPTIONS = computed(() =>
  EDGE_CASES.filter(
    (c) => (!c.v3 || can.value.library) && (!c.appAssets || can.value.appAssets)
  ).map((c) => ({
    value: c.value,
    label: c.label
  }))
)
const DEPLOY_STATES = SCENARIOS.map((s) => ({ value: s.id, label: s.label }))
const deployState = computed({
  get: () => dep.scenario,
  set: (s: Scenario) => (scenarioPick.want = s)
})
const DATA_SOURCES = [
  { value: 'mock', label: 'Mock' },
  { value: 'mine', label: 'Mine' }
] as const
const dataSource = computed({
  get: () => (proto.live ? 'mine' : 'mock'),
  set: (v: 'mock' | 'mine') => (proto.live = v === 'mine')
})
const zoomOptions = ZOOMS.map((z) => ({ value: String(z), label: `${Math.round(z * 100)}%` }))
const zoomPick = computed({
  get: () => String(screen.zoom),
  set: (v: string) => (screen.zoom = Number(v))
})
const screenOptions = SCREENS.map((sc) => ({
  value: sc.id,
  label: sc.note,
  hint: sc.w ? sc.label : undefined
}))
const displayOptions = DISPLAYS.map((d) => ({ value: d.id, label: `${d.label} · ${d.note}` }))
const knob = computed(() => KNOBS.find((x) => `knob:${x.key}` === k))
function setKnob(key: keyof Tuning, value: string): void {
  ;(tuning as Record<string, string>)[key] = value
}
const onOff = (on: boolean): 'on' | 'off' => (on ? 'on' : 'off')
/** Homepage Agent (DES-1328) rows (`ha:<group key>`) drive the same models as its prototypeOptions groups. */
const homeAgentGroup = computed(() =>
  k.startsWith('ha:') ? prototypeGroups.value.find((g) => `ha:${g.key}` === k) : undefined
)
</script>

<template>
  <Seg v-if="k === 'surface'" v-model="surface.id" label="Surface" :options="SURFACE_OPTIONS" />
  <Seg v-else-if="k === 'startAt'" v-model="startAt" label="Start at" :options="START_AT" />
  <NavOptionsTuner v-else-if="k === 'ports'" />
  <Seg v-else-if="k === 'data'" v-model="dataSource" label="Data" :options="DATA_SOURCES" />

  <template v-else-if="k === 'user'">
    <Seg
      label="User"
      :options="MAR_USERS"
      :model-value="marUser.user"
      @update:model-value="setUser"
    />
    <Button
      v-if="can.onboarding && marUser.user === 'first'"
      size="sm"
      class="self-start"
      data-testid="replay-onboarding"
      @click="replayOnboarding"
    >
      Replay onboarding
    </Button>
  </template>
  <Seg v-else-if="k === 'account'" v-model="account" label="Account" :options="ACCOUNTS" />
  <Select
    v-else-if="k === 'credits'"
    v-model="creditsState.id"
    :options="CREDITS_STATES"
    class="w-full"
  />

  <Select
    v-else-if="k === 'edgeCase'"
    :model-value="edgeCase.id"
    :options="EDGE_OPTIONS"
    class="w-full"
    data-testid="edge-case"
    @update:model-value="(v) => v && showEdge(v as EdgeCase)"
  />
  <Select
    v-else-if="k === 'pageState'"
    v-model="pageState.id"
    :options="pageStates"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'connection'"
    v-model="connection.id"
    label="Connection"
    :options="CONNECTIONS"
  />

  <Select
    v-else-if="k === 'homeArcMix'"
    v-model="homeArcMix.id"
    :options="HOME_ARC_MIXES"
    class="w-full"
  />
  <HomeSectionsTuner v-else-if="k === 'homeSections'" />
  <Seg v-else-if="k === 'homeUser'" v-model="homeUser.id" label="Home user" :options="HOME_USERS" />
  <Button v-else-if="k === 'ccc'" size="sm" data-testid="open-ccc" @click="openCcc"
    >Open CCC › Workflows</Button
  >
  <Select
    v-else-if="k === 'newTabOpens'"
    v-model="newTabOpens.id"
    :options="NEW_TAB_OPENS"
    class="w-full"
  />
  <Select
    v-else-if="k === 'homeWfRow'"
    v-model="homeWfRow.id"
    :options="HOME_WF_ROWS"
    class="w-full"
  />
  <Select
    v-else-if="k === 'exploreRows'"
    v-model="exploreRows.id"
    :options="EXPLORE_ROWS"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'recentsCover'"
    v-model="recentsCover.id"
    label="Recents cover"
    :options="RECENTS_COVERS"
  />
  <div v-else-if="k === 'homeTour'" class="flex items-center gap-2">
    <Seg v-model="homeTour.id" label="Home tour" :options="HOME_TOUR_MODES" />
    <Button size="sm" data-testid="home-tour-replay" @click="replayHomeTour">Replay</Button>
  </div>

  <Select
    v-else-if="k === 'createLook'"
    v-model="createLook.id"
    :options="CREATE_LOOKS"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'createInput'"
    v-model="createInput.id"
    label="Simple field"
    :options="CREATE_INPUTS"
  />
  <Seg
    v-else-if="k === 'composerSearch'"
    v-model="composerSearch.id"
    label="Search style"
    :options="COMPOSER_SEARCHES"
  />
  <Seg
    v-else-if="k === 'agentEntry'"
    v-model="agentEntry.id"
    label="Ask the agent"
    :options="AGENT_ENTRIES"
  />
  <Seg
    v-else-if="k === 'agentOpens'"
    v-model="agentOpens.id"
    label="Agent opens"
    :options="AGENT_OPENS"
  />
  <Seg
    v-else-if="k === 'composerPos'"
    v-model="composerPos.id"
    label="Composer position"
    :options="COMPOSER_POSITIONS"
  />
  <Switch
    v-else-if="k === 'simonSearch'"
    class="self-end"
    :model-value="simonSearch.id === 'on'"
    aria-label="Simon's search data"
    @update:model-value="simonSearch.id = onOff($event)"
  />
  <Switch
    v-else-if="k === 'simonAgent'"
    class="self-end"
    :model-value="simonAgent.id === 'on'"
    aria-label="Ask the agent row"
    @update:model-value="simonAgent.id = onOff($event)"
  />
  <Switch
    v-else-if="k === 'graphHover'"
    class="self-end"
    :model-value="graphHover.id === 'on'"
    aria-label="Graph preview on hover"
    @update:model-value="graphHover.id = onOff($event)"
  />
  <Select
    v-else-if="k === 'blankStart'"
    v-model="blankStart.id"
    :options="BLANK_STARTS"
    class="w-full"
  />

  <Select
    v-else-if="k === 'tplDetails'"
    v-model="tplDetails.id"
    :options="TPL_DETAILS"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'tplM3Look'"
    v-model="tplM3Look.id"
    label="Workflow details"
    :options="TPL_M3_LOOKS"
  />
  <Seg
    v-else-if="k === 'sidebarSections'"
    v-model="sidebarSections.id"
    label="Sidebar sections"
    :options="SIDEBAR_SECTIONS"
  />
  <Seg
    v-else-if="k === 'tplNav'"
    v-model="tplNav.id"
    label="Templates in sidebar"
    :options="TPL_NAVS"
  />
  <Seg
    v-else-if="k === 'detailPanel'"
    v-model="detailPanel.id"
    label="Details panels"
    :options="DETAIL_PANELS"
  />
  <Seg
    v-else-if="k === 'assetDetailLook'"
    v-model="assetDetailLook.id"
    label="Asset detail"
    :options="ASSET_DETAIL_LOOKS"
  />
  <Seg
    v-else-if="k === 'tplFeed'"
    v-model="tplFeed.id"
    label="Template feed"
    :options="TPL_FEEDS"
  />
  <Select v-else-if="k === 'wfCase'" v-model="tplCase.id" :options="WF_CASES" class="w-full" />
  <TplCasePick v-else-if="k === 'tplCases'" />
  <Select
    v-else-if="k === 'downloadScenario'"
    v-model="downloadScenario.id"
    :options="DOWNLOAD_SCENARIOS"
    class="w-full"
    data-testid="download-scenario"
  />
  <Seg
    v-else-if="k === 'dlFooter'"
    v-model="dlFooter.id"
    label="Download footer"
    :options="DL_FOOTERS"
  />

  <Seg
    v-else-if="k === 'appsStage'"
    v-model="appsStage.id"
    label="Apps stage"
    :options="APPS_STAGES"
  />
  <Select
    v-else-if="k === 'appPage'"
    v-model="appPage.id"
    :options="APP_PAGE_LOOKS"
    class="w-full"
  />
  <Select
    v-else-if="k === 'appExamplesAt'"
    v-model="appExamplesAt.id"
    :options="APP_EXAMPLES_AT"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'appToComfy'"
    v-model="appToComfy.id"
    label="App → ComfyUI extras"
    :options="APP_TO_COMFY_EXTRAS"
  />
  <Select
    v-else-if="k === 'openAnswer'"
    v-model="openAnswer.id"
    :options="OPEN_ANSWERS"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'appRunsOn'"
    v-model="appRunsOn.id"
    label="App runs on"
    :options="APP_RUNS_ON"
  />

  <Seg
    v-else-if="k === 'comfyLook'"
    v-model="comfyLook.id"
    label="ComfyUI"
    :options="COMFY_LOOKS"
  />
  <Select v-else-if="k === 'comfyTpl'" v-model="comfyTpl.id" :options="COMFY_TPLS" class="w-full" />
  <Seg
    v-else-if="k === 'comfyTplLook'"
    v-model="comfyTplLook.id"
    label="ComfyUI template detail"
    :options="COMFY_TPL_LOOKS"
  />
  <Seg
    v-else-if="k === 'fullAssets'"
    v-model="fullAssets.id"
    label="Full Assets"
    :options="FULL_ASSETS"
  />
  <Select
    v-else-if="k === 'deployState'"
    v-model="deployState"
    :options="DEPLOY_STATES"
    class="w-full"
  />

  <Seg
    v-else-if="k === 'folderView'"
    v-model="folderView"
    label="Folders"
    :options="FOLDER_VIEWS"
  />
  <Switch
    v-else-if="k === 'assetsEverywhere'"
    class="self-end"
    :model-value="assetsEverywhere.id === 'on'"
    aria-label="Everywhere in Assets"
    @update:model-value="assetsEverywhere.id = onOff($event)"
  />
  <Switch
    v-else-if="k === 'assetFolders'"
    class="self-end"
    :model-value="assetFoldersShown.id === 'on'"
    aria-label="Folders"
    @update:model-value="assetFoldersShown.id = onOff($event)"
  />
  <Seg
    v-else-if="k === 'assetFolderLayout'"
    v-model="assetFolderLayout.id"
    label="Folders layout"
    :options="ASSET_FOLDER_LAYOUTS"
  />
  <Seg
    v-else-if="k === 'rating'"
    v-model="ratingStyle.id"
    label="Rating"
    :options="RATING_STYLES"
  />
  <Seg
    v-else-if="k === 'folderPicker'"
    v-model="folderPicker.id"
    label="Folder picker"
    :options="FOLDER_PICKERS"
  />
  <Seg
    v-else-if="k === 'folderDepth'"
    v-model="folderDepth.id"
    label="Folder depth"
    :options="FOLDER_DEPTHS"
  />
  <Seg
    v-else-if="k === 'viewerShortcut'"
    v-model="viewerShortcut.id"
    label="Controls shortcut"
    :options="VIEWER_SHORTCUTS"
  />

  <Seg
    v-else-if="k === 'buildCard'"
    v-model="buildCard.id"
    label="Builds view"
    :options="BUILD_CARDS"
  />
  <Select
    v-else-if="k === 'buildPage'"
    v-model="buildPage.id"
    :options="BUILD_PAGES"
    class="w-full"
  />
  <Switch
    v-else-if="k === 'syncPrevious'"
    class="self-end"
    :model-value="syncPrevious.id === 'on'"
    aria-label="Sync with previous versions"
    @update:model-value="syncPrevious.id = onOff($event)"
  />
  <Seg v-else-if="k === 'cover'" v-model="cover.id" label="Workflow cover" :options="COVERS" />
  <Select
    v-else-if="k === 'buildStart'"
    v-model="buildStart.id"
    :options="BUILD_STARTS"
    class="w-full"
    data-testid="build-start"
  />
  <Seg
    v-else-if="k === 'setupScope'"
    v-model="localSetup.scope"
    label="Scope"
    :options="SETUP_SCOPES"
  />
  <Select
    v-else-if="k === 'setupOnboarding'"
    v-model="localSetup.onboarding"
    :options="ONBOARDINGS"
    class="w-full"
  />
  <Select
    v-else-if="k === 'setupAfter'"
    v-model="localSetup.after"
    :options="AFTER_INSTALLS"
    class="w-full"
  />
  <Seg
    v-else-if="k === 'setupCard'"
    v-model="localSetup.card"
    label="Install card"
    :options="CARD_ATS"
  />
  <Select
    v-else-if="k === 'setupNodes'"
    :model-value="localSetup.nodes"
    :options="NODES_AT"
    class="w-full"
    @update:model-value="(v) => v && showNodes(v)"
  />
  <Select
    v-else-if="k === 'setupJump'"
    :model-value="setupScreen ?? 'first'"
    :options="SETUP_SCREENS"
    class="w-full"
    @update:model-value="(v) => v && showScreen((setupScreen = v))"
  />
  <Select
    v-else-if="k === 'setupOs'"
    v-model="localSetup.os"
    :options="SETUP_OSES"
    class="w-full"
  />
  <Select
    v-else-if="k === 'setupGpu'"
    v-model="localSetup.gpu"
    :options="SETUP_GPUS"
    class="w-full"
  />
  <Select
    v-else-if="k === 'setupMachine'"
    v-model="localSetup.machine"
    :options="MACHINES"
    class="w-full"
  />

  <div v-else-if="k === 'screen'" class="flex gap-1.5">
    <Select v-model="screen.id" :options="screenOptions" class="min-w-0 flex-1" />
    <Select v-model="zoomPick" :options="zoomOptions" class="w-22 shrink-0" />
  </div>
  <Select
    v-else-if="k === 'colour'"
    v-model="screen.display"
    :options="displayOptions"
    class="w-full"
  />
  <Select v-else-if="k === 'look'" v-model="marLook.id" :options="LOOKS" class="w-full" />
  <Seg v-else-if="k === 'direction'" v-model="look.direction" label="UI" :options="DIRECTIONS" />
  <template v-else-if="homeAgentGroup">
    <Switch
      v-if="homeAgentGroup.options.map((o) => o.value).join() === 'off,on'"
      class="self-end"
      :model-value="homeAgentGroup.model.value === 'on'"
      :aria-label="homeAgentGroup.label"
      @update:model-value="(v) => homeAgentGroup && (homeAgentGroup.model.value = onOff(v))"
    />
    <Seg
      v-else-if="homeAgentGroup.options.every((o) => o.label.length <= 12)"
      :label="homeAgentGroup.label"
      :options="homeAgentGroup.options"
      :model-value="homeAgentGroup.model.value"
      @update:model-value="(v) => homeAgentGroup && (homeAgentGroup.model.value = v)"
    />
    <Select
      v-else
      :model-value="homeAgentGroup.model.value"
      :options="homeAgentGroup.options"
      class="w-full"
      @update:model-value="(v) => homeAgentGroup && v && (homeAgentGroup.model.value = v)"
    />
  </template>
  <Seg
    v-else-if="knob"
    :label="knob.label"
    :options="knob.options"
    :model-value="tuning[knob.key]"
    @update:model-value="(v) => knob && setKnob(knob.key, v)"
  />
</template>
