import { computed, watch } from 'vue'
import { proto, type Page } from './useProto'
import { appsProto } from './appFlow'

/**
 * The roadmap from today's Desktop to the Builder, one prototype variant per
 * milestone (the Prototype menu). Each milestone adds to the one before.
 *
 *   0  Today      - Desktop as it ships on main: its dashboard and title bar.
 *   1  Design     - the new design system; the dashboard (and what it and
 *                   its menus open) restyled, same layout. Instances still.
 *   2  Builds     - instances and builds become one concept, "Builds": a
 *                   sidebar of builds (All builds is the landing), a page per
 *                   build, the workspace switcher at the sidebar's foot.
 *   3  Breadcrumb - the title bar's new layout, a breadcrumb in every window:
 *                   Builds › build ⌄. Each build opens in its own window.
 *   4  Home       - Home leads the sidebar: first run (example workflows,
 *                   Cloud or this computer) and returning (examples, recent).
 * 4.5  Explore apps - Explore arrives, leading with apps people can run
 *                   (use cases); an app opens in a tab, as its user. Shown
 *                   as "5" in the menu; the later ones are shown one up.
 *                   (The value stays 4.5 so every `m >= n` check holds.)
 * 4.7  Explore    - Milestone 3: Explore, the Hub's apps and workflows
 *                   in one place (Apps moves inside it). Shown as "6".
 *   5  Recents    - the person's own work: Recently used on Home and the
 *                   Workflows library, beside Assets.
 *   6  Learn      - Learn and Search arrive, with the Build lens (deploy
 *                   builds as APIs).
 *   7  One window - the long-term vision: builds open in the same window,
 *                   switched from the breadcrumb, still running.
 *   8  Projects   - future: work organised in projects, each bound to a
 *                   build; Workflows, Apps and Assets libraries.
 *   9  Spaces     - future: isolated, branded client spaces the studio
 *                   publishes apps and workflows into (admin / client view).
 *  10  Agent      - future: a third lens beside Create and Build, where an
 *                   agent makes workflows and apps from a prompt; Home
 *                   gains the prompt box.
 * 8.5  Latest & Onboarding - where the onboarding from Home to ComfyUI is
 *                   reworked: Projects, with no Create / Build switch, one
 *                   unified sidebar and Builds last in Libraries. Listed
 *                   last; the value keeps every `m >= n` check of Projects.
 *
 * Every milestone from 1 on is drawn in the New UI (mar/). A milestone only
 * decides what is there, never how it looks.
 */
export const OTHER_VERSIONS = 'Other versions'

export const MILESTONES = [
  { value: '8.3', label: 'M1 · v1.2.0 (Nov 20)' },
  { value: '8.4', label: 'M2 · v1.2.3 (Nov 30)' },
  { value: '8.6', label: 'M3 · Next (Dec 7)' },
  { value: '10', label: 'Future vision' },
  { value: '4.5', label: 'Old 5 · Explore apps', group: OTHER_VERSIONS },
  { value: '4.7', label: 'Old 6 · Explore', group: OTHER_VERSIONS },
  { value: '5', label: 'Old 7 · Recents & Assets', group: OTHER_VERSIONS },
  { value: '6', label: 'Old 8 · Learn & Builder', group: OTHER_VERSIONS },
  { value: '7', label: 'Old 9 · One window', group: OTHER_VERSIONS },
  { value: '8', label: 'Old 10 · Projects (future)', group: OTHER_VERSIONS },
  { value: '9', label: 'Old 11 · Spaces (future)', group: OTHER_VERSIONS },
  { value: '8.5', label: 'Draft · templates-only Workflows/Apps', group: OTHER_VERSIONS }
]

const DEFAULT_MILESTONE = '8.6'

const isListed = (m: number): boolean => MILESTONES.some((x) => Number(x.value) === m)

export function toListedMilestone(value: string | number | null | undefined): number {
  const m = Number(value)
  return isListed(m) ? m : Number(DEFAULT_MILESTONE)
}

// Each run of the app opens on the default milestone; within a run (a
// reload included) it stays on the one picked.
const MILESTONE_KEY = 'comfy.design.milestone'
// A shared link can open on one milestone: ?milestone=4.7 (Milestone 3).
const fromUrl = new URLSearchParams(location.search).get('milestone')
proto.milestone = toListedMilestone(
  (fromUrl && isListed(Number(fromUrl)) ? fromUrl : null) ?? sessionStorage.getItem(MILESTONE_KEY)
)
watch(
  () => proto.milestone,
  (m) => {
    if (!isListed(m)) proto.milestone = toListedMilestone(m)
    else sessionStorage.setItem(MILESTONE_KEY, String(m))
  },
  { flush: 'sync' }
)

const FIRST_LAUNCH = (m: number): boolean => m === 8.3
const ONBOARDING = (m: number): boolean => FIRST_LAUNCH(m) || m === 8.4 || m === 8.5 || m === 8.6
const RELEASE = (m: number): boolean => FIRST_LAUNCH(m) || m === 8.4
const LIBRARY = (m: number): boolean => m === 8.6
const FUTURE_VISION = (m: number): boolean => m === 10
const APP_ASSETS = (m: number): boolean => m === 8.4 || m === 8.6

/** What the current milestone has. */
export const can = computed(() => {
  const m = proto.milestone
  return {
    /** Milestone 1: the new design system (the app chrome too). */
    design: m >= 1,
    /** Milestone 2: the Builds sidebar and pages, "build" everywhere. */
    builds: m >= 2,
    breadcrumb: m >= 3,
    home: m >= 4,
    /** Explore, leading with apps; apps open in their own tabs. */
    exploreApps: m >= 4.5,
    /** The person's own workflows: the library and Recently used. */
    workflows: m >= 5,
    /** Explore (Milestone 3), with the Hub's apps and workflows; Learn two after. */
    explore: m >= 4.7,
    /** A build's page: About and Update as one Overview tab, then Assets & Models. */
    buildOverview: m >= 4.7,
    learn: m >= 6,
    /** Search (⌘K) comes with Learn, not with Explore. */
    search: m >= 6,
    builder: m >= 6,
    /** The Create / Build switch: Latest & Onboarding drops it for one sidebar. */
    lensSwitch: m >= 6 && !ONBOARDING(m) && !FUTURE_VISION(m),
    onboarding: ONBOARDING(m),
    library: LIBRARY(m),
    nativeTemplatesOnly: LIBRARY(m),
    release: RELEASE(m),
    createOpensBuild: RELEASE(m),
    createSplit: RELEASE(m) || LIBRARY(m),
    v1: FIRST_LAUNCH(m),
    catalogPages: ONBOARDING(m) && !LIBRARY(m),
    oneWindow: m >= 7,
    projects: m >= 8,
    showsProjects: m >= 8 && !ONBOARDING(m),
    spaces: m >= 9,
    agent: m >= 10,
    futureVision: FUTURE_VISION(m),
    appAssets: APP_ASSETS(m),
    assetsExtras: !APP_ASSETS(m)
  }
})

/** Where the launcher lands: Home once there is one, else All builds. */
export function landingPage(): Page {
  return can.value.home ? 'overview' : 'environments'
}

// Projects and Spaces follow the milestone.
watch(
  can,
  (c) => {
    proto.projects = c.projects
    proto.spaces = c.spaces
  },
  { immediate: true }
)

// Switching milestones starts fresh on its landing page, with nothing open.
watch(
  () => proto.milestone,
  () => {
    proto.tabs = []
    appsProto.tabs = []
    appsProto.front = ''
    proto.activeTab = 'home'
    proto.mode = 'create'
    proto.page = landingPage()
  }
)

// Opening on a milestone without Home lands on All builds.
if (!can.value.home && proto.page === 'overview') proto.page = 'environments'
