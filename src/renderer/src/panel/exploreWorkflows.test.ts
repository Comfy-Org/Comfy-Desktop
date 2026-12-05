import { describe, expect, it } from 'vitest'
import type { CatalogWorkflow } from '../types/ipc'
import {
  activeFilterCount,
  alphabetical,
  browseOptions,
  browseValueOf,
  filterWorkflows,
  inBrowse,
  modelFamily,
  mostUsesOf,
  noWorkflowFilters,
  recommendedScore,
  sortWorkflows,
  toggleFilter,
  workflowFacets,
  type BrowseKind,
  type BrowseOption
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
  collection: { title: 'Video', useCase: false },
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
  collection: { title: 'Product & Ads', useCase: true },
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
  collection: { title: 'Image Tools', useCase: false },
  models: ['SeedVR2'],
  uses: 900,
  downloadBytes: 8_200_000_000,
  publishedAt: '2025-01-10'
})
const BANANA_2 = workflow({
  id: 'banana-2',
  title: 'Nano Banana 2 Edit',
  makes: 'picture',
  collection: { title: 'Product & Ads', useCase: true },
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
  it('offers where each workflow runs and its model family A to Z, with counts', () => {
    expect(workflowFacets(ALL)).toEqual({
      runsOn: [
        { value: 'local', label: 'local', count: 2 },
        { value: 'credits', label: 'credits', count: 2 }
      ],
      model: [
        { value: 'ltx', label: 'LTX', count: 1 },
        { value: 'nano banana', label: 'Nano Banana', count: 2 },
        { value: 'seedvr', label: 'SeedVR', count: 1 }
      ]
    })
  })

  it('lists model families A to Z whatever their counts, ignoring case', () => {
    const many = (id: string, model: string, copies: number) =>
      Array.from({ length: copies }, (_, index) =>
        workflow({ id: `${id}-${index}`, models: [model] })
      )
    const workflows = [
      ...many('wan', 'Wan2.2', 5),
      ...many('flux', 'FLUX.1 Kontext', 3),
      ...many('ace', 'ace-step', 1),
      ...many('kling', 'Kling', 4)
    ]

    expect(workflowFacets(workflows).model.map(({ label }) => label)).toEqual([
      'ace',
      'FLUX',
      'Kling',
      'Wan'
    ])
  })

  it('puts a kept model pick with nothing left in its A to Z place', () => {
    const acePick = toggleFilter(noWorkflowFilters(), 'model', 'ace')
    const ace = workflow({ id: 'ace', models: ['ace-step'] })

    expect(workflowFacets([LTX, UPSCALE], acePick, [ace, LTX, UPSCALE]).model).toEqual([
      { value: 'ace', label: 'ace', count: 0 },
      { value: 'ltx', label: 'LTX', count: 1 },
      { value: 'seedvr', label: 'SeedVR', count: 1 }
    ])
  })

  it('sorts model families in the language of the app', () => {
    const workflows = [
      workflow({ id: 'zeta', models: ['Zeta'] }),
      workflow({ id: 'aeta', models: ['Ääkkönen'] }),
      workflow({ id: 'beta', models: ['Beta'] })
    ]

    expect(
      workflowFacets(workflows, noWorkflowFilters(), workflows, 'en').model.map(
        ({ label }) => label
      )
    ).toEqual(['Ääkkönen', 'Beta', 'Zeta'])
    expect(
      workflowFacets(workflows, noWorkflowFilters(), workflows, 'sv').model.map(
        ({ label }) => label
      )
    ).toEqual(['Beta', 'Zeta', 'Ääkkönen'])
  })

  it('counts each filter with the picks of the other filters, not its own', () => {
    const local = toggleFilter(noWorkflowFilters(), 'runsOn', 'local')

    expect(workflowFacets(ALL, local)).toEqual({
      runsOn: [
        { value: 'local', label: 'local', count: 2 },
        { value: 'credits', label: 'credits', count: 2 }
      ],
      model: [
        { value: 'ltx', label: 'LTX', count: 1 },
        { value: 'seedvr', label: 'SeedVR', count: 1 }
      ]
    })
  })

  it('keeps a pick in the list with no workflows left, named from the whole list', () => {
    const bananas = toggleFilter(noWorkflowFilters(), 'model', 'nano banana')

    expect(workflowFacets([LTX], bananas, ALL).model).toEqual([
      { value: 'ltx', label: 'LTX', count: 1 },
      { value: 'nano banana', label: 'Nano Banana', count: 0 }
    ])
  })

  it('matches any pick inside a filter and every filter that has a pick', () => {
    const freeOrCredits = toggleFilter(
      toggleFilter(noWorkflowFilters(), 'runsOn', 'local'),
      'runsOn',
      'credits'
    )
    expect(ids(filterWorkflows(ALL, freeOrCredits, ''))).toEqual(ids(ALL))

    const bananas = toggleFilter(noWorkflowFilters(), 'model', 'nano banana')
    expect(ids(filterWorkflows(ALL, bananas, ''))).toEqual(['banana', 'banana-2'])

    const freeBananas = toggleFilter(bananas, 'runsOn', 'local')
    expect(filterWorkflows(ALL, freeBananas, '')).toEqual([])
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
      toggleFilter(noWorkflowFilters(), 'model', 'ltx'),
      'runsOn',
      'credits'
    )
    expect(activeFilterCount(picked)).toBe(2)
    expect(activeFilterCount(toggleFilter(picked, 'model', 'ltx'))).toBe(1)
    expect(activeFilterCount(noWorkflowFilters())).toBe(0)
  })

  it('searches the title, the models and the description', () => {
    expect(ids(filterWorkflows(ALL, noWorkflowFilters(), 'seedvr'))).toEqual(['upscale'])
    expect(ids(filterWorkflows(ALL, noWorkflowFilters(), 'still picture'))).toEqual(['ltx'])
    const credits = toggleFilter(noWorkflowFilters(), 'runsOn', 'credits')
    expect(filterWorkflows(ALL, credits, 'clarity')).toEqual([])
  })
})

describe('Browsing workflows', () => {
  it.each([
    ['Image', 'images'],
    ['Vector', 'images'],
    ['Node Basics', 'images'],
    ['Image Tools', 'imageTools'],
    ['Video', 'video'],
    ['Video Tools', 'videoTools'],
    ['Audio', 'audio'],
    ['3D Model', '3d'],
    ['LLM', 'text'],
    ['Hologram', 'collection:Hologram']
  ])('shelves the %s category under %s', (title, value) => {
    expect(browseValueOf(workflow({ id: 'x', collection: { title, useCase: false } }))).toBe(value)
  })

  it('shelves a media category the catalog marks as getting started under its media shelf', () => {
    const tools = workflow({ id: 'x', collection: { title: 'Video Tools', useCase: true } })
    const product = workflow({ id: 'z', collection: { title: 'Product & Ads', useCase: true } })

    expect(browseValueOf(tools)).toBe('videoTools')
    expect(browseValueOf(product)).toBe('collection:Product & Ads')
    expect(browseValueOf(workflow({ id: 'y' }))).toBeNull()
  })

  it('lists All, then the use cases by size, then the media categories in a fixed order, each with its count', () => {
    const audio = workflow({ id: 'audio', collection: { title: 'Audio', useCase: false } })
    const odd = workflow({ id: 'odd', collection: { title: 'Hologram', useCase: false } })
    const unlisted = workflow({ id: 'unlisted' })

    expect(browseOptions([audio, ...ALL, odd, unlisted])).toEqual([
      { value: 'all', kind: 'all', label: 'all', count: 7 },
      {
        value: 'collection:Product & Ads',
        kind: 'useCase',
        label: 'Product & Ads',
        count: 2
      },
      { value: 'imageTools', kind: 'media', label: 'imageTools', count: 1 },
      { value: 'video', kind: 'media', label: 'video', count: 1 },
      { value: 'audio', kind: 'media', label: 'audio', count: 1 },
      { value: 'collection:Hologram', kind: 'collection', label: 'Hologram', count: 1 }
    ])
  })

  it('counts only what the filters leave, and keeps the emptied entries in the list', () => {
    const credits = filterWorkflows(ALL, toggleFilter(noWorkflowFilters(), 'runsOn', 'credits'), '')

    expect(browseOptions(ALL, credits).map(({ value, count }) => [value, count])).toEqual([
      ['all', 2],
      ['collection:Product & Ads', 2],
      ['imageTools', 0],
      ['video', 0]
    ])
  })

  it('narrows the list to one pick, and shows everything under All', () => {
    expect(ids(inBrowse(ALL, 'collection:Product & Ads'))).toEqual(['banana', 'banana-2'])
    expect(ids(inBrowse(ALL, 'video'))).toEqual(['ltx'])
    expect(ids(inBrowse(ALL, 'all'))).toEqual(ids(ALL))
    const local = toggleFilter(noWorkflowFilters(), 'runsOn', 'local')
    expect(ids(filterWorkflows(ALL, local, '', 'imageTools'))).toEqual(['upscale'])
    expect(filterWorkflows(ALL, local, '', 'collection:Product & Ads')).toEqual([])
  })
})

describe('Listing options A to Z', () => {
  const option = (value: string, label: string, kind: BrowseKind = 'media'): BrowseOption => ({
    value,
    label,
    kind,
    count: 1
  })

  it('orders by the shown label, keeps All first, and reads numbers as numbers', () => {
    const options = [
      option('video', 'Video'),
      option('all', 'All templates', 'all'),
      option('3d', '3D'),
      option('collection:Wan10', 'Wan10', 'collection'),
      option('audio', 'audio'),
      option('collection:Wan2', 'Wan2', 'collection'),
      option('images', 'Images')
    ]

    expect(alphabetical(options, ({ label }) => label, 'en').map(({ value }) => value)).toEqual([
      'all',
      '3d',
      'audio',
      'images',
      'video',
      'collection:Wan2',
      'collection:Wan10'
    ])
  })

  it('sorts by the label it is given, in that language', () => {
    const shown: Record<string, string> = { video: 'Vidéo', images: 'Écran', audio: 'Audio' }
    const options = [option('video', 'video'), option('images', 'images'), option('audio', 'audio')]

    expect(
      alphabetical(options, ({ value }) => shown[value]!, 'fr').map(({ value }) => value)
    ).toEqual(['audio', 'images', 'video'])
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
    const images = { title: 'Image', useCase: false }
    const popular = workflow({ id: 'popular', makes: 'video', uses: 10000 })
    const used = workflow({ id: 'used', collection: images, uses: 1000 })
    const curated = workflow({ id: 'curated', collection: images, uses: 0, curatorRank: 1000 })
    const everything = [popular, used, curated]
    const pictures = filterWorkflows(everything, noWorkflowFilters(), '', 'images')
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
