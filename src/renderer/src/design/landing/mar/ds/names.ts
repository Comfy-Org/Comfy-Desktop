import { catalogName } from '../shell/sidebarSections'

export const NAMES = {
  get catalog(): string {
    return catalogName.value
  },
  get catalogOne(): string {
    return catalogName.value.replace(/s$/, '').toLowerCase()
  },
  catalogLong: 'Workflow templates',
  get own(): string {
    return catalogName.value === 'Workflows' ? 'My workflows' : 'Workflows'
  },
  myWork: 'My work',
  apps: 'Apps',
  assets: 'Assets',
  builds: 'Builds'
} as const

export const VERSIONS = [
  { id: 'M1', name: 'M1 · First launch', m: '8.3', note: 'v1.2.0, Nov 20: the first release.' },
  { id: 'M2', name: 'M2 · Production', m: '8.4', note: 'v1.2.3, Nov 30: what people run today.' },
  {
    id: 'M3',
    name: 'M3 · Latest',
    m: '8.6',
    note: 'The default. Next release (Dec 7): what this design system shows.'
  },
  {
    id: 'M4',
    name: 'M4 · Recents',
    m: '8.7',
    note: 'M3 plus your own workflows: Recently used, Recents, and your workflows under My work.'
  }
] as const
