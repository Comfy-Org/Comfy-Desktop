import { describe, expect, it } from 'vitest'
import type { AppBadge } from '../types/ipc'
import { isNewWorkflow, workflowBadges, workflowPills } from './workflowBadges'

const NOW = Date.parse('2026-12-01T00:00:00Z')
const t = (key: string): string => key

function badgesOf(
  over: Partial<{
    badges: AppBadge[]
    license: 'open-source' | 'partner' | null
    publishedAt: string | null
  }>
): string[] {
  return workflowBadges({ license: null, publishedAt: null, ...over }, t, NOW).map(({ id }) => id)
}

describe('Workflow card badges', () => {
  it('gives a partner workflow the crown that says it uses credits, and an open-source one none', () => {
    const [crown] = workflowBadges({ license: 'partner', publishedAt: null }, t, NOW)
    expect(crown).toEqual({
      id: 'workflow-uses-credits',
      style: 'crown',
      text: { en: 'workflows.badges.usesCredits' },
      description: { en: 'workflows.badges.usesCreditsDescription' }
    })
    expect(badgesOf({ license: 'open-source' })).toEqual([])
    expect(badgesOf({ license: null })).toEqual([])
  })

  it('marks a workflow dated in the last 30 days as new', () => {
    expect(isNewWorkflow({ publishedAt: '2026-11-01' }, NOW)).toBe(true)
    expect(isNewWorkflow({ publishedAt: '2026-10-31' }, NOW)).toBe(false)
    expect(isNewWorkflow({ publishedAt: '2026-12-25' }, NOW)).toBe(false)
    expect(isNewWorkflow({ publishedAt: null }, NOW)).toBe(false)
    expect(badgesOf({ license: 'partner', publishedAt: '2026-11-20' })).toEqual([
      'workflow-uses-credits',
      'workflow-new'
    ])
  })

  it('shows the badges set in the catalog first, and adds no second crown or second New', () => {
    const crown: AppBadge = { id: 'pro', style: 'crown', text: { en: 'Pro' } }
    const fresh: AppBadge = { id: 'fresh', style: 'chip', text: { en: 'New' } }
    expect(
      badgesOf({ badges: [crown, fresh], license: 'partner', publishedAt: '2026-11-20' })
    ).toEqual(['pro', 'fresh'])
    const label: AppBadge = { id: 'hot', style: 'label', text: { en: 'Hot' } }
    expect(badgesOf({ badges: [label], license: 'partner' })).toEqual([
      'hot',
      'workflow-uses-credits'
    ])
  })

  it('leaves the crown off when the card shows credits another way, and keeps New', () => {
    expect(
      workflowBadges({ license: 'partner', publishedAt: '2026-11-20' }, t, NOW, {
        credits: false
      }).map(({ id }) => id)
    ).toEqual(['workflow-new'])
  })

  it('never shows more than four badges', () => {
    const set = ['a', 'b', 'c', 'd'].map((id): AppBadge => ({
      id,
      style: 'label',
      text: { en: id }
    }))
    expect(badgesOf({ badges: set, license: 'partner' })).toEqual(['a', 'b', 'c', 'd'])
  })
})

describe('Workflow card pills', () => {
  const base = {
    canOpenLocal: true,
    license: null,
    models: [] as string[]
  } as const

  it('says what a local workflow makes, that it is free here, its download and its model', () => {
    expect(
      workflowPills({
        ...base,
        makes: 'video',
        downloadBytes: 47_200_000_000,
        models: ['LTX-2.3', 'Gemma 3']
      })
    ).toEqual([
      { kind: 'makes', makes: 'video' },
      { kind: 'local' },
      { kind: 'size', bytes: 47_200_000_000 },
      { kind: 'model', model: 'LTX-2.3' }
    ])
  })

  it('says a partner workflow uses credits, with no download, even when it could open here', () => {
    expect(
      workflowPills({
        ...base,
        license: 'partner',
        makes: 'picture',
        downloadBytes: 1_000,
        models: ['Nano Banana Pro']
      })
    ).toEqual([
      { kind: 'makes', makes: 'picture' },
      { kind: 'credits' },
      { kind: 'model', model: 'Nano Banana Pro' }
    ])
  })

  it('says nothing about where a workflow runs when it cannot open here and is not a partner one', () => {
    expect(workflowPills({ ...base, canOpenLocal: false, downloadBytes: 9_000 })).toEqual([])
  })
})
