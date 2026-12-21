import { computed } from 'vue'
import { building, appsProto, isStarter } from '../appFlow'
import { shownCredits } from '../account'
import { instances, isNewUser, proto } from '../useProto'
import { resetTuning, tuning } from './uiTuner'
import { surface } from './shell/surface'
import { marNav, marSideOn, marSidebarClosed } from './shell/marShell'
import { screen } from './screen'
// Graphite is applied on load.
import './palette'
import { cover, defaultCover, recentsCover } from './cover'
import { buildCard } from './pages/buildCard'
import { buildPage } from './build/buildPage'
import { syncPrevious } from './build/syncPrevious'
import { appToComfy, openAnswer } from './apps/appToComfy'
import { appRunsOn } from './apps/openAppInComfy'
import { assetsEverywhere } from './assets/assetsEverywhere'
import { folderDepth } from './assets/folderDepth'
import { assetFoldersShown } from './assets/assetFolderSwitch'
import { assetFolderLayout } from './assets/assetFolderLayout'
import { folderPicker } from './assets/folderPicker'
import { ratingStyle } from './assets/ratingStyle'
import { viewerOnScreen, viewerShortcut } from './assets/viewerShortcut'
import { fullAssets } from './graph/fullAssets'
import { can, hidesRecents } from '../milestones'
import { appsStage } from './apps/appsStage'
import { appExamplesAt, appPage } from './apps/appPage'
import { creditsState } from './credits'
import { p20 } from './p20/p20'
import { assetsTab, comfyLook } from './graph/comfyLook'
import { homeArcMix } from './userStates/homeArcMix'
import { firstTime, marUser, setUser } from './userStates/userState'
import { pageState } from './pages/pageState'
import { marOwns } from './pages/owns'
import { marLook } from './looks/looks'
import { PORTS, ports, type Port } from './navOptions'
import { dep, scenarioPick } from './deploy/deployData'
import { localSetup } from './setup/setupFlow'
import { tplCase } from './templateModal/templateData'
import { homeTour } from './homeTour/homeTour'
import { createLook, DEFAULT_CREATE_LOOK } from './create/createLook'
import { createInput } from './create/createInput'
import { composerSearch } from './create/composerSearch'
import { agentEntry } from './create/agentEntry'
import { composerPos } from './create/composerPos'
import { graphHover } from './create/graphHover'
import { simonAgent, simonSearch } from './create/simonSearch'
import { createScreen } from './create/createScreen'
import { blankStart } from './graph/blankStart'
import { newTabOpens } from './create/newTabOpens'
import { downloadScenario, templateDownloads } from './downloads/templateDownloads'
import { connection } from './offline/connection'
import { buildStart } from './build/comfyStart'
import { edgeCase } from './edge/edgeStore'
import { dlFooter } from './downloads/dlFooter'
import { exploreRows } from './home/exploreRows'
import {
  hasHomeSections,
  homeSections,
  homeSectionsAtDefault,
  defaultHomeSections
} from './home/homeSections'
import { homeUser } from './home/homeUser'
import { homeWfRow } from './home/homeWfRow'
import { homeLayout } from './home/homeLayout'
import { cardBadge } from './cardBadge'
import { tplDetails } from './templateModal/tplDetails'
import { tplFeed } from './templateModal/tplFeed'
import { comfyTplLook } from './graph/comfyTplLook'
import { comfyTpl } from './graph/comfyTpl'
import { comfyTemplates } from './graph/graphOpen'
import { tplM3Look } from './templateModal/tplM3Look'
import { detailPanel } from './details/detailPanel'
import {
  catalogName,
  ownAssetsName,
  ownBuildsName,
  ownWorkflowsName,
  sidebarSections
} from './shell/sidebarSections'
import { tplNav } from './shell/tplNav'
import { appAssetDetailOnScreen, assetDetailLook } from './assets/assetDetailLook'

/**
 * UI Playground: when each tweak changes what's on screen, so the panel
 * (UiTuner.vue) only offers it then. Each predicate follows the code that
 * reads the tweak; keep them in step when a tweak moves to a new place.
 */

// Where the window is: a build's graph, an app opened full screen, or the
// app shell (sidebar and pages) with Home and the libraries.
export const inGraph = computed(() => !appsProto.front && proto.activeTab !== 'home')
const onCanvas = computed(() => inGraph.value && !createScreen.open)
export const inShell = computed(
  () => proto.activeTab === 'home' && !appsProto.front && proto.viewAs !== 'client'
)
const sidebarShown = computed(() => inShell.value && !building.value && !marSidebarClosed.value)
const onPage = computed(() => inShell.value && !proto.detail)

const homePage = computed(() => inShell.value && proto.page === 'overview')
export const onHome = computed(() => homePage.value && !proto.detail)
// A Figma layout (More › Figma explorations) replaces the returning Home.
const noLocal = computed(() => !instances.value.some((i) => i.kind === 'local'))
/** First-time user before any local install: the first-run Home (MarHomeV10). */
const firstRunPage = computed(() => homePage.value && firstTime.value && noLocal.value)
export const onFirstRun = computed(() => firstRunPage.value && !proto.detail)

const LIBRARY = [
  'explore',
  'hub-workflows',
  'hub-apps',
  'workflows',
  'apps',
  'assets',
  'projects',
  'spaces',
  'favorites'
]
const OFFLINE_PAGES = ['overview', 'explore', 'apps', 'hub-workflows', 'hub-apps']
const CATALOG_PAGES = ['explore', 'hub-workflows', 'hub-apps']
const NO_BUILD_START = ['apps', 'assets']

/** The predicates, one per tweak that depends on the screen. */
export const when = {
  // What an app can do by stage: only on the app's own screen.
  appsStage: computed(
    () => can.value.exploreApps && !!appsProto.front && isStarter(appsProto.front)
  ),
  // How an app's page looks: on the app's own screen too.
  appPage: computed(
    () => can.value.exploreApps && (!!appsProto.front || proto.page.startsWith('app:'))
  ),
  // Where its examples sit: on the app's own screen, in the Hub editor.
  appExamplesAt: computed(() => can.value.exploreApps && !!appsProto.front),
  appToComfy: computed(() => can.value.exploreApps && !!appsProto.front),
  openAnswer: computed(() => can.value.exploreApps && !!appsProto.front),
  appRunsOn: computed(() => can.value.exploreApps && !!appsProto.front),
  // Milestone 3's Home: how the arc shows apps and workflows.
  homeArcMix: computed(
    () => onHome.value && can.value.explore && !can.value.release && !can.value.library
  ),
  exploreRows: computed(
    () =>
      onHome.value &&
      can.value.onboarding &&
      !can.value.release &&
      !can.value.library &&
      !onFirstRun.value &&
      homeArcMix.id === 'tabs'
  ),
  homeSections: computed(() => onHome.value && hasHomeSections() && !onFirstRun.value),
  homeUser: computed(() => onHome.value && can.value.library && !onFirstRun.value),
  homeWfRow: computed(() => onHome.value && can.value.library && !onFirstRun.value),
  homeLayout: computed(() => onHome.value && hasHomeSections() && !onFirstRun.value),
  // Badges on the cards of the catalog pages.
  cardBadge: computed(
    () => onPage.value && can.value.library && CATALOG_PAGES.includes(proto.page)
  ),
  // Rows or photos on the Builds page (milestone 1 shows only rows).
  buildCard: computed(
    () => onPage.value && proto.milestone >= 3 && ['environments', 'instances'].includes(proto.page)
  ),
  // A build's page, in the Builds milestone (later ones keep their tabs).
  buildPage: computed(
    () => onPage.value && proto.page.startsWith('environment:') && !can.value.breadcrumb
  ),
  // Past the Builds milestone: the Builds list and a build's pages.
  syncPrevious: computed(
    () =>
      onPage.value &&
      can.value.breadcrumb &&
      (['environments', 'instances'].includes(proto.page) || proto.page.startsWith('environment:'))
  ),
  // Workflow cards with a cover: a build's page, Workflows and Home's recents.
  cover: computed(
    () =>
      onPage.value &&
      ((proto.page.startsWith('environment:') && !can.value.catalogPages) ||
        proto.page === 'workflows' ||
        (proto.page === 'overview' && !can.value.onboarding))
  ),
  recentsCover: computed(
    () =>
      !can.value.catalogPages &&
      !hidesRecents.value &&
      ((onHome.value && can.value.onboarding) ||
        (createScreen.open && (createLook.id === 'V15' || createLook.id === 'V17')))
  ),
  homeTour: computed(() => onHome.value && can.value.onboarding),
  createLook: computed(() => can.value.onboarding && createScreen.open),
  graphHover: computed(() => can.value.onboarding && createScreen.open && createLook.id === 'V15'),
  searchTweaks: computed(() => can.value.futureVision && createScreen.open),
  simonSearch: computed(() => onHome.value || createScreen.open),
  simonAgent: computed(() => (onHome.value || createScreen.open) && simonSearch.id === 'on'),
  blankStart: computed(() => can.value.onboarding && (createScreen.open || inGraph.value)),
  newTabOpens: computed(
    () => can.value.library && (createScreen.open || inGraph.value || onHome.value)
  ),
  pageState: computed(() => inShell.value && (LIBRARY.includes(proto.page) || marOwns(proto.page))),
  // Desktop's Assets page.
  assetsEverywhere: computed(() => onPage.value && proto.page === 'assets'),
  // The star on a card: Desktop's Assets page and ComfyUI's tab.
  rating: computed(() => (onPage.value && proto.page === 'assets') || assetsTab.open),
  // Where the folder is picked: Desktop's Assets page.
  folderPicker: computed(() => onPage.value && proto.page === 'assets'),
  // ComfyUI's Assets tab, where folders live.
  assetFolders: computed(
    () => (onPage.value && proto.page === 'assets') || (assetsTab.open && assetsTab.on)
  ),
  assetFolderLayout: computed(
    () => onPage.value && proto.page === 'assets' && can.value.onboarding
  ),
  folderDepth: computed(
    () =>
      (assetFoldersShown.id === 'on' &&
        ((onPage.value && proto.page === 'assets') || (assetsTab.open && assetsTab.on))) ||
      (assetFolderLayout.id === 'tree' &&
        onPage.value &&
        proto.page === 'assets' &&
        can.value.onboarding)
  ),
  viewerShortcut: computed(() => viewerOnScreen.count > 0),
  // ComfyUI (Proposal): where the Assets panel's expand button goes.
  fullAssets: computed(() => onCanvas.value && comfyLook.id === 'proposal'),
  // Credits: the sidebar foot; Tabs has no sidebar.
  credits: computed(() => sidebarShown.value && !!shownCredits.value && marNav.id !== 'tabs'),
  graph: onCanvas,
  // The Deploy as API modal (deploy/MarDeployModal.vue), while it's open.
  deployState: computed(() => Boolean(proto.deploying)),
  // The template modal (templateModal/MarTemplateModal.vue), while it's open.
  wfCase: computed(() => proto.detail?.kind === 'template' && !can.value.onboarding),
  dlFooter: computed(() => can.value.onboarding && proto.detail?.kind === 'template'),
  tplDetails: computed(
    () => proto.detail?.kind === 'template' || proto.detail?.kind === 'workflow'
  ),
  tplFeed: computed(() => proto.detail?.kind === 'template'),
  tplM3Look: computed(
    () => can.value.library && proto.detail?.kind === 'template' && tplDetails.id !== 'main'
  ),
  sidebarSections: computed(
    () =>
      can.value.library &&
      sidebarShown.value &&
      proto.mode === 'create' &&
      !proto.detail &&
      appAssetDetailOnScreen.count === 0
  ),
  tplNav: computed(
    () =>
      can.value.library &&
      sidebarShown.value &&
      proto.mode === 'create' &&
      !proto.detail &&
      appAssetDetailOnScreen.count === 0
  ),
  assetDetailLook: computed(() => can.value.appAssets && appAssetDetailOnScreen.count > 0),
  detailPanel: computed(
    () =>
      can.value.library &&
      ((proto.detail?.kind === 'template' && tplDetails.id !== 'main') ||
        comfyTemplates.open ||
        appAssetDetailOnScreen.count > 0)
  ),
  comfyTpl: computed(() => comfyTemplates.open),
  comfyTplLook: computed(() => comfyTemplates.open),
  downloadScenario: computed(
    () =>
      can.value.onboarding &&
      (proto.detail?.kind === 'template' ||
        (inShell.value && CATALOG_PAGES.includes(proto.page)) ||
        templateDownloads.list.length > 0)
  ),
  connection: computed(
    () =>
      inGraph.value ||
      !!appsProto.front ||
      !!proto.detail ||
      createScreen.open ||
      (inShell.value && OFFLINE_PAGES.includes(proto.page))
  ),
  buildStart: computed(
    () => onCanvas.value || (inShell.value && !NO_BUILD_START.includes(proto.page))
  ),
  edgeCase: computed(() => can.value.design),
  tplCases: computed(
    () =>
      can.value.onboarding &&
      (proto.detail?.kind === 'template' || (inShell.value && CATALOG_PAGES.includes(proto.page)))
  ),
  // Nav options (NavOptionsTuner.vue): each switch acts on the Floating
  // sidebar and the Tabs bar, each in its own situation.
  ports: computed(() => inShell.value && (marSideOn.value || marNav.id === 'tabs'))
}

export const PORT_WHEN: Record<Port, () => boolean> = {
  navAccount: () => !proto.signedIn,
  navDocs: () => proto.mode === 'build',
  firstRunNav: () => isNewUser.value
}
export const shownPorts = computed(() =>
  when.ports.value ? PORTS.filter((p) => PORT_WHEN[p.key]()) : []
)

const DETAIL_NAMES: Record<NonNullable<typeof proto.detail>['kind'], string> = {
  template: 'Template details',
  workflow: 'Workflow details'
}

const PAGE_NAMES: Record<string, string> = {
  overview: 'Home',
  explore: 'Explore',
  tutorials: 'Learn',
  workflows: 'Workflows',
  apps: 'Apps',
  assets: 'Assets',
  environments: 'Builds',
  instances: 'Builds',
  projects: 'Projects',
  spaces: 'Spaces',
  favorites: 'Favorites',
  settings: 'Settings',
  agent: 'Agent',
  'build-overview': 'Build · Overview',
  deployments: 'Deployments',
  router: 'Models',
  logs: 'Logs',
  keys: 'API keys'
}
const libraryPageNames = (): Record<string, string> => ({
  workflows: ownWorkflowsName.value,
  assets: ownAssetsName.value,
  environments: ownBuildsName.value,
  instances: ownBuildsName.value,
  'hub-workflows': catalogName.value,
  'hub-apps': 'Apps'
})
const PREFIXES: [string, string][] = [
  ['project:', 'Project'],
  ['space:', 'Space'],
  ['environment:', 'Build'],
  ['deployment:', 'Deployment'],
  ['app:', 'App']
]

/** The current screen's name, for "This page · …". */
export const pageName = computed(() => {
  if (appsProto.front) return 'App'
  if (createScreen.open) return 'Create'
  if (inGraph.value) return 'Graph editor'
  const p = proto.page
  if (firstRunPage.value) return 'Home · first run'
  const named =
    (can.value.library ? libraryPageNames()[p] : undefined) ??
    PAGE_NAMES[p] ??
    PREFIXES.find(([k]) => p.startsWith(k))?.[1]
  if (named) return named
  return p.charAt(0).toUpperCase() + p.slice(1).replace(/-/g, ' ')
})

export const viewName = computed(() =>
  proto.detail ? DETAIL_NAMES[proto.detail.kind] : pageName.value
)

/** A tweak's default (what it loads with when nothing is saved) and how to
 *  go back to it. The defaults copy the stores' own; Reset never changes
 *  them. */
export interface Tweak {
  isDefault: () => boolean
  reset: () => void
}
export const TUNING_DEFAULTS: Record<string, string> = {
  radius: 'default',
  contrast: 'default'
}
export const LOCAL_SETUP_DEFAULTS = {
  mode: 'off',
  machine: 'ready',
  cards: 'glow',
  scope: 'next',
  onboarding: 'oneclick',
  after: 'ready',
  card: 'top',
  os: 'mac',
  gpu: 'nvidia',
  nodes: 'off'
} as const
export const SCREEN_DEFAULTS = { id: 'fit', zoom: 1, display: 'true' } as const
const P20_DEFAULTS: Record<string, string> = {
  recent: 'cards',
  spaces: 'plain',
  news: 'banner',
  builds: 'off',
  pulse: 'off',
  panel: 'none',
  density: 'default',
  rail: 'plain'
}
const one = <T extends { id: string }>(s: T, def: T['id']): Tweak => ({
  isDefault: () => s.id === def,
  reset: () => (s.id = def)
})

export const TWEAKS = {
  user: {
    isDefault: () => marUser.user === 'returning' && marUser.local === 'several',
    reset: () => setUser('returning')
  },
  account: {
    isDefault: () => proto.signedIn,
    reset: () => (proto.signedIn = true)
  },
  surface: one(surface, 'desktop'),
  appsStage: one(appsStage, 'm1'),
  appPage: one(appPage, 'hub'),
  appExamplesAt: one(appExamplesAt, 'tabs'),
  appToComfy: one(appToComfy, 'off'),
  openAnswer: one(openAnswer, 'auto'),
  appRunsOn: one(appRunsOn, 'cloud'),
  homeArcMix: one(homeArcMix, 'tabs'),
  exploreRows: one(exploreRows, 'switch'),
  homeSections: {
    isDefault: homeSectionsAtDefault,
    reset: () => (homeSections.id = defaultHomeSections())
  },
  homeUser: one(homeUser, 'new'),
  homeWfRow: one(homeWfRow, 'one'),
  homeLayout: one(homeLayout, 'current'),
  cardBadge: one(cardBadge, 'off'),
  tplDetails: one(tplDetails, 'checklist'),
  tplFeed: one(tplFeed, 'off'),
  tplM3Look: one(tplM3Look, 'new'),
  sidebarSections: one(sidebarSections, 'yourWork'),
  tplNav: one(tplNav, 'separate'),
  assetDetailLook: one(assetDetailLook, 'aligned'),
  detailPanel: one(detailPanel, 'improved'),
  comfyTpl: one(comfyTpl, 'home'),
  comfyTplLook: one(comfyTplLook, 'desktop'),
  // The milestone picks the cover (cover.ts): the canvas, then the image.
  cover: {
    isDefault: () => cover.id === defaultCover(),
    reset: () => (cover.id = defaultCover())
  },
  recentsCover: one(recentsCover, 'generic'),
  homeTour: one(homeTour, 'auto'),
  createLook: one(createLook, DEFAULT_CREATE_LOOK),
  blankStart: one(blankStart, 'empty'),
  newTabOpens: one(newTabOpens, 'create'),
  createInput: one(createInput, 'agent'),
  composerSearch: one(composerSearch, 'router'),
  agentEntry: one(agentEntry, 'current'),
  composerPos: one(composerPos, 'bottom'),
  graphHover: one(graphHover, 'off'),
  simonSearch: one(simonSearch, 'on'),
  simonAgent: one(simonAgent, 'on'),
  buildCard: one(buildCard, 'rows'),
  buildPage: one(buildPage, 'production'),
  syncPrevious: one(syncPrevious, 'off'),
  assetsEverywhere: one(assetsEverywhere, 'off'),
  assetFolders: one(assetFoldersShown, 'off'),
  assetFolderLayout: one(assetFolderLayout, 'off'),
  rating: one(ratingStyle, 'stars'),
  folderPicker: one(folderPicker, 'filters'),
  folderDepth: one(folderDepth, 'few'),
  viewerShortcut: one(viewerShortcut, 'bar'),
  fullAssets: one(fullAssets, 'home'),
  pageState: one(pageState, 'live'),
  credits: one(creditsState, 'active'),
  wfCase: one(tplCase, 'catalog'),
  downloadScenario: one(downloadScenario, 'normal'),
  dlFooter: one(dlFooter, 'button'),
  connection: one(connection, 'online'),
  buildStart: one(buildStart, 'starts'),
  edgeCase: one(edgeCase, 'off'),
  // The modal opens on Configure (or Needs upload for an unreleased version).
  deployState: {
    isDefault: () => !proto.deploying || ['configure', 'needs-publish'].includes(dep.scenario),
    reset: () => {
      if (proto.deploying) scenarioPick.want = 'configure'
    }
  },
  comfyLook: one(comfyLook, 'proposal'),
  ports: {
    isDefault: () => PORTS.every((p) => !ports[p.key]),
    reset: () => PORTS.forEach((p) => (ports[p.key] = false))
  },
  // Local setup: Today's toast until the proposal is switched on; the
  // proposal opens on the one-click install, as setupFlow.ts and the link do.
  localSetup: {
    isDefault: () =>
      Object.entries(LOCAL_SETUP_DEFAULTS).every(
        ([k, v]) => (localSetup as Record<string, unknown>)[k] === v
      ),
    reset: () => Object.assign(localSetup, LOCAL_SETUP_DEFAULTS)
  },
  look: one(marLook, 'current'),
  knobs: {
    isDefault: () =>
      Object.entries(TUNING_DEFAULTS).every(
        ([k, v]) => (tuning as Record<string, string>)[k] === v
      ),
    reset: resetTuning
  },
  screen: {
    isDefault: () =>
      screen.id === SCREEN_DEFAULTS.id &&
      screen.zoom === SCREEN_DEFAULTS.zoom &&
      screen.display === SCREEN_DEFAULTS.display,
    reset: () => Object.assign(screen, SCREEN_DEFAULTS)
  },
  p20: {
    isDefault: () =>
      Object.entries(P20_DEFAULTS).every(([k, v]) => (p20 as Record<string, string>)[k] === v),
    reset: () => Object.assign(p20, P20_DEFAULTS)
  }
} satisfies Record<string, Tweak>
export type TweakId = keyof typeof TWEAKS
