<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { Check, Link, Moon, Sun, X } from 'lucide-vue-next'
import Button from '../ui/Button.vue'
import { DIRECTIONS, look } from '../look'
import { KNOBS, tuner, tuning, type Tuning } from './uiTuner'
import { onCloud, SURFACES, surface } from './shell/surface'
import { DISPLAYS, SCREENS, ZOOMS, screen } from './screen'
import Switch from '../ui/Switch.vue'
import Select from '../ui/Select.vue'
import { COVERS, RECENTS_COVERS, cover, recentsCover } from './cover'
import { BUILD_CARDS, buildCard } from './pages/buildCard'
import { BUILD_PAGES, buildPage } from './build/buildPage'
import { syncPrevious } from './build/syncPrevious'
import { assetsEverywhere } from './assets/assetsEverywhere'
import { FOLDER_PICKERS, folderPicker } from './assets/folderPicker'
import { RATING_STYLES, ratingStyle } from './assets/ratingStyle'
import { FOLDER_DEPTHS, folderDepth } from './assets/folderDepth'
import { assetFoldersShown } from './assets/assetFolderSwitch'
import { VIEWER_SHORTCUTS, viewerShortcut } from './assets/viewerShortcut'
import { createLook } from './create/createLook'
import { graphHover } from './create/graphHover'
import { CREATE_LOOKS } from './create/looks'
import { CREATE_INPUTS, createInput } from './create/createInput'
import { COMPOSER_SEARCHES, composerSearch } from './create/composerSearch'
import { AGENT_OPENS, agentOpens } from './create/agentOpens'
import { AGENT_ENTRIES, agentEntry } from './create/agentEntry'
import { COMPOSER_POSITIONS, composerPos } from './create/composerPos'
import { ASSET_FOLDER_LAYOUTS, assetFolderLayout } from './assets/assetFolderLayout'
import { FULL_ASSETS, fullAssets } from './graph/fullAssets'
import { APPS_STAGES, appsStage } from './apps/appsStage'
import { APP_EXAMPLES_AT, APP_PAGE_LOOKS, appExamplesAt, appPage } from './apps/appPage'
import { APP_TO_COMFY_EXTRAS, OPEN_ANSWERS, appToComfy, openAnswer } from './apps/appToComfy'
import { APP_RUNS_ON, appRunsOn } from './apps/openAppInComfy'
import { TEMPLATE_STYLES, templateStyle } from './brand/templateStyle'
import { BRAND_MOTIFS, brandMotif } from './brand/brandMotif'
import { CREDITS_STATES, creditsState } from './credits'
import { WF_CASES, tplCase } from './templateModal/templateData'
import { DOWNLOAD_SCENARIOS, downloadScenario } from './downloads/templateDownloads'
import { DL_FOOTERS, dlFooter } from './downloads/dlFooter'
import { CONNECTIONS, connection } from './offline/connection'
import { BUILD_STARTS, buildStart } from './build/comfyStart'
import { EDGE_CASES, edgeCase, type EdgeCase } from './edge/edgeStore'
import { showEdge } from './edge/showEdge'
import { COMFY_LOOKS, comfyLook } from './graph/comfyLook'
import { FIRST_RUNS, firstRun } from './firstRun'
import {
  ONBOARDINGS,
  AFTER_INSTALLS,
  CARD_ATS,
  NODES_AT,
  SETUP_SCOPES,
  MACHINES,
  SETUP_GPUS,
  SETUP_OSES,
  SETUP_SCREENS,
  flow,
  localSetup,
  showHome,
  showNodes,
  showScreen,
  type Screen
} from './setup/setupFlow'
import { EXAMPLE_LOOKS, exampleLook } from './userStates/exampleLook'
import { HOME_ARC_MIXES, homeArcMix } from './userStates/homeArcMix'
import { HOME_LAYOUTS, homeLayout } from './home/homeLayout'
import { BUILDS_AT, buildsAt } from './home/buildsAt'
import { EXPLORE_ROWS, exploreRows } from './home/exploreRows'
import { HOME_AGENT_INPUTS, homeAgentInput } from './home/agentInput'
import { HOME_RECENTS, homeRecents } from './home/homeRecents'
import { TPL_DETAILS, tplDetails } from './templateModal/tplDetails'
import { TPL_FEEDS, tplFeed } from './templateModal/tplFeed'
import { COMFY_TPL_LOOKS, comfyTplLook } from './graph/comfyTplLook'
import { COMFY_TPLS, comfyTpl } from './graph/comfyTpl'
import { BLANK_STARTS, blankStart } from './graph/blankStart'
import { SIDEBAR_MOTIONS, sidebarMotion } from './shell/sidebarMotion'
import { SIDEBAR_LAYOUTS, sidebarLayout } from './shell/sidebarLayout'
import { EDITOR_ENTRIES, editorEntry } from './userStates/editorEntry'
import { MAR_USERS, marUser, setUser } from './userStates/userState'
import { PAGE_STATES, pageState } from './pages/pageState'
import { LOOKS, marLook } from './looks/looks'
import { SCENARIOS, dep, scenarioPick, type Scenario } from './deploy/deployData'
import { proto } from '../useProto'
import { can, MILESTONES } from '../milestones'
import { liveAvailable } from '../prototypeOptions'
import { titleTabs, type TitleBarStyle } from './shell/titleTabs'
import { pageName, shownPorts, TWEAKS, viewName, when, type TweakId } from './tunerContext'
import { copyShareUrl, shareSummary, shareUrl } from './shareLink'
import NavOptionsTuner from './NavOptionsTuner.vue'
import { HOME_TOUR_MODES, homeTour, replayHomeTour } from './homeTour/homeTour'
import { replayOnboarding } from './setup/replayOnboarding'
import TplCasePick from './templateModal/TplCasePick.vue'
import Seg from './tuner/TunerSeg.vue'
import Row from './tuner/TunerRow.vue'
import GroupHead from './tuner/TunerGroupHead.vue'

/** The UI tuner panel (Prototype menu › UI Playground, ⌘.). Global
 *  (where, the brand motif), States (the situation being
 *  simulated), This page (design options for the screen you're on),
 *  and More, folded (rare and exploratory). States and
 *  This page list only what changes the screen now (tunerContext.ts says
 *  when); a hidden tweak keeps its value. */
/** Local setup › Jump to: the last screen picked. */
const setupScreen = ref<Screen | null>(null)

const ACCOUNTS = [
  { value: 'in', label: 'Signed in' },
  { value: 'out', label: 'Signed out' }
] as const
const account = computed({
  get: () => (proto.signedIn ? 'in' : 'out'),
  set: (v: 'in' | 'out') => (proto.signedIn = v === 'in')
})
const SURFACE_OPTIONS = SURFACES.map((sf) => ({
  value: sf.value,
  label: sf.value === 'desktop' ? 'Desktop' : 'Cloud'
}))
/** Desktop's start point: the onboarding (its first screen) or the Home. */
const START_AT = [
  { value: 'onboarding', label: 'Onboarding' },
  { value: 'home', label: 'Home' }
] as const
const startAt = computed({
  get: () => (flow.open && flow.takeover ? 'onboarding' : 'home'),
  set: (v: 'onboarding' | 'home') =>
    v === 'onboarding' ? showScreen((setupScreen.value = 'first')) : showHome()
})
const EDGE_OPTIONS = EDGE_CASES.map((c) => ({ value: c.value, label: c.label }))
const edgeWhere = computed(() => EDGE_CASES.find((c) => c.value === edgeCase.id)?.where ?? '')
const DEPLOY_STATES = SCENARIOS.map((s) => ({ value: s.id, label: s.label }))
const deployState = computed({
  get: () => dep.scenario,
  set: (s: Scenario) => (scenarioPick.want = s)
})

const milestonePick = computed({
  get: () => String(proto.milestone),
  set: (v: string) => (proto.milestone = Number(v))
})
const THEME_OPTIONS = [
  { value: 'dark', label: 'Dark', icon: Moon },
  { value: 'light', label: 'Light', icon: Sun }
] as const
const TITLE_BARS: { value: TitleBarStyle; label: string }[] = [
  { value: 'breadcrumb', label: 'Breadcrumb' },
  { value: 'tabs', label: 'Tabs' }
]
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

function set(key: keyof Tuning, value: string): void {
  ;(tuning as Record<string, string>)[key] = value
}

// Which tweaks each group holds. This page lists only the ones whose
// predicate holds now; Reset and the dot follow what's listed.
const GLOBAL: TweakId[] = ['brandMotif', 'sidebarMotion', 'sidebarLayout']
// States: the situation being simulated (who, what's installed, signed in,
// how a page or the credits are doing), apart from the design options.
const STATES: { id: TweakId; show: () => boolean }[] = [
  // First run lives on Home.
  { id: 'edgeCase', show: () => when.edgeCase.value },
  { id: 'user', show: () => can.value.home },
  { id: 'appsStage', show: () => when.appsStage.value },
  { id: 'account', show: () => true },
  { id: 'pageState', show: () => when.pageState.value },
  { id: 'credits', show: () => when.credits.value },
  { id: 'deployState', show: () => when.deployState.value },
  { id: 'wfCase', show: () => when.wfCase.value },
  { id: 'downloadScenario', show: () => when.downloadScenario.value },
  { id: 'dlFooter', show: () => when.dlFooter.value },
  { id: 'connection', show: () => when.connection.value },
  { id: 'buildStart', show: () => when.buildStart.value },
  { id: 'openAnswer', show: () => when.openAnswer.value },
  { id: 'appRunsOn', show: () => when.appRunsOn.value }
]
const smartLook = (): boolean =>
  createLook.id === 'V16' || (createLook.id === 'V15' && composerSearch.id === 'smart')
const PAGE: { id: TweakId; show: () => boolean }[] = [
  { id: 'firstRun', show: () => when.firstRun.value },
  { id: 'exampleLook', show: () => when.exampleLook.value },
  { id: 'homeArcMix', show: () => when.homeArcMix.value },
  { id: 'homeLayout', show: () => when.homeLayout.value },
  { id: 'homeAgentInput', show: () => when.homeAgentInput.value },
  { id: 'homeRecents', show: () => when.homeRecents.value },
  { id: 'exploreRows', show: () => when.exploreRows.value },
  { id: 'buildsAt', show: () => when.buildsAt.value },
  { id: 'blankStart', show: () => when.blankStart.value },
  { id: 'appPage', show: () => when.appPage.value },
  { id: 'appExamplesAt', show: () => when.appExamplesAt.value },
  { id: 'appToComfy', show: () => when.appToComfy.value },
  { id: 'editorEntry', show: () => when.editorEntry.value },
  { id: 'templates', show: () => when.templates.value },
  { id: 'tplDetails', show: () => when.tplDetails.value },
  { id: 'tplFeed', show: () => when.tplFeed.value },
  { id: 'comfyTpl', show: () => when.comfyTpl.value },
  { id: 'comfyTplLook', show: () => when.comfyTplLook.value },
  { id: 'buildCard', show: () => when.buildCard.value },
  { id: 'buildPage', show: () => when.buildPage.value },
  { id: 'syncPrevious', show: () => when.syncPrevious.value },
  { id: 'assetsEverywhere', show: () => when.assetsEverywhere.value },
  { id: 'assetFolders', show: () => when.assetFolders.value },
  { id: 'assetFolderLayout', show: () => when.assetFolderLayout.value },
  { id: 'rating', show: () => when.rating.value },
  { id: 'folderPicker', show: () => when.folderPicker.value },
  { id: 'folderDepth', show: () => when.folderDepth.value },
  { id: 'viewerShortcut', show: () => when.viewerShortcut.value },
  { id: 'fullAssets', show: () => when.fullAssets.value },
  { id: 'cover', show: () => when.cover.value },
  { id: 'recentsCover', show: () => when.recentsCover.value },
  { id: 'homeTour', show: () => when.homeTour.value },
  { id: 'createLook', show: () => when.createLook.value },
  { id: 'createInput', show: () => when.createLook.value && !smartLook() },
  { id: 'composerSearch', show: () => when.createLook.value && createLook.id === 'V15' },
  { id: 'agentEntry', show: () => when.agentEntry.value },
  {
    id: 'agentOpens',
    show: () => when.createLook.value && (createInput.id === 'agent' || smartLook())
  },
  { id: 'composerPos', show: () => when.createLook.value && createLook.id === 'V07' },
  { id: 'graphHover', show: () => when.graphHover.value },
  { id: 'comfyLook', show: () => when.graph.value },
  { id: 'ports', show: () => shownPorts.value.length > 0 }
]
const MORE: TweakId[] = ['screen', 'look', 'knobs']
const pageIds = computed(() => PAGE.filter((p) => p.show()).map((p) => p.id))
const stateIds = computed(() => STATES.filter((p) => p.show()).map((p) => p.id))
const shows = (id: TweakId): boolean => pageIds.value.includes(id) || stateIds.value.includes(id)
const dirty = (ids: TweakId[]): boolean => ids.some((id) => !TWEAKS[id].isDefault())
const resetGroup = (ids: TweakId[]): void => ids.forEach((id) => TWEAKS[id].reset())
function resetAll(): void {
  resetGroup(Object.keys(TWEAKS) as TweakId[])
}

// The panel unmounts when closed; it comes back where it was scrolled to
// and with More open or folded as it was left.
const body = ref<HTMLElement>()
let scrolled = 0
const moreOpen = ref(false)
watch(body, (el) => el && requestAnimationFrame(() => (el.scrollTop = scrolled)), {
  flush: 'post'
})
function onScroll(e: Event): void {
  scrolled = (e.target as HTMLElement).scrollTop
}

// Copy link: this screen and every tweak off its default, in one URL.
const copied = ref(false)
let copiedTimer: ReturnType<typeof setTimeout> | undefined
async function copyLink(): Promise<void> {
  if (!(await copyShareUrl())) return
  copied.value = true
  clearTimeout(copiedTimer)
  copiedTimer = setTimeout(() => (copied.value = false), 1600)
}
// The link itself, shown as it will be copied.
const linkUrl = computed(() => shareUrl())
// What the link opens, in a line: the milestone, then what it changes.
const linkSays = computed(() => {
  const [milestone = '', ...changes] = shareSummary()
  const m = `M${milestone.split(' · ')[0]}`
  return {
    line: changes.length
      ? `${m} · ${changes.length} ${changes.length === 1 ? 'change' : 'changes'}`
      : `${m} · defaults`,
    all: [milestone, ...changes].join('\n')
  }
})
</script>

<template>
  <!-- In the app's root (its theme applies) but outside the prototype's
       frame, so the screen simulator never scales it. -->
  <Teleport to="#app">
    <aside
      v-if="tuner.open"
      aria-label="UI tuner"
      :class="can.design && 'bottom-4'"
      class="proto-ui pointer-events-auto fixed top-14 right-4 z-[80] max-h-[calc(100vh-4.5rem)] flex w-72 flex-col rounded-panel border border-border-default bg-card-background shadow-popover [-webkit-app-region:no-drag]"
    >
      <header class="flex shrink-0 items-center justify-between px-4 pt-4 pb-2">
        <h2 class="text-ui font-semibold">
          Prototype
          <kbd
            class="ml-1.5 rounded-[5px] bg-secondary-background px-1.5 py-px font-sans text-[11px] font-normal text-subtle-foreground"
            >⌘.</kbd
          >
        </h2>
        <div class="flex items-center gap-1">
          <Seg
            v-if="can.design"
            v-model="look.theme"
            compact
            label="Theme"
            :options="THEME_OPTIONS"
          />
          <Button variant="ghost" size="icon-sm" aria-label="Close" @click="tuner.open = false">
            <X :size="14" />
          </Button>
        </div>
      </header>

      <section aria-label="Milestone" class="flex shrink-0 flex-col gap-1.5 px-4 pb-4">
        <Select v-model="milestonePick" :options="MILESTONES" label="Milestone" class="w-full" />
        <p class="text-ui text-subtle-foreground">⌥1–⌥0 milestone · ⌥N user</p>
      </section>

      <div
        v-if="can.design"
        ref="body"
        class="mar-tuner-body flex min-h-0 flex-1 flex-col overflow-y-auto px-4 pb-4"
        @scroll.passive="onScroll"
      >
        <!-- Start: where, then (on Desktop) where it opens. The rest
             of the panel follows from here. -->
        <section aria-label="Start" class="mb-6 flex flex-col">
          <GroupHead
            title="Start"
            :changed="dirty(['surface', 'localSetup'])"
            @reset="resetGroup(['surface', 'localSetup'])"
          />
          <!-- Cloud's first screen is Home: before it, only the desktop app. -->
          <Row v-if="can.home" label="Surface">
            <Seg v-model="surface.id" label="Surface" :options="SURFACE_OPTIONS" />
          </Row>
          <Row v-if="can.design && !onCloud" label="Start at">
            <Seg v-model="startAt" label="Start at" :options="START_AT" />
          </Row>
          <!-- The proposed onboarding (mar/setup), on Desktop: its options
               show while it's on screen. -->
          <template v-if="can.design && !onCloud && startAt === 'onboarding'">
            <!-- M1 ships Builds only: no Home, no example workflows. -->
            <Row label="Scope">
              <Seg v-model="localSetup.scope" label="Scope" :options="SETUP_SCOPES" />
            </Row>
            <!-- Home first needs the Home, so it is offered past M1 only. -->
            <Row v-if="localSetup.scope === 'next'" label="Onboarding">
              <Select v-model="localSetup.onboarding" :options="ONBOARDINGS" class="w-full" />
            </Row>
            <Row v-if="localSetup.scope === 'next'" label="After install">
              <Select v-model="localSetup.after" :options="AFTER_INSTALLS" class="w-full" />
            </Row>
            <!-- Home first: the install card on its own at the top, or
                 inside Builds where it stays. -->
            <Row v-if="localSetup.scope === 'next'" label="Install card">
              <Seg v-model="localSetup.card" label="Install card" :options="CARD_ATS" />
            </Row>
            <!-- DESK-243: where a new user gets the recommended node packs. -->
            <Row label="Custom nodes">
              <Select
                :model-value="localSetup.nodes"
                :options="NODES_AT"
                class="w-full"
                @update:model-value="(v) => v && showNodes(v)"
              />
            </Row>
            <Row label="Jump to">
              <Select
                :model-value="setupScreen ?? 'first'"
                :options="SETUP_SCREENS"
                class="w-full"
                @update:model-value="(v) => v && showScreen((setupScreen = v))"
              />
            </Row>
            <Row label="Operating system">
              <Select v-model="localSetup.os" :options="SETUP_OSES" class="w-full" />
            </Row>
            <Row v-if="localSetup.os !== 'mac'" label="Graphics">
              <Select v-model="localSetup.gpu" :options="SETUP_GPUS" class="w-full" />
            </Row>
            <Row label="This computer">
              <Select v-model="localSetup.machine" :options="MACHINES" class="w-full" />
            </Row>
          </template>
        </section>

        <!-- Global: the brand motif. Applies everywhere. -->
        <section aria-label="Global" class="mb-6 flex flex-col">
          <GroupHead title="Global" :changed="dirty(GLOBAL)" @reset="resetGroup(GLOBAL)" />
          <!-- The trio in empty states, step progress and loaders. -->
          <Row label="Brand motif">
            <Seg v-model="brandMotif.id" label="Brand motif" :options="BRAND_MOTIFS" />
          </Row>
          <Row :show="when.sidebarMotion.value" label="Sidebar motion">
            <Seg v-model="sidebarMotion.id" label="Sidebar motion" :options="SIDEBAR_MOTIONS" />
          </Row>
          <Row :show="when.sidebarLayout.value" label="Sidebar">
            <Seg v-model="sidebarLayout.id" label="Sidebar" :options="SIDEBAR_LAYOUTS" />
          </Row>
          <Row v-if="can.breadcrumb" label="Title bar">
            <Seg v-model="titleTabs.style" label="Title bar" :options="TITLE_BARS" />
          </Row>
        </section>

        <!-- States: the situation on screen (who, what's installed, signed
             in, how the page and the credits are doing). Each one shows
             only where it applies. -->
        <section aria-label="States" class="flex flex-col">
          <GroupHead title="States" :changed="dirty(stateIds)" @reset="resetGroup(stateIds)" />
          <Row :show="shows('edgeCase')" label="Edge case" stack>
            <Select
              :model-value="edgeCase.id"
              :options="EDGE_OPTIONS"
              class="w-full"
              data-testid="edge-case"
              @update:model-value="(v) => v && showEdge(v as EdgeCase)"
            />
            <p v-if="edgeWhere" class="text-ui text-subtle-foreground">{{ edgeWhere }}</p>
          </Row>
          <!-- The Deploy as API modal's states, first while it's open. -->
          <Row :show="shows('wfCase')" label="Workflow case">
            <Select v-model="tplCase.id" :options="WF_CASES" class="w-full" />
          </Row>
          <Row :show="shows('downloadScenario')" label="Model download">
            <Select
              v-model="downloadScenario.id"
              :options="DOWNLOAD_SCENARIOS"
              class="w-full"
              data-testid="download-scenario"
            />
          </Row>
          <Row :show="shows('dlFooter')" label="Download footer">
            <Seg v-model="dlFooter.id" label="Download footer" :options="DL_FOOTERS" />
          </Row>
          <Row :show="shows('connection')" label="Connection">
            <Seg v-model="connection.id" label="Connection" :options="CONNECTIONS" />
          </Row>
          <Row :show="shows('buildStart')" label="Build start">
            <Select
              v-model="buildStart.id"
              :options="BUILD_STARTS"
              class="w-full"
              data-testid="build-start"
            />
          </Row>
          <Row :show="shows('appRunsOn')" label="App runs on">
            <Seg v-model="appRunsOn.id" label="App runs on" :options="APP_RUNS_ON" />
          </Row>
          <Row :show="shows('openAnswer')" label="Open in ComfyUI answers">
            <Select v-model="openAnswer.id" :options="OPEN_ANSWERS" class="w-full" />
          </Row>
          <Row :show="when.tplCases.value" label="Can't-run case">
            <TplCasePick />
          </Row>
          <Row :show="shows('deployState')" label="Deploy state">
            <Select v-model="deployState" :options="DEPLOY_STATES" class="w-full" />
          </Row>
          <!-- Who is looking, and what is on this computer: two axes. A
               first-time user starts with no local install; a returning
               one may have none either (they work on Cloud). -->
          <Row label="User">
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
          </Row>
          <Row :show="shows('appsStage')" label="Apps stage">
            <Seg v-model="appsStage.id" label="Apps stage" :options="APPS_STAGES" />
          </Row>
          <Row label="Account">
            <Seg v-model="account" label="Account" :options="ACCOUNTS" />
          </Row>
          <Row v-if="liveAvailable" label="Data">
            <Seg v-model="dataSource" label="Data" :options="DATA_SOURCES" />
          </Row>
          <Row :show="shows('pageState')" label="Page state">
            <Select v-model="pageState.id" :options="PAGE_STATES" class="w-full" />
          </Row>
          <Row :show="shows('credits')" label="Credits state">
            <Select v-model="creditsState.id" :options="CREDITS_STATES" class="w-full" />
          </Row>
        </section>

        <!-- This page: only what changes the screen on view now. -->
        <section aria-label="This page" class="mt-6 flex flex-col">
          <GroupHead
            title="This page"
            :note="viewName"
            :changed="dirty(pageIds)"
            @reset="resetGroup(pageIds)"
          />
          <Row :show="!pageIds.length">
            <p class="text-ui text-subtle-foreground">Nothing to tweak on this page</p>
          </Row>
          <Row :show="shows('firstRun')" label="First run">
            <Select v-model="firstRun.id" :options="FIRST_RUNS" class="w-full" />
          </Row>
          <Row :show="shows('exampleLook')" label="Examples">
            <Select v-model="exampleLook.id" :options="EXAMPLE_LOOKS" class="w-full" />
          </Row>
          <Row :show="shows('homeArcMix')" label="Apps and templates">
            <Select v-model="homeArcMix.id" :options="HOME_ARC_MIXES" class="w-full" />
          </Row>
          <Row :show="shows('homeLayout')" label="Home layout">
            <Select v-model="homeLayout.id" :options="HOME_LAYOUTS" class="w-full" />
          </Row>
          <Row :show="shows('homeAgentInput')" label="Agent input">
            <Select v-model="homeAgentInput.id" :options="HOME_AGENT_INPUTS" class="w-full" />
          </Row>
          <Row :show="shows('homeRecents')" label="Recently used">
            <Select v-model="homeRecents.id" :options="HOME_RECENTS" class="w-full" />
          </Row>
          <Row :show="shows('exploreRows')" label="Explore">
            <Select v-model="exploreRows.id" :options="EXPLORE_ROWS" class="w-full" />
          </Row>
          <Row :show="shows('blankStart')" label="Blank canvas opens">
            <Select v-model="blankStart.id" :options="BLANK_STARTS" class="w-full" />
          </Row>
          <Row :show="shows('buildsAt')" label="Builds position">
            <Select v-model="buildsAt.id" :options="BUILDS_AT" class="w-full" />
          </Row>
          <Row :show="shows('appPage')" label="App page">
            <Select v-model="appPage.id" :options="APP_PAGE_LOOKS" class="w-full" />
          </Row>
          <Row :show="shows('appExamplesAt')" label="App examples">
            <Select v-model="appExamplesAt.id" :options="APP_EXAMPLES_AT" class="w-full" />
          </Row>
          <Row :show="shows('appToComfy')" label="App → ComfyUI extras">
            <Seg
              v-model="appToComfy.id"
              label="App → ComfyUI extras"
              :options="APP_TO_COMFY_EXTRAS"
            />
          </Row>
          <Row :show="shows('editorEntry')" label="Node editor entry">
            <Select v-model="editorEntry.id" :options="EDITOR_ENTRIES" class="w-full" />
          </Row>
          <Row :show="shows('templates')" label="Template cards">
            <Select v-model="templateStyle.id" :options="TEMPLATE_STYLES" class="w-full" />
          </Row>
          <Row :show="shows('tplDetails')" label="Template details">
            <Select v-model="tplDetails.id" :options="TPL_DETAILS" class="w-full" />
          </Row>
          <Row :show="shows('tplFeed')" label="Template feed">
            <Seg v-model="tplFeed.id" label="Template feed" :options="TPL_FEEDS" />
          </Row>
          <Row :show="shows('comfyTpl')" label="ComfyUI templates">
            <Select v-model="comfyTpl.id" :options="COMFY_TPLS" class="w-full" />
          </Row>
          <Row :show="shows('comfyTplLook')" label="ComfyUI template detail">
            <Seg
              v-model="comfyTplLook.id"
              label="ComfyUI template detail"
              :options="COMFY_TPL_LOOKS"
            />
          </Row>
          <Row :show="shows('buildCard')" label="Builds view">
            <Seg v-model="buildCard.id" label="Builds view" :options="BUILD_CARDS" />
          </Row>
          <Row :show="shows('buildPage')" label="Build page">
            <Select v-model="buildPage.id" :options="BUILD_PAGES" class="w-full" />
          </Row>
          <Row :show="shows('syncPrevious')">
            <div class="flex items-center justify-between gap-3">
              <span class="min-w-0 text-ui text-base-foreground">Sync with previous versions</span>
              <Switch
                :model-value="syncPrevious.id === 'on'"
                aria-label="Sync with previous versions"
                @update:model-value="syncPrevious.id = $event ? 'on' : 'off'"
              />
            </div>
            <span class="text-ui text-subtle-foreground"
              >Adds what Builds already has: Settings, build problems and Remote.</span
            >
          </Row>
          <Row :show="shows('assetsEverywhere')">
            <div class="flex items-center justify-between gap-3">
              <span class="min-w-0 text-ui text-base-foreground">Everywhere in Assets</span>
              <Switch
                :model-value="assetsEverywhere.id === 'on'"
                aria-label="Everywhere in Assets"
                @update:model-value="assetsEverywhere.id = $event ? 'on' : 'off'"
              />
            </div>
            <span class="text-ui text-subtle-foreground"
              >Adds Everywhere to the build picker: every running build at once.</span
            >
          </Row>
          <Row :show="shows('assetFolders')">
            <div class="flex items-center justify-between gap-3">
              <span class="min-w-0 text-ui text-base-foreground">Folders</span>
              <Switch
                :model-value="assetFoldersShown.id === 'on'"
                aria-label="Folders"
                @update:model-value="assetFoldersShown.id = $event ? 'on' : 'off'"
              />
            </div>
            <span class="text-ui text-subtle-foreground"
              >Folders in Assets, on Desktop and in ComfyUI's Assets tab.</span
            >
          </Row>
          <Row :show="shows('createLook')" label="Create look">
            <Select v-model="createLook.id" :options="CREATE_LOOKS" class="w-full" />
          </Row>
          <Row :show="shows('createInput')" label="Create input">
            <Seg v-model="createInput.id" label="Create input" :options="CREATE_INPUTS" />
          </Row>
          <Row :show="shows('composerSearch')" label="Composer search">
            <Seg v-model="composerSearch.id" label="Composer search" :options="COMPOSER_SEARCHES" />
          </Row>
          <Row :show="shows('agentEntry')" label="Agent entry">
            <Seg v-model="agentEntry.id" label="Agent entry" :options="AGENT_ENTRIES" />
          </Row>
          <Row :show="shows('agentOpens')" label="Agent opens">
            <Seg v-model="agentOpens.id" label="Agent opens" :options="AGENT_OPENS" />
          </Row>
          <Row :show="shows('composerPos')" label="Composer position">
            <Seg v-model="composerPos.id" label="Composer position" :options="COMPOSER_POSITIONS" />
          </Row>
          <Row :show="shows('graphHover')">
            <div class="flex items-center justify-between gap-3">
              <span class="min-w-0 text-ui text-base-foreground">Graph preview on hover</span>
              <Switch
                :model-value="graphHover.id === 'on'"
                aria-label="Graph preview on hover"
                @update:model-value="graphHover.id = $event ? 'on' : 'off'"
              />
            </div>
            <span class="text-ui text-subtle-foreground"
              >Pointing at a template or a recent shows its graph on the canvas.</span
            >
          </Row>
          <Row :show="shows('assetFolderLayout')" label="Folders layout">
            <Seg
              v-model="assetFolderLayout.id"
              label="Folders layout"
              :options="ASSET_FOLDER_LAYOUTS"
            />
            <span class="text-ui text-subtle-foreground">{{
              assetFolderLayout.id === 'tree'
                ? 'Tree sidebar: on Assets the sidebar folds to its rail, the folder tree beside it.'
                : 'Folders stay in Filters, as today.'
            }}</span>
          </Row>
          <Row :show="shows('rating')" label="Rating">
            <Seg v-model="ratingStyle.id" label="Rating" :options="RATING_STYLES" />
            <span class="text-ui text-subtle-foreground">{{
              ratingStyle.id === 'favorite'
                ? 'The star Assets has today: on or off.'
                : 'Tap the star, pick how many. Keys 1–5 rate the selection.'
            }}</span>
          </Row>
          <Row :show="shows('folderPicker')" label="Folder picker">
            <Seg v-model="folderPicker.id" label="Folder picker" :options="FOLDER_PICKERS" />
            <span class="text-ui text-subtle-foreground">{{
              folderPicker.id === 'filters'
                ? 'The folder sits with the other filters, as proposed.'
                : 'Its own pill beside the build, out of Filters: the first milestone.'
            }}</span>
          </Row>
          <Row :show="shows('folderDepth')" label="Folder depth">
            <Seg v-model="folderDepth.id" label="Folder depth" :options="FOLDER_DEPTHS" />
          </Row>
          <Row :show="shows('viewerShortcut')" label="Controls shortcut">
            <Seg
              v-model="viewerShortcut.id"
              label="Controls shortcut"
              :options="VIEWER_SHORTCUTS"
            />
            <span class="text-ui text-subtle-foreground"
              >EXR and 3D: a Controls button and the V key switch to the Controls tab and back; the
              button stays pressed while the tab is open. In the bottom bar by the zoom, or on the
              picture's corner.</span
            >
          </Row>
          <Row :show="shows('fullAssets')" label="Full Assets">
            <Seg v-model="fullAssets.id" label="Full Assets" :options="FULL_ASSETS" />
            <span class="text-ui text-subtle-foreground">{{
              fullAssets.id === 'home'
                ? "The panel's expand opens Home's Assets, on this build."
                : 'The panel grows into a tab beside the workflows.'
            }}</span>
          </Row>
          <Row :show="shows('cover')" label="Workflow cover">
            <Seg v-model="cover.id" label="Workflow cover" :options="COVERS" />
          </Row>
          <Row :show="shows('recentsCover')" label="Recents cover">
            <Seg v-model="recentsCover.id" label="Recents cover" :options="RECENTS_COVERS" />
          </Row>
          <Row :show="shows('homeTour')" label="Home tour">
            <div class="flex items-center gap-2">
              <Seg v-model="homeTour.id" label="Home tour" :options="HOME_TOUR_MODES" />
              <Button size="sm" data-testid="home-tour-replay" @click="replayHomeTour">
                Replay
              </Button>
            </div>
          </Row>
          <Row :show="shows('comfyLook')" label="ComfyUI">
            <Seg v-model="comfyLook.id" label="ComfyUI" :options="COMFY_LOOKS" />
            <span class="text-ui text-subtle-foreground">{{
              comfyLook.id === 'production'
                ? 'As it ships, plus Better Assets Phase 1. Inspect asset opens a tab.'
                : 'Our take on the new structure.'
            }}</span>
          </Row>
          <Row :show="shows('ports')"><NavOptionsTuner /></Row>
        </section>

        <!-- More: the screen simulator, the token knobs and the Figma
             Not the direction; only for reference. -->
        <details
          class="mar-tuner-more mt-6"
          :open="moreOpen"
          @toggle="moreOpen = ($event.target as HTMLDetailsElement).open"
        >
          <summary
            class="flex h-6 cursor-pointer list-none items-center gap-1.5 rounded-[5px] text-ui font-medium text-base-foreground outline-none focus-visible:ring-2 focus-visible:ring-border-focus [&::-webkit-details-marker]:hidden"
          >
            <span>More</span>
            <span class="font-normal text-subtle-foreground">· screen, surfaces</span>
            <span
              v-if="dirty(MORE)"
              class="size-1.5 shrink-0 rounded-full bg-muted-foreground"
              title="Changed from default"
              aria-label="Changed from default"
              role="img"
            />
            <button
              v-if="dirty(MORE)"
              type="button"
              class="ml-auto shrink-0 rounded-[5px] px-1 text-ui font-normal text-subtle-foreground outline-none hover:text-base-foreground focus-visible:ring-2 focus-visible:ring-border-focus"
              @click.prevent.stop="resetGroup(MORE)"
            >
              Reset
            </button>
          </summary>
          <div class="flex flex-col pt-1">
            <Row label="Screen">
              <div class="flex gap-1.5">
                <Select v-model="screen.id" :options="screenOptions" class="min-w-0 flex-1" />
                <Select v-model="zoomPick" :options="zoomOptions" class="w-22 shrink-0" />
              </div>
            </Row>
            <Row label="Colour">
              <Select v-model="screen.display" :options="displayOptions" class="w-full" />
            </Row>
            <Row v-if="LOOKS.length > 1" label="Look">
              <Select v-model="marLook.id" :options="LOOKS" class="w-full" />
            </Row>
            <Row v-if="DIRECTIONS.length > 1" label="UI">
              <Seg v-model="look.direction" label="UI" :options="DIRECTIONS" />
            </Row>
            <Row v-for="k in KNOBS" :key="k.key" :label="k.label">
              <Seg
                :label="k.label"
                :options="k.options"
                :model-value="tuning[k.key]"
                @update:model-value="(v) => set(k.key, v)"
              />
            </Row>
          </div>
        </details>
      </div>

      <!-- Share: a link that opens this screen with these tweaks, for
           anyone (mar/shareLink.ts). -->
      <footer v-if="can.design" class="shrink-0 border-t border-border-default px-4 pt-3 pb-4">
        <p class="mb-1.5 truncate text-ui text-subtle-foreground" :title="linkSays.all">
          Link opens {{ pageName }} · {{ linkSays.line }}
        </p>
        <input
          :value="linkUrl"
          readonly
          aria-label="Share link"
          class="mb-2.5 h-7 w-full truncate rounded-[7px] bg-secondary-background px-2 font-mono text-[11px] text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
          @focus="($event.target as HTMLInputElement).select()"
        />
        <div class="flex items-center justify-between gap-2">
          <Button variant="ghost" size="sm" class="-ml-2" @click="resetAll">Reset all</Button>
          <Button variant="secondary" size="sm" @click="copyLink">
            <Check v-if="copied" :size="13" />
            <Link v-else :size="13" />
            {{ copied ? 'Copied' : 'Copy link' }}
          </Button>
        </div>
      </footer>
    </aside>
  </Teleport>
</template>

<style scoped>
.mar-tuner-body {
  scrollbar-width: thin;
}
</style>
