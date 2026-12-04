import { DIRECTIONS } from '../../look'
import { liveAvailable } from '../../prototypeOptions'
import { can } from '../../milestones'
import { KNOBS, tuning } from '../uiTuner'
import { onCloud } from '../shell/surface'
import { DISPLAYS, SCREENS, screen } from '../screen'
import { COVERS, RECENTS_COVERS } from '../cover'
import { BUILD_CARDS } from '../pages/buildCard'
import { BUILD_PAGES } from '../build/buildPage'
import { FOLDER_VIEWS, folderView } from '../assets/folderView'
import { RATING_STYLES } from '../assets/ratingStyle'
import { FOLDER_DEPTHS } from '../assets/folderDepth'
import { VIEWER_SHORTCUTS } from '../assets/viewerShortcut'
import { createLook } from '../create/createLook'
import { CREATE_LOOKS } from '../create/looks'
import { CREATE_INPUTS, createInput } from '../create/createInput'
import { COMPOSER_SEARCHES, composerSearch } from '../create/composerSearch'
import { AGENT_OPENS } from '../create/agentOpens'
import { AGENT_ENTRIES } from '../create/agentEntry'
import {
  AGENT_BLOCKS,
  AGENT_CREDITS,
  AGENT_PANELS,
  CREDITS_POPOVER,
  ASK_OPENS,
  askOpensOf,
  BESIDE_ROUTES,
  homeAgent,
  WORKFLOW_CARDS
} from '../homeAgent/homeAgent'
import { BUILD_PICKERS } from '../homeAgent/buildPicker'
import { SUB_SCENARIOS } from '../homeAgent/subagents'
import { COMPOSER_POSITIONS } from '../create/composerPos'
import { FULL_ASSETS } from '../graph/fullAssets'
import { APPS_STAGES } from '../apps/appsStage'
import { APP_EXAMPLES_AT, APP_PAGE_LOOKS } from '../apps/appPage'
import { APP_TO_COMFY_EXTRAS, OPEN_ANSWERS } from '../apps/appToComfy'
import { APP_RUNS_ON } from '../apps/openAppInComfy'
import { CREDITS_STATES } from '../credits'
import { CANT_RUN_CASES, WF_CASES } from '../templateModal/templateData'
import { DOWNLOAD_SCENARIOS } from '../downloads/templateDownloads'
import { DL_FOOTERS } from '../downloads/dlFooter'
import { CONNECTIONS } from '../offline/connection'
import { BUILD_STARTS } from '../build/comfyStart'
import { EDGE_CASES } from '../edge/edgeStore'
import { COMFY_LOOKS } from '../graph/comfyLook'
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
  localSetup
} from '../setup/setupFlow'
import { HOME_ARC_MIXES } from '../userStates/homeArcMix'
import { EXPLORE_ROWS } from '../home/exploreRows'
import { HOME_SECTIONS } from '../home/homeSections'
import { HOME_USERS } from '../home/homeUser'
import { HOME_WF_ROWS } from '../home/homeWfRow'
import { CATALOG_NAME } from '../shell/catalogNames'
import { TPL_DETAILS } from '../templateModal/tplDetails'
import { TPL_FEEDS } from '../templateModal/tplFeed'
import { TPL_M3_LOOKS } from '../templateModal/tplM3Look'
import { SIDEBAR_SECTIONS } from '../shell/sidebarSections'
import { TPL_NAVS } from '../shell/tplNav'
import { ASSET_DETAIL_LOOKS } from '../assets/assetDetailLook'
import { DETAIL_PANELS } from '../details/detailPanel'
import { COMFY_TPL_LOOKS } from '../graph/comfyTplLook'
import { COMFY_TPLS } from '../graph/comfyTpl'
import { BLANK_STARTS } from '../graph/blankStart'
import { NEW_TAB_OPENS } from '../create/newTabOpens'
import { MAR_USERS } from '../userStates/userState'
import { PAGE_STATES } from '../pages/pageState'
import { LOOKS } from '../looks/looks'
import { SCENARIOS } from '../deploy/deployData'
import { PORTS } from '../navOptions'
import { HOME_TOUR_MODES } from '../homeTour/homeTour'
import {
  LOCAL_SETUP_DEFAULTS,
  SCREEN_DEFAULTS,
  TUNING_DEFAULTS,
  TWEAKS,
  shownPorts,
  when,
  type TweakId
} from '../tunerContext'
import { START_AT, startAt } from './startAt'
import { inVersion } from './scope'

export const GROUPS = [
  { id: 'global', title: 'App & sidebar' },
  { id: 'account', title: 'Account & user' },
  { id: 'states', title: 'States & edge cases' },
  { id: 'home', title: 'Home' },
  { id: 'create', title: 'Create' },
  { id: 'search', title: 'Search & agent' },
  { id: 'templates', title: 'Templates' },
  { id: 'apps', title: 'Apps' },
  { id: 'comfy', title: 'ComfyUI' },
  { id: 'assets', title: 'Assets' },
  { id: 'builds', title: 'Builds & setup' },
  { id: 'homeAgent', title: 'Homepage Agent' },
  { id: 'look', title: 'Screen & look' }
] as const
export type GroupId = (typeof GROUPS)[number]['id']

export interface TunerEntry {
  key: string
  label: string
  group: GroupId
  options?: readonly { label: string }[]
  stack?: boolean
  applies?: () => boolean
  available?: () => boolean
  isDefault?: () => boolean
  reset?: () => void
}

const tweak = (id: TweakId): Pick<TunerEntry, 'isDefault' | 'reset'> => ({
  isDefault: TWEAKS[id].isDefault,
  reset: TWEAKS[id].reset
})

type SetupKey = keyof typeof LOCAL_SETUP_DEFAULTS
const setupField = (k: SetupKey): Pick<TunerEntry, 'isDefault' | 'reset'> => ({
  isDefault: () => localSetup[k] === LOCAL_SETUP_DEFAULTS[k],
  reset: () => Object.assign(localSetup, { [k]: LOCAL_SETUP_DEFAULTS[k] })
})
const onDesktop = (): boolean => can.value.design && !onCloud.value
const inSetup = (): boolean => startAt.value === 'onboarding'
const nextScope = (): boolean => onDesktop() && localSetup.scope === 'next'

const smartLook = (): boolean =>
  createLook.id === 'V16' || (createLook.id === 'V15' && composerSearch.id !== 'simple')
const futureVision = (): boolean => can.value.futureVision
const searchHere = (): boolean => when.searchTweaks.value

/** Homepage Agent's switches (prototypeOptions' groups), as Playground rows:
 *  `ha:<group key>`, drawn by TunerControl from the same models. */
const homeAgentOn = (): boolean => can.value.homeAgent
/** Rows that only matter past M1: the routes on M3, the panel on M2 and M3. */
const M3_ONLY = ['ha:handoffRoute', 'ha:subagents']
const NOT_M1 = ['ha:agentPanel']
const HOME_AGENT_ENTRIES_ROWS: TunerEntry[] = [
  { key: 'ha:askOpens', label: 'Ask the agent opens', options: ASK_OPENS },
  { key: 'ha:subagents', label: 'Subagents', options: SUB_SCENARIOS },
  { key: 'ha:handoffRoute', label: 'Hand-off route', options: BESIDE_ROUTES },
  { key: 'ha:workflowCard', label: 'Workflow card', options: WORKFLOW_CARDS },
  { key: 'ha:agentPanel', label: 'Agent panel', options: AGENT_PANELS },
  { key: 'ha:agentState', label: 'Agent state', options: AGENT_BLOCKS },
  { key: 'ha:agentCredits', label: 'Agent credits', options: AGENT_CREDITS },
  { key: 'ha:buildPicker', label: 'Build picker', options: BUILD_PICKERS },
  { key: 'ha:creditsPopover', label: 'Agent credits popover', options: CREDITS_POPOVER }
].map((e) => ({
  ...e,
  group: 'homeAgent' as const,
  available: M3_ONLY.includes(e.key)
    ? () => homeAgentOn() && askOpensOf() === 'beside'
    : NOT_M1.includes(e.key)
      ? () => homeAgentOn() && !homeAgent.m4Handoff
      : homeAgentOn
}))

export const ENTRIES: TunerEntry[] = [
  ...HOME_AGENT_ENTRIES_ROWS,
  {
    key: 'surface',
    label: 'Surface',
    group: 'global',
    options: [{ label: 'Desktop' }, { label: 'Cloud' }],
    available: () => can.value.home,
    ...tweak('surface')
  },
  { key: 'startAt', label: 'Start at', group: 'global', options: START_AT, available: onDesktop },
  {
    key: 'ports',
    label: 'Nav options',
    group: 'global',
    options: PORTS,
    stack: true,
    applies: () => shownPorts.value.length > 0,
    available: () => shownPorts.value.length > 0,
    ...tweak('ports')
  },
  {
    key: 'sidebarSections',
    label: 'Sidebar sections',
    group: 'global',
    options: SIDEBAR_SECTIONS,
    applies: () => when.sidebarSections.value,
    available: () => can.value.library,
    ...tweak('sidebarSections')
  },
  {
    key: 'tplNav',
    label: 'Templates in sidebar',
    group: 'global',
    options: TPL_NAVS,
    applies: () => when.tplNav.value,
    available: () => can.value.library,
    ...tweak('tplNav')
  },
  {
    key: 'data',
    label: 'Data',
    group: 'global',
    options: [{ label: 'Mock' }, { label: 'Mine' }],
    available: () => liveAvailable
  },
  {
    key: 'connection',
    label: 'Connection',
    group: 'global',
    options: CONNECTIONS,
    applies: () => when.connection.value,
    available: () => when.connection.value,
    ...tweak('connection')
  },

  { key: 'user', label: 'User', group: 'account', options: MAR_USERS, ...tweak('user') },
  {
    key: 'account',
    label: 'Account',
    group: 'account',
    options: [{ label: 'Signed in' }, { label: 'Signed out' }],
    ...tweak('account')
  },
  {
    key: 'credits',
    label: 'Credits',
    group: 'account',
    options: CREDITS_STATES,
    applies: () => when.credits.value,
    ...tweak('credits')
  },

  {
    key: 'edgeCase',
    label: 'Edge case',
    group: 'states',
    options: EDGE_CASES,
    applies: () => when.edgeCase.value,
    ...tweak('edgeCase')
  },
  {
    key: 'pageState',
    label: 'Page state',
    group: 'states',
    options: PAGE_STATES,
    applies: () => when.pageState.value,
    ...tweak('pageState')
  },

  {
    key: 'homeArcMix',
    label: 'Apps and templates',
    group: 'home',
    options: HOME_ARC_MIXES,
    applies: () => when.homeArcMix.value,
    available: () => when.homeArcMix.value,
    ...tweak('homeArcMix')
  },
  {
    key: 'homeSections',
    label: 'Home sections',
    group: 'home',
    options: HOME_SECTIONS,
    stack: true,
    applies: () => when.homeSections.value,
    available: () => when.homeSections.value,
    ...tweak('homeSections')
  },
  {
    key: 'homeUser',
    label: 'Home user',
    group: 'home',
    options: HOME_USERS,
    applies: () => when.homeUser.value,
    available: () => can.value.library,
    ...tweak('homeUser')
  },
  {
    key: 'homeWfRow',
    label: `${CATALOG_NAME} on Home`,
    group: 'home',
    options: HOME_WF_ROWS,
    applies: () => when.homeWfRow.value,
    available: () => can.value.library,
    ...tweak('homeWfRow')
  },
  {
    key: 'ccc',
    label: 'CCC mock',
    group: 'home',
    applies: () => when.homeUser.value,
    available: () => can.value.library
  },
  {
    key: 'exploreRows',
    label: 'Explore',
    group: 'home',
    options: EXPLORE_ROWS,
    applies: () => when.exploreRows.value,
    available: () => when.exploreRows.value,
    ...tweak('exploreRows')
  },
  {
    key: 'recentsCover',
    label: 'Recents cover',
    group: 'home',
    options: RECENTS_COVERS,
    applies: () => when.recentsCover.value,
    available: () => when.recentsCover.value,
    ...tweak('recentsCover')
  },
  {
    key: 'homeTour',
    label: 'Home tour',
    group: 'home',
    options: HOME_TOUR_MODES,
    applies: () => when.homeTour.value,
    available: () => when.homeTour.value,
    ...tweak('homeTour')
  },

  {
    key: 'createLook',
    label: 'Create look',
    group: 'create',
    options: CREATE_LOOKS,
    applies: () => when.createLook.value,
    ...tweak('createLook')
  },
  {
    key: 'composerSearch',
    label: 'Search style',
    group: 'search',
    options: COMPOSER_SEARCHES,
    stack: true,
    available: futureVision,
    applies: () => searchHere() && (createLook.id === 'V15' || createLook.id === 'V16'),
    ...tweak('composerSearch')
  },
  {
    key: 'agentEntry',
    label: 'Ask the agent',
    group: 'search',
    options: AGENT_ENTRIES,
    stack: true,
    available: futureVision,
    applies: () => searchHere() && (createLook.id === 'V15' || createLook.id === 'V16'),
    ...tweak('agentEntry')
  },
  {
    key: 'agentOpens',
    label: 'Agent opens',
    group: 'search',
    options: AGENT_OPENS,
    available: futureVision,
    applies: () => searchHere() && (createInput.id === 'agent' || smartLook()),
    ...tweak('agentOpens')
  },
  {
    key: 'createInput',
    label: 'Simple field',
    group: 'search',
    options: CREATE_INPUTS,
    available: futureVision,
    applies: () => searchHere() && !smartLook(),
    ...tweak('createInput')
  },
  {
    key: 'composerPos',
    label: 'Composer position',
    group: 'search',
    options: COMPOSER_POSITIONS,
    available: futureVision,
    applies: () => searchHere() && createLook.id === 'V07',
    ...tweak('composerPos')
  },
  {
    key: 'simonSearch',
    label: "Simon's search data",
    group: 'search',
    options: [{ label: 'On' }, { label: 'Off' }],
    applies: () => when.simonSearch.value,
    ...tweak('simonSearch')
  },
  {
    key: 'simonAgent',
    label: 'Ask the agent row',
    group: 'search',
    options: [{ label: 'On' }, { label: 'Off' }],
    applies: () => when.simonAgent.value,
    ...tweak('simonAgent')
  },
  {
    key: 'graphHover',
    label: 'Graph preview on hover',
    group: 'create',
    options: [{ label: 'On' }, { label: 'Off' }],
    applies: () => when.graphHover.value,
    ...tweak('graphHover')
  },
  {
    key: 'newTabOpens',
    label: 'New tab opens',
    group: 'create',
    options: NEW_TAB_OPENS,
    stack: true,
    applies: () => when.newTabOpens.value,
    available: () => can.value.library,
    ...tweak('newTabOpens')
  },
  {
    key: 'blankStart',
    label: 'Blank canvas opens',
    group: 'create',
    options: BLANK_STARTS,
    applies: () => when.blankStart.value,
    ...tweak('blankStart')
  },

  {
    key: 'tplDetails',
    label: 'Template details',
    group: 'templates',
    options: TPL_DETAILS,
    applies: () => when.tplDetails.value,
    ...tweak('tplDetails')
  },
  {
    key: 'tplM3Look',
    label: 'Workflow details',
    group: 'templates',
    options: TPL_M3_LOOKS,
    applies: () => when.tplM3Look.value,
    available: () => can.value.library,
    ...tweak('tplM3Look')
  },
  {
    key: 'detailPanel',
    label: 'Details panels',
    group: 'templates',
    options: DETAIL_PANELS,
    applies: () => when.detailPanel.value,
    available: () => can.value.library,
    ...tweak('detailPanel')
  },
  {
    key: 'tplFeed',
    label: 'Template feed',
    group: 'templates',
    options: TPL_FEEDS,
    applies: () => when.tplFeed.value,
    ...tweak('tplFeed')
  },
  {
    key: 'wfCase',
    label: 'Workflow case',
    group: 'templates',
    options: WF_CASES,
    applies: () => when.wfCase.value,
    ...tweak('wfCase')
  },
  {
    key: 'tplCases',
    label: "Can't-run case",
    group: 'templates',
    options: CANT_RUN_CASES,
    applies: () => when.tplCases.value
  },
  {
    key: 'downloadScenario',
    label: 'Model download',
    group: 'templates',
    options: DOWNLOAD_SCENARIOS,
    applies: () => when.downloadScenario.value,
    ...tweak('downloadScenario')
  },
  {
    key: 'dlFooter',
    label: 'Download footer',
    group: 'templates',
    options: DL_FOOTERS,
    applies: () => when.dlFooter.value,
    ...tweak('dlFooter')
  },

  {
    key: 'appsStage',
    label: 'Apps stage',
    group: 'apps',
    options: APPS_STAGES,
    stack: true,
    applies: () => when.appsStage.value,
    ...tweak('appsStage')
  },
  {
    key: 'appPage',
    label: 'App page',
    group: 'apps',
    options: APP_PAGE_LOOKS,
    applies: () => when.appPage.value,
    ...tweak('appPage')
  },
  {
    key: 'appExamplesAt',
    label: 'App examples',
    group: 'apps',
    options: APP_EXAMPLES_AT,
    applies: () => when.appExamplesAt.value,
    ...tweak('appExamplesAt')
  },
  {
    key: 'appToComfy',
    label: 'App → ComfyUI extras',
    group: 'apps',
    options: APP_TO_COMFY_EXTRAS,
    applies: () => when.appToComfy.value,
    ...tweak('appToComfy')
  },
  {
    key: 'openAnswer',
    label: 'Open in ComfyUI answers',
    group: 'apps',
    options: OPEN_ANSWERS,
    applies: () => when.openAnswer.value,
    ...tweak('openAnswer')
  },
  {
    key: 'appRunsOn',
    label: 'App runs on',
    group: 'apps',
    options: APP_RUNS_ON,
    applies: () => when.appRunsOn.value,
    ...tweak('appRunsOn')
  },

  {
    key: 'comfyLook',
    label: 'ComfyUI',
    group: 'comfy',
    options: COMFY_LOOKS,
    applies: () => when.graph.value,
    ...tweak('comfyLook')
  },
  {
    key: 'comfyTpl',
    label: 'ComfyUI templates',
    group: 'comfy',
    options: COMFY_TPLS,
    applies: () => when.comfyTpl.value,
    ...tweak('comfyTpl')
  },
  {
    key: 'comfyTplLook',
    label: 'ComfyUI template detail',
    group: 'comfy',
    options: COMFY_TPL_LOOKS,
    stack: true,
    applies: () => when.comfyTplLook.value,
    ...tweak('comfyTplLook')
  },
  {
    key: 'fullAssets',
    label: 'Full Assets',
    group: 'comfy',
    options: FULL_ASSETS,
    applies: () => when.fullAssets.value,
    ...tweak('fullAssets')
  },
  {
    key: 'deployState',
    label: 'Deploy state',
    group: 'comfy',
    options: SCENARIOS,
    applies: () => when.deployState.value,
    ...tweak('deployState')
  },

  {
    key: 'folderView',
    label: 'Folders',
    group: 'assets',
    options: FOLDER_VIEWS,
    applies: () => when.folderPicker.value,
    isDefault: () => folderView.value === 'off',
    reset: () => (folderView.value = 'off')
  },
  {
    key: 'assetDetailLook',
    label: 'Asset detail',
    group: 'assets',
    options: ASSET_DETAIL_LOOKS,
    applies: () => when.assetDetailLook.value,
    available: () => can.value.appAssets,
    ...tweak('assetDetailLook')
  },
  {
    key: 'assetsEverywhere',
    label: 'Everywhere in Assets',
    group: 'assets',
    options: [{ label: 'On' }, { label: 'Off' }],
    applies: () => when.assetsEverywhere.value,
    ...tweak('assetsEverywhere')
  },
  {
    key: 'rating',
    label: 'Rating',
    group: 'assets',
    options: RATING_STYLES,
    applies: () => when.rating.value,
    ...tweak('rating')
  },
  {
    key: 'folderDepth',
    label: 'Folder depth',
    group: 'assets',
    options: FOLDER_DEPTHS,
    applies: () => when.folderDepth.value,
    ...tweak('folderDepth')
  },
  {
    key: 'viewerShortcut',
    label: 'Controls shortcut',
    group: 'assets',
    options: VIEWER_SHORTCUTS,
    stack: true,
    applies: () => when.viewerShortcut.value,
    ...tweak('viewerShortcut')
  },

  {
    key: 'buildCard',
    label: 'Builds view',
    group: 'builds',
    options: BUILD_CARDS,
    applies: () => when.buildCard.value,
    ...tweak('buildCard')
  },
  {
    key: 'buildPage',
    label: 'Build page',
    group: 'builds',
    options: BUILD_PAGES,
    applies: () => when.buildPage.value,
    ...tweak('buildPage')
  },
  {
    key: 'syncPrevious',
    label: 'Sync with previous versions',
    group: 'builds',
    options: [{ label: 'On' }, { label: 'Off' }],
    applies: () => when.syncPrevious.value,
    ...tweak('syncPrevious')
  },
  {
    key: 'cover',
    label: 'Workflow cover',
    group: 'builds',
    options: COVERS,
    applies: () => when.cover.value,
    ...tweak('cover')
  },
  {
    key: 'buildStart',
    label: 'Build start',
    group: 'builds',
    options: BUILD_STARTS,
    applies: () => when.buildStart.value,
    ...tweak('buildStart')
  },
  {
    key: 'setupScope',
    label: 'Scope',
    group: 'builds',
    options: SETUP_SCOPES,
    stack: true,
    applies: inSetup,
    available: onDesktop,
    ...setupField('scope')
  },
  {
    key: 'setupOnboarding',
    label: 'Onboarding',
    group: 'builds',
    options: ONBOARDINGS,
    applies: inSetup,
    available: nextScope,
    ...setupField('onboarding')
  },
  {
    key: 'setupAfter',
    label: 'After install',
    group: 'builds',
    options: AFTER_INSTALLS,
    applies: inSetup,
    available: nextScope,
    ...setupField('after')
  },
  {
    key: 'setupCard',
    label: 'Install card',
    group: 'builds',
    options: CARD_ATS,
    applies: inSetup,
    available: nextScope,
    ...setupField('card')
  },
  {
    key: 'setupNodes',
    label: 'Custom nodes',
    group: 'builds',
    options: NODES_AT,
    applies: inSetup,
    available: onDesktop,
    ...setupField('nodes')
  },
  {
    key: 'setupJump',
    label: 'Jump to',
    group: 'builds',
    options: SETUP_SCREENS,
    applies: inSetup,
    available: onDesktop
  },
  {
    key: 'setupOs',
    label: 'Operating system',
    group: 'builds',
    options: SETUP_OSES,
    applies: inSetup,
    available: onDesktop,
    ...setupField('os')
  },
  {
    key: 'setupGpu',
    label: 'Graphics',
    group: 'builds',
    options: SETUP_GPUS,
    applies: inSetup,
    available: () => onDesktop() && localSetup.os !== 'mac',
    ...setupField('gpu')
  },
  {
    key: 'setupMachine',
    label: 'This computer',
    group: 'builds',
    options: MACHINES,
    applies: inSetup,
    available: onDesktop,
    ...setupField('machine')
  },

  {
    key: 'screen',
    label: 'Screen',
    group: 'look',
    options: SCREENS.map((s) => ({ label: `${s.note} ${s.label}` })),
    stack: true,
    isDefault: () => screen.id === SCREEN_DEFAULTS.id && screen.zoom === SCREEN_DEFAULTS.zoom,
    reset: () => Object.assign(screen, { id: SCREEN_DEFAULTS.id, zoom: SCREEN_DEFAULTS.zoom })
  },
  {
    key: 'colour',
    label: 'Colour',
    group: 'look',
    options: DISPLAYS.map((d) => ({ label: `${d.label} ${d.note}` })),
    isDefault: () => screen.display === SCREEN_DEFAULTS.display,
    reset: () => (screen.display = SCREEN_DEFAULTS.display)
  },
  {
    key: 'look',
    label: 'Look',
    group: 'look',
    options: LOOKS,
    available: () => LOOKS.length > 1,
    ...tweak('look')
  },
  {
    key: 'direction',
    label: 'UI',
    group: 'look',
    options: DIRECTIONS,
    available: () => DIRECTIONS.length > 1
  },
  ...KNOBS.map(
    (k): TunerEntry => ({
      key: `knob:${k.key}`,
      label: k.label,
      group: 'look',
      options: k.options,
      stack: k.options.length > 2,
      isDefault: () => tuning[k.key] === TUNING_DEFAULTS[k.key],
      reset: () => Object.assign(tuning, { [k.key]: TUNING_DEFAULTS[k.key] })
    })
  )
]

export const isAvailable = (e: TunerEntry): boolean => e.available?.() ?? true
export const onScreen = (e: TunerEntry): boolean => isAvailable(e) && (e.applies?.() ?? false)
export const isChanged = (e: TunerEntry): boolean => isAvailable(e) && !(e.isDefault?.() ?? true)

export type Place = 'screen' | 'homeAgent' | 'global' | 'more'
export function placeOf(e: TunerEntry): Place {
  if (e.group === 'homeAgent') return 'homeAgent'
  if (!inVersion(e.key)) return 'more'
  if (!e.applies) return 'global'
  return onScreen(e) ? 'screen' : 'more'
}

export function matches(e: TunerEntry, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return [e.label, ...(e.options ?? []).map((o) => o.label)].some((t) =>
    t.toLowerCase().includes(q)
  )
}
