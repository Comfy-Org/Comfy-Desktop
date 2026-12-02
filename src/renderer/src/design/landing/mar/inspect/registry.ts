import type { EdgeCase } from '../edge/edgeStore'
import type { CantRun } from '../templateModal/templateData'
import type { HomeSectionId } from '../home/homeSections'

export type CaseRef =
  | { kind: 'edge'; id: Exclude<EdgeCase, 'off'>; recents?: boolean }
  | { kind: 'cantRun'; id: CantRun | '*' }

export interface InspectPart {
  id: string
  label: string
  libraryLabel?: string
  target: string
  design?: readonly string[]
  state?: readonly string[]
  cases?: readonly CaseRef[]
  homeRow?: HomeSectionId
  recents?: boolean
}

const edge = (...ids: Exclude<EdgeCase, 'off'>[]): CaseRef[] =>
  ids.map((id) => ({ kind: 'edge', id }))
const EVERY_CANT_RUN: CaseRef = { kind: 'cantRun', id: '*' }
const TEMPLATE_EDGES = edge('e2-out', 'e2-credits', 'e2-pick', 'e3', 'e11')
const ownWorkflowEdge = (...ids: Exclude<EdgeCase, 'off'>[]): CaseRef[] =>
  ids.map((id) => ({ kind: 'edge', id, recents: true }))
const OWN_WORKFLOW_EDGES = ownWorkflowEdge('e13', 'e14', 'e15', 'e16')

export const inspectTarget = (id: string): string => `[data-inspect="${id}"]`

export const PARTS: readonly InspectPart[] = [
  {
    id: 'sidebar',
    label: 'Sidebar',
    target: 'aside.proto-sidebar, .mar-side',
    design: ['sidebarSections', 'tplNav', 'ports']
  },
  {
    id: 'credits',
    label: 'Credits',
    target: '.mar-credits-row, .mar-side-credits',
    state: ['credits']
  },
  {
    id: 'create',
    label: 'Create button',
    target: '.mcq',
    design: ['newTabOpens', 'createLook', 'blankStart', 'agentOpens'],
    state: ['account']
  },
  {
    id: 'build-menu',
    label: 'Build menu',
    target: inspectTarget('build-menu'),
    design: ['tplM3Look'],
    state: ['buildStart', 'account'],
    cases: [...edge('e5', 'e2-pick'), ...ownWorkflowEdge('e14', 'e15')]
  },
  {
    id: 'home-header',
    label: 'Home header',
    target: '.mar-home .mar-greeting',
    design: ['homeUser', 'homeSections', 'ccc', 'homeTour', 'homeArcMix'],
    cases: edge('e12')
  },
  {
    id: 'home-search',
    label: 'Home search',
    target: '.mar-home .mar-smart-slot',
    design: ['simonSearch', 'simonAgent'],
    state: ['connection'],
    homeRow: 'search'
  },
  {
    id: 'home-recents',
    label: 'Recently used row',
    target: '[data-home-section="recents"]',
    design: ['recentsCover', 'cover'],
    homeRow: 'recents',
    recents: true
  },
  {
    id: 'home-workflows',
    label: 'Workflows row',
    target: '[data-home-section="workflows"]',
    design: ['homeWfRow', 'homeUser', 'exploreRows', 'homeArcMix'],
    state: ['connection'],
    homeRow: 'workflows'
  },
  {
    id: 'home-apps',
    label: 'Apps row',
    target: '[data-home-section="apps"]',
    design: ['exploreRows', 'homeArcMix'],
    state: ['connection'],
    homeRow: 'apps'
  },
  {
    id: 'home-builds',
    label: 'Builds row',
    target: '[data-home-section="builds"]',
    state: ['buildStart', 'account'],
    cases: edge('e5'),
    homeRow: 'builds'
  },
  {
    id: 'template-card',
    label: 'Template card',
    libraryLabel: 'Workflow template card',
    target: '.mar-rt, [data-home-section] .mar-strip-slide:not(.mar-strip-add)',
    design: ['graphHover', 'tplDetails'],
    state: ['downloadScenario', 'wfCase', 'connection'],
    cases: [EVERY_CANT_RUN, ...TEMPLATE_EDGES]
  },
  {
    id: 'template-details',
    label: 'Template details',
    libraryLabel: 'Workflow template details',
    target: '[role="dialog"] aside.mad-side:not([aria-label="Asset details"])',
    design: ['tplDetails', 'tplM3Look', 'tplFeed', 'dlFooter'],
    state: ['downloadScenario', 'wfCase', 'connection', 'account', 'credits'],
    cases: [EVERY_CANT_RUN, ...TEMPLATE_EDGES]
  },
  {
    id: 'canvas',
    label: 'ComfyUI canvas',
    target: '.mg',
    design: ['comfyLook', 'fullAssets', 'blankStart'],
    state: ['buildStart'],
    cases: edge('e5', 'e6')
  },
  {
    id: 'canvas-issues',
    label: 'Issues',
    target: '[data-issues-panel], [data-issues-toast]',
    cases: [...edge('e6'), ...ownWorkflowEdge('e13')]
  },
  {
    id: 'canvas-templates',
    label: 'Templates dialog',
    libraryLabel: 'Workflow templates dialog',
    target: `${inspectTarget('canvas-templates')} .rp-dialog`,
    design: ['newTabOpens', 'comfyTpl', 'comfyTplLook'],
    state: ['downloadScenario'],
    cases: [EVERY_CANT_RUN]
  },
  {
    id: 'explore-page',
    label: 'Explore page',
    libraryLabel: 'Workflows and Apps page',
    target: inspectTarget('explore'),
    state: ['pageState', 'downloadScenario'],
    cases: [EVERY_CANT_RUN]
  },
  {
    id: 'explore-toolbar',
    label: 'Explore toolbar',
    libraryLabel: 'Workflows and Apps toolbar',
    target: `${inspectTarget('explore')} .mar-page-bar`,
    design: ['tplNav'],
    state: ['connection']
  },
  {
    id: 'workflows-page',
    label: 'Workflows page',
    libraryLabel: 'My workflows page',
    target: inspectTarget('workflows'),
    design: ['cover', 'tplNav'],
    state: ['pageState'],
    cases: OWN_WORKFLOW_EDGES
  },
  {
    id: 'assets-page',
    label: 'Assets page',
    libraryLabel: 'My assets page',
    target: inspectTarget('assets'),
    state: ['pageState'],
    cases: edge('e17')
  },
  {
    id: 'assets-toolbar',
    label: 'Assets toolbar',
    libraryLabel: 'My assets toolbar',
    target: '.mar-asset-tools',
    design: ['folderPicker', 'assetsEverywhere', 'assetFolders', 'assetFolderLayout']
  },
  {
    id: 'assets-grid',
    label: 'Assets grid',
    libraryLabel: 'My assets grid',
    target: '.mar-asset-wall',
    design: ['rating', 'assetFolders', 'folderDepth', 'assetFolderLayout'],
    cases: edge('e17')
  },
  {
    id: 'asset-detail',
    label: 'Asset detail',
    target: inspectTarget('asset-detail'),
    design: ['assetDetailLook', 'viewerShortcut', 'rating']
  },
  {
    id: 'builds-page',
    label: 'Builds page',
    libraryLabel: 'My builds page',
    target: inspectTarget('builds'),
    design: ['buildCard', 'syncPrevious', 'cover'],
    state: ['pageState', 'buildStart'],
    cases: edge('e5')
  },
  {
    id: 'build-page',
    label: 'Build page',
    target: '.mar-bp',
    design: ['buildPage', 'syncPrevious', 'cover'],
    state: ['buildStart'],
    cases: edge('e5')
  },
  {
    id: 'app-page',
    label: 'App page',
    target: '.mar-app-page',
    design: ['appPage', 'appExamplesAt', 'appToComfy', 'openAnswer', 'appRunsOn', 'appsStage']
  },
  {
    id: 'create-screen',
    label: 'Create screen',
    target: 'section.mcs',
    design: [
      'newTabOpens',
      'createLook',
      'composerSearch',
      'agentEntry',
      'agentOpens',
      'createInput',
      'composerPos',
      'graphHover',
      'recentsCover',
      'simonSearch',
      'simonAgent'
    ],
    state: ['connection']
  },
  {
    id: 'deploy',
    label: 'Deploy as API',
    target: '.mar-dep',
    state: ['deployState']
  }
]

export const CONTEXT_KEYS: readonly string[] = [
  'connection',
  'user',
  'account',
  'credits',
  'surface',
  'startAt',
  'data',
  'look',
  'screen',
  'colour',
  'direction',
  'knob:radius',
  'knob:contrast'
]

export const CONTEXT_CASES: readonly CaseRef[] = edge('e1', 'e9', 'e10', 'e12')

export const partLabel = (p: InspectPart, library: boolean): string =>
  (library ? p.libraryLabel : undefined) ?? p.label

export const partById = (id: string): InspectPart | undefined => PARTS.find((p) => p.id === id)

export const ANY_TARGET = PARTS.map((p) => p.target).join(', ')

export function partKeys(p: InspectPart): string[] {
  return [...(p.design ?? []), ...(p.state ?? [])]
}

export function claimedKeys(): Set<string> {
  return new Set([...PARTS.flatMap(partKeys), ...CONTEXT_KEYS])
}
