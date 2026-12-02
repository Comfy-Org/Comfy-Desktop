import { figmaUrl } from '../tour/types'
import main from './img/main.webp'
import flow1 from './img/flow1.webp'
import flow2 from './img/flow2.webp'
import flow3 from './img/flow3.webp'
import flow4 from './img/flow4.webp'
import flow5 from './img/flow5.webp'
import edge from './img/edge.webp'

export type FlowGroup = 'journeys' | 'edge'

export interface FlowArea {
  title: string
  node: string
}

export interface OverviewFlow {
  id: string
  group: FlowGroup
  kicker: string
  title: string
  purpose: string
  node: string
  img: string
  width: number
  height: number
  areas?: readonly FlowArea[]
}

export const OVERVIEW_FLOWS: readonly OverviewFlow[] = [
  {
    id: 'main',
    group: 'journeys',
    kicker: 'Overview',
    title: 'Main journey',
    purpose: 'Try an App, use a template, create and find work',
    node: '22:2',
    img: main,
    width: 3600,
    height: 2463
  },
  {
    id: 'flow1',
    group: 'journeys',
    kicker: 'Flow 1',
    title: 'First launch',
    purpose: 'Pick where things run, then land on Home',
    node: '115:2',
    img: flow1,
    width: 3600,
    height: 1376
  },
  {
    id: 'flow2',
    group: 'journeys',
    kicker: 'Flow 2',
    title: 'Start from an app',
    purpose: 'Get a result from an app, no graph to learn',
    node: '124:2',
    img: flow2,
    width: 3600,
    height: 1828
  },
  {
    id: 'flow3',
    group: 'journeys',
    kicker: 'Flow 3',
    title: 'Start from a template',
    purpose: 'Open a template; the canvas fetches what is missing',
    node: '107:2',
    img: flow3,
    width: 3600,
    height: 1201
  },
  {
    id: 'flow4',
    group: 'journeys',
    kicker: 'Flow 4',
    title: 'Create',
    purpose: 'Create for everyone: search, ask the agent, or start blank',
    node: '108:2',
    img: flow4,
    width: 3600,
    height: 2245
  },
  {
    id: 'flow5',
    group: 'journeys',
    kicker: 'Flow 5',
    title: 'Come back',
    purpose: 'Continue work, find outputs, manage builds',
    node: '109:2',
    img: flow5,
    width: 3607,
    height: 3935
  },
  {
    id: 'edge',
    group: 'edge',
    kicker: '',
    title: 'Edge cases',
    purpose: 'Offline, empty, error and in-progress states, area by area',
    node: '110:2',
    img: edge,
    width: 2438,
    height: 8772,
    areas: [
      { title: 'Network & account', node: '110:3' },
      { title: 'Template details states', node: '111:2' },
      { title: 'My builds', node: '112:2' },
      { title: 'My workflows', node: '112:175' },
      { title: 'My assets', node: '112:288' },
      { title: 'Search', node: '112:427' },
      { title: 'Downloads & disk', node: '114:2' }
    ]
  }
]

export const OVERVIEW_GROUPS: readonly { id: FlowGroup; title: string }[] = [
  { id: 'journeys', title: 'Journeys' },
  { id: 'edge', title: 'Edge cases' }
]

export const flowsIn = (group: FlowGroup): OverviewFlow[] =>
  OVERVIEW_FLOWS.filter((f) => f.group === group)

export const flowFigmaUrl = (node: string): string => figmaUrl(node)

export const flowLabel = (f: OverviewFlow): string =>
  f.kicker ? `${f.kicker} · ${f.title}` : f.title

export function stepFlow(id: string, delta: number): string {
  const at = OVERVIEW_FLOWS.findIndex((f) => f.id === id)
  if (at < 0) return OVERVIEW_FLOWS[0]?.id ?? ''
  const n = OVERVIEW_FLOWS.length
  return OVERVIEW_FLOWS[(at + delta + n) % n]?.id ?? id
}
