import {
  APP_INDUSTRIES,
  APP_MAKES,
  APP_RUNS_ON
} from '@comfyorg/desktop-host-contract/src/shared/appTags'
import type { AppTags } from '@comfyorg/desktop-host-contract/src/shared/appTags'
import type { HiddenAppCard, HiddenAppStage } from '../types/ipc'

export type TagGroup = 'makes' | 'industries' | 'runsOn'

export const STAGES: readonly HiddenAppStage[] = ['test', 'staging', 'production', 'off']
export const TAG_GROUPS: readonly TagGroup[] = ['makes', 'industries', 'runsOn']

const TAG_OPTIONS: Record<TagGroup, readonly string[]> = {
  makes: APP_MAKES,
  industries: APP_INDUSTRIES,
  runsOn: APP_RUNS_ON
}

export interface StaffAppFilters {
  stage: HiddenAppStage | null
  makes: string[]
  industries: string[]
  runsOn: string[]
}

export interface StageGroup {
  stage: HiddenAppStage
  apps: HiddenAppCard[]
}

export interface TagCount {
  value: string
  count: number
}

export interface StaffAppFacets {
  stages: Record<HiddenAppStage, number>
  makes: TagCount[]
  industries: TagCount[]
  runsOn: TagCount[]
}

export function noStaffAppFilters(): StaffAppFilters {
  return { stage: null, makes: [], industries: [], runsOn: [] }
}

export function isFiltered(filters: StaffAppFilters): boolean {
  return filters.stage !== null || TAG_GROUPS.some((group) => filters[group].length > 0)
}

export function toggleTag(
  filters: StaffAppFilters,
  group: TagGroup,
  value: string
): StaffAppFilters {
  const picked = filters[group]
  const next = picked.includes(value)
    ? picked.filter((each) => each !== value)
    : TAG_OPTIONS[group].filter((each) => each === value || picked.includes(each))
  return { ...filters, [group]: next }
}

export function groupByStage(apps: readonly HiddenAppCard[]): StageGroup[] {
  return STAGES.flatMap((stage) => {
    const staged = apps.filter((app) => app.stage === stage)
    return staged.length > 0 ? [{ stage, apps: staged }] : []
  })
}

export function tagsIn(tags: AppTags, group: TagGroup): readonly string[] {
  return tags[group]
}

function tagCounts(apps: readonly HiddenAppCard[], group: TagGroup): TagCount[] {
  const counts = TAG_OPTIONS[group].map((value) => ({
    value,
    count: apps.filter((app) => tagsIn(app.tags, group).includes(value)).length
  }))
  return counts.filter(({ count }) => count > 0)
}

export function facetsOf(apps: readonly HiddenAppCard[]): StaffAppFacets {
  const stages = Object.fromEntries(
    STAGES.map((stage) => [stage, apps.filter((app) => app.stage === stage).length])
  ) as Record<HiddenAppStage, number>
  return {
    stages,
    makes: tagCounts(apps, 'makes'),
    industries: tagCounts(apps, 'industries'),
    runsOn: tagCounts(apps, 'runsOn')
  }
}

function matchesTags(app: HiddenAppCard, filters: StaffAppFilters): boolean {
  return TAG_GROUPS.every(
    (group) =>
      filters[group].length === 0 ||
      filters[group].some((value) => tagsIn(app.tags, group).includes(value))
  )
}

function matchesQuery(app: HiddenAppCard, needle: string): boolean {
  return !needle || `${app.title}\n${app.description}`.toLocaleLowerCase().includes(needle)
}

export function filterApps(
  apps: readonly HiddenAppCard[],
  filters: StaffAppFilters,
  query: string
): HiddenAppCard[] {
  const needle = query.trim().toLocaleLowerCase()
  return apps.filter(
    (app) =>
      (filters.stage === null || app.stage === filters.stage) &&
      matchesTags(app, filters) &&
      matchesQuery(app, needle)
  )
}
