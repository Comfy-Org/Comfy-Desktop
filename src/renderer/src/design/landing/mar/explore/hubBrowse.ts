import { computed, ref, watch, type Component, type Ref } from 'vue'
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
import { CURATED_ROWS, downloadSize, hubModels, hubTags, type CuratedRowId } from './hubCatalog'
import { can } from '../../milestones'
import { curated, curatedOrder } from './curatedRows'

export interface FilterItem {
  value: string
  label: string
  count: number
  icon?: Component
  section?: string
}

export interface FilterGroup {
  key: string
  title: string
  list: Ref<string[]>
  items: FilterItem[]
  icon?: Component
  plural?: string
}

export interface Tile {
  id: string
  name: string
  blurb: string
  thumb: string
  preview?: string
  video?: string
  download?: string
  premium?: boolean
  meta?: string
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

const MEDIA_LABEL: Record<HubWorkflow['media'], string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  '3d': '3D'
}

export const hubMeta = (w: HubWorkflow): string => `${MEDIA_LABEL[w.media]} · ${w.family}`

export const hubTile = (w: HubWorkflow): Tile => ({
  id: w.id,
  name: w.title,
  blurb: hubLine(w),
  thumb: workflowThumb(w.id),
  preview: WF_PREVIEW.get(w.id),
  download: can.value.library ? downloadSize(w) : undefined,
  premium: can.value.library && w.runs === 'cloud',
  meta: can.value.library ? hubMeta(w) : undefined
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

export const RECOMMENDED_SORT = { value: 'recommended', label: 'Recommended' }

function byCuratedOrder(list: HubWorkflow[]): HubWorkflow[] {
  const order = curatedOrder()
  const rank = (w: HubWorkflow): number => {
    const at = order.indexOf(w.id)
    return at < 0 ? order.length : at
  }
  return [...list].sort((a, b) => rank(a) - rank(b) || b.usage - a.usage)
}

export function useHubFilters(
  searched: Ref<HubWorkflow[]>,
  startSort = 'popular'
): {
  list: Ref<HubWorkflow[]>
  groups: Ref<FilterGroup[]>
  sort: Ref<string>
  clear: () => void
} {
  const useCases = ref<string[]>([])
  const families = ref<string[]>([])
  const runsOn = ref<string[]>([])
  const sort = ref(startSort)

  const passes = (w: HubWorkflow, skip?: Facet): boolean =>
    (skip === 'use' || !useCases.value.length || useCases.value.includes(w.useCase)) &&
    (skip === 'model' || !families.value.length || families.value.includes(w.family)) &&
    (skip === 'runs' || !runsOn.value.length || runsOn.value.some((v) => runsHere(w, v)))
  const facet = (skip: Facet): HubWorkflow[] => searched.value.filter((w) => passes(w, skip))

  const list = computed(() => {
    const kept = searched.value.filter((w) => passes(w))
    if (sort.value === 'az') return [...kept].sort((a, b) => a.title.localeCompare(b.title))
    if (sort.value === 'newest') return [...kept].sort((a, b) => b.date.localeCompare(a.date))
    if (sort.value === RECOMMENDED_SORT.value) return byCuratedOrder(kept)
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

export const TEMPLATE_SORTS = [
  { value: 'recommended', label: 'Recommended' },
  { value: 'popular', label: 'Popular' },
  { value: 'newest', label: 'Newest' },
  { value: 'model-size-low-to-high', label: 'Model Size (Low to High)' },
  { value: 'alphabetical', label: 'A → Z' }
]
const RELEVANCE = { value: 'relevance', label: 'Relevance' }
const NOT_TASKS = new Set([
  'API',
  'Int8',
  'LoRA',
  'ControlNet',
  'Image',
  'Video',
  'Audio',
  'Music',
  '3D',
  'Portrait'
])
const EXTRA_TASKS: Record<string, string[]> = {
  utility_sam3d_body: ['Image to 3D'],
  utility_depth_anything3_video_depth_estimation: ['Depth & pose']
}
const taskTags = (w: HubWorkflow): string[] => [
  ...new Set([...hubTags(w).filter((t) => !NOT_TASKS.has(t)), ...(EXTRA_TASKS[w.id] ?? [])])
]
const TASK_LABEL: Record<string, string> = { FLF2V: 'First & last frame to video' }
export const taskLabel = (tag: string): string => TASK_LABEL[tag] ?? tag
const TASK_SECTIONS: { section: string; tasks: string[] }[] = [
  {
    section: 'Image',
    tasks: [
      'Text to Image',
      'Image Edit',
      'Inpainting',
      'Image Upscale',
      'Remove Background',
      'Depth & pose'
    ]
  },
  {
    section: 'Video',
    tasks: [
      'Text to Video',
      'Image to Video',
      'Reference to Video',
      'FLF2V',
      'Motion Control',
      'Lip Sync',
      'Video Edit',
      'Video Upscale',
      'Character Replacement'
    ]
  },
  { section: 'Audio', tasks: ['Text to Music', 'Audio to Video'] },
  { section: '3D', tasks: ['Image to 3D'] }
]
const SECTIONED_TASKS = new Set(TASK_SECTIONS.flatMap((g) => g.tasks))
const BROWSE_DEFAULT_SORT = 'recommended'
const SEARCH_DEFAULT_SORT = 'relevance'

const escapeRegExp = (s: string): string => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const wordStart = (term: string): RegExp =>
  new RegExp(`(^|[^\\p{L}\\p{N}])${escapeRegExp(term)}`, 'iu')

export const templateSearched = (query: string, list: HubWorkflow[]): HubWorkflow[] => {
  const terms = query.trim().split(/\s+/).filter(Boolean).map(wordStart)
  if (!terms.length) return list
  return list.filter((w) => {
    const text = [w.title, w.description, w.id, ...hubModels(w), ...hubTags(w)].join(' ')
    return terms.every((t) => t.test(`${text} ${taskTags(w).map(taskLabel).join(' ')}`))
  })
}

function relevance(w: HubWorkflow, q: string): number {
  const has = (s: string): boolean => s.toLowerCase().includes(q)
  if (has(w.title)) return 4
  if (hubModels(w).some(has)) return 3
  if (hubTags(w).some(has)) return 2
  return 1
}

function compareAlphabetical(a: HubWorkflow, b: HubWorkflow): number {
  const numericA = /^\d/.test(a.title)
  const numericB = /^\d/.test(b.title)
  if (numericA !== numericB) return numericA ? 1 : -1
  return a.title.localeCompare(b.title, undefined, { numeric: true, sensitivity: 'base' })
}

const DAY_MS = 86_400_000
function recommendedScore(list: HubWorkflow[]): (w: HubWorkflow) => number {
  const top = Math.max(1, ...list.map((w) => w.usage))
  const latest = Math.max(...list.map((w) => Date.parse(w.date)))
  return (w) => {
    const ageDays = (latest - Date.parse(w.date)) / DAY_MS
    return (w.usage / top) * 0.5 + Math.max(0, 1 - ageDays / 365) * 0.2
  }
}

function sorted(list: HubWorkflow[], by: string, query: string): HubWorkflow[] {
  const out = [...list]
  const q = query.trim().toLowerCase()
  switch (by) {
    case 'relevance':
      return out.sort((a, b) => relevance(b, q) - relevance(a, q) || b.usage - a.usage)
    case 'recommended': {
      const score = recommendedScore(list)
      const order = curatedOrder()
      const rank = (w: HubWorkflow): number => {
        const at = order.indexOf(w.id)
        return at < 0 ? order.length : at
      }
      return out.sort((a, b) => rank(a) - rank(b) || score(b) - score(a))
    }
    case 'popular':
      return out.sort((a, b) => b.usage - a.usage)
    case 'model-size-low-to-high':
      return out.sort((a, b) => a.sizeGb - b.sizeGb)
    case 'alphabetical':
      return out.sort(compareAlphabetical)
    default:
      return out.sort((a, b) => b.date.localeCompare(a.date))
  }
}

export interface AppliedFilter {
  group: FilterGroup
  value: string
  label: string
}

const countBy = (list: HubWorkflow[], of: (w: HubWorkflow) => string[]): Map<string, number> => {
  const counts = new Map<string, number>()
  for (const w of list) for (const v of new Set(of(w))) counts.set(v, (counts.get(v) ?? 0) + 1)
  return counts
}

const collectionsOf = (w: HubWorkflow): CuratedRowId[] =>
  CURATED_ROWS.filter((r) => curated[r.id].includes(w.id)).map((r) => r.id)

export function useTemplateFilters(
  catalog: HubWorkflow[],
  query: Ref<string>,
  startCollection: CuratedRowId | null = null
): {
  list: Ref<HubWorkflow[]>
  groups: Ref<FilterGroup[]>
  applied: Ref<AppliedFilter[]>
  sort: Ref<string>
  sorts: Ref<{ value: string; label: string }[]>
  clear: () => void
} {
  const models = ref<string[]>([])
  const tasks = ref<string[]>([])
  const collections = ref<string[]>(startCollection ? [startCollection] : [])
  const browseSort = ref(BROWSE_DEFAULT_SORT)
  const searchSort = ref(SEARCH_DEFAULT_SORT)
  const searching = computed(() => query.value.trim().length > 0)
  watch(searching, (on) => {
    if (on) searchSort.value = SEARCH_DEFAULT_SORT
  })
  const sort = computed({
    get: () => (searching.value ? searchSort.value : browseSort.value),
    set: (v: string) => {
      if (searching.value) searchSort.value = v
      else browseSort.value = v
    }
  })
  const sorts = computed(() => (searching.value ? [RELEVANCE, ...TEMPLATE_SORTS] : TEMPLATE_SORTS))

  const MODELS = [...new Set(catalog.flatMap(hubModels))].sort()
  const found = new Set(catalog.flatMap(taskTags))
  const TASKS = [
    ...TASK_SECTIONS.flatMap(({ section, tasks }) =>
      tasks.filter((t) => found.has(t)).map((t) => ({ t, section }))
    ),
    ...[...found]
      .filter((t) => !SECTIONED_TASKS.has(t))
      .sort()
      .map((t) => ({ t, section: 'Other' }))
  ]

  const searched = computed(() => templateSearched(query.value, catalog))
  const pick = (picked: string[], of: string[]): boolean =>
    !picked.length || picked.some((v) => of.includes(v))
  const passes = (w: HubWorkflow, skip?: 'model' | 'task' | 'collection'): boolean =>
    (skip === 'model' || pick(models.value, hubModels(w))) &&
    (skip === 'task' || pick(tasks.value, taskTags(w))) &&
    (skip === 'collection' || pick(collections.value, collectionsOf(w)))

  const list = computed(() =>
    sorted(
      searched.value.filter((w) => passes(w)),
      sort.value,
      query.value
    )
  )

  const groups = computed<FilterGroup[]>(() => {
    const byModel = countBy(
      searched.value.filter((w) => passes(w, 'model')),
      hubModels
    )
    const byTask = countBy(
      searched.value.filter((w) => passes(w, 'task')),
      taskTags
    )
    const byCollection = countBy(
      searched.value.filter((w) => passes(w, 'collection')),
      collectionsOf
    )
    return [
      {
        key: 'model',
        title: 'Model',
        plural: 'models',
        icon: Box,
        list: models,
        items: MODELS.map((m) => ({ value: m, label: m, count: byModel.get(m) ?? 0 }))
      },
      {
        key: 'task',
        title: 'Tasks',
        plural: 'tasks',
        list: tasks,
        items: TASKS.map(({ t, section }) => ({
          value: t,
          label: taskLabel(t),
          section,
          count: byTask.get(t) ?? 0
        }))
      },
      {
        key: 'collection',
        title: 'Collection',
        plural: 'collections',
        list: collections,
        items: CURATED_ROWS.map((r) => ({
          value: r.id,
          label: r.label,
          count: byCollection.get(r.id) ?? 0
        }))
      }
    ]
  })

  const applied = computed<AppliedFilter[]>(() =>
    groups.value.flatMap((group) =>
      group.list.value.map((value) => ({
        group,
        value,
        label: group.items.find((i) => i.value === value)?.label ?? value
      }))
    )
  )

  function clear(): void {
    models.value = []
    tasks.value = []
    collections.value = []
    browseSort.value = BROWSE_DEFAULT_SORT
  }

  return { list, groups, applied, sort, sorts, clear }
}
