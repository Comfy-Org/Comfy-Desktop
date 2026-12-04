import { computed } from 'vue'
import { proto } from '../useProto'
import { MILESTONES } from '../milestones'

export interface VersionChoice {
  value: string
  short: string
  name: string
  note: string
}

const NAMES: Readonly<Record<string, Omit<VersionChoice, 'value'>>> = {
  '8.3': { short: 'M1', name: 'M1 · First launch', note: 'v1.2.0 · Nov 20 · the first release' },
  '8.4': { short: 'M2', name: 'M2 · Production', note: 'v1.2.3 · Nov 30 · what people run today' },
  '8.6': { short: 'M3', name: 'M3 · Latest', note: 'Next · Dec 7 · the work in progress' },
  '8.7': { short: 'M4', name: 'M4 · Recents', note: 'M3 plus your recent workflows' },
  '8.75': {
    short: 'M4 + Agent',
    name: 'M4 + Homepage Agent (DES-1328)',
    note: 'M4 with the agent leading Home'
  },
  '10': { short: 'Future', name: 'Future vision', note: 'Projects, Spaces and the Agent' }
}

export const VERSION_CHOICES: readonly VersionChoice[] = MILESTONES.map((m) => ({
  value: m.value,
  ...(NAMES[m.value] ?? { short: m.label, name: m.label, note: '' })
}))

export const currentVersion = computed(() => String(proto.milestone))

export const currentChoice = computed(() =>
  VERSION_CHOICES.find((c) => Number(c.value) === proto.milestone)
)

export function pickVersion(value: string): void {
  proto.milestone = Number(value)
}
