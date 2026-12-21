import { look } from '../../look'
import { proto } from '../../useProto'
import { tuning } from '../uiTuner'
import { surface } from '../shell/surface'
import { DISPLAYS, SCREENS, screen } from '../screen'
import { cover, recentsCover } from '../cover'
import { buildCard } from '../pages/buildCard'
import { buildPage } from '../build/buildPage'
import { syncPrevious } from '../build/syncPrevious'
import { assetsEverywhere } from '../assets/assetsEverywhere'
import { folderPicker } from '../assets/folderPicker'
import { folderView } from '../assets/folderView'
import type { FolderView } from '../assets/folderView'
import { ratingStyle } from '../assets/ratingStyle'
import { folderDepth } from '../assets/folderDepth'
import { assetFoldersShown } from '../assets/assetFolderSwitch'
import { viewerShortcut } from '../assets/viewerShortcut'
import { createLook } from '../create/createLook'
import { graphHover } from '../create/graphHover'
import { simonAgent, simonSearch } from '../create/simonSearch'
import { createInput } from '../create/createInput'
import { composerSearch } from '../create/composerSearch'
import { agentEntry } from '../create/agentEntry'
import { composerPos } from '../create/composerPos'
import { assetFolderLayout } from '../assets/assetFolderLayout'
import { fullAssets } from '../graph/fullAssets'
import { appsStage } from '../apps/appsStage'
import { appExamplesAt, appPage } from '../apps/appPage'
import { appToComfy, openAnswer } from '../apps/appToComfy'
import { appRunsOn } from '../apps/openAppInComfy'
import { creditsState } from '../credits'
import { tplCase } from '../templateModal/templateData'
import { downloadScenario } from '../downloads/templateDownloads'
import { dlFooter } from '../downloads/dlFooter'
import { connection } from '../offline/connection'
import { buildStart } from '../build/comfyStart'
import { comfyLook } from '../graph/comfyLook'
import { localSetup, showNodes, showScreen, type NodesAt, type Screen } from '../setup/setupFlow'
import { homeArcMix } from '../userStates/homeArcMix'
import { exploreRows } from '../home/exploreRows'
import { homeUser } from '../home/homeUser'
import { homeWfRow } from '../home/homeWfRow'
import { homeLayout } from '../home/homeLayout'
import { cardBadge } from '../cardBadge'
import { newTabOpens } from '../create/newTabOpens'
import { TPL_DETAILS, tplDetails } from '../templateModal/tplDetails'
import { tplFeed } from '../templateModal/tplFeed'
import { tplM3Look } from '../templateModal/tplM3Look'
import { sidebarSections } from '../shell/sidebarSections'
import { tplNav } from '../shell/tplNav'
import { assetDetailLook } from '../assets/assetDetailLook'
import { detailPanel } from '../details/detailPanel'
import { comfyTplLook } from '../graph/comfyTplLook'
import { comfyTpl } from '../graph/comfyTpl'
import { blankStart } from '../graph/blankStart'
import { marUser, setUser, type MarUser } from '../userStates/userState'
import { PAGE_STATES, pageState } from '../pages/pageState'
import { marLook } from '../looks/looks'
import { dep, scenarioPick, type Scenario } from '../deploy/deployData'
import { homeTour } from '../homeTour/homeTour'
import { setupScreen, startAt } from '../tuner/startAt'
import { can } from '../../milestones'

export interface Choice {
  value: string
  label: string
  hint?: string
}

export interface Accessor {
  get: () => string
  set: (value: string) => void
  choices?: () => Choice[]
  relevant?: () => boolean
}

const store = (s: { id: string }): Accessor => ({
  get: () => s.id,
  set: (v) => (s.id = v)
})

const setupField = (k: keyof typeof localSetup): Accessor => ({
  get: () => String(localSetup[k]),
  set: (v) => Object.assign(localSetup, { [k]: v })
})

const knob = (k: keyof typeof tuning): Accessor => ({
  get: () => tuning[k],
  set: (v) => Object.assign(tuning, { [k]: v })
})

const LIBRARY_DETAILS: string[] = ['checklist', 'main']

const CATALOG_PAGES = ['explore', 'hub-workflows', 'hub-apps']
const onCatalogPage = (): boolean =>
  CATALOG_PAGES.includes(proto.page) || (proto.page === 'apps' && can.value.onboarding)

export const ACCESSORS: Record<string, Accessor> = {
  surface: store(surface),
  startAt: { get: () => startAt.value, set: (v) => (startAt.value = v as 'home') },
  data: {
    get: () => (proto.live ? 'mine' : 'mock'),
    set: (v) => (proto.live = v === 'mine'),
    choices: () => [
      { value: 'mock', label: 'Mock' },
      { value: 'mine', label: 'Mine' }
    ]
  },
  connection: store(connection),
  user: { get: () => marUser.user, set: (v) => setUser(v as MarUser) },
  account: {
    get: () => (proto.signedIn ? 'in' : 'out'),
    set: (v) => (proto.signedIn = v === 'in'),
    choices: () => [
      { value: 'in', label: 'Signed in' },
      { value: 'out', label: 'Signed out' }
    ]
  },
  credits: store(creditsState),
  pageState: {
    ...store(pageState),
    choices: () => PAGE_STATES.filter((s) => s.value !== 'empty' || !onCatalogPage())
  },
  sidebarSections: store(sidebarSections),
  tplNav: store(tplNav),
  homeArcMix: store(homeArcMix),
  exploreRows: store(exploreRows),
  homeUser: store(homeUser),
  homeWfRow: store(homeWfRow),
  homeLayout: store(homeLayout),
  cardBadge: store(cardBadge),
  newTabOpens: store(newTabOpens),
  recentsCover: store(recentsCover),
  homeTour: store(homeTour),
  createLook: store(createLook),
  composerSearch: store(composerSearch),
  agentEntry: store(agentEntry),
  createInput: store(createInput),
  composerPos: store(composerPos),
  simonSearch: store(simonSearch),
  simonAgent: store(simonAgent),
  graphHover: store(graphHover),
  blankStart: store(blankStart),
  tplDetails: {
    ...store(tplDetails),
    choices: () =>
      can.value.library ? TPL_DETAILS.filter((d) => LIBRARY_DETAILS.includes(d.value)) : TPL_DETAILS
  },
  tplM3Look: store(tplM3Look),
  tplFeed: store(tplFeed),
  wfCase: store(tplCase),
  downloadScenario: store(downloadScenario),
  dlFooter: store(dlFooter),
  appsStage: store(appsStage),
  appPage: store(appPage),
  appExamplesAt: store(appExamplesAt),
  appToComfy: store(appToComfy),
  openAnswer: store(openAnswer),
  appRunsOn: { ...store(appRunsOn), relevant: () => !can.value.library },
  comfyLook: store(comfyLook),
  comfyTpl: store(comfyTpl),
  comfyTplLook: { ...store(comfyTplLook), relevant: () => !can.value.library },
  fullAssets: store(fullAssets),
  deployState: {
    get: () => dep.scenario,
    set: (v) => (scenarioPick.want = v as Scenario)
  },
  assetDetailLook: store(assetDetailLook),
  detailPanel: store(detailPanel),
  assetsEverywhere: store(assetsEverywhere),
  assetFolders: store(assetFoldersShown),
  assetFolderLayout: store(assetFolderLayout),
  rating: store(ratingStyle),
  folderPicker: store(folderPicker),
  folderView: {
    get: () => folderView.value,
    set: (v) => (folderView.value = v as FolderView)
  },
  folderDepth: store(folderDepth),
  viewerShortcut: store(viewerShortcut),
  buildCard: store(buildCard),
  buildPage: store(buildPage),
  syncPrevious: store(syncPrevious),
  cover: store(cover),
  buildStart: store(buildStart),
  setupScope: setupField('scope'),
  setupOnboarding: setupField('onboarding'),
  setupAfter: setupField('after'),
  setupCard: setupField('card'),
  setupOs: setupField('os'),
  setupGpu: setupField('gpu'),
  setupMachine: setupField('machine'),
  setupNodes: { get: () => localSetup.nodes, set: (v) => showNodes(v as NodesAt) },
  setupJump: {
    get: () => setupScreen.value ?? 'first',
    set: (v) => showScreen((setupScreen.value = v as Screen))
  },
  screen: {
    get: () => screen.id,
    set: (v) => (screen.id = v as typeof screen.id),
    choices: () =>
      SCREENS.map((s) => ({ value: s.id, label: s.note, hint: s.w ? s.label : undefined }))
  },
  colour: {
    get: () => screen.display,
    set: (v) => (screen.display = v as typeof screen.display),
    choices: () => DISPLAYS.map((d) => ({ value: d.id, label: d.label, hint: d.note }))
  },
  look: store(marLook),
  direction: { get: () => look.direction, set: (v) => (look.direction = v as 'original') },
  'knob:radius': knob('radius'),
  'knob:contrast': knob('contrast')
}

type RawOption = { label: string; value?: string; id?: string; key?: string; hint?: string }

export function toChoices(options: readonly { label: string }[]): Choice[] {
  return (options as readonly RawOption[]).map((o) => ({
    value: o.value ?? o.id ?? o.label.toLowerCase(),
    label: o.label,
    hint: o.hint
  }))
}
