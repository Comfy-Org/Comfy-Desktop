import { computed, ref, type Component, type Ref } from 'vue'
import { Box, Cloud, Cpu } from 'lucide-vue-next'
import { mediaFor } from '../templateModal/templateData'
import {
  HUB_USE_CASES,
  HUB_WORKFLOWS,
  hubLine,
  hubTemplate,
  workflowThumb,
  type HubWorkflow
} from './hubWorkflows'

export interface FilterItem {
  value: string
  label: string
  count: number
  icon?: Component
}

export interface FilterGroup {
  key: string
  title: string
  list: Ref<string[]>
  items: FilterItem[]
  icon?: Component
}

export interface Tile {
  id: string
  name: string
  blurb: string
  thumb: string
  preview?: string
  video?: string
}

export const WF_SORTS = [
  { value: 'popular', label: 'Popular' },
  { value: 'newest', label: 'Newest' },
  { value: 'az', label: 'Name A to Z' }
]

const RUNS = [
  { value: 'local', label: 'This computer', icon: Cpu },
  { value: 'cloud', label: 'Comfy Cloud', icon: Cloud }
]

const FAMILIES = [...new Set(HUB_WORKFLOWS.map((w) => w.family))].sort(
  (a, b) =>
    HUB_WORKFLOWS.filter((w) => w.family === b).length -
      HUB_WORKFLOWS.filter((w) => w.family === a).length || a.localeCompare(b)
)

const WF_PREVIEW = new Map<string, string>(
  HUB_WORKFLOWS.flatMap((w) => {
    const out = mediaFor(hubTemplate(w)).output
    return out !== workflowThumb(w.id) ? [[w.id, out] as const] : []
  })
)

export const hubTile = (w: HubWorkflow): Tile => ({
  id: w.id,
  name: w.title,
  blurb: hubLine(w),
  thumb: workflowThumb(w.id),
  preview: WF_PREVIEW.get(w.id)
})

export const hubSearched = (query: string, list: HubWorkflow[] = HUB_WORKFLOWS): HubWorkflow[] => {
  const q = query.trim().toLowerCase()
  return list.filter((w) =>
    `${w.title} ${w.description} ${w.family} ${w.useCase}`.toLowerCase().includes(q)
  )
}

const runsHere = (w: HubWorkflow, v: string): boolean =>
  v === 'local' ? w.runs !== 'cloud' : w.runs !== 'local'

type Facet = 'use' | 'model' | 'runs'

export function useHubFilters(searched: Ref<HubWorkflow[]>): {
  list: Ref<HubWorkflow[]>
  groups: Ref<FilterGroup[]>
  sort: Ref<string>
  clear: () => void
} {
  const useCases = ref<string[]>([])
  const families = ref<string[]>([])
  const runsOn = ref<string[]>([])
  const sort = ref('popular')

  const passes = (w: HubWorkflow, skip?: Facet): boolean =>
    (skip === 'use' || !useCases.value.length || useCases.value.includes(w.useCase)) &&
    (skip === 'model' || !families.value.length || families.value.includes(w.family)) &&
    (skip === 'runs' || !runsOn.value.length || runsOn.value.some((v) => runsHere(w, v)))
  const facet = (skip: Facet): HubWorkflow[] => searched.value.filter((w) => passes(w, skip))

  const list = computed(() => {
    const kept = searched.value.filter((w) => passes(w))
    if (sort.value === 'az') return [...kept].sort((a, b) => a.title.localeCompare(b.title))
    if (sort.value === 'newest') return [...kept].sort((a, b) => b.date.localeCompare(a.date))
    return [...kept].sort((a, b) => b.usage - a.usage)
  })

  const groups = computed<FilterGroup[]>(() => {
    const byUse = facet('use')
    const byModel = facet('model')
    const byRuns = facet('runs')
    return [
      {
        key: 'use',
        title: 'Use case',
        list: useCases,
        items: HUB_USE_CASES.map((u) => ({
          value: u,
          label: u,
          count: byUse.filter((w) => w.useCase === u).length
        }))
      },
      {
        key: 'model',
        title: 'Model',
        icon: Box,
        list: families,
        items: FAMILIES.map((f) => ({
          value: f,
          label: f,
          count: byModel.filter((w) => w.family === f).length
        }))
      },
      {
        key: 'runs',
        title: 'Runs on',
        icon: Cpu,
        list: runsOn,
        items: RUNS.map((r) => ({
          ...r,
          count: byRuns.filter((w) => runsHere(w, r.value)).length
        }))
      }
    ]
  })

  function clear(): void {
    useCases.value = []
    families.value = []
    runsOn.value = []
  }

  return { list, groups, sort, clear }
}
