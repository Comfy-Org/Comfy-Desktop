<script setup lang="ts">
import { computed, ref } from 'vue'
import { useResizeObserver } from '@vueuse/core'
import Greeting from '../parts/Greeting.vue'
import PromptBox from '../parts/PromptBox.vue'
import WhatsNew from './WhatsNew.vue'
import LaunchBanner from './LaunchBanner.vue'
import LaunchesRow from '../parts/LaunchesRow.vue'
import MarStartOriginal from './MarStartOriginal.vue'
import StarterCards from '../parts/StarterCards.vue'
import MarSpacesRow from './MarSpacesRow.vue'
import MarBuildsRow from './MarBuildsRow.vue'
import ExampleArc from './userStates/ExampleArc.vue'
import HomeLoadFailed from './offline/HomeLoadFailed.vue'
import { offline } from './offline/connection'
import HomeArcMix from './userStates/HomeArcMix.vue'
import AppStrip from './home/AppStrip.vue'
import { arcApps } from './userStates/arcItems'
import { firstTime } from './userStates/userState'
import { EXAMPLES, runExample, type Example } from './userStates/examples'
import HomeInstall from './setup/HomeInstall.vue'
import {
  cardInBuilds,
  flow,
  homeOpen,
  installingBehind,
  installPending,
  setupOn
} from './setup/setupFlow'
import { SPACES } from '../spaces'
import { onCloud } from './shell/surface'
import { p20 } from './p20/p20'
import FilmstripRow from './p20/FilmstripRow.vue'
import TableRow from './p20/TableRow.vue'
import SpotlightCarousel from './p20/SpotlightCarousel.vue'
import GradientSpacesRow from './p20/GradientSpacesRow.vue'
import BuildHealthRow from './p20/BuildHealthRow.vue'
import Button from '../ui/Button.vue'
import ScrollRow from '../ui/ScrollRow.vue'
import SectionHeader from '../ui/SectionHeader.vue'
import BuildPill from './BuildPill.vue'
import CreateMenu from './CreateMenu.vue'
import WorkflowCard from './WorkflowCard.vue'
import { active as parts } from './marParts'
import { allWorkflows } from '../gallery'
import MarOpenBuildButton from './MarOpenBuildButton.vue'
import {
  activeInstance,
  go,
  hostActions,
  instanceById,
  instances,
  openDetail,
  proto,
  recentInstances
} from '../useProto'
import type { ProtoInstance } from '../mock'
import { can, hidesRecents } from '../milestones'
import { ownWorkflowsName } from './shell/sidebarSections'
import { shownName } from '../account'
import { TEMPLATES, thumb } from '../mock'
import { mock } from './assets/mock'
import { recentsCover } from './cover'
import MarHomeTour from './homeTour/MarHomeTour.vue'
import HomeSectionHeader from './HomeSectionHeader.vue'
import { openOwnWorkflow } from './workflows/openOwn'
import NewWorkflowTile from './NewWorkflowTile.vue'
import { openCreate, openWorkflow, startWithAgentAsk } from './create/createScreen'
import SmartSearch from './create/SmartSearch.vue'
import { agentStart, type AgentAnswer } from './create/looks/v07Agent'
import { onHome } from './tunerContext'
import { search } from './search/search'
import { hasHomeSections, shownHomeSections, type HomeSectionId } from './home/homeSections'
import { lastOutput } from './create/smartSearch'
import { homeHidesPersonal } from './home/homeUser'
import HomeFit from './home/HomeFit.vue'
import { homeLayout, isAltLayout, type AltLayout, type FitLayout } from './home/homeLayout'
import HomeAlt from './home/alt/HomeAlt.vue'

/**
 * Home: which version of each section shows is picked in marParts.ts. What
 * it holds follows the milestone.
 */
function openInNewTab(env: ProtoInstance, workflow: string): void {
  if (env.kind === 'cloud' && !proto.signedIn) return hostActions.launch(env, workflow)
  proto.detail = null
  proto.activeInstanceId = env.id
  const id = `tab-${Date.now()}`
  proto.tabs.push({ id, title: env.name, instanceId: env.id, workflow })
  proto.activeTab = id
}

const noLocal = computed(() => !instances.value.some((i) => i.kind === 'local'))
// First run: a first-time user before any local install (UI Playground ›
// User and Local install). A returning user with no local install (on
// Cloud) gets the returning Home; a first-time user with a fresh build
// gets it too, with examples where their work will go.
// Signed in, Home greets the account by its first name (the real one when
// there is one); signed out it stays generic.
const greeting = computed(() => {
  if (can.value.release) return "Welcome. Let's create!"
  const first = proto.signedIn ? shownName.value?.split(' ')[0] : ''
  if (firstTime.value || homeHidesPersonal.value)
    return first ? `Welcome, ${first}. Let's create!` : "Welcome to Comfy. Let's create!"
  return first ? `Welcome back, ${first}. Let's create!` : "Let's create!"
})
const firstRun = computed(() => firstTime.value && noLocal.value)
// Home first, Local picked and not installed yet: the install waits (or
// runs) on its card, with the apps under it (setup/HomeInstall.vue). Open
// ComfyUI never shows before there is one. With the card only, the rest
// that needs ComfyUI waits: the prompt, which could only run on Comfy
// Cloud, and the first-run examples. With pick to install they stay.
// With the card in Builds (UI Playground › Local setup › Install card) the
// Home is the usual one: the apps, then Builds with the install as its
// first build.
const gated = computed(() => installPending.value && !homeOpen.value && !cardInBuilds.value)
const builds = computed(() => recentInstances.value.slice(0, 3))
const pickedOpenId = ref('')
const openTarget = computed(
  () => recentInstances.value.find((i) => i.id === pickedOpenId.value) ?? activeInstance.value
)
// The top keeps the same room whether or not a build is installing: the
// Home never changes height between states.
const tight = computed(() => parts.value.top === 'tight')
const homeQuery = ref('')
const homeSearch = ref<InstanceType<typeof SmartSearch>>()
const homeSearching = computed(() => !!homeSearch.value?.shown)
const sectioned = computed(() => hasHomeSections())
const smartOnHome = computed(
  () =>
    can.value.onboarding &&
    !can.value.release &&
    !can.value.agent &&
    !gated.value &&
    (!sectioned.value || shownHomeSections.value.includes('search'))
)
const searchLeads = computed(() => !sectioned.value || shownHomeSections.value[0] === 'search')
function setHomeSearch(el: unknown): void {
  homeSearch.value = (el as InstanceType<typeof SmartSearch> | null) ?? undefined
}

function homeAsk(a: AgentAnswer): void {
  startWithAgentAsk(agentStart(a.prompt))
}

function homeSearchKey(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || !homeQuery.value) return
  e.preventDefault()
  homeQuery.value = ''
}

const tourActive = computed(
  () =>
    can.value.onboarding &&
    !homeSearching.value &&
    onHome.value &&
    proto.mode === 'create' &&
    !(flow.open && flow.takeover) &&
    !installingBehind.value &&
    !proto.detail &&
    !proto.deploying &&
    !search.open
)
const recentsCoverKind = computed(() => (can.value.onboarding ? recentsCover.id : undefined))

// Example workflows as compact rows (Exploration 17): photo, title, what it does.
const EXAMPLE_ART = [1, 2, 3, 4, 5].map((n) => mock(`home-example-${n}`))
const exampleRows = computed(() =>
  TEMPLATES.filter((t) => t.kind === 'graph')
    .slice(0, 5)
    .map((t, i) => {
      const [title, what] = t.title.split(':').map((x) => x.trim())
      return { id: t.id, title: title!, what: what ?? t.category, src: EXAMPLE_ART[i]! }
    })
)

// Apps used lately (samples), in minutes ago like a workflow's age.
const USED_APPS: { x: Example; age: number; when: string }[] = [
  { x: EXAMPLES[3]!, age: 30, when: '30 min ago' },
  { x: EXAMPLES[0]!, age: 1440, when: 'Yesterday' },
  { x: EXAMPLES[2]!, age: 4320, when: '3 days ago' }
]

type Recent = {
  id: string
  src: string
  output?: string
  title: string
  meta: string
  when: string
  age: number
  app?: boolean
  open: () => void
}
const recent = computed<Recent[]>(() =>
  hidesRecents.value
    ? []
    : [
        ...allWorkflows.value.map((w): Recent => {
          const env = w.envId ? instanceById(w.envId) : undefined
          return {
            id: w.id,
            // The workflow's own picture, the one it has everywhere.
            src: thumb(w.thumbId),
            output: lastOutput(w),
            title: w.name.replace(/\.json$/, ''),
            meta: env?.name ?? '',
            when: w.modified,
            age: w.age,
            open: () =>
              can.value.library
                ? openOwnWorkflow(w)
                : can.value.onboarding && env
                  ? openInNewTab(env, w.name.replace(/\.json$/, ''))
                  : openDetail('workflow', w.id)
          }
        }),
        // With the own workflows (Recents & Assets), the apps used lately mix in.
        ...(can.value.workflows && !can.value.onboarding && !firstTime.value
          ? USED_APPS.map(
              ({ x, age, when }): Recent => ({
                id: `app-${x.app}`,
                src: x.after,
                title: x.label,
                meta: 'App',
                when,
                age,
                app: true,
                open: () => runExample(x)
              })
            )
          : [])
      ]
        .sort((a, b) => a.age - b.age)
        .slice(0, 8)
)
const recentsFirst = computed(() => can.value.exploreApps)
const homeEl = ref<HTMLElement>()
const paneWidth = ref(0)
useResizeObserver(
  () => (recentsFirst.value ? homeEl.value?.parentElement : undefined),
  ([entry]) => (paneWidth.value = entry?.contentRect.width ?? 0)
)
const homeStyle = computed(() =>
  recentsFirst.value && paneWidth.value ? { '--mar-pane': `${paneWidth.value}px` } : undefined
)
const RECENT_COLUMNS = 5
const COMPACT_RECENT_COLUMNS = 6
const COMPACT_RECENT_MIN = 168
const recentColumns = computed(() => (can.value.library ? COMPACT_RECENT_COLUMNS : RECENT_COLUMNS))
const recentMin = computed(() => (can.value.library ? COMPACT_RECENT_MIN : undefined))
const recentHasRoom = computed(() => recent.value.length < recentColumns.value)
const shortWhen = (when: string): string =>
  when
    .replace(/^yesterday$/i, '1d')
    .replace(/^(\d+)\s*min(ute)?s?\s+ago$/i, '$1m')
    .replace(/^(\d+)\s*hours?\s+ago$/i, '$1h')
    .replace(/^(\d+)\s*days?\s+ago$/i, '$1d')
const recentWhen = (when: string): string => (can.value.library ? shortWhen(when) : when)
const allWorkflowsTip = computed(() =>
  can.value.library ? ownWorkflowsName.value : 'All workflows'
)
const recentsHidden = computed(() => can.value.catalogPages)
const fitMode = computed(() => {
  const id = homeLayout.id
  if (id === 'current' || !sectioned.value || gated.value || firstRun.value) return null
  if ((installPending.value || flow.ready) && !cardInBuilds.value) return null
  return id
})
const altMode = computed<AltLayout | null>(() =>
  fitMode.value && isAltLayout(fitMode.value) ? fitMode.value : null
)
const fitOnly = computed<FitLayout | null>(() =>
  fitMode.value && !isAltLayout(fitMode.value) ? fitMode.value : null
)
const fitSections = computed(() =>
  shownHomeSections.value.filter((id: HomeSectionId) => {
    if (id === 'search') return smartOnHome.value
    if (id === 'recents') return recent.value.length > 0 && !homeHidesPersonal.value
    if (id === 'builds') return !onCloud.value
    return true
  })
)
const fitRecent = computed(() => recent.value.map((r) => ({ ...r, when: recentWhen(r.when) })))
const flowSections = computed(() =>
  shownHomeSections.value.filter((id: HomeSectionId) => {
    if (id === 'search') return smartOnHome.value && !searchLeads.value
    if (id === 'recents') return recent.value.length > 0 && !homeHidesPersonal.value
    if (id === 'builds') return !onCloud.value
    return true
  })
)
</script>

<template>
  <div class="mar-top-actions absolute top-3.5 right-4 z-10 flex items-center gap-2">
    <!-- Open ComfyUI comes back with the build; the top card carries it
         while it is there, the Builds card does not. -->
    <CreateMenu v-if="!can.onboarding && !installPending && (!flow.ready || cardInBuilds)" />
    <MarOpenBuildButton
      v-if="can.v1 && openTarget && !installPending"
      :target="openTarget"
      pick-only
      @pick="pickedOpenId = $event.id"
    />
  </div>
  <div
    ref="homeEl"
    class="mar-home mx-auto min-h-full w-full max-w-300 px-10 pb-16"
    :class="[recentsFirst && 'is-recents-first', fitMode && 'is-fit']"
    :style="homeStyle"
  >
    <!-- First run or not, the top is the same: the greeting and the prompt
         sit where a returning user finds them. -->
    <section v-if="!fitMode" :class="['flex flex-col', tight ? 'pt-14 pb-4' : 'pt-12 pb-4']">
      <div :class="['flex flex-1 flex-col', !tight ? 'justify-center pt-10' : '']">
        <Greeting :text="greeting" :class="['mar-greeting', tight ? 'mb-4! pt-0!' : '']" />
        <!-- One line tall; while you type it grows over what's below. -->
        <div v-if="can.agent && !gated" class="mar-prompt-slot">
          <PromptBox target class="mar-prompt" />
        </div>
        <div v-else-if="smartOnHome && searchLeads" class="mar-smart-slot">
          <SmartSearch
            :ref="setHomeSearch"
            v-model="homeQuery"
            list-id="home-smart-list"
            compact
            @key="homeSearchKey"
            @ask="homeAsk"
            @workflow="openWorkflow"
          />
        </div>
        <template v-if="!firstRun">
          <BuildHealthRow v-if="p20.builds === 'health'" />
          <div v-if="parts.builds === 'mar'" class="mx-auto mt-8 w-full max-w-210">
            <div class="mb-2.5 flex items-center justify-between px-1">
              <span class="text-sm text-muted-foreground">Or launch ComfyUI</span>
              <Button variant="link" size="sm" @click="go('environments')">All builds</Button>
            </div>
            <div class="grid grid-cols-3 gap-2">
              <BuildPill v-for="i in builds" :key="i.id" :inst="i" />
            </div>
          </div>
        </template>
      </div>
    </section>

    <!-- First run: the same sections, filled with ways to start instead of
         your work. -->
    <!-- Home first: Local was picked on Run on, so the install waits here. -->
    <HomeInstall v-if="(installPending || flow.ready) && !cardInBuilds" />
    <template v-if="gated"></template>
    <MarStartOriginal v-else-if="firstRun && !cardInBuilds" />
    <HomeAlt
      v-else-if="altMode"
      :mode="altMode"
      :greeting
      :sections="fitSections"
      :recent="fitRecent"
      :cover-kind="recentsCoverKind"
    >
      <template #search>
        <SmartSearch
          :ref="setHomeSearch"
          v-model="homeQuery"
          list-id="home-smart-list"
          compact
          @key="homeSearchKey"
          @ask="homeAsk"
          @workflow="openWorkflow"
        />
      </template>
    </HomeAlt>
    <HomeFit
      v-else-if="fitOnly"
      :mode="fitOnly"
      :greeting
      :sections="fitSections"
      :recent="fitRecent"
      :cover-kind="recentsCoverKind"
    >
      <template #search>
        <SmartSearch
          :ref="setHomeSearch"
          v-model="homeQuery"
          list-id="home-smart-list"
          compact
          @key="homeSearchKey"
          @ask="homeAsk"
          @workflow="openWorkflow"
        />
      </template>
    </HomeFit>
    <div v-else-if="sectioned" class="mar-home-flow">
      <template v-for="id in flowSections" :key="id">
        <div v-if="id === 'search'" class="mar-smart-slot" data-home-section="search">
          <SmartSearch
            :ref="setHomeSearch"
            v-model="homeQuery"
            list-id="home-smart-list"
            compact
            @key="homeSearchKey"
            @ask="homeAsk"
            @workflow="openWorkflow"
          />
        </div>
        <section v-else-if="id === 'recents'" data-home-section="recents">
          <HomeSectionHeader
            title="Recently used"
            :link-tip="allWorkflowsTip"
            add-label="New workflow"
            @open="go('workflows')"
          />
          <FilmstripRow v-if="p20.recent === 'filmstrip'" />
          <TableRow v-else-if="p20.recent === 'table'" />
          <ScrollRow
            v-else
            :columns="recentColumns"
            :min="recentMin"
            class="mar-recent-row"
            :class="can.library && 'is-compact'"
          >
            <WorkflowCard
              v-for="r in recent"
              :key="r.id"
              :src="r.src"
              :title="r.title"
              :meta="r.meta"
              :right="recentWhen(r.when)"
              :app="r.app"
              :cover-kind="recentsCoverKind"
              @open="r.open()"
            />
            <NewWorkflowTile v-if="recentHasRoom" @open="openCreate()" />
          </ScrollRow>
        </section>
        <HomeArcMix
          v-else-if="id === 'workflows' || id === 'apps'"
          full
          :only="id"
          :data-home-section="id"
        />
        <MarBuildsRow v-else-if="id === 'builds'" data-home-section="builds" />
      </template>
    </div>
    <div v-else>
      <!-- The Apps stage: the apps arc leads for everyone from Milestone 2
           on; from Milestone 3 Apps | Workflows tabs sit over it (layout in
           UI Playground › Apps and templates). -->
      <template v-if="!recentsFirst">
        <HomeArcMix v-if="can.explore" class="mt-6" />
        <HomeLoadFailed v-else-if="can.exploreApps && offline" class="mt-6" />
        <ExampleArc v-else-if="can.exploreApps" class="mt-6" />
        <MarBuildsRow v-if="!onCloud" />
      </template>
      <!-- A first-time user with a build: nothing of theirs yet, so the
           examples take Recently used's place (UI Playground › First-time
           examples). Not once the apps arc leads the Home (Milestone 2):
           it would be the same arc twice. -->
      <section v-if="firstTime && !recent.length && !setupOn && !can.exploreApps" class="mt-10">
        <SectionHeader
          class="mar-sec"
          title="Start from an example"
          :link="can.explore ? 'All examples' : undefined"
          @link="go('explore')"
        >
          <template #controls>
            <span
              class="inline-flex h-5 items-center rounded-full bg-secondary-background px-2 text-sm text-muted-foreground"
              >{{ EXAMPLES.length }}</span
            >
          </template>
        </SectionHeader>
        <ExampleArc />
      </section>
      <section v-if="parts.examples === 'mar'" class="mx-auto mt-8 w-full max-w-180">
        <SectionHeader
          class="mar-sec"
          title="Example workflows"
          :link="can.explore ? 'All examples' : undefined"
          @link="go('explore')"
        >
          <template #controls>
            <span
              class="inline-flex h-5 items-center rounded-full bg-secondary-background px-2 text-sm text-muted-foreground"
              >{{ TEMPLATES.length }}</span
            >
          </template>
        </SectionHeader>
        <StarterCards />
      </section>

      <!-- Milestone 2 is apps only: Recently used comes back with Workflows
           (Recents & Assets), apps and workflows together. -->
      <section
        v-if="!recentsHidden && recent.length && (can.workflows || !can.exploreApps)"
        :class="recentsFirst ? 'mt-6' : 'mt-10'"
      >
        <HomeSectionHeader
          v-if="can.onboarding"
          title="Recently used"
          link-tip="All workflows"
          add-label="New workflow"
          :add="recentHasRoom ? 'never' : 'always'"
          @open="go('workflows')"
          @add="openCreate()"
        />
        <SectionHeader
          v-else
          class="mar-sec"
          title="Recently used"
          :link="can.workflows ? 'All workflows' : undefined"
          @link="go('workflows')"
        />
        <FilmstripRow v-if="p20.recent === 'filmstrip'" />
        <TableRow v-else-if="p20.recent === 'table'" />
        <ScrollRow v-else :columns="RECENT_COLUMNS" class="mar-recent-row">
          <WorkflowCard
            v-for="r in recent"
            :key="r.id"
            :src="r.src"
            :title="r.title"
            :meta="r.meta"
            :right="r.when"
            :app="r.app"
            :cover-kind="recentsCoverKind"
            @open="r.open()"
          />
          <NewWorkflowTile v-if="can.onboarding && recentHasRoom" @open="openCreate()" />
        </ScrollRow>
      </section>

      <template v-if="recentsFirst">
        <div :class="recentsHidden ? 'mt-6' : 'mt-10'">
          <HomeArcMix v-if="can.explore" full />
          <HomeLoadFailed v-else-if="offline" />
          <AppStrip v-else :items="arcApps()" data-home-tour="apps-carousel" @all="go('apps')" />
        </div>
        <MarBuildsRow v-if="!onCloud" />
      </template>

      <section v-if="parts.examples === 'rows'" class="mt-10">
        <SectionHeader
          class="mar-sec"
          title="Example workflows"
          :link="can.explore ? 'All examples' : undefined"
          @link="go('explore')"
        >
          <template #controls>
            <span class="text-xs leading-5 text-subtle-foreground">{{ TEMPLATES.length }}</span>
          </template>
        </SectionHeader>
        <div class="grid grid-cols-5 gap-3">
          <button
            v-for="e in exampleRows"
            :key="e.id"
            type="button"
            class="mar-surface flex min-w-0 items-center gap-3 rounded-card p-2 text-left outline-none focus-visible:ring-2 focus-visible:ring-border-focus"
            @click="openDetail('template', e.id)"
          >
            <img :src="e.src" alt="" class="size-12 shrink-0 rounded-control object-cover" />
            <span class="min-w-0">
              <span class="block truncate text-sm font-medium">{{ e.title }}</span>
              <span class="block truncate text-xs leading-5 text-subtle-foreground">{{
                e.what
              }}</span>
            </span>
          </button>
        </div>
      </section>
    </div>

    <!-- What's new waits for the Builder: at Explore & Learn the apps lead. -->
    <template v-if="can.builder && !can.onboarding">
      <SpotlightCarousel v-if="p20.news === 'spotlight'" />
      <WhatsNew v-else-if="parts.news === 'mar'" />
      <LaunchBanner v-else-if="parts.news === 'banner'" />
      <LaunchesRow v-else />
    </template>
    <!-- Spaces only once there are some: a first-time user has none (the
         sidebar invites them to make one). -->
    <template v-if="can.spaces && proto.signedIn && SPACES.length">
      <GradientSpacesRow v-if="p20.spaces === 'gradient'" />
      <MarSpacesRow v-else />
    </template>
  </div>
  <div
    v-if="!fitMode"
    aria-hidden="true"
    class="pointer-events-none sticky bottom-0 -mt-32 h-32 bg-[linear-gradient(to_top,var(--color-content-background)_15%,transparent)]"
  />
  <MarHomeTour v-if="can.onboarding" :active="tourActive" />
</template>

<style>
:root .proto-ui.proto-ui.proto-ui .mar-home .mar-smart-slot {
  display: flex;
  width: 100%;
  max-width: 840px;
  flex-direction: column;
  align-items: center;
  margin: 14px auto 24px;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .mar-smart-slot > .v15-ask {
  margin-top: 0;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .mar-smart-slot [role='group'] {
  background: none;
  backdrop-filter: none;
}
:root .proto-ui.proto-ui.proto-ui .mar-home.is-fit {
  max-width: 1760px;
  padding-top: 0;
  padding-inline: clamp(24px, 2.6vw, 56px);
  padding-bottom: 0;
}
:root[data-mar-ui='on'] .proto-ui .proto-main.proto-main.proto-main:has(> .mar-home.is-fit) {
  padding-top: 0;
}
.mar-home-flow {
  display: flex;
  flex-direction: column;
  gap: 40px;
  margin-top: 24px;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .mar-home-flow > * {
  margin-top: 0;
}
:root .proto-ui.proto-ui.proto-ui .mar-home .mar-home-flow > .mar-smart-slot {
  margin: 0 auto;
}
</style>
