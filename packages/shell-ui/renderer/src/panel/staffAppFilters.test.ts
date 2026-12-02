import { describe, expect, it } from 'vitest'

import {
  facetsOf,
  filterApps,
  groupByStage,
  isFiltered,
  noStaffAppFilters,
  toggleTag
} from './staffAppFilters'
import type { StaffAppFilters } from './staffAppFilters'
import type { HiddenAppCard } from '../types/ipc'

function card(
  id: string,
  stage: HiddenAppCard['stage'],
  tags: Partial<HiddenAppCard['tags']> = {}
): HiddenAppCard {
  return {
    id,
    title: `Title of ${id}`,
    description: `About ${id}`,
    covers: [],
    reasons: [],
    page: stage === 'test' || stage === 'off' ? 'missing' : 'live',
    stage,
    tags: { makes: [], industries: [], runsOn: [], paid: false, ...tags }
  }
}

const RELIGHT = card('relight', 'production', {
  makes: ['picture'],
  industries: ['photography'],
  runsOn: ['cloud', 'local']
})
const STORYBOARD = card('storyboard', 'test', {
  makes: ['picture', 'video'],
  industries: ['marketing'],
  runsOn: ['cloud']
})
const SCORE = card('score', 'staging', { makes: ['sound'], runsOn: ['local'] })
const OLD = card('old-app', 'off')
const WALKTHROUGH = card('walkthrough', 'test', {
  makes: ['3d'],
  industries: ['architecture'],
  runsOn: ['cloud']
})

const APPS = [RELIGHT, STORYBOARD, SCORE, OLD, WALKTHROUGH]

function filtersWith(fields: Partial<StaffAppFilters>): StaffAppFilters {
  return { ...noStaffAppFilters(), ...fields }
}

function ids(apps: readonly HiddenAppCard[]): string[] {
  return apps.map((app) => app.id)
}

describe('groupByStage', () => {
  it('groups apps as Test, Staging, Production, Off, keeping their order inside each', () => {
    expect(groupByStage(APPS).map((group) => [group.stage, ids(group.apps)])).toEqual([
      ['test', ['storyboard', 'walkthrough']],
      ['staging', ['score']],
      ['production', ['relight']],
      ['off', ['old-app']]
    ])
  })

  it('leaves out a stage with no apps', () => {
    expect(groupByStage([SCORE, OLD]).map((group) => group.stage)).toEqual(['staging', 'off'])
    expect(groupByStage([])).toEqual([])
  })
})

describe('facetsOf', () => {
  it('counts apps in each stage, zero included', () => {
    expect(facetsOf([STORYBOARD, WALKTHROUGH, RELIGHT]).stages).toEqual({
      test: 2,
      staging: 0,
      production: 1,
      off: 0
    })
  })

  it('counts each tag value in list order, leaving out values no app has', () => {
    const facets = facetsOf(APPS)

    expect(facets.makes).toEqual([
      { value: 'picture', count: 2 },
      { value: 'video', count: 1 },
      { value: 'sound', count: 1 },
      { value: '3d', count: 1 }
    ])
    expect(facets.industries).toEqual([
      { value: 'architecture', count: 1 },
      { value: 'marketing', count: 1 },
      { value: 'photography', count: 1 }
    ])
    expect(facets.runsOn).toEqual([
      { value: 'cloud', count: 3 },
      { value: 'local', count: 2 }
    ])
  })

  it('has no tag values when no app has an app.json', () => {
    expect(facetsOf([OLD])).toMatchObject({ makes: [], industries: [], runsOn: [] })
  })
})

describe('filterApps', () => {
  it('keeps every app with no filters and no search', () => {
    expect(ids(filterApps(APPS, noStaffAppFilters(), '  '))).toEqual(ids(APPS))
  })

  it('keeps only the picked stage', () => {
    expect(ids(filterApps(APPS, filtersWith({ stage: 'test' }), ''))).toEqual([
      'storyboard',
      'walkthrough'
    ])
  })

  it('keeps an app with any of the values picked in one group', () => {
    const filters = filtersWith({ makes: ['video', 'sound'] })

    expect(ids(filterApps(APPS, filters, ''))).toEqual(['storyboard', 'score'])
  })

  it('keeps only apps that match every group with a value picked', () => {
    const filters = filtersWith({ makes: ['picture'], runsOn: ['local'] })

    expect(ids(filterApps(APPS, filters, ''))).toEqual(['relight'])
  })

  it('drops apps with no tags once a tag is picked', () => {
    expect(ids(filterApps([OLD], filtersWith({ industries: ['vfx'] }), ''))).toEqual([])
  })

  it('matches the search in the title or description, ignoring case and spaces around it', () => {
    expect(ids(filterApps(APPS, noStaffAppFilters(), '  RELIGHT '))).toEqual(['relight'])
    expect(ids(filterApps(APPS, noStaffAppFilters(), 'about score'))).toEqual(['score'])
  })

  it('needs the stage, the tags and the search to all match', () => {
    const filters = filtersWith({ stage: 'test', runsOn: ['cloud'] })

    expect(ids(filterApps(APPS, filters, 'walk'))).toEqual(['walkthrough'])
    expect(ids(filterApps(APPS, filters, 'relight'))).toEqual([])
  })
})

describe('toggleTag and isFiltered', () => {
  it('adds a value in list order, and takes it away when picked again', () => {
    const once = toggleTag(noStaffAppFilters(), 'makes', 'video')
    const twice = toggleTag(once, 'makes', 'picture')

    expect(twice.makes).toEqual(['picture', 'video'])
    expect(toggleTag(twice, 'makes', 'video').makes).toEqual(['picture'])
  })

  it('leaves the other groups and the stage alone', () => {
    const filters = filtersWith({ stage: 'staging', runsOn: ['cloud'] })

    expect(toggleTag(filters, 'industries', 'vfx')).toEqual({
      stage: 'staging',
      makes: [],
      industries: ['vfx'],
      runsOn: ['cloud']
    })
  })

  it('says filters are on once a stage or any tag is picked', () => {
    expect(isFiltered(noStaffAppFilters())).toBe(false)
    expect(isFiltered(filtersWith({ stage: 'off' }))).toBe(true)
    expect(isFiltered(filtersWith({ runsOn: ['local'] }))).toBe(true)
  })
})
