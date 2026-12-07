import type { CatalogWorkflow } from '../types/ipc'

export type RunsOn = 'local' | 'credits'
export type WorkflowSort = 'recommended' | 'popular' | 'newest' | 'smallest' | 'name'
export type CardSize = 'small' | 'medium' | 'large'
export type FilterGroup = 'runsOn' | 'model'
export type MediaShelf = 'images' | 'imageTools' | 'video' | 'videoTools' | 'audio' | '3d' | 'text'
export type BrowseKind = 'all' | 'useCase' | 'media' | 'collection'
export type TemplatePage = 'home' | 'templates'

export const WORKFLOW_SORTS: readonly WorkflowSort[] = [
  'recommended',
  'popular',
  'newest',
  'smallest',
  'name'
]
export const RUNS_ON: readonly RunsOn[] = ['local', 'credits']
export const FILTER_GROUPS: readonly FilterGroup[] = ['runsOn', 'model']
export const ALL_WORKFLOWS = 'all'
export const MEDIA_SHELVES: readonly MediaShelf[] = [
  'images',
  'imageTools',
  'video',
  'videoTools',
  'audio',
  '3d',
  'text'
]

export type WorkflowFilters = Record<FilterGroup, string[]>

export interface FacetOption {
  value: string
  label: string
  count: number
}

export type WorkflowFacets = Record<FilterGroup, FacetOption[]>

export interface BrowseOption extends FacetOption {
  kind: BrowseKind
}

const COLLECTION_PREFIX = 'collection:'
const SHELF_BY_COLLECTION = new Map<string, MediaShelf>([
  ['image', 'images'],
  ['vector', 'images'],
  ['node basics', 'images'],
  ['image tools', 'imageTools'],
  ['video', 'video'],
  ['video tools', 'videoTools'],
  ['audio', 'audio'],
  ['3d model', '3d'],
  ['llm', 'text']
])
const USES_WEIGHT = 0.5
const CURATOR_WEIGHT = 0.3
const FRESHNESS_WEIGHT = 0.2
const FRESHNESS_HALF_LIFE_DAYS = 90
const MIN_FRESHNESS = 0.1
const UNDATED_FRESHNESS = 0.5
const CURATOR_RANK_FLOOR = 5
const CURATOR_RANK_CEILING = 1000
const DAY_MS = 24 * 60 * 60 * 1000
const MIN_FAMILY_LENGTH = 2
const MAX_FAMILY_WORDS = 2
const NO_MATCH = Number.MAX_SAFE_INTEGER

export function noWorkflowFilters(): WorkflowFilters {
  return { runsOn: [], model: [] }
}

export function activeFilterCount(filters: WorkflowFilters): number {
  return FILTER_GROUPS.reduce((total, group) => total + filters[group].length, 0)
}

export function toggleFilter(
  filters: WorkflowFilters,
  group: FilterGroup,
  value: string
): WorkflowFilters {
  const picked = filters[group]
  const next = picked.includes(value) ? picked.filter((each) => each !== value) : [...picked, value]
  return { ...filters, [group]: next }
}

export function modelFamily(model: string): string {
  const words = model.trim().split(/\s+/)
  const kept: string[] = []
  for (const [index, word] of words.entries()) {
    const stem = /^[^\d.\-_]*/.exec(word)?.[0] ?? ''
    if (index > 0 && stem !== word) break
    if (stem) kept.push(stem)
    if (stem !== word || kept.length === MAX_FAMILY_WORDS) break
  }
  const family = kept.join(' ')
  return family.length >= MIN_FAMILY_LENGTH ? family : (words[0] ?? model)
}

function familyKey(model: string): string {
  return modelFamily(model).toLocaleLowerCase()
}

function familyKeysOf(workflow: CatalogWorkflow): string[] {
  return [...new Set(workflow.models.map(familyKey))]
}

export function runsOnOf(workflow: Pick<CatalogWorkflow, 'license' | 'canOpenLocal'>): RunsOn[] {
  if (workflow.license === 'partner') return ['credits']
  return workflow.canOpenLocal ? ['local'] : []
}

function fixedFacet(
  options: readonly string[],
  workflows: readonly CatalogWorkflow[],
  valuesOf: (workflow: CatalogWorkflow) => readonly string[]
): FacetOption[] {
  return options
    .map((value) => ({
      value,
      label: value,
      count: workflows.filter((workflow) => valuesOf(workflow).includes(value)).length
    }))
    .filter(({ count }) => count > 0)
}

function modelFacet(workflows: readonly CatalogWorkflow[]): FacetOption[] {
  const counts = new Map<string, number>()
  const spellings = new Map<string, Map<string, number>>()
  for (const workflow of workflows) {
    const seen = new Set<string>()
    for (const model of workflow.models) {
      const family = modelFamily(model)
      const key = family.toLocaleLowerCase()
      const forKey = spellings.get(key) ?? new Map<string, number>()
      forKey.set(family, (forKey.get(family) ?? 0) + 1)
      spellings.set(key, forKey)
      if (seen.has(key)) continue
      seen.add(key)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
  }
  return [...counts].map(([value, count]) => {
    const named = [...(spellings.get(value) ?? [])].sort((a, b) => b[1] - a[1])
    return { value, label: named[0]?.[0] ?? value, count }
  })
}

export function alphabetical<T extends FacetOption & { kind?: BrowseKind }>(
  options: readonly T[],
  labelOf: (option: T) => string,
  locale?: string
): T[] {
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  const isAll = (option: T): boolean => option.kind === 'all'
  return [
    ...options.filter(isAll),
    ...options
      .filter((option) => !isAll(option))
      .sort((a, b) => collator.compare(labelOf(a), labelOf(b)))
  ]
}

function withPicked(
  options: FacetOption[],
  picked: readonly string[],
  labelOf: (value: string) => string
): FacetOption[] {
  const missing = picked.filter((value) => !options.some((option) => option.value === value))
  return [...options, ...missing.map((value) => ({ value, label: labelOf(value), count: 0 }))]
}

function valuesIn(workflow: CatalogWorkflow, group: FilterGroup): string[] {
  if (group === 'runsOn') return runsOnOf(workflow)
  return familyKeysOf(workflow)
}

function matchesFilters(workflow: CatalogWorkflow, filters: WorkflowFilters): boolean {
  return FILTER_GROUPS.every(
    (group) =>
      filters[group].length === 0 ||
      valuesIn(workflow, group).some((value) => filters[group].includes(value))
  )
}

function countedFor(
  workflows: readonly CatalogWorkflow[],
  filters: WorkflowFilters,
  group: FilterGroup
): CatalogWorkflow[] {
  const others = { ...filters, [group]: [] }
  return workflows.filter((workflow) => matchesFilters(workflow, others))
}

export function workflowFacets(
  workflows: readonly CatalogWorkflow[],
  filters: WorkflowFilters = noWorkflowFilters(),
  everything: readonly CatalogWorkflow[] = workflows,
  locale?: string
): WorkflowFacets {
  let allModels: FacetOption[] | null = null
  const modelLabel = (value: string): string => {
    allModels ??= modelFacet(everything)
    return allModels.find((option) => option.value === value)?.label ?? value
  }
  return {
    runsOn: withPicked(
      fixedFacet(RUNS_ON, countedFor(workflows, filters, 'runsOn'), runsOnOf),
      filters.runsOn,
      (value) => value
    ),
    model: alphabetical(
      withPicked(modelFacet(countedFor(workflows, filters, 'model')), filters.model, modelLabel),
      ({ label }) => label,
      locale
    )
  }
}

export function browseValueOf(workflow: CatalogWorkflow): string | null {
  const collection = workflow.collection
  if (!collection) return null
  const shelf = SHELF_BY_COLLECTION.get(collection.title.toLocaleLowerCase())
  return shelf ?? `${COLLECTION_PREFIX}${collection.title}`
}

export type BrowsePick = string | readonly string[]

function browsePicks(browse: BrowsePick): string[] {
  const picks = typeof browse === 'string' ? [browse] : [...browse]
  return picks.filter((pick) => pick !== ALL_WORKFLOWS)
}

export function inBrowse(
  workflows: readonly CatalogWorkflow[],
  browse: BrowsePick
): CatalogWorkflow[] {
  const picks = browsePicks(browse)
  if (picks.length === 0) return [...workflows]
  return workflows.filter((workflow) => {
    const value = browseValueOf(workflow)
    return value !== null && picks.includes(value)
  })
}

function byCountThenLabel(a: BrowseOption, b: BrowseOption): number {
  return b.count - a.count || a.label.localeCompare(b.label)
}

export function browseOptions(
  everything: readonly CatalogWorkflow[],
  counted: readonly CatalogWorkflow[] = everything
): BrowseOption[] {
  const kinds = new Map<string, { kind: BrowseKind; label: string }>()
  for (const workflow of everything) {
    const value = browseValueOf(workflow)
    if (value === null || kinds.has(value)) continue
    const collection = workflow.collection!
    const kind: BrowseKind = !value.startsWith(COLLECTION_PREFIX)
      ? 'media'
      : collection.useCase
        ? 'useCase'
        : 'collection'
    kinds.set(value, { kind, label: kind === 'media' ? value : collection.title })
  }
  const counts = new Map<string, number>()
  for (const workflow of counted) {
    const value = browseValueOf(workflow)
    if (value !== null) counts.set(value, (counts.get(value) ?? 0) + 1)
  }
  const options = [...kinds].map(([value, { kind, label }]) => ({
    value,
    kind,
    label,
    count: counts.get(value) ?? 0
  }))
  const ofKind = (kind: BrowseKind) => options.filter((option) => option.kind === kind)
  const media = ofKind('media').sort(
    (a, b) =>
      MEDIA_SHELVES.indexOf(a.value as MediaShelf) - MEDIA_SHELVES.indexOf(b.value as MediaShelf)
  )
  return [
    { value: ALL_WORKFLOWS, kind: 'all', label: ALL_WORKFLOWS, count: counted.length },
    ...ofKind('useCase').sort(byCountThenLabel),
    ...media,
    ...ofKind('collection').sort(byCountThenLabel)
  ]
}

function normalizedQuery(query: string): string {
  return query.trim().toLocaleLowerCase()
}

function matchRank(workflow: CatalogWorkflow, needle: string): number | null {
  if (!needle) return 0
  const title = workflow.title.toLocaleLowerCase()
  if (title.startsWith(needle)) return 0
  if (title.includes(needle)) return 1
  if (workflow.models.some((model) => model.toLocaleLowerCase().includes(needle))) return 2
  if (workflow.description.toLocaleLowerCase().includes(needle)) return 3
  return null
}

export function filterWorkflows(
  workflows: readonly CatalogWorkflow[],
  filters: WorkflowFilters,
  query: string,
  browse: BrowsePick = ALL_WORKFLOWS
): CatalogWorkflow[] {
  const needle = normalizedQuery(query)
  return inBrowse(workflows, browse).filter(
    (workflow) => matchesFilters(workflow, filters) && matchRank(workflow, needle) !== null
  )
}

function freshness(publishedAt: string | null, now: number): number {
  const published = publishedAt === null ? Number.NaN : Date.parse(publishedAt)
  if (Number.isNaN(published)) return UNDATED_FRESHNESS
  const days = Math.max(0, (now - published) / DAY_MS)
  return Math.max(MIN_FRESHNESS, 1 / (1 + days / FRESHNESS_HALF_LIFE_DAYS))
}

function curatorBoost(rank: number | undefined): number {
  if (rank === undefined || Math.abs(rank) <= CURATOR_RANK_FLOOR) return 0
  const strength = Math.log1p(Math.abs(rank)) / Math.log1p(CURATOR_RANK_CEILING)
  return Math.sign(rank) * Math.min(1, strength)
}

export function recommendedScore(workflow: CatalogWorkflow, mostUses: number, now: number): number {
  const uses = mostUses > 0 ? (workflow.uses ?? 0) / mostUses : 0
  const curation = (curatorBoost(workflow.curatorRank) + 1) / 2
  return (
    uses * USES_WEIGHT +
    curation * CURATOR_WEIGHT +
    freshness(workflow.publishedAt, now) * FRESHNESS_WEIGHT
  )
}

export function mostUsesOf(workflows: readonly CatalogWorkflow[]): number {
  return Math.max(0, ...workflows.map((workflow) => workflow.uses ?? 0))
}

function byRecommended(
  workflows: readonly CatalogWorkflow[],
  now: number,
  mostUses: number
): (a: CatalogWorkflow, b: CatalogWorkflow) => number {
  const scores = new Map(
    workflows.map((workflow) => [workflow.id, recommendedScore(workflow, mostUses, now)])
  )
  return (a, b) => (scores.get(b.id) ?? 0) - (scores.get(a.id) ?? 0)
}

function newestFirst(a: CatalogWorkflow, b: CatalogWorkflow): number {
  if (a.publishedAt === b.publishedAt) return 0
  if (a.publishedAt === null) return 1
  if (b.publishedAt === null) return -1
  return b.publishedAt.localeCompare(a.publishedAt)
}

function mostUsedFirst(a: CatalogWorkflow, b: CatalogWorkflow): number {
  return (b.uses ?? 0) - (a.uses ?? 0)
}

function smallestFirst(a: CatalogWorkflow, b: CatalogWorkflow): number {
  if (a.downloadBytes === b.downloadBytes) return 0
  if (a.downloadBytes === undefined) return 1
  if (b.downloadBytes === undefined) return -1
  return a.downloadBytes - b.downloadBytes
}

function comparatorFor(
  sort: WorkflowSort,
  workflows: readonly CatalogWorkflow[],
  locale: string,
  now: number,
  mostUses: number | undefined
): (a: CatalogWorkflow, b: CatalogWorkflow) => number {
  if (sort === 'recommended') {
    return byRecommended(workflows, now, mostUses ?? mostUsesOf(workflows))
  }
  if (sort === 'popular') return mostUsedFirst
  if (sort === 'newest') return newestFirst
  if (sort === 'smallest') return smallestFirst
  const collator = new Intl.Collator(locale, { sensitivity: 'base', numeric: true })
  return (a, b) => collator.compare(a.title, b.title)
}

export function sortWorkflows(
  workflows: readonly CatalogWorkflow[],
  sort: WorkflowSort,
  locale: string,
  {
    query = '',
    now = Date.now(),
    mostUses
  }: { query?: string; now?: number; mostUses?: number } = {}
): CatalogWorkflow[] {
  const sorted = [...workflows].sort(comparatorFor(sort, workflows, locale, now, mostUses))
  const needle = normalizedQuery(query)
  if (!needle) return sorted
  return sorted.sort(
    (a, b) => (matchRank(a, needle) ?? NO_MATCH) - (matchRank(b, needle) ?? NO_MATCH)
  )
}

export function humanizeSlug(slug: string): string {
  const words = slug.replace(/[-_]+/g, ' ').trim()
  return words ? words[0]!.toLocaleUpperCase() + words.slice(1) : slug
}
