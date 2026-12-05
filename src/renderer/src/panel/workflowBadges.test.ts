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

  it('keeps the badges set in the catalog after the crown, and adds no second crown or second New', () => {
    const crown: AppBadge = { id: 'pro', style: 'crown', text: { en: 'Pro' } }
    const fresh: AppBadge = { id: 'fresh', style: 'chip', text: { en: 'New' } }
    expect(
      badgesOf({ badges: [crown, fresh], license: 'partner', publishedAt: '2026-11-20' })
    ).toEqual(['pro', 'fresh'])
    const label: AppBadge = { id: 'hot', style: 'label', text: { en: 'Hot' } }
    expect(badgesOf({ badges: [label], license: 'partner' })).toEqual([
      'workflow-uses-credits',
      'hot'
    ])
  })

  it('puts the crown first and New beside it', () => {
    const catalogNew: AppBadge = { id: 'set-new', style: 'chip', text: { en: 'New' } }
    expect(
      workflowBadges(
        { badges: [catalogNew], license: 'partner', publishedAt: '2026-11-20' },
        t,
        NOW
      ).map(({ id }) => id)
    ).toEqual(['workflow-uses-credits', 'set-new'])
    expect(
      workflowBadges({ license: 'partner', publishedAt: '2026-11-20' }, t, NOW).map(({ id }) => id)
    ).toEqual(['workflow-uses-credits', 'workflow-new'])
  })

  it('never shows more than four badges, keeping the crown', () => {
    const set = ['a', 'b', 'c', 'd'].map((id): AppBadge => ({
      id,
      style: 'label',
      text: { en: id }
    }))
    expect(badgesOf({ badges: set, license: 'partner' })).toEqual([
      'workflow-uses-credits',
      'a',
      'b',
      'c'
    ])
  })
})

describe('Workflow card pills', () => {
  const base = {
    canOpenLocal: true,
    license: null,
    models: [] as string[]
  } as const

  it('says what a local workflow makes and its main model, and leaves free and the download to the detail', () => {
    expect(
      workflowPills({
        ...base,
        makes: 'video',
        models: ['LTX-2.3', 'Gemma 3']
      })
    ).toEqual([
      { kind: 'makes', makes: 'video' },
      { kind: 'model', model: 'LTX-2.3' }
    ])
  })

  it('names the model of a partner workflow too, and leaves credits to the crown at the top', () => {
    expect(
      workflowPills({
        ...base,
        license: 'partner',
        makes: 'picture',
        models: ['Nano Banana Pro']
      })
    ).toEqual([
      { kind: 'makes', makes: 'picture' },
      { kind: 'model', model: 'Nano Banana Pro' }
    ])
  })

  it('never shows more than two facts on a card', () => {
    expect(
      workflowPills({ ...base, license: 'partner', makes: 'video', models: ['Kling', 'Veo'] })
    ).toHaveLength(2)
    expect(workflowPills({ ...base, makes: 'video', models: ['Wan', 'LTX'] })).toHaveLength(2)
  })

  it('shows only the model when the catalog does not say what a workflow makes', () => {
    expect(workflowPills({ ...base, canOpenLocal: false, models: ['FLUX'] })).toEqual([
      { kind: 'model', model: 'FLUX' }
    ])
    expect(workflowPills(base)).toEqual([])
  })
})
