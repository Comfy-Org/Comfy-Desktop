export type TextMatch = 'exact' | 'contains' | 'start' | 'regex'

export type Target =
  | string
  | { css: string; nth?: number }
  | { part: string; nth?: number }
  | { text: string; in?: string; scope?: string; match?: TextMatch; nth?: number }

export const RUN_NAMES = [
  'installAt',
  'finishInstall',
  'finishDownloads',
  'pickBuild',
  'inspectOn',
  'inspectHint',
  'scrollTop',
  'timeScale'
] as const
export type RunName = (typeof RUN_NAMES)[number]

export type Action =
  | { click: Target }
  | { dblclick: Target }
  | { hover: Target }
  | { type: string; into: Target }
  | { key: string }
  | { wait: number }
  | { until: Target; timeout?: number }
  | { gone: Target; timeout?: number }
  | { run: RunName; arg?: string }

export interface StepState {
  q?: string
  from?: string
  same?: string
  do?: readonly Action[]
}

export interface Callout {
  n: number
  target: Target
  label: string
}

export interface Branch {
  label: string
  to?: string
  note?: string
}

export interface Step {
  id: string
  n: string
  kind?: 'step' | 'decision'
  title: string
  caption: string
  action?: string
  at?: Target
  figma: string
  state: StepState
  callouts: readonly Callout[]
  branches?: readonly Branch[]
  next?: readonly Branch[]
  seeAlso?: string
  area?: string
  was?: string
}

export type TrackGroup = 'onboarding' | 'main' | 'flows' | 'edge' | 'reference'

export interface Area {
  id: string
  title: string
  figma: string
  intro: string
}

export interface Track {
  id: string
  group: TrackGroup
  kicker: string
  title: string
  purpose: string
  figma: string
  steps: readonly Step[]
  areas?: readonly Area[]
  noun?: 'steps' | 'cases'
}

export const FIGMA_FILE = 'GYFWoHkvuxGpnLFsRUojOL'

export const figmaUrl = (node: string): string =>
  `https://www.figma.com/design/${FIGMA_FILE}/?node-id=${node.replace(':', '-')}`
