import { describe, expect, it } from 'vitest'
import type { CatalogWorkflow } from '../types/ipc'
import {
  activeFilterCount,
  filterWorkflows,
  modelFamily,
  mostUsesOf,
  noWorkflowFilters,
  recommendedScore,
  sortWorkflows,
  toggleFilter,
  workflowFacets
} from './exploreWorkflows'

const NOW = Date.parse('2026-12-01T00:00:00Z')

function workflow(over: Partial<CatalogWorkflow> & Pick<CatalogWorkflow, 'id'>): CatalogWorkflow {
  return {
    title: over.id,
    description: '',
    thumbnailUrl: null,
    canOpenLocal: true,
    canOpenCloud: false,
    minComfyUIVersion: null,
    hubUrl: `https://comfy.org/hub/workflows/${over.id}`,
    longDescription: null,
    author: null,
    generationType: null,
    useCases: [],
    models: [],
    uses: null,
    license: null,
    publishedAt: null,
    media: [],
    tutorialUrl: null,
    ...over
  }
}

const LTX = workflow({
  id: 'ltx',
  title: 'LTX-2.3: Image to Video',
  description: 'Bring a still picture to life.',
  makes: 'video',
  models: ['LTX-2.3'],
  license: 'open-source',
  uses: 17000,
  downloadBytes: 47_200_000_000,
  publishedAt: '2026-03-05'
})
const BANANA = workflow({
  id: 'banana',
  title: 'Nano Banana Text to Image',
  makes: 'picture',
  models: ['Nano Banana Pro'],
  license: 'partner',
  uses: 5000,
  publishedAt: '2026-11-20'
})
const UPSCALE = workflow({
  id: 'upscale',
  title: 'Clarity upscale',
  description: 'Sharpen a video with SeedVR2.',
  makes: 'picture',
  models: ['SeedVR2'],
  uses: 900,
  downloadBytes: 8_200_000_000,
  publishedAt: '2025-01-10'
})
const BANANA_2 = workflow({
  id: 'banana-2',
  title: 'Nano Banana 2 Edit',
  makes: 'picture',
  models: ['Nano Banana 2'],
  license: 'partner'
})
const ALL = [LTX, BANANA, UPSCALE, BANANA_2]

function ids(list: CatalogWorkflow[]): string[] {
  return list.map(({ id }) => id)
}

describe('Workflow model families', () => {
  it.each([
    ['Wan2.2', 'Wan'],
    ['LTX-2.3', 'LTX'],
    ['FLUX.1 Kontext', 'FLUX'],
    ['FLUX 3 Image', 'FLUX'],
    ['Nano Banana Pro', 'Nano Banana'],
    ['Nano Banana 2', 'Nano Banana'],
    ['MiniMax H3 Image', 'MiniMax'],
    ['Gemini3 Pro Image Preview', 'Gemini'],
    ['Qwen-Image-Edit', 'Qwen'],
    ['Seedance1.0 Pro', 'Seedance'],
    ['GPT Image 2.6', 'GPT Image'],
    ['Kling', 'Kling'],
    ['Z-Image-Turbo', 'Z-Image-Turbo']
  ])('groups %s under %s', (model, family) => {
    expect(modelFamily(model)).toBe(family)
  })
})

describe('Workflow filters', () => {
  it('offers what each workflow makes, where it runs and its model family, with counts', () => {
    expect(workflowFacets(ALL)).toEqual({
      makes: [
        { value: 'picture', label: 'picture', count: 3 },
        { value: 'video', label: 'video', count: 1 }
      ],
      runsOn: [
        { value: 'local', label: 'local', count: 2 },
        { value: 'credits', label: 'credits', count: 2 }
      ],
      model: [
        { value: 'nano banana', label: 'Nano Banana', count: 2 },
        { value: 'ltx', label: 'LTX', count: 1 },
        { value: 'seedvr', label: 'SeedVR', count: 1 }
      ]
    })
  })

  it('matches any pick inside a row and every row that has a pick', () => {
    const pictures = toggleFilter(noWorkflowFilters(), 'makes', 'picture')
    expect(ids(filterWorkflows(ALL, pictures, ''))).toEqual(['banana', 'upscale', 'banana-2'])

    const picturesOrVideos = toggleFilter(pictures, 'makes', 'video')
    expect(ids(filterWorkflows(ALL, picturesOrVideos, ''))).toEqual(ids(ALL))

    const freePictures = toggleFilter(pictures, 'runsOn', 'local')
    expect(ids(filterWorkflows(ALL, freePictures, ''))).toEqual(['upscale'])

    const bananas = toggleFilter(noWorkflowFilters(), 'model', 'nano banana')
    expect(ids(filterWorkflows(ALL, bananas, ''))).toEqual(['banana', 'banana-2'])
  })

  it('leaves a free workflow that cannot open on this computer out of This computer, and lists it with no Runs on pick', () => {
    const cloudOnly = workflow({
      id: 'cloud-only',
      makes: 'video',
      models: ['Wan2.2'],
      canOpenLocal: false,
      canOpenCloud: true
    })
    const withCloudOnly = [...ALL, cloudOnly]

    expect(workflowFacets(withCloudOnly).runsOn).toEqual([
      { value: 'local', label: 'local', count: 2 },
      { value: 'credits', label: 'credits', count: 2 }
    ])
    const local = toggleFilter(noWorkflowFilters(), 'runsOn', 'local')
    expect(ids(filterWorkflows(withCloudOnly, local, ''))).toEqual(['ltx', 'upscale'])
    const credits = toggleFilter(noWorkflowFilters(), 'runsOn', 'credits')
    expect(ids(filterWorkflows(withCloudOnly, credits, ''))).toEqual(['banana', 'banana-2'])
    expect(ids(filterWorkflows(withCloudOnly, noWorkflowFilters(), ''))).toContain('cloud-only')
  })

  it('takes a pick off when it is chosen again, and counts every pick', () => {
    const picked = toggleFilter(
      toggleFilter(noWorkflowFilters(), 'makes', 'video'),
      'runsOn',
      'credits'
    )
    expect(activeFilterCount(picked)).toBe(2)
    expect(activeFilterCount(toggleFilter(picked, 'makes', 'video'))).toBe(1)
    expect(activeFilterCount(noWorkflowFilters())).toBe(0)
  })

  it('searches the title, the models and the description', () => {
    expect(ids(filterWorkflows(ALL, noWorkflowFilters(), 'seedvr'))).toEqual(['upscale'])
    expect(ids(filterWorkflows(ALL, noWorkflowFilters(), 'still picture'))).toEqual(['ltx'])
    const videos = toggleFilter(noWorkflowFilters(), 'makes', 'video')
    expect(filterWorkflows(ALL, videos, 'banana')).toEqual([])
  })
})

describe('Workflow order', () => {
  const order = (sort: Parameters<typeof sortWorkflows>[1], query = '') =>
    ids(sortWorkflows(ALL, sort, 'en', { query, now: NOW }))

  it('ranks Recommended the way ComfyUI does: uses half, curator rank three tenths, newness one fifth', () => {
    expect(recommendedScore(LTX, 17000, NOW)).toBeCloseTo(0.5 + 0.15 + 0.2 / (1 + 271 / 90), 3)
    expect(recommendedScore(BANANA_2, 17000, NOW)).toBeCloseTo(0.15 + 0.1, 3)
    expect(order('recommended')).toEqual(['ltx', 'banana', 'banana-2', 'upscale'])
  })

  it('moves a workflow a curator ranked up, and ignores small ranks', () => {
    const boosted = { ...UPSCALE, curatorRank: 1000 }
    const small = { ...UPSCALE, curatorRank: 5 }
    expect(recommendedScore(boosted, 17000, NOW)).toBeGreaterThan(
      recommendedScore(UPSCALE, 17000, NOW) + 0.14
    )
    expect(recommendedScore(small, 17000, NOW)).toBe(recommendedScore(UPSCALE, 17000, NOW))
  })

  it('keeps the Recommended order of what a filter leaves when scored against the full list', () => {
    const popular = workflow({ id: 'popular', makes: 'video', uses: 10000 })
    const used = workflow({ id: 'used', makes: 'picture', uses: 1000 })
    const curated = workflow({ id: 'curated', makes: 'picture', uses: 0, curatorRank: 1000 })
    const everything = [popular, used, curated]
    const pictures = filterWorkflows(
      everything,
      toggleFilter(noWorkflowFilters(), 'makes', 'picture'),
      ''
    )
    const recommended = (list: CatalogWorkflow[], mostUses?: number) =>
      ids(sortWorkflows(list, 'recommended', 'en', { now: NOW, mostUses }))

    expect(mostUsesOf(everything)).toBe(10000)
    expect(recommended(everything)).toEqual(['popular', 'curated', 'used'])
    expect(recommended(pictures, mostUsesOf(everything))).toEqual(['curated', 'used'])
    expect(recommended(pictures)).toEqual(['used', 'curated'])
  })

  it('sorts by uses, by date, by download size with nothing to download last, or by name', () => {
    expect(order('popular')).toEqual(['ltx', 'banana', 'upscale', 'banana-2'])
    expect(order('newest')).toEqual(['banana', 'ltx', 'upscale', 'banana-2'])
    expect(order('smallest')).toEqual(['upscale', 'ltx', 'banana', 'banana-2'])
    expect(order('name')).toEqual(['upscale', 'ltx', 'banana-2', 'banana'])
  })

  it('puts the best match first while a search is typed, then keeps the chosen order', () => {
    expect(order('popular', 'banana')).toEqual(['banana', 'banana-2', 'ltx', 'upscale'])
    expect(order('popular', 'picture')).toEqual(['ltx', 'banana', 'upscale', 'banana-2'])
  })
})
