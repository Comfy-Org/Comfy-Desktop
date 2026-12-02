import type { CatalogWorkflow, CatalogWorkflowMakes } from '../types/ipc'

export type RunsOn = 'local' | 'credits'
export type WorkflowSort = 'recommended' | 'popular' | 'newest' | 'smallest' | 'name'
export type CardSize = 'small' | 'medium' | 'large'
export type FilterGroup = 'makes' | 'runsOn' | 'model'

export const CARD_SIZES: readonly CardSize[] = ['small', 'medium', 'large']
export const WORKFLOW_SORTS: readonly WorkflowSort[] = [
  'recommended',
  'popular',
  'newest',
  'smallest',
  'name'
]
export const WORKFLOW_MAKES: readonly CatalogWorkflowMakes[] = [
  'picture',
  'video',
  'sound',
  '3d',
  'text'
]
export const RUNS_ON: readonly RunsOn[] = ['local', 'credits']
export const FILTER_GROUPS: readonly FilterGroup[] = ['makes', 'runsOn', 'model']

export type WorkflowFilters = Record<FilterGroup, string[]>

export interface FacetOption {
  value: string
  label: string
  count: number
}

export type WorkflowFacets = Record<FilterGroup, FacetOption[]>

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
  return { makes: [], runsOn: [], model: [] }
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

export function runsOnOf(workflow: CatalogWorkflow): RunsOn[] {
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
  return [...counts]
    .map(([value, count]) => {
      const named = [...(spellings.get(value) ?? [])].sort((a, b) => b[1] - a[1])
      return { value, label: named[0]?.[0] ?? value, count }
    })
    .sort((a, b) => b.count - a.count || a.label.localeCompare(b.label))
}

export function workflowFacets(workflows: readonly CatalogWorkflow[]): WorkflowFacets {
  return {
    makes: fixedFacet(WORKFLOW_MAKES, workflows, (workflow) =>
      workflow.makes ? [workflow.makes] : []
    ),
    runsOn: fixedFacet(RUNS_ON, workflows, runsOnOf),
    model: modelFacet(workflows)
  }
}

function valuesIn(workflow: CatalogWorkflow, group: FilterGroup): string[] {
  if (group === 'makes') return workflow.makes ? [workflow.makes] : []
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
  query: string
): CatalogWorkflow[] {
  const needle = normalizedQuery(query)
  return workflows.filter(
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
