import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronState = vi.hoisted(() => ({ isPackaged: false }))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged
    }
  },
  net: { fetch: vi.fn() }
}))
vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn(), forgetCachedResponses: vi.fn() }))
vi.mock('../lib/paths', () => ({ cacheDir: () => '/cache' }))
vi.mock('../lib/telemetry', () => ({ emit: vi.fn() }))
vi.mock('../lib/i18n', () => ({
  getAvailableLocales: () => [
    { value: 'en', label: 'English' },
    { value: 'zh', label: 'Chinese' }
  ]
}))
vi.mock('../lib/safe-file', () => ({ readFileSafeAsync: vi.fn(), writeFileSafeAsync: vi.fn() }))
vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
}))

import { net } from 'electron'
import path from 'path'
import type { CatalogWorkflow } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { CLOUD_CONFIG } from '../cloud/config'
import { fetchJSON, forgetCachedResponses } from '../lib/fetch'
import { emit } from '../lib/telemetry'
import { readFileSafeAsync, writeFileSafeAsync } from '../lib/safe-file'
import {
  HOME_ROW_SIZE,
  HOME_WORKFLOW_LIMIT,
  SAVED_CATALOG_VERSION,
  _resetCatalogWorkflowsForTest,
  applyLocalTemplatesOverlay,
  catalogWorkflowsUrl,
  hubUrlForListedWorkflow,
  listCatalogWorkflows,
  mergeSearchableCatalogWorkflows,
  listedWorkflow,
  listHomeWorkflows,
  onCatalogWorkflowsArriving,
  parseLocalTemplatesOverlay,
  readCloudTemplatesOverlay,
  readLocalTemplatesOverlay,
  resetCatalogOverlayCooldowns,
  savedCatalogWorkflows,
  warmCatalogWorkflows
} from './workflows'

const mockedFetchJSON = vi.mocked(fetchJSON)
const mockedEmit = vi.mocked(emit)
const mockedForgetCachedResponses = vi.mocked(forgetCachedResponses)
const mockedReadSaved = vi.mocked(readFileSafeAsync)
const mockedWriteSaved = vi.mocked(writeFileSafeAsync)
const SAVED_CATALOG_PATH = path.join('/cache', 'catalog-workflows.json')

function catalogItem(over: {
  uid?: string
  slug?: unknown
  data?: Record<string, unknown>
}): Record<string, unknown> {
  const uid = over.uid ?? 'upscale-uid'
  return {
    uid,
    slug: 'slug' in over ? over.slug : `/hub/workflows/${uid}`,
    data: {
      title: 'Upscale and restore detail',
      description: 'Enlarge an image and restore fine detail.',
      website_media: { '$.static_thumb': `/catalog-media/${uid}/v1` },
      website_media_types: { '$.static_thumb': 'image/webp' },
      translations: {
        'zh-CN': { title: '放大图像并修复细节', description: '放大图像并修复精细细节。' }
      },
      ...over.data
    }
  }
}

const UPSCALE_TEMPLATE = { name: 'upscale_and_restore', title: 'Upscale and restore detail' }

function templateIndex(templates: Record<string, unknown>[] = [UPSCALE_TEMPLATE]): unknown {
  return [{ title: 'Image', templates }]
}

function isTemplateIndexRequest(url: string): boolean {
  return new URL(url).pathname === '/templates/index.json'
}

function isPlacementRequest(url: string): boolean {
  return new URL(url).searchParams.has('placement')
}

function itemsRequests(): string[] {
  return mockedFetchJSON.mock.calls
    .map(([url]) => url)
    .filter((url) => new URL(url).pathname === '/api/v1/catalog/items')
}

function catalogRequests(): string[] {
  return itemsRequests().filter((url) => !isPlacementRequest(url))
}

function placementRequests(): string[] {
  return itemsRequests().filter(isPlacementRequest)
}

function httpError(status: number): Error {
  return Object.assign(new Error(`HTTP ${status}`), { status })
}

function serveCatalogPagesInTurn(...pages: unknown[]): void {
  let next = 0
  mockedFetchJSON.mockImplementation(async (url) => {
    if (isTemplateIndexRequest(url)) throw new Error('HTTP 404')
    return pages[Math.min(next++, pages.length - 1)]
  })
}

function serveCatalog(pages: {
  placed?: unknown[] | Error
  desktop: unknown[]
  everything: unknown[]
  templates?: Record<string, unknown>[]
}): void {
  mockedFetchJSON.mockImplementation(async (url) => {
    if (isTemplateIndexRequest(url)) return templateIndex(pages.templates)
    if (isPlacementRequest(url)) {
      const placed = pages.placed ?? httpError(400)
      if (placed instanceof Error) throw placed
      return { items: placed }
    }
    const surface = new URL(url).searchParams.get('surface')
    return { items: surface === 'desktop_starters' ? pages.desktop : pages.everything }
  })
}

const ORIGINAL_CATALOG_URL = process.env['COMFY_CATALOG_URL']
const ORIGINAL_MEDIA_ORIGIN = process.env['COMFY_CATALOG_MEDIA_ORIGIN']

beforeEach(() => {
  vi.clearAllMocks()
  electronState.isPackaged = false
  delete process.env['COMFY_CATALOG_URL']
  delete process.env['COMFY_CATALOG_MEDIA_ORIGIN']
  _resetCatalogWorkflowsForTest()
  mockedReadSaved.mockResolvedValue({ kind: 'absent' })
  mockedWriteSaved.mockResolvedValue(undefined)
})

afterEach(() => {
  if (ORIGINAL_CATALOG_URL === undefined) delete process.env['COMFY_CATALOG_URL']
  else process.env['COMFY_CATALOG_URL'] = ORIGINAL_CATALOG_URL
  if (ORIGINAL_MEDIA_ORIGIN === undefined) delete process.env['COMFY_CATALOG_MEDIA_ORIGIN']
  else process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = ORIGINAL_MEDIA_ORIGIN
})

describe('Home example workflows from the Comfy content catalog', () => {
  it('shows the workflows the catalog marks for Desktop', async () => {
    serveCatalog({
      desktop: [catalogItem({ uid: 'picked-for-desktop' })],
      everything: [catalogItem({ uid: 'hub-only' })]
    })

    expect(await listHomeWorkflows('en')).toEqual([
      {
        id: 'picked-for-desktop',
        title: 'Upscale and restore detail',
        description: 'Enlarge an image and restore fine detail.',
        thumbnailUrl: 'https://comfy.org/catalog-media/picked-for-desktop/v1',
        canOpenLocal: false,
        canOpenCloud: false,
        minComfyUIVersion: null,
        hubUrl: 'https://comfy.org/hub/workflows/picked-for-desktop',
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
        collection: { title: 'Image', useCase: false }
      }
    ])
  })

  it('carries what Explore filters and the workflow page show', async () => {
    serveCatalog({
      desktop: [
        catalogItem({
          uid: 'ltx',
          data: {
            long_description: 'Turn one picture into a short clip.',
            website_author: { name: 'ComfyUI' },
            generation_type: 'animate-images',
            compatibility: {
              website: { categories: ['generate-video', 'edit-video'], models: ['LTX-2.3'] }
            },
            usage: 17826,
            open_source: true,
            date: '2026-01-16',
            documentation_url: 'https://docs.comfy.org/tutorials/ltx',
            website_media: {
              '$.examples[0].media': '/catalog-media/ltx/example',
              '$.hero': '/catalog-media/ltx/hero',
              '$.static_thumb': '/catalog-media/ltx/thumb'
            },
            website_media_types: {
              '$.examples[0].media': 'video/mp4',
              '$.hero': 'image/webp',
              '$.static_thumb': 'image/webp'
            },
            website_media_sizes: { '$.hero': [400, 400] }
          }
        })
      ],
      everything: []
    })

    const [workflow] = await listHomeWorkflows('en')

    expect(workflow).toMatchObject({
      longDescription: 'Turn one picture into a short clip.',
      author: 'ComfyUI',
      generationType: 'animate-images',
      useCases: ['generate-video', 'edit-video'],
      models: ['LTX-2.3'],
      uses: 17826,
      license: 'open-source',
      publishedAt: '2026-01-16',
      tutorialUrl: 'https://docs.comfy.org/tutorials/ltx',
      media: [
        {
          url: 'https://comfy.org/catalog-media/ltx/example',
          kind: 'video',
          width: null,
          height: null
        }
      ]
    })
  })

  it('shows each example once, and the cover only when there is no example', async () => {
    serveCatalog({
      desktop: [
        catalogItem({
          uid: 'moss',
          data: {
            website_media: {
              '$.examples[0].media': '/catalog-media/moss/street',
              '$.examples[1].media': '/catalog-media/moss/marquee',
              '$.examples[2].media': '/catalog-media/moss/street',
              '$.hero': '/catalog-media/moss/hero',
              '$.static_thumb': '/catalog-media/moss/thumb'
            },
            website_media_types: {
              '$.examples[0].media': 'image/webp',
              '$.examples[1].media': 'image/webp',
              '$.examples[2].media': 'image/webp',
              '$.hero': 'image/webp',
              '$.static_thumb': 'image/webp'
            }
          }
        }),
        catalogItem({
          uid: 'cover-only',
          data: {
            website_media: {
              '$.hero': '/catalog-media/cover-only/hero',
              '$.static_thumb': '/catalog-media/cover-only/thumb'
            },
            website_media_types: { '$.hero': 'video/mp4', '$.static_thumb': 'image/webp' }
          }
        })
      ],
      everything: []
    })

    const [moss, coverOnly] = await listHomeWorkflows('en')

    expect(moss?.media.map((item) => item.url)).toEqual([
      'https://comfy.org/catalog-media/moss/street',
      'https://comfy.org/catalog-media/moss/marquee'
    ])
    expect(coverOnly?.media).toEqual([
      {
        url: 'https://comfy.org/catalog-media/cover-only/hero',
        kind: 'video',
        width: null,
        height: null
      }
    ])
  })

  it('leaves out tutorial links that leave Comfy and media that is not a picture or video', async () => {
    serveCatalog({
      desktop: [
        catalogItem({
          uid: 'odd',
          data: {
            documentation_url: 'https://example.com/tutorial',
            website_media: {
              '$.hero': '/catalog-media/odd/hero',
              '$.static_thumb': '/catalog-media/odd/t'
            },
            website_media_types: { '$.hero': 'application/json', '$.static_thumb': 'image/webp' }
          }
        })
      ],
      everything: []
    })

    const [workflow] = await listHomeWorkflows('en')

    expect(workflow?.tutorialUrl).toBeNull()
    expect(workflow?.media).toEqual([])
  })

  it("falls back to the catalog's templates in its own order while none is marked for Desktop", async () => {
    serveCatalog({
      desktop: [],
      everything: [catalogItem({ uid: 'first' }), catalogItem({ uid: 'second' })]
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['first', 'second'])
  })

  it('shows only official templates, never the workflows people published to the Hub', async () => {
    serveCatalog({
      desktop: [],
      everything: [
        catalogItem({ uid: 'published-to-hub', data: { title: 'My upscaler with extra packs' } }),
        catalogItem({ uid: 'template' })
      ]
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['template'])
  })

  it('falls back to the templates when what the catalog marks for Desktop is not one', async () => {
    serveCatalog({
      desktop: [catalogItem({ uid: 'hub-pick', data: { title: 'A Hub favourite' } })],
      everything: [catalogItem({ uid: 'template' })]
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['template'])
  })

  it('leaves out a template that needs custom nodes, whether the template list or the catalog says so', async () => {
    serveCatalog({
      templates: [
        UPSCALE_TEMPLATE,
        { name: 'video_ltx_i2v', title: 'LTX: Image to Video', requiresCustomNodes: ['kjnodes'] }
      ],
      desktop: [],
      everything: [
        catalogItem({ uid: 'listed-as-custom', data: { title: 'LTX: Image to Video' } }),
        catalogItem({
          uid: 'catalog-says-custom',
          data: { requires_custom_nodes: ['comfyui_essentials'] }
        }),
        catalogItem({ uid: 'native', data: { requires_custom_nodes: [] } })
      ]
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['native'])
  })

  it('goes by the template name the catalog gives, and only by the title when it gives none', async () => {
    serveCatalog({
      templates: [
        { name: 'template_qwen_multiangle', title: 'Qwen: Multiple Angles' },
        { name: 'video_wan_s2v', title: 'Make your character talk', requiresCustomNodes: ['wan'] },
        { name: 'image_talking_card', title: 'Make a character talk' }
      ],
      desktop: [],
      everything: [
        catalogItem({
          uid: 'renamed-template',
          data: { template_name: 'template_qwen_multiangle', title: 'See a new angle' }
        }),
        catalogItem({
          uid: 'custom-by-name',
          data: { template_name: 'video_wan_s2v', title: 'Make a character talk' }
        }),
        catalogItem({
          uid: 'unlisted-name',
          data: { template_name: 'not_released_yet', title: 'Make a character talk' }
        })
      ]
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['renamed-template'])
  })

  it('leaves out a title that several templates share when any of them needs custom nodes', async () => {
    serveCatalog({
      templates: [
        { name: 'image_flux_dev', title: 'Flux Dev' },
        { name: 'image_flux_dev_lora', title: 'flux dev', requiresCustomNodes: ['lora-pack'] }
      ],
      desktop: [],
      everything: [catalogItem({ uid: 'ambiguous', data: { title: 'Flux Dev' } })]
    })

    expect(await listHomeWorkflows('en')).toEqual([])
  })

  it('reads further catalog pages until the Home row is full, and stops after a few', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex()
      if (isPlacementRequest(url)) throw httpError(400)
      const cursor = Number(new URL(url).searchParams.get('cursor') ?? 0)
      return {
        items: [
          catalogItem({ uid: `hub-${cursor}`, data: { title: 'Not a template' } }),
          ...(cursor === 1 ? [catalogItem({ uid: 'template-on-page-two' })] : [])
        ],
        has_more: true,
        next_cursor: String(cursor + 1)
      }
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['template-on-page-two'])
    expect(catalogRequests()).toHaveLength(3)
  })

  it('reports a failure when the template list cannot be read', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('templates offline')
      return { items: [catalogItem({})] }
    })

    await expect(listHomeWorkflows('en')).rejects.toThrow('templates offline')
  })

  it('sends Home at most its limit of workflows to choose its row from', async () => {
    serveCatalog({
      desktop: Array.from({ length: HOME_WORKFLOW_LIMIT + 5 }, (_, index) =>
        catalogItem({ uid: `workflow-${index}` })
      ),
      everything: []
    })

    expect(await listHomeWorkflows('en')).toHaveLength(HOME_WORKFLOW_LIMIT)
  })

  it('stops reading catalog pages once the Home row is full, and sends all of the first page', async () => {
    const firstPageCount = HOME_ROW_SIZE + 8
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex()
      if (isPlacementRequest(url)) throw httpError(400)
      if (new URL(url).searchParams.has('cursor')) throw new Error('HTTP 503')
      return {
        items: Array.from({ length: firstPageCount }, (_, index) =>
          catalogItem({ uid: `workflow-${index}` })
        ),
        has_more: true,
        next_cursor: 'page-two'
      }
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows).toHaveLength(firstPageCount)
    expect(catalogRequests()).toHaveLength(1)
  })

  it('shows the title and description in the app language when the catalog has them', async () => {
    serveCatalog({ desktop: [catalogItem({})], everything: [] })

    const [workflow] = await listHomeWorkflows('zh')

    expect(workflow).toMatchObject({
      title: '放大图像并修复细节',
      description: '放大图像并修复精细细节。'
    })
  })

  it('leaves out records that have no title or no Comfy Hub page to open', async () => {
    serveCatalog({
      desktop: [
        catalogItem({ uid: 'untitled', data: { title: '   ' } }),
        catalogItem({ uid: 'elsewhere', slug: 'https://example.com/hub/workflows/elsewhere' }),
        catalogItem({ uid: 'not-a-workflow-page', slug: '/hub/apps/not-a-workflow-page' }),
        catalogItem({ uid: 'missing-slug', slug: undefined }),
        'not-a-record',
        catalogItem({ uid: 'good' })
      ],
      everything: []
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.id)).toEqual(['good'])
  })

  it('shows a card without a picture when the catalog only has a video or an off-site image', async () => {
    serveCatalog({
      desktop: [
        catalogItem({
          uid: 'video-only',
          data: {
            website_media: { '$.thumbnail': '/catalog-media/video-only/v1' },
            website_media_types: { '$.thumbnail': 'video/mp4' }
          }
        }),
        catalogItem({
          uid: 'off-site',
          data: {
            website_media: { '$.static_thumb': 'https://example.com/tracker.png' },
            website_media_types: { '$.static_thumb': 'image/png' }
          }
        })
      ],
      everything: []
    })

    const workflows = await listHomeWorkflows('en')

    expect(workflows.map((workflow) => workflow.thumbnailUrl)).toEqual([null, null])
  })

  it('keeps showing the last list when the catalog stops answering', async () => {
    vi.useFakeTimers()
    try {
      serveCatalog({ desktop: [catalogItem({ uid: 'loaded-earlier' })], everything: [] })
      await listHomeWorkflows('en')

      vi.advanceTimersByTime(60 * 60 * 1000)
      mockedFetchJSON.mockRejectedValue(new Error('offline'))

      const workflows = await listHomeWorkflows('en')

      expect(workflows.map((workflow) => workflow.id)).toEqual(['loaded-earlier'])
    } finally {
      vi.useRealTimers()
    }
  })

  it('reports a failure when the catalog has never answered', async () => {
    mockedFetchJSON.mockRejectedValue(new Error('offline'))

    await expect(listHomeWorkflows('en')).rejects.toThrow('offline')
  })

  it('reports a failure when the catalog answers with something that is not a list', async () => {
    mockedFetchJSON.mockImplementation(async (url) =>
      isTemplateIndexRequest(url)
        ? templateIndex()
        : { code: 'invalid', message: 'invalid catalog query' }
    )

    await expect(listHomeWorkflows('en')).rejects.toThrow('Catalog response has no items list')
  })

  it('reports a failure when the template list is not a list', async () => {
    mockedFetchJSON.mockImplementation(async (url) =>
      isTemplateIndexRequest(url) ? { templates: [] } : { items: [catalogItem({})] }
    )

    await expect(listHomeWorkflows('en')).rejects.toThrow('Template index is not a list')
  })

  it('asks the catalog and the template list once while several pages wait for the same list', async () => {
    serveCatalog({ desktop: [catalogItem({})], everything: [] })

    await Promise.all([listHomeWorkflows('en'), listHomeWorkflows('en'), listHomeWorkflows('en')])
    await listHomeWorkflows('en')

    expect(catalogRequests()).toHaveLength(1)
    expect(mockedFetchJSON.mock.calls.filter(([url]) => isTemplateIndexRequest(url))).toHaveLength(
      1
    )
  })

  it('asks the catalog again right away after it answered with no workflows', async () => {
    serveCatalog({ desktop: [], everything: [] })
    expect(await listHomeWorkflows('en')).toEqual([])

    serveCatalog({ desktop: [catalogItem({ uid: 'arrived-later' })], everything: [] })

    expect((await listHomeWorkflows('en')).map(({ id }) => id)).toEqual(['arrived-later'])
  })

  it('reports a failure, not an empty list, when the catalog fails after answering with no workflows', async () => {
    serveCatalog({ desktop: [], everything: [] })
    expect(await listHomeWorkflows('en')).toEqual([])

    mockedFetchJSON.mockRejectedValue(new Error('HTTP 503'))

    await expect(listHomeWorkflows('en')).rejects.toThrow('HTTP 503')
  })
})

describe('Home workflows from the published placement list', () => {
  const FALLBACK_EVENT = 'comfy.platform.catalog.home_placement_fallback_used'

  function ids(cards: CatalogWorkflow[]): string[] {
    return cards.map(({ id }) => id)
  }

  function desktopRow(count: number): Record<string, unknown>[] {
    return Array.from({ length: count }, (_, index) => catalogItem({ uid: `starter-${index}` }))
  }

  it('asks the catalog for the Home placement list of workflows', async () => {
    serveCatalog({ placed: [catalogItem({ uid: 'placed' })], desktop: [], everything: [] })

    await listHomeWorkflows('en')

    const [request] = placementRequests()
    expect(Object.fromEntries(new URL(request!).searchParams)).toEqual({
      type: 'workflow',
      placement: 'desktop.home.workflows',
      limit: String(HOME_WORKFLOW_LIMIT)
    })
  })

  it('shows the placed workflows in the order the catalog sends them', async () => {
    serveCatalog({
      placed: ['third', 'first', 'second'].map((uid) => catalogItem({ uid })),
      desktop: desktopRow(HOME_ROW_SIZE),
      everything: []
    })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['third', 'first', 'second'])
    expect(catalogRequests()).toEqual([])
    expect(mockedEmit).not.toHaveBeenCalled()
  })

  it('shows fewer cards than a row when fewer workflows are placed, and fills no place', async () => {
    serveCatalog({
      placed: [catalogItem({ uid: 'only-pick' })],
      desktop: desktopRow(HOME_ROW_SIZE),
      everything: desktopRow(HOME_ROW_SIZE)
    })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['only-pick'])
  })

  it('still leaves out placed workflows that are not native templates or need custom nodes', async () => {
    serveCatalog({
      placed: [
        catalogItem({ uid: 'hub-only', data: { title: 'Not a template' } }),
        catalogItem({ uid: 'custom', data: { requires_custom_nodes: ['kjnodes'] } }),
        catalogItem({ uid: 'native' })
      ],
      desktop: desktopRow(HOME_ROW_SIZE),
      everything: []
    })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['native'])
  })

  it('uses the Desktop starters and reports it when the catalog refuses the placement read', async () => {
    serveCatalog({ placed: httpError(400), desktop: desktopRow(2), everything: [] })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['starter-0', 'starter-1'])
    expect(mockedEmit.mock.calls).toEqual([[FALLBACK_EVENT, { reason: 'error', status: 400 }]])
  })

  it('uses the Desktop starters and reports it when the placement read fails', async () => {
    serveCatalog({ placed: new Error('socket hang up'), desktop: desktopRow(1), everything: [] })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['starter-0'])
    expect(mockedEmit.mock.calls).toEqual([[FALLBACK_EVENT, { reason: 'error' }]])
  })

  it('uses the Desktop starters and reports it when no list is published', async () => {
    serveCatalog({ placed: [], desktop: desktopRow(1), everything: [] })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['starter-0'])
    expect(mockedEmit.mock.calls).toEqual([[FALLBACK_EVENT, { reason: 'empty' }]])
  })

  it('uses the Desktop starters and reports it when no placed workflow can show on Desktop', async () => {
    serveCatalog({
      placed: [catalogItem({ uid: 'hub-only', data: { title: 'Not a template' } })],
      desktop: desktopRow(1),
      everything: []
    })

    expect(ids(await listHomeWorkflows('en'))).toEqual(['starter-0'])
    expect(mockedEmit.mock.calls).toEqual([[FALLBACK_EVENT, { reason: 'none_native' }]])
  })
})

describe('opening an example workflow', () => {
  it('opens the Comfy Hub page of a workflow that Home is showing', async () => {
    serveCatalog({ desktop: [catalogItem({ uid: 'shown' })], everything: [] })
    await listHomeWorkflows('en')

    expect(hubUrlForListedWorkflow('shown')).toBe('https://comfy.org/hub/workflows/shown')
  })

  it('drops query strings and fragments the catalog put on a Hub page address', async () => {
    serveCatalog({
      desktop: [catalogItem({ uid: 'tagged', slug: '/hub/workflows/tagged?next=evil#frag' })],
      everything: []
    })
    await listHomeWorkflows('en')

    expect(hubUrlForListedWorkflow('tagged')).toBe('https://comfy.org/hub/workflows/tagged')
  })

  it('opens nothing for an id Home is not showing', async () => {
    serveCatalog({ desktop: [catalogItem({ uid: 'shown' })], everything: [] })
    await listHomeWorkflows('en')

    expect(hubUrlForListedWorkflow('https://example.com')).toBeNull()
  })

  it('opens nothing before Home has loaded the list', () => {
    expect(hubUrlForListedWorkflow('shown')).toBeNull()
  })

  it('opens a card from a list that arrived while the language was being switched', async () => {
    let answerEnglish: (page: unknown) => void = () => {}
    let catalogAnswers = 0
    mockedFetchJSON.mockImplementation((url) => {
      if (isTemplateIndexRequest(url)) return Promise.resolve(templateIndex())
      catalogAnswers += 1
      return catalogAnswers === 1
        ? new Promise((resolve) => (answerEnglish = resolve))
        : Promise.resolve({ items: [catalogItem({ uid: 'chinese-card' })] })
    })

    const english = listHomeWorkflows('en')
    await listHomeWorkflows('zh')
    answerEnglish({ items: [catalogItem({ uid: 'english-card' })] })

    expect((await english).map((card) => card.id)).toEqual(['english-card'])
    expect(hubUrlForListedWorkflow('english-card')).toBe(
      'https://comfy.org/hub/workflows/english-card'
    )
    expect(hubUrlForListedWorkflow('chinese-card')).toBe(
      'https://comfy.org/hub/workflows/chinese-card'
    )
  })
})

describe('the dedicated workflow catalog', () => {
  it('fetches following pages, even after an empty page, and makes their cards available to open', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    serveCatalogPagesInTurn(
      { items: [catalogItem({ uid: 'first' })], has_more: true, next_cursor: 'page-2' },
      { items: [], has_more: true, next_cursor: 'page-3' },
      { items: [catalogItem({ uid: 'first' }), catalogItem({ uid: 'last' })] }
    )

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['first', 'last'])
    expect(catalogRequests().map((url) => new URL(url).searchParams.get('cursor'))).toEqual([
      null,
      'page-2',
      'page-3'
    ])
    expect(hubUrlForListedWorkflow('last')).toBe('https://comfy.org/hub/workflows/last')
    warn.mockRestore()
  })

  it('stops when the catalog hands back a cursor it already gave', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    serveCatalogPagesInTurn(
      { items: [catalogItem({ uid: 'a' })], has_more: true, next_cursor: 'p2' },
      { items: [catalogItem({ uid: 'b' })], has_more: true, next_cursor: 'p3' },
      { items: [catalogItem({ uid: 'c' })], has_more: true, next_cursor: 'p2' }
    )

    await expect(listCatalogWorkflows('en')).rejects.toThrow('did not finish')
    expect(catalogRequests()).toHaveLength(3)
    warn.mockRestore()
  })

  it('lists only the workflows marked for Desktop, and leaves out ones the catalog says need custom nodes', async () => {
    serveCatalog({
      desktop: [
        catalogItem({ uid: 'native' }),
        catalogItem({ uid: 'not-a-template', data: { title: 'A Hub favourite' } }),
        catalogItem({ uid: 'custom-in-list', data: { title: 'LTX: Image to Video' } }),
        catalogItem({ uid: 'custom-in-catalog', data: { requires_custom_nodes: ['kjnodes'] } })
      ],
      everything: [catalogItem({ uid: 'hub-only' })],
      templates: [
        UPSCALE_TEMPLATE,
        { name: 'video_ltx_i2v', title: 'LTX: Image to Video', requiresCustomNodes: ['kjnodes'] }
      ]
    })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual([
      'native',
      'not-a-template',
      'custom-in-list'
    ])
    expect(catalogRequests().every((url) => url.includes('surface=desktop_starters'))).toBe(true)
  })

  it('lists every catalog workflow while none is marked for Desktop', async () => {
    serveCatalog({ desktop: [], everything: [catalogItem({ uid: 'hub-only' })] })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['hub-only'])
  })

  it('adds what the template list knows: what it makes, its uses, date, download size, partner flag and curator rank', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) {
        return [
          {
            title: 'Video',
            type: 'video',
            templates: [
              {
                name: 'video_wan_i2v',
                title: 'Wan: Image to Video',
                usage: 8895,
                date: '2025-07-29',
                size: 38_000_000_000,
                openSource: true,
                searchRank: 500,
                models: ['Wan2.2']
              },
              {
                name: 'api_kling_i2v',
                title: 'Kling: Image to Video',
                usage: 120,
                size: 0,
                openSource: false,
                searchRank: 0
              }
            ]
          },
          { title: 'Mystery', type: 'hologram', templates: [{ name: 'odd', title: 'Odd' }] }
        ]
      }
      return {
        items: [
          catalogItem({
            uid: 'wan',
            data: {
              title: 'Wan: Image to Video',
              template_name: 'video_wan_i2v',
              usage: 3,
              date: '2020-01-01'
            }
          }),
          catalogItem({ uid: 'kling', data: { title: 'Kling: Image to Video' } }),
          catalogItem({ uid: 'odd', data: { title: 'Odd', size: 1_000 } }),
          catalogItem({
            uid: 'unlisted',
            data: { title: 'Not in the list', usage: 40, size: 2_000 }
          })
        ]
      }
    })

    const [wan, kling, odd, unlisted] = await listCatalogWorkflows('en')

    expect(wan).toMatchObject({
      makes: 'video',
      uses: 8895,
      publishedAt: '2025-07-29',
      downloadBytes: 38_000_000_000,
      license: 'open-source',
      curatorRank: 500,
      models: ['Wan2.2']
    })
    expect(kling).toMatchObject({ makes: 'video', uses: 120, license: 'partner' })
    expect(kling).not.toHaveProperty('downloadBytes')
    expect(kling).not.toHaveProperty('curatorRank')
    expect(odd).not.toHaveProperty('makes')
    expect(odd?.downloadBytes).toBe(1_000)
    expect(unlisted).toMatchObject({ uses: 40, downloadBytes: 2_000 })
    expect(unlisted).not.toHaveProperty('makes')
  })

  it("marks a partner workflow from the catalog's open_source first, then the template list, then an API tag", async () => {
    serveCatalog({
      desktop: [],
      everything: [
        catalogItem({ uid: 'catalog-open', data: { title: 'Catalog open', open_source: true } }),
        catalogItem({
          uid: 'catalog-partner',
          data: { title: 'Catalog partner', open_source: false }
        }),
        catalogItem({ uid: 'list-partner', data: { title: 'List partner', tags: ['Video'] } }),
        catalogItem({ uid: 'list-open', data: { title: 'List open', tags: ['API'] } }),
        catalogItem({ uid: 'api-tag', data: { title: 'API tag', tags: ['API'] } }),
        catalogItem({ uid: 'no-signal', data: { title: 'No signal', tags: ['Video'] } })
      ],
      templates: [
        { name: 'catalog_open', title: 'Catalog open', openSource: false },
        { name: 'catalog_partner', title: 'Catalog partner', openSource: true },
        { name: 'list_partner', title: 'List partner', openSource: false },
        { name: 'list_open', title: 'List open', openSource: true },
        { name: 'api_tag', title: 'API tag' },
        { name: 'no_signal', title: 'No signal' }
      ]
    })

    const licenses = Object.fromEntries(
      (await listCatalogWorkflows('en')).map(({ id, license }) => [id, license])
    )

    expect(licenses).toEqual({
      'catalog-open': 'open-source',
      'catalog-partner': 'partner',
      'list-partner': 'partner',
      'list-open': 'open-source',
      'api-tag': 'partner',
      'no-signal': null
    })
  })

  it('takes what a workflow makes from its own outputs over its category, the richest kind first', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) {
        return [
          {
            title: 'Character & Fashion',
            type: 'image',
            templates: [
              {
                name: 'template_ltx2_3_ic_lora_ingredients',
                title: 'LTX-2.3 IC-LoRA: Reference Sheet Control',
                mediaType: 'image',
                models: ['LTX-2.3'],
                io: {
                  inputs: [{ nodeId: 724, nodeType: 'LoadImage', mediaType: 'image' }],
                  outputs: [{ nodeId: 68, nodeType: 'SaveVideo', mediaType: 'video' }]
                }
              },
              {
                name: 'templates_purz_wan22_animate_auto_full_scene',
                title: 'Wan Animate 2.2 Character Replacement Workflow',
                io: {
                  outputs: [
                    { nodeType: 'SaveImage', mediaType: 'image' },
                    { nodeType: 'SaveVideo', mediaType: 'video' }
                  ]
                }
              },
              {
                name: 'image_portrait',
                title: 'Portrait',
                io: { outputs: [{ nodeType: 'SaveImage', mediaType: 'image' }] }
              },
              { name: 'image_no_outputs', title: 'No outputs listed' }
            ]
          },
          {
            title: '3D Model',
            type: '3d',
            templates: [
              {
                name: 'templates_shane_single_image_to_3d_model',
                title: 'Single Image to 3D model',
                io: { outputs: [{ nodeType: 'SaveImage', mediaType: 'image' }] }
              }
            ]
          }
        ]
      }
      return {
        items: [
          catalogItem({
            uid: 'ltx-ingredients',
            data: { title: 'LTX ingredients', template_name: 'template_ltx2_3_ic_lora_ingredients' }
          }),
          catalogItem({
            uid: 'wan-animate',
            data: {
              title: 'Wan animate',
              template_name: 'templates_purz_wan22_animate_auto_full_scene'
            }
          }),
          catalogItem({
            uid: 'portrait',
            data: { title: 'Portrait', template_name: 'image_portrait' }
          }),
          catalogItem({
            uid: 'no-outputs',
            data: { title: 'No outputs', template_name: 'image_no_outputs' }
          }),
          catalogItem({
            uid: 'image-to-3d',
            data: {
              title: 'Image to 3D',
              template_name: 'templates_shane_single_image_to_3d_model'
            }
          })
        ]
      }
    })

    const makes = (await listCatalogWorkflows('en')).map(({ id, makes }) => [id, makes])

    expect(makes).toEqual([
      ['ltx-ingredients', 'video'],
      ['wan-animate', 'video'],
      ['portrait', 'picture'],
      ['no-outputs', 'picture'],
      ['image-to-3d', '3d']
    ])
  })

  it('counts the input files each kind of the template list names, once per file', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) {
        return [
          {
            title: 'Video',
            type: 'video',
            templates: [
              {
                name: 'swap',
                title: 'Swap',
                io: {
                  inputs: [
                    { nodeId: 1, nodeType: 'LoadImage', file: 'face.png', mediaType: 'image' },
                    { nodeId: 2, nodeType: 'LoadImage', file: 'face.png', mediaType: 'image' },
                    { nodeId: 3, nodeType: 'LoadImage', file: 'body.png', mediaType: 'image' },
                    { nodeId: 4, nodeType: 'LoadVideo', file: 'clip.mp4', mediaType: 'video' },
                    { nodeId: 5, nodeType: 'Load3D', file: 'chair.glb', mediaType: '3d' },
                    { nodeId: 6, nodeType: 'Odd', file: 'x.bin', mediaType: 'hologram' }
                  ]
                }
              },
              { name: 'prompt_only', title: 'Prompt only', io: { outputs: [] } },
              { name: 'no_io', title: 'No io' }
            ]
          }
        ]
      }
      return {
        items: [
          catalogItem({ uid: 'swap', data: { title: 'Swap', template_name: 'swap' } }),
          catalogItem({
            uid: 'prompt-only',
            data: { title: 'Prompt only', template_name: 'prompt_only' }
          }),
          catalogItem({ uid: 'no-io', data: { title: 'No io', template_name: 'no_io' } })
        ]
      }
    })

    const [swap, promptOnly, noIo] = await listCatalogWorkflows('en')

    expect(swap?.inputKinds).toEqual({ image: 2, video: 1, '3d': 1 })
    expect(promptOnly?.inputKinds, 'the template list says it takes no files').toEqual({})
    expect(noIo, 'the template list does not say').not.toHaveProperty('inputKinds')
  })

  it('files each workflow under the template list category it sits in, and marks the use-case ones', async () => {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) {
        return [
          {
            title: 'Image Tools',
            category: 'Foundation',
            type: 'image',
            templates: [{ name: 'image_upscale', title: 'Upscale' }]
          },
          {
            title: 'Product & Ads',
            category: 'Applied',
            isEssential: true,
            type: 'image',
            templates: [{ name: 'product_grid', title: 'Product grid' }]
          },
          { templates: [{ name: 'untitled_category', title: 'No category title' }] }
        ]
      }
      return {
        items: [
          catalogItem({
            uid: 'upscale',
            data: { title: 'Upscale', template_name: 'image_upscale' }
          }),
          catalogItem({
            uid: 'product',
            data: { title: 'Product grid', template_name: 'product_grid' }
          }),
          catalogItem({
            uid: 'untitled',
            data: { title: 'No category title', template_name: 'untitled_category' }
          }),
          catalogItem({ uid: 'unlisted', data: { title: 'Not in the list' } })
        ]
      }
    })

    const [upscale, product, untitled, unlisted] = await listCatalogWorkflows('en')

    expect(upscale?.collection).toEqual({ title: 'Image Tools', useCase: false })
    expect(product?.collection).toEqual({ title: 'Product & Ads', useCase: true })
    expect(untitled).not.toHaveProperty('collection')
    expect(unlisted).not.toHaveProperty('collection')
  })

  it('still lists the workflows, without what the template list adds, when it cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('HTTP 503')
      return { items: [catalogItem({ uid: 'shown', data: { usage: 12 } })] }
    })

    const [shown] = await listCatalogWorkflows('en')

    expect(shown).toMatchObject({ id: 'shown', uses: 12 })
    expect(shown).not.toHaveProperty('makes')
    warn.mockRestore()
  })

  it('carries the badges the catalog set on a workflow, in its order, and none on a workflow without them', async () => {
    const crown = {
      id: 'uses-credits',
      style: 'crown',
      text: { en: 'Uses credits', 'zh-CN': '使用积分' },
      description: { en: 'Runs a paid partner model on Comfy Cloud' }
    }
    const chip = { id: 'new', style: 'chip', text: { en: 'New' } }
    mockedFetchJSON.mockResolvedValue({
      items: [
        catalogItem({ uid: 'badged', data: { configuration: { badges: [crown, chip] } } }),
        catalogItem({ uid: 'no-configuration' }),
        catalogItem({ uid: 'no-badges', data: { configuration: { surfaces: ['desktop'] } } }),
        catalogItem({ uid: 'not-a-list', data: { configuration: { badges: 'crown' } } }),
        catalogItem({ uid: 'empty-list', data: { configuration: { badges: [] } } })
      ]
    })

    const [badged, noConfiguration, noBadges, notAList, emptyList] =
      await listCatalogWorkflows('en')

    expect(badged?.badges).toEqual([crown, chip])
    expect(noConfiguration).not.toHaveProperty('badges')
    expect(noBadges).not.toHaveProperty('badges')
    expect(notAList).not.toHaveProperty('badges')
    expect(emptyList?.badges).toEqual([])
  })

  it('drops a badge Desktop cannot draw and keeps the rest of the workflow', async () => {
    const chip = { id: 'new', style: 'chip', text: { en: 'New' } }
    mockedFetchJSON.mockResolvedValue({
      items: [
        catalogItem({
          uid: 'badged',
          data: {
            configuration: {
              badges: [
                { id: 'ribbon', style: 'ribbon', text: { en: 'Hot' } },
                { id: 'no-english', style: 'label', text: { 'zh-CN': '新' } },
                chip
              ]
            }
          }
        })
      ]
    })

    const [workflow] = await listCatalogWorkflows('en')

    expect(workflow?.id).toBe('badged')
    expect(workflow?.title).toBe('Upscale and restore detail')
    expect(workflow?.badges).toEqual([chip])
  })

  it('stops after a hundred pages when the catalog never says it is done', async () => {
    let page = 0
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex()
      return {
        items: [catalogItem({ uid: `w${page}` })],
        has_more: true,
        next_cursor: `p${++page}`
      }
    })

    await expect(listCatalogWorkflows('en')).rejects.toThrow('did not finish')
    expect(catalogRequests()).toHaveLength(101)
  })

  it('retains the minimum version and exposes only supported launch routes', async () => {
    const prompt = { '1': { class_type: 'SaveImage', inputs: {} } }
    mockedFetchJSON.mockResolvedValue({
      items: [
        catalogItem({
          uid: 'launchable',
          data: {
            min_comfyui_version: 'v0.3.66',
            works_on_cloud: true,
            website_media: { '$.workflow_files[0].file': '/catalog-media/graph/version' },
            website_media_types: { '$.workflow_files[0].file': 'application/json' },
            compatibility: { website: { type: 'CLOUD', workflow: { cloud: { workflow: prompt } } } }
          }
        }),
        catalogItem({
          uid: 'unsafe',
          data: {
            website_media: { '$.workflow_files[0].file': '/catalog-media/../graph' },
            website_media_types: { '$.workflow_files[0].file': 'application/json' },
            compatibility: {
              website: {
                workflow: {
                  cloud: {
                    workflow: { '1': { class_type: 'Example', inputs: { api_key_comfy_org: 'x' } } }
                  }
                }
              }
            }
          }
        })
      ]
    })

    expect(await listCatalogWorkflows('en')).toMatchObject([
      { id: 'launchable', canOpenLocal: true, canOpenCloud: true, minComfyUIVersion: '0.3.66' },
      { id: 'unsafe', canOpenLocal: false, canOpenCloud: false, minComfyUIVersion: null }
    ])
    expect(listedWorkflow('launchable')).toMatchObject({
      editorGraphUrl: 'https://cloud.comfy.org/api/v1/catalog/media/graph/version',
      cloudPrompt: prompt
    })
  })
})

it('takes the catalog’s own word on whether a workflow runs on Comfy Cloud', async () => {
  const graphMedia = {
    website_media: { '$.workflow_files[0].file': '/catalog-media/moss-image/v1' },
    website_media_types: { '$.workflow_files[0].file': 'application/json' }
  }
  mockedFetchJSON.mockResolvedValue({
    items: [
      catalogItem({ uid: 'moss-image', data: { ...graphMedia, works_on_cloud: true } }),
      catalogItem({
        uid: 'local-only',
        data: {
          ...graphMedia,
          works_on_cloud: false,
          cloud_share_url: 'https://cloud.comfy.org/?share=1785e38f230a'
        }
      })
    ]
  })

  expect(await listCatalogWorkflows('en')).toMatchObject([
    { id: 'moss-image', canOpenLocal: true, canOpenCloud: true },
    { id: 'local-only', canOpenLocal: true, canOpenCloud: false }
  ])
})

it('opens a workflow on Comfy Cloud only when the catalog marks it as working there', async () => {
  const prompt = { '1': { class_type: 'SaveImage', inputs: {} } }
  mockedFetchJSON.mockResolvedValue({
    items: [
      catalogItem({
        uid: 'unmarked',
        data: {
          website_media: { '$.workflow_files[0].file': '/catalog-media/unmarked/v1' },
          website_media_types: { '$.workflow_files[0].file': 'application/json' },
          cloud_share_url: 'https://cloud.comfy.org/?share=1785e38f230a',
          compatibility: { website: { type: 'CLOUD', workflow: { cloud: { workflow: prompt } } } }
        }
      })
    ]
  })

  expect(await listCatalogWorkflows('en')).toMatchObject([
    { id: 'unmarked', canOpenLocal: true, canOpenCloud: false }
  ])
})

it('uses a legacy workflow-version graph as launch metadata', async () => {
  mockedFetchJSON.mockResolvedValue({
    items: [
      catalogItem({
        uid: 'shared-workflow',
        data: {
          website_media: {
            '$.workflow_versions[0].download': '/catalog-media/shared-graph/version'
          },
          website_media_types: { '$.workflow_versions[0].download': 'application/json' },
          works_on_cloud: true
        }
      })
    ]
  })

  expect(await listCatalogWorkflows('en')).toMatchObject([
    { id: 'shared-workflow', canOpenLocal: true, canOpenCloud: true }
  ])
  expect(listedWorkflow('shared-workflow')?.editorGraphUrl).toBe(
    'https://cloud.comfy.org/api/v1/catalog/media/shared-graph/version'
  )
})

describe('loading the workflow catalog sooner', () => {
  function pageRequestsBy(cursor: string | null): number {
    return catalogRequests().filter((url) => new URL(url).searchParams.get('cursor') === cursor)
      .length
  }

  function servePagesWaitingOn(firstPage: Promise<void>, templates: () => Promise<unknown>): void {
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templates()
      if (new URL(url).searchParams.get('cursor') === 'p2') {
        return { items: [catalogItem({ uid: 'second' })] }
      }
      await firstPage
      return { items: [catalogItem({ uid: 'first' })], has_more: true, next_cursor: 'p2' }
    })
  }

  function pageGate(): { opened: Promise<void>; open: () => void } {
    let open: () => void = () => {}
    const opened = new Promise<void>((resolve) => {
      open = resolve
    })
    return { opened, open }
  }

  it('waits for Retry-After and retries the refused page without restarting the catalog', async () => {
    vi.useFakeTimers()
    try {
      mockedFetchJSON.mockImplementation(async (url) => {
        if (isTemplateIndexRequest(url)) return templateIndex()
        if (!new URL(url).searchParams.has('cursor')) {
          return { items: [catalogItem({ uid: 'first' })], has_more: true, next_cursor: 'p2' }
        }
        if (pageRequestsBy('p2') === 1) {
          throw Object.assign(new Error('HTTP 503'), { status: 503, retryAfter: '1' })
        }
        return { items: [catalogItem({ uid: 'second' })] }
      })

      const loading = listCatalogWorkflows('en')
      await vi.advanceTimersByTimeAsync(999)
      expect(pageRequestsBy('p2')).toBe(1)

      await vi.advanceTimersByTimeAsync(1)
      expect(pageRequestsBy('p2')).toBe(2)
      expect((await loading).map(({ id }) => id)).toEqual(['first', 'second'])
      expect(pageRequestsBy(null)).toBe(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('tries a busy page only once more before returning an error', async () => {
    const busy = Object.assign(new Error('HTTP 503'), { status: 503, retryAfter: '0' })
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex()
      throw busy
    })
    await expect(listCatalogWorkflows('en')).rejects.toBe(busy)
    expect(pageRequestsBy(null)).toBe(2)
  })

  it.each([undefined, '-1', 'invalid', '60'])(
    'skips retry when Retry-After is %s',
    async (retryAfter) => {
      const busy = Object.assign(new Error('HTTP 503'), { status: 503, retryAfter })
      mockedFetchJSON.mockImplementation(async (url) => {
        if (isTemplateIndexRequest(url)) return templateIndex()
        throw busy
      })
      await expect(listCatalogWorkflows('en')).rejects.toBe(busy)
      expect(pageRequestsBy(null)).toBe(1)
    }
  )

  it('asks for the template list while the first catalog page is still on its way', async () => {
    const gate = pageGate()
    servePagesWaitingOn(gate.opened, async () => templateIndex())

    const loading = listCatalogWorkflows('en')
    await vi.waitFor(() => expect(pageRequestsBy(null)).toBe(1))

    expect(mockedFetchJSON.mock.calls.some(([url]) => isTemplateIndexRequest(url))).toBe(true)
    gate.open()
    expect((await loading).map(({ id }) => id)).toEqual(['first', 'second'])
  })

  it('still lists the pages when the template list fails before they arrive', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const gate = pageGate()
    servePagesWaitingOn(gate.opened, async () => {
      throw new Error('HTTP 503')
    })

    const loading = listCatalogWorkflows('en')
    await vi.waitFor(() => expect(warn).toHaveBeenCalled())
    gate.open()

    expect((await loading).map(({ id }) => id)).toEqual(['first', 'second'])
    warn.mockRestore()
  })

  it('loads the list ahead of time once, and a later visit waits on that load instead of starting over', async () => {
    const gate = pageGate()
    servePagesWaitingOn(gate.opened, async () => templateIndex())

    warmCatalogWorkflows('en')
    warmCatalogWorkflows('en')
    await vi.waitFor(() => expect(pageRequestsBy(null)).toBe(1))
    const visit = listCatalogWorkflows('en')
    gate.open()

    expect((await visit).map(({ id }) => id)).toEqual(['first', 'second'])
    expect(pageRequestsBy(null)).toBe(1)
    expect(pageRequestsBy('p2')).toBe(1)
  })

  it('notes a failed ahead-of-time load without throwing it at anyone', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockedFetchJSON.mockRejectedValue(new Error('offline'))

    warmCatalogWorkflows('en')

    await vi.waitFor(() =>
      expect(warn).toHaveBeenCalledWith(
        '[catalog] could not load the workflow list ahead of time:',
        expect.any(Error)
      )
    )
    warn.mockRestore()
  })

  it('hands the cards loaded so far to listeners after each page, when nothing is saved yet', async () => {
    servePagesWaitingOn(Promise.resolve(), async () => templateIndex())
    const arrived: [string, string[]][] = []
    const stop = onCatalogWorkflowsArriving((locale, cards) =>
      arrived.push([locale, cards.map(({ id }) => id)])
    )

    await listCatalogWorkflows('en')
    await vi.waitFor(() => expect(arrived).toHaveLength(2))
    stop()

    expect(arrived).toEqual([
      ['en', ['first']],
      ['en', ['first', 'second']]
    ])
    expect(hubUrlForListedWorkflow('first')).toBe('https://comfy.org/hub/workflows/first')
  })

  it('hands no pages to listeners when a saved list can show instead', async () => {
    mockedReadSaved.mockResolvedValue({
      kind: 'data',
      data: JSON.stringify({
        version: 4,
        issuer: CLOUD_CONFIG.issuer,
        items: [catalogItem({ uid: 'saved' })]
      })
    })
    servePagesWaitingOn(Promise.resolve(), async () => templateIndex())
    const arrived = vi.fn()
    const stop = onCatalogWorkflowsArriving(arrived)

    await listCatalogWorkflows('en')
    stop()

    expect(arrived).not.toHaveBeenCalled()
  })
})

describe('the workflow catalog saved on disk', () => {
  function savedFile(over: Record<string, unknown> = {}): string {
    return JSON.stringify({
      version: 4,
      issuer: CLOUD_CONFIG.issuer,
      items: [catalogItem({ uid: 'saved' })],
      ...over
    })
  }

  function serveSavedFile(data: string): void {
    mockedReadSaved.mockResolvedValue({ kind: 'data', data })
  }

  async function savedItems(): Promise<unknown> {
    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalled())
    const [file, data] = mockedWriteSaved.mock.calls.at(-1)!
    expect(file).toBe(SAVED_CATALOG_PATH)
    return JSON.parse(data)
  }

  const EVERY_FIELD = {
    min_comfyui_version: 'v0.3.66',
    long_description: 'Every detail, restored.',
    generation_type: 'image',
    usage: 1200,
    open_source: true,
    tags: ['Upscale'],
    model_labels: [{ display_name: 'SUPIR' }],
    date: '2026-01-16T00:00:00Z',
    documentation_url: 'https://docs.comfy.org/tutorials/upscale',
    website_author: { name: 'Comfy Org' },
    works_on_cloud: false,
    cloud_share_url: 'https://cloud.comfy.org/?share=abc',
    website_media: {
      '$.static_thumb': '/catalog-media/full/v1',
      '$.hero': '/catalog-media/full/hero',
      '$.workflow_files[0].file': '/catalog-media/graph/version'
    },
    website_media_types: {
      '$.static_thumb': 'image/webp',
      '$.hero': 'video/mp4',
      '$.workflow_files[0].file': 'application/json'
    },
    website_media_sizes: { '$.hero': [1280, 720] },
    translations: {
      'zh-CN': {
        title: '放大图像并修复细节',
        description: 'zh description',
        long_description: 'zh long description',
        faq: ['not saved']
      },
      fr: { title: 'Agrandir et restaurer', description: 'not a language Desktop shows' }
    },
    compatibility: {
      website: {
        type: 'CLOUD',
        categories: ['upscale'],
        models: ['SUPIR'],
        workflow: { cloud: { workflow: { '1': { class_type: 'SaveImage', inputs: {} } } } }
      },
      local: { not: 'saved' }
    },
    configuration: {
      badges: [
        { id: 'new', style: 'chip', text: { en: 'New' }, tone: 'not saved' },
        { id: 'ribbon', style: 'ribbon', text: { en: 'Not saved' } }
      ],
      surfaces: ['not saved']
    },
    examples: [{ prompt: 'not saved' }],
    inputSchema: { not: 'saved' },
    faq: [{ q: 'not saved' }]
  }

  const FALLBACK_FIELDS = {
    tags: ['API'],
    model_labels: [{ display_name: 'Seedance' }, { display_name: 'Kling' }],
    cloud_share_url: 'https://cloud.comfy.org/?share=xyz',
    website_media: { '$.workflow_files[0].file': '/catalog-media/graph/fallback' },
    website_media_types: { '$.workflow_files[0].file': 'application/json' },
    compatibility: { website: { modality: 'video', author: 'Partner Studio' } },
    translations: { 'zh-TW': { title: 'Traditional Chinese title' }, zh: null }
  }

  it('saves the catalog items once the full list has loaded', async () => {
    const items = [catalogItem({ uid: 'first' }), catalogItem({ uid: 'second' })]
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex([])
      return new URL(url).searchParams.get('cursor') === 'p2'
        ? { items: [items[1]] }
        : { items: [items[0]], has_more: true, next_cursor: 'p2' }
    })

    await listCatalogWorkflows('en')

    expect(await savedItems()).toEqual({
      version: 4,
      issuer: CLOUD_CONFIG.issuer,
      loadedAt: expect.any(Number),
      items
    })
  })

  it('saves only what a card needs, and reads it back into the same cards in every language', async () => {
    const full = catalogItem({ uid: 'full', data: EVERY_FIELD })
    const fallback = catalogItem({ uid: 'fallback', data: FALLBACK_FIELDS })
    const deleted = { ...catalogItem({ uid: 'deleted' }), deleted: true }
    const disabled = { ...catalogItem({ uid: 'disabled' }), enabled: false }
    serveCatalog({ desktop: [full, fallback, deleted, disabled], everything: [], templates: [] })
    const english = await listCatalogWorkflows('en')
    const chinese = await listCatalogWorkflows('zh')
    const launch = [listedWorkflow('full'), listedWorkflow('fallback')]

    const saved = (await savedItems()) as { items: { data: Record<string, unknown> }[] }
    const savedData = saved.items[0]!.data
    expect(savedData).not.toHaveProperty('examples')
    expect(savedData).not.toHaveProperty('inputSchema')
    expect(savedData).not.toHaveProperty('faq')
    expect(savedData.compatibility).not.toHaveProperty('local')
    expect(savedData.configuration).toEqual({
      badges: [{ id: 'new', style: 'chip', text: { en: 'New' } }]
    })
    expect(saved.items[1]!.data).not.toHaveProperty('configuration')
    expect(savedData.translations).toEqual({
      'zh-CN': {
        title: EVERY_FIELD.translations['zh-CN'].title,
        description: 'zh description',
        long_description: 'zh long description'
      }
    })

    _resetCatalogWorkflowsForTest()
    serveSavedFile(JSON.stringify(saved))
    expect(await savedCatalogWorkflows('en')).toEqual(english)
    expect(await savedCatalogWorkflows('zh')).toEqual(chinese)
    expect(chinese.map(({ title }) => title)).toContain('Traditional Chinese title')
    expect(english[0]?.badges).toEqual([{ id: 'new', style: 'chip', text: { en: 'New' } }])
    expect([listedWorkflow('full'), listedWorkflow('fallback')]).toEqual(launch)
  })

  it('leaves out items that are not catalog entries at all', async () => {
    serveCatalog({
      desktop: [catalogItem({ uid: 'kept' }), 'junk', { uid: 'x' }],
      everything: [],
      templates: []
    })

    await listCatalogWorkflows('en')

    expect(((await savedItems()) as { items: unknown[] }).items).toEqual([
      catalogItem({ uid: 'kept' })
    ])
  })

  it('keeps catalog pages out of the shared response cache, and clears ones kept before', async () => {
    serveCatalog({
      desktop: [catalogItem({ uid: 'home' })],
      everything: [catalogItem({ uid: 'shown' })]
    })

    await listCatalogWorkflows('en')
    await listHomeWorkflows('en')

    expect(mockedForgetCachedResponses).toHaveBeenCalledOnce()
    const forgets = mockedForgetCachedResponses.mock.calls[0]![0]
    expect(forgets(`${CLOUD_CONFIG.issuer}/api/v1/catalog/items?cursor=old`)).toBe(true)
    expect(forgets('https://comfy.org/templates/index.json')).toBe(false)
    expect(forgets('not a url')).toBe(false)
    const catalogFetches = mockedFetchJSON.mock.calls.filter(
      ([url]) => new URL(url).pathname === '/api/v1/catalog/items'
    )
    expect(catalogFetches.length).toBeGreaterThan(1)
    for (const [, opts] of catalogFetches)
      expect(opts).toMatchObject({ refresh: true, remember: false })
  })

  it('writes the saved list one save at a time', async () => {
    let finishFirstWrite: () => void = () => {}
    mockedWriteSaved.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          finishFirstWrite = resolve
        })
    )
    serveCatalog({ desktop: [catalogItem({ uid: 'shown' })], everything: [], templates: [] })

    await Promise.all([listCatalogWorkflows('en'), listCatalogWorkflows('zh')])
    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalledOnce())
    await new Promise((resolve) => setImmediate(resolve))
    expect(mockedWriteSaved).toHaveBeenCalledOnce()

    finishFirstWrite()

    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalledTimes(2))
  })

  it('does not replace the saved list with a catalog that has no workflows in it', async () => {
    mockedFetchJSON.mockResolvedValue({ items: [] })

    expect(await listCatalogWorkflows('en')).toEqual([])
    expect(mockedWriteSaved).not.toHaveBeenCalled()
  })

  it('still lists the workflows when the list cannot be saved', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockedWriteSaved.mockRejectedValue(new Error('disk full'))
    serveCatalog({ desktop: [catalogItem({ uid: 'shown' })], everything: [], templates: [] })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['shown'])
    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalled())
    warn.mockRestore()
  })

  it('keeps the saved list when the template list cannot be read', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    serveSavedFile(savedFile())
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('HTTP 503')
      return { items: [catalogItem({ uid: 'shown' })] }
    })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['shown'])
    await new Promise((resolve) => setImmediate(resolve))
    expect(mockedWriteSaved).not.toHaveBeenCalled()
    expect((await savedCatalogWorkflows('zh-CN'))?.map(({ id }) => id)).toEqual(['saved'])
    warn.mockRestore()
  })

  it('saves the first list even when the template list cannot be read, so a later offline start has it', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('HTTP 503')
      return { items: [catalogItem({ uid: 'shown' })] }
    })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['shown'])
    const saved = await savedItems()
    expect((saved as { items: unknown[] }).items).toEqual([catalogItem({ uid: 'shown' })])

    _resetCatalogWorkflowsForTest()
    serveSavedFile(JSON.stringify(saved))
    expect((await savedCatalogWorkflows('en'))?.map(({ id }) => id)).toEqual(['shown'])
    warn.mockRestore()
  })

  it('keeps the Cloud tick in the saved list, so a workflow ticked only for Cloud still opens there after a restart', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const tickedOnly = catalogItem({
      uid: 'ticked',
      data: {
        works_on_cloud: undefined,
        available_surfaces: ['desktop_starters', 'cloud_templates'],
        website_media: { '$.workflow_files[0].file': '/catalog-media/graph/version' },
        website_media_types: { '$.workflow_files[0].file': 'application/json' }
      }
    })
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('HTTP 503')
      return { items: [tickedOnly] }
    })

    expect(
      (await listCatalogWorkflows('en')).map(({ id, canOpenCloud }) => [id, canOpenCloud])
    ).toEqual([['ticked', true]])
    const saved = await savedItems()

    _resetCatalogWorkflowsForTest()
    serveSavedFile(JSON.stringify(saved))
    expect(
      (await savedCatalogWorkflows('en'))?.map(({ id, canOpenCloud }) => [id, canOpenCloud])
    ).toEqual([['ticked', true]])
    warn.mockRestore()
  })

  it('keeps a checked list saved by a language change while an unchecked load is still fetching', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    let finishFirstPage: () => void = () => {}
    const firstPage = new Promise<void>((resolve) => {
      finishFirstPage = resolve
    })
    let templatesReadable = false
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) {
        if (!templatesReadable) throw new Error('HTTP 503')
        return templateIndex([UPSCALE_TEMPLATE])
      }
      if (!templatesReadable) await firstPage
      return {
        items: [
          catalogItem({ uid: 'native' }),
          catalogItem({ uid: 'other', data: { title: 'LTX: Image to Video' } })
        ]
      }
    })

    const englishLoad = listCatalogWorkflows('en')
    await vi.waitFor(() => expect(catalogRequests()).toHaveLength(1))
    templatesReadable = true
    expect((await listCatalogWorkflows('zh-CN')).map(({ id }) => id)).toEqual(['native', 'other'])
    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalledOnce())

    finishFirstPage()
    expect((await englishLoad).map(({ id }) => id)).toEqual(['native', 'other'])
    await new Promise((resolve) => setImmediate(resolve))

    expect(mockedWriteSaved).toHaveBeenCalledOnce()
    const saved = (await savedItems()) as {
      items: { uid: string; data: { template_index?: unknown } }[]
    }
    expect(saved.items.map(({ uid }) => uid)).toEqual(['native', 'other'])
    expect(
      saved.items[0]?.data.template_index,
      'the checked list keeps its template facts'
    ).toBeDefined()
    warn.mockRestore()
  })

  it('hands back the saved list after a restart without asking the catalog, ready to open', async () => {
    serveSavedFile(savedFile())

    expect((await savedCatalogWorkflows('en'))?.map(({ id }) => id)).toEqual(['saved'])
    expect(mockedFetchJSON).not.toHaveBeenCalled()
    expect(mockedReadSaved).toHaveBeenCalledWith(SAVED_CATALOG_PATH)
    expect(hubUrlForListedWorkflow('saved')).toBe('https://comfy.org/hub/workflows/saved')
  })

  it('reads the saved list in the language asked for', async () => {
    serveSavedFile(savedFile())

    expect((await savedCatalogWorkflows('zh-CN'))?.[0]?.title).toBe('放大图像并修复细节')
  })

  it('checks saved items the same way as ones from the catalog', async () => {
    serveSavedFile(
      savedFile({
        items: [
          catalogItem({ uid: 'kept' }),
          catalogItem({ uid: 'off-site', slug: 'https://example.com' })
        ]
      })
    )

    expect((await savedCatalogWorkflows('en'))?.map(({ id }) => id)).toEqual(['kept'])
    expect(hubUrlForListedWorkflow('off-site')).toBeNull()
  })

  it('reads the category back from the saved list, and drops one that is not a title', async () => {
    serveSavedFile(
      savedFile({
        items: [
          catalogItem({
            uid: 'saved-product',
            data: { template_index: { collection: { title: 'Product & Ads', useCase: true } } }
          }),
          catalogItem({
            uid: 'saved-odd',
            data: { template_index: { collection: { title: 42, useCase: true } } }
          })
        ]
      })
    )

    const saved = await savedCatalogWorkflows('en')

    expect(saved?.map(({ id, collection }) => [id, collection])).toEqual([
      ['saved-product', { title: 'Product & Ads', useCase: true }],
      ['saved-odd', undefined]
    ])
  })

  it.each([
    ['another cloud', savedFile({ issuer: 'https://staging.example.com' })],
    ['an older format', savedFile({ version: 1 })],
    ['the format from before categories', savedFile({ version: 2 })],
    ['no items list', savedFile({ items: 'nope' })],
    ['a damaged file', '{"version":2,'],
    ['no usable workflows', savedFile({ items: [{ uid: 'broken' }] })]
  ])('has no saved list when the file holds %s', async (_case, data) => {
    serveSavedFile(data)

    expect(await savedCatalogWorkflows('en')).toBeNull()
  })

  it('has no saved list before the catalog has ever loaded', async () => {
    expect(await savedCatalogWorkflows('en')).toBeNull()
  })

  it('reuses a completed list on restart until ten minutes after it was fetched', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const start = Date.now()
      serveCatalog({ desktop: [catalogItem({ uid: 'saved' })], everything: [] })
      await listCatalogWorkflows('en')
      const saved = JSON.stringify(await savedItems())

      _resetCatalogWorkflowsForTest()
      mockedFetchJSON.mockClear()
      serveSavedFile(saved)
      serveCatalog({ desktop: [catalogItem({ uid: 'updated' })], everything: [] })
      vi.setSystemTime(start + 9 * 60_000)
      warmCatalogWorkflows('en')
      expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['saved'])
      expect(mockedFetchJSON).not.toHaveBeenCalled()

      vi.setSystemTime(start + 10 * 60_000)
      expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['updated'])
      expect(catalogRequests()).toHaveLength(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('refreshes a restored list fetched while the template index was unavailable', async () => {
    serveCatalogPagesInTurn({ items: [catalogItem({ uid: 'fallback' })] })
    await listCatalogWorkflows('en')
    const saved = JSON.stringify(await savedItems())

    _resetCatalogWorkflowsForTest()
    mockedFetchJSON.mockClear()
    serveSavedFile(saved)
    serveCatalog({ desktop: [catalogItem({ uid: 'checked' })], everything: [] })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['checked'])
    expect(catalogRequests()).toHaveLength(1)
  })

  it('hands back the list already loaded this session without rereading the disk', async () => {
    serveCatalog({ desktop: [catalogItem({ uid: 'loaded' })], everything: [], templates: [] })
    await listCatalogWorkflows('en')

    expect((await savedCatalogWorkflows('en'))?.map(({ id }) => id)).toEqual(['loaded'])
    expect(mockedReadSaved).toHaveBeenCalledOnce()
  })

  it('reads back a list it saved this session in another language', async () => {
    serveCatalog({ desktop: [catalogItem({ uid: 'loaded' })], everything: [], templates: [] })
    await listCatalogWorkflows('en')

    expect((await savedCatalogWorkflows('zh-CN'))?.[0]?.title).toBe('放大图像并修复细节')
    expect(mockedReadSaved).toHaveBeenCalledOnce()
  })

  it('falls back to the saved list when the catalog cannot be reached', async () => {
    serveSavedFile(savedFile())
    mockedFetchJSON.mockRejectedValue(new Error('offline'))

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['saved'])
    expect(hubUrlForListedWorkflow('saved')).toBe('https://comfy.org/hub/workflows/saved')
  })

  it('falls back to the saved list when the catalog fails after answering with no workflows', async () => {
    serveSavedFile(savedFile())
    mockedFetchJSON.mockResolvedValue({ items: [] })
    expect(await listCatalogWorkflows('en')).toEqual([])

    mockedFetchJSON.mockRejectedValue(new Error('HTTP 503'))

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['saved'])
  })

  it('reports a failure when the catalog fails after answering with no workflows and the saved list has none', async () => {
    serveSavedFile(savedFile({ items: [] }))
    mockedFetchJSON.mockResolvedValue({ items: [] })
    expect(await listCatalogWorkflows('en')).toEqual([])

    mockedFetchJSON.mockRejectedValue(new Error('HTTP 503'))

    await expect(listCatalogWorkflows('en')).rejects.toThrow('HTTP 503')
  })

  it('tries the catalog again on the next visit after falling back to the saved list', async () => {
    serveSavedFile(savedFile())
    mockedFetchJSON.mockRejectedValue(new Error('offline'))
    await listCatalogWorkflows('en')

    mockedFetchJSON.mockResolvedValue({ items: [catalogItem({ uid: 'back-online' })] })

    expect((await listCatalogWorkflows('en')).map(({ id }) => id)).toEqual(['back-online'])
  })
})

describe('SAVED_CATALOG_VERSION 4 search metadata, dev overrides, and view=full overlay', () => {
  const DEV_CCC = 'http://dev-catalog.example.test:18495'

  it('persists template_name, search metadata, requires_hf_auth, and hardware across restarts in v4', async () => {
    expect(SAVED_CATALOG_VERSION).toBe(4)
    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) return templateIndex([])
      return {
        items: [
          catalogItem({
            uid: 'z-turbo-uid',
            data: {
              template_name: 'image_z_image_turbo',
              template_kind: 'workflow',
              is_app: false,
              search_visibility: 'generic',
              task_category: 'image_t2i_general',
              aliases: ['z image', 'turbo'],
              sample_searches: ['fast portrait', '文生图'],
              requires_hf_auth: true,
              reliability_demoted: false,
              hardware: { resident_gb: 8, provenance: 'measured' },
              requires_custom_nodes: ['Comfy-Org/desktop-nodes']
            }
          })
        ]
      }
    })

    const liveCards = await listCatalogWorkflows('en')
    expect(liveCards[0]).toMatchObject({
      id: 'z-turbo-uid',
      templateName: 'image_z_image_turbo',
      templateKind: 'workflow',
      isApp: false,
      searchVisibility: 'generic',
      taskCategory: 'image_t2i_general',
      aliases: ['z image', 'turbo'],
      sampleSearches: ['fast portrait', '文生图'],
      requiresHfAuth: true,
      reliabilityDemoted: false,
      hardware: { residentGb: 8, provenance: 'measured' }
    })

    await vi.waitFor(() => expect(mockedWriteSaved).toHaveBeenCalled())
    const [, rawSaved] = mockedWriteSaved.mock.calls.at(-1)!
    expect(JSON.parse(rawSaved).version).toBe(4)

    _resetCatalogWorkflowsForTest()
    mockedReadSaved.mockResolvedValue({ kind: 'data', data: rawSaved })
    const restored = await savedCatalogWorkflows('en')
    expect(restored).toEqual(liveCards)
    expect(listedWorkflow('z-turbo-uid')).toMatchObject({
      templateName: 'image_z_image_turbo',
      requiresHfAuth: true,
      hardware: { residentGb: 8, provenance: 'measured' }
    })

    mockedFetchJSON.mockRejectedValue(new Error('offline'))
    const offlineHome = await listHomeWorkflows('en')
    expect(offlineHome).toEqual(liveCards)
  })

  it('rewrites dev catalog URLs and /catalog-media/* paths while rejecting path traversal', async () => {
    process.env['COMFY_CATALOG_URL'] = DEV_CCC
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = DEV_CCC
    expect(catalogWorkflowsUrl('desktop_starters', 10)).toContain(DEV_CCC)

    mockedFetchJSON.mockImplementation(async (url) => {
      if (isTemplateIndexRequest(url)) throw new Error('no gcs index')
      if (new URL(url).pathname === '/api/v1/catalog/templates') {
        return { categories: [{ title: 'Image', templates: [UPSCALE_TEMPLATE] }] }
      }
      return {
        items: [
          catalogItem({
            uid: 'dev-item',
            data: {
              template_name: 'upscale_and_restore',
              website_media: {
                '$.static_thumb': '/catalog-media/dev-item/thumb',
                '$.hero': '/catalog-media/dev-item/hero',
                '$.workflow_files[0].file': '/catalog-media/dev-item/graph'
              },
              website_media_types: {
                '$.static_thumb': 'image/png',
                '$.hero': 'image/png',
                '$.workflow_files[0].file': 'application/json'
              }
            }
          }),
          catalogItem({
            uid: 'traversal-item',
            data: {
              template_name: 'upscale_and_restore',
              website_media: {
                '$.static_thumb': '/catalog-media/../../draft/items',
                '$.hero': '/catalog-media/'
              },
              website_media_types: {
                '$.static_thumb': 'image/png',
                '$.hero': 'image/png'
              }
            }
          })
        ]
      }
    })

    const cards = await listHomeWorkflows('en')
    expect(cards[0]).toMatchObject({
      id: 'dev-item',
      thumbnailUrl: `${DEV_CCC}/api/v1/catalog/media/dev-item/thumb`
    })
    expect(listedWorkflow('dev-item')?.editorGraphUrl).toBe(
      `${DEV_CCC}/api/v1/catalog/media/dev-item/graph`
    )
    expect(cards[1]?.thumbnailUrl).toBeNull()
    expect(cards[1]?.media).toEqual([])
  })

  it('caches local_templates&view=full with ETag 304 and overlays fresher metadata without shrinking pre-#1444 desktop_starters', async () => {
    const fetchOverlay = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        etag: '"etag-rev-1"',
        snapshotId: 'snap-rev-1',
        body: JSON.stringify({
          categories: [
            {
              title: 'Image',
              templates: [
                {
                  uid: 'wf-1',
                  name: 'flux_fill_inpaint',
                  title: 'FLUX Fill',
                  searchVisibility: 'generic',
                  requiresHfAuth: true,
                  hardware: { resident_gb: 16, provenance: 'measured' }
                },
                {
                  uid: 'wf-hidden',
                  name: 'tombstoned_template',
                  searchVisibility: 'hidden'
                }
              ]
            }
          ]
        })
      })
      .mockResolvedValueOnce({
        status: 304,
        etag: '"etag-rev-1"',
        snapshotId: 'snap-rev-1',
        body: ''
      })

    const first = await readLocalTemplatesOverlay({ fetchOverlay, now: 1000 })
    expect(first?.snapshotId).toBe('snap-rev-1')
    expect(first?.migrated).toBe(false)

    const second = await readLocalTemplatesOverlay({
      force: true,
      fetchOverlay,
      now: 90_000
    })
    expect(fetchOverlay).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/api/v1/catalog/templates?surface=local_templates&view=full'),
      expect.objectContaining({ headers: { 'if-none-match': '"etag-rev-1"' } })
    )
    expect(second?.snapshotId).toBe('snap-rev-1')

    serveCatalog({
      desktop: [
        catalogItem({ uid: 'wf-1', data: { template_name: 'flux_fill_inpaint' } }),
        catalogItem({ uid: 'wf-unmigrated', data: { template_name: 'qwen_image_edit' } }),
        catalogItem({ uid: 'wf-hub-only', data: {} }),
        catalogItem({ uid: 'wf-hidden', data: { template_name: 'tombstoned_template' } })
      ],
      everything: [],
      templates: []
    })
    const baseCards = await listCatalogWorkflows('en')
    const overlaid = applyLocalTemplatesOverlay(baseCards, second)

    expect(overlaid.map((c) => c.id)).toEqual(['wf-1', 'wf-unmigrated', 'wf-hub-only'])
    expect(overlaid[0]).toMatchObject({
      id: 'wf-1',
      requiresHfAuth: true,
      hardware: { residentGb: 16, provenance: 'measured' }
    })

    const searchableOverlay = await readLocalTemplatesOverlay({
      force: true,
      now: 190_000,
      fetchOverlay: vi.fn().mockResolvedValue({
        status: 200,
        etag: '"etag-rev-2"',
        snapshotId: 'snap-rev-2',
        body: JSON.stringify({
          categories: [
            {
              title: 'Video',
              type: 'video',
              templates: [
                {
                  uid: 'wf-1',
                  name: 'flux_fill_inpaint',
                  title: 'FLUX Fill',
                  searchVisibility: 'generic',
                  requiresHfAuth: true,
                  hardware: { resident_gb: 16, provenance: 'measured' }
                },
                {
                  uid: 'wf-wan22',
                  name: 'video_wan2_2_14B_t2v',
                  title: 'Wan 2.2 14B Text to Video',
                  description: 'Generate cinematic video clips',
                  mediaType: 'video',
                  outputType: 'video',
                  openSource: true,
                  size: 28_000_000_000,
                  models: ['Wan 2.2 14B'],
                  tags: ['Video', 'Text to Video'],
                  workflowUrl: '/api/v1/catalog/media/wf12/slot34',
                  thumbnailUrls: ['/api/v1/catalog/media/ab12/cd34'],
                  searchVisibility: 'generic',
                  requiresHfAuth: false,
                  hardware: { resident_gb: 24, provenance: 'measured' }
                },
                {
                  uid: 'wf-bad-url',
                  name: 'traversal_attempt_workflow',
                  workflowUrl: '/api/v1/catalog/media/../../etc/passwd',
                  searchVisibility: 'generic'
                },
                {
                  uid: 'wf-custom-node',
                  name: 'third_party_node_demo',
                  requiresCustomNodes: ['some-unverified-node']
                },
                {
                  uid: 'wf-hidden',
                  name: 'tombstoned_template',
                  searchVisibility: 'hidden'
                }
              ]
            }
          ]
        })
      })
    })
    const mergedSearchable = mergeSearchableCatalogWorkflows(baseCards, searchableOverlay)
    expect(mergedSearchable.map((c) => c.id)).toEqual([
      'wf-1',
      'wf-unmigrated',
      'wf-hub-only',
      'wf-wan22',
      'wf-bad-url'
    ])
    expect(mergedSearchable[3]).toMatchObject({
      id: 'wf-wan22',
      templateName: 'video_wan2_2_14B_t2v',
      title: 'Wan 2.2 14B Text to Video',
      makes: 'video',
      license: 'open-source',
      canOpenLocal: true,
      canOpenCloud: false,
      downloadBytes: 28_000_000_000,
      hardware: { residentGb: 24, provenance: 'measured' }
    })
    expect(mergedSearchable[3]?.thumbnailUrl).toContain('/catalog-media/ab12/cd34')
    expect(listedWorkflow('wf-wan22')).toMatchObject({
      templateName: 'video_wan2_2_14B_t2v',
      editorGraphUrl: `${CLOUD_CONFIG.issuer}/api/v1/catalog/media/wf12/slot34`,
      card: {
        id: 'wf-wan22',
        canOpenLocal: true
      }
    })
    expect(listedWorkflow('wf-bad-url')).toMatchObject({
      templateName: 'traversal_attempt_workflow',
      editorGraphUrl: null,
      card: {
        id: 'wf-bad-url',
        canOpenLocal: false
      }
    })
    expect(listedWorkflow('wf-hidden')).toBeUndefined()
    expect(listedWorkflow('wf-custom-node')).toBeUndefined()
  })

  it('merges cloud_templates&view=full with ETag caching, marks dual-surface open-source workflows canOpenCloud: true, and registers cloud-only custom-node workflows with canOpenLocal: false, canOpenCloud: true', async () => {
    const fetchLocal = vi.fn().mockResolvedValue({
      status: 200,
      etag: '"local-etag-1"',
      snapshotId: 'snap-cloud-merge',
      body: JSON.stringify({
        categories: [
          {
            title: 'Video',
            type: 'video',
            templates: [
              {
                uid: 'wf-wan22',
                name: 'video_wan2_2_14B_t2v',
                title: 'Wan 2.2 14B Text to Video',
                openSource: true,
                size: 28_000_000_000,
                workflowUrl: '/api/v1/catalog/media/wf12/slot34',
                searchVisibility: 'generic'
              }
            ]
          }
        ]
      })
    })
    const fetchCloud = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        etag: '"cloud-etag-1"',
        snapshotId: 'snap-cloud-merge',
        body: JSON.stringify({
          categories: [
            {
              title: 'Video & Audio',
              type: 'video',
              templates: [
                {
                  uid: 'wf-wan22',
                  name: 'video_wan2_2_14B_t2v',
                  title: 'Wan 2.2 14B Text to Video',
                  openSource: true,
                  size: 28_000_000_000,
                  workflowUrl: '/api/v1/catalog/media/wf12/slot34',
                  searchVisibility: 'generic'
                },
                {
                  uid: 'wf-video-upscale',
                  name: 'utility_video_upscale',
                  title: 'Video Upscale: Wan 2.2 Creative',
                  openSource: true,
                  requiresCustomNodes: ['ComfyUI-WanVideoWrapper'],
                  workflowUrl: '/api/v1/catalog/media/up12/slot56',
                  searchVisibility: 'generic'
                },
                {
                  uid: 'wf-vocal-sep',
                  name: 'audio_melbandroformer_audio_separation',
                  title: 'MelBandRoFormer Vocal Separation',
                  openSource: true,
                  requiresCustomNodes: ['ComfyUI-MelBandRoFormer'],
                  workflowUrl: '/api/v1/catalog/media/au12/slot78',
                  searchVisibility: 'generic'
                },
                {
                  uid: 'wf-liveportrait',
                  name: 'templates_liveportrait.app',
                  title: 'LivePortrait for Facial Expression',
                  openSource: true,
                  requiresCustomNodes: ['comfyui-liveportraitkj'],
                  workflowUrl: '/api/v1/catalog/media/lp12/slot90',
                  searchVisibility: 'generic'
                }
              ]
            }
          ]
        })
      })
      .mockResolvedValueOnce({
        status: 304,
        etag: '"cloud-etag-1"',
        snapshotId: 'snap-cloud-merge',
        body: ''
      })

    const localOverlay = await readLocalTemplatesOverlay({
      force: true,
      fetchOverlay: fetchLocal,
      now: 300_000
    })
    const cloudOverlay = await readCloudTemplatesOverlay({
      force: true,
      fetchOverlay: fetchCloud,
      now: 300_000
    })
    await readCloudTemplatesOverlay({
      force: true,
      fetchOverlay: fetchCloud,
      now: 400_000
    })
    expect(fetchCloud).toHaveBeenNthCalledWith(
      2,
      expect.stringContaining('/api/v1/catalog/templates?surface=cloud_templates&view=full'),
      expect.objectContaining({ headers: { 'if-none-match': '"cloud-etag-1"' } })
    )

    const merged = mergeSearchableCatalogWorkflows([], localOverlay, cloudOverlay)
    expect(merged.map((c) => c.id)).toEqual([
      'wf-wan22',
      'wf-video-upscale',
      'wf-vocal-sep',
      'wf-liveportrait'
    ])

    expect(merged[0]).toMatchObject({
      id: 'wf-wan22',
      canOpenLocal: true,
      canOpenCloud: true,
      hubUrl: 'https://comfy.org/hub/workflows/video-wan2-2-14b-t2v'
    })
    expect(listedWorkflow('wf-wan22')?.card).toMatchObject({
      canOpenLocal: true,
      canOpenCloud: true
    })

    expect(merged[3]).toMatchObject({
      id: 'wf-liveportrait',
      templateName: 'templates_liveportrait.app',
      canOpenLocal: false,
      canOpenCloud: true,
      hubUrl: 'https://comfy.org/hub/workflows/templates-liveportrait-app'
    })
    expect(listedWorkflow('wf-liveportrait')).toMatchObject({
      templateName: 'templates_liveportrait.app',
      editorGraphUrl: `${CLOUD_CONFIG.issuer}/api/v1/catalog/media/lp12/slot90`,
      card: {
        canOpenLocal: false,
        canOpenCloud: true
      }
    })
  })

  it('never re-inserts a workflow hidden in either local or cloud overlay across merge and listedWorkflow', async () => {
    const fetchLocal = vi.fn().mockResolvedValue({
      status: 200,
      etag: '"local-hidden-etag"',
      snapshotId: 'snap-hidden-test',
      body: JSON.stringify({
        categories: [
          {
            title: 'Mixed',
            type: 'image',
            templates: [
              {
                uid: 'wf-hidden-local',
                name: 'hidden_in_local_tpl',
                title: 'Hidden In Local',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/hl12/slot11',
                searchVisibility: 'hidden'
              },
              {
                uid: 'wf-hidden-cloud',
                name: 'hidden_in_cloud_tpl',
                title: 'Hidden In Cloud',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/hc12/slot22',
                searchVisibility: 'generic'
              },
              {
                uid: 'wf-visible-both',
                name: 'visible_both_tpl',
                title: 'Visible Everywhere',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/vb12/slot33',
                searchVisibility: 'generic'
              }
            ]
          }
        ]
      })
    })
    const fetchCloud = vi.fn().mockResolvedValue({
      status: 200,
      etag: '"cloud-hidden-etag"',
      snapshotId: 'snap-hidden-test',
      body: JSON.stringify({
        categories: [
          {
            title: 'Mixed',
            type: 'image',
            templates: [
              {
                uid: 'wf-hidden-local',
                name: 'hidden_in_local_tpl',
                title: 'Hidden In Local',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/hl12/slot11',
                searchVisibility: 'generic'
              },
              {
                uid: 'wf-hidden-cloud',
                name: 'hidden_in_cloud_tpl',
                title: 'Hidden In Cloud',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/hc12/slot22',
                searchVisibility: 'hidden'
              },
              {
                uid: 'wf-visible-both',
                name: 'visible_both_tpl',
                title: 'Visible Everywhere',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/vb12/slot33',
                searchVisibility: 'generic'
              }
            ]
          }
        ]
      })
    })

    const localOverlay = await readLocalTemplatesOverlay({
      force: true,
      fetchOverlay: fetchLocal,
      now: 500_000
    })
    const cloudOverlay = await readCloudTemplatesOverlay({
      force: true,
      fetchOverlay: fetchCloud,
      now: 500_000
    })

    const baseCards: CatalogWorkflow[] = [
      {
        id: 'wf-hidden-local',
        templateName: 'hidden_in_local_tpl',
        title: 'Hidden In Local',
        description: '',
        thumbnailUrl: null,
        canOpenLocal: true,
        canOpenCloud: true,
        minComfyUIVersion: null,
        hubUrl: 'https://comfy.org/hub/workflows/hidden-in-local-tpl',
        tutorialUrl: null,
        longDescription: null,
        author: null,
        generationType: 'image',
        useCases: [],
        models: [],
        uses: null,
        license: 'open-source',
        publishedAt: null,
        media: []
      },
      {
        id: 'wf-hidden-cloud',
        templateName: 'hidden_in_cloud_tpl',
        title: 'Hidden In Cloud',
        description: '',
        thumbnailUrl: null,
        canOpenLocal: true,
        canOpenCloud: true,
        minComfyUIVersion: null,
        hubUrl: 'https://comfy.org/hub/workflows/hidden-in-cloud-tpl',
        tutorialUrl: null,
        longDescription: null,
        author: null,
        generationType: 'image',
        useCases: [],
        models: [],
        uses: null,
        license: 'open-source',
        publishedAt: null,
        media: []
      },
      {
        id: 'wf-visible-both',
        templateName: 'visible_both_tpl',
        title: 'Visible Everywhere',
        description: '',
        thumbnailUrl: null,
        canOpenLocal: true,
        canOpenCloud: true,
        minComfyUIVersion: null,
        hubUrl: 'https://comfy.org/hub/workflows/visible-both-tpl',
        tutorialUrl: null,
        longDescription: null,
        author: null,
        generationType: 'image',
        useCases: [],
        models: [],
        uses: null,
        license: 'open-source',
        publishedAt: null,
        media: []
      }
    ]

    const applied = applyLocalTemplatesOverlay(baseCards, localOverlay, cloudOverlay)
    expect(applied.map((c) => c.id)).toEqual(['wf-visible-both'])

    const mergedFromCards = mergeSearchableCatalogWorkflows(baseCards, localOverlay, cloudOverlay)
    expect(mergedFromCards.map((c) => c.id)).toEqual(['wf-visible-both'])

    const mergedOverlayOnly = mergeSearchableCatalogWorkflows([], localOverlay, cloudOverlay)
    expect(mergedOverlayOnly.map((c) => c.id)).toEqual(['wf-visible-both'])

    expect(listedWorkflow('wf-hidden-local')).toBeUndefined()
    expect(listedWorkflow('hidden_in_local_tpl')).toBeUndefined()
    expect(listedWorkflow('wf-hidden-cloud')).toBeUndefined()
    expect(listedWorkflow('hidden_in_cloud_tpl')).toBeUndefined()
    expect(listedWorkflow('wf-visible-both')?.card.id).toBe('wf-visible-both')
  })

  it('preserves isApp on suffixless overlay-only app-mode workflows (F10)', () => {
    const overlay = parseLocalTemplatesOverlay(
      {
        categories: [
          {
            title: 'Apps',
            type: 'image',
            templates: [
              {
                uid: 'wf-qwen-illu',
                name: 'template_qwen_image_illustration_lora',
                title: 'Qwen Image Illustration LoRA',
                openSource: true,
                isApp: true,
                workflowUrl: '/api/v1/catalog/media/qwen1/v1'
              },
              {
                uid: 'wf-gummy-qwen',
                name: 'template_sugar_coated_gummy_style_qwen',
                title: 'Sugar Coated Gummy Style',
                openSource: true,
                is_app: true,
                workflowUrl: '/api/v1/catalog/media/gummy1/v1'
              }
            ]
          }
        ]
      },
      { issuer: CLOUD_CONFIG.issuer, snapshotId: 'snap-f10', loadedAt: 1000 }
    )
    const merged = mergeSearchableCatalogWorkflows([], overlay, null)
    expect(merged).toHaveLength(2)
    expect(merged[0]).toMatchObject({
      id: 'wf-qwen-illu',
      templateName: 'template_qwen_image_illustration_lora',
      isApp: true
    })
    expect(merged[1]).toMatchObject({
      id: 'wf-gummy-qwen',
      templateName: 'template_sugar_coated_gummy_style_qwen',
      isApp: true
    })
    expect(listedWorkflow('wf-qwen-illu')?.card.isApp).toBe(true)
    expect(listedWorkflow('wf-gummy-qwen')?.card.isApp).toBe(true)
  })

  it('persists local and cloud overlays on disk and restores them offline after restart (BUG-4)', async () => {
    const savedByPath = new Map<string, string>()
    mockedWriteSaved.mockImplementation(async (filePath, contents) => {
      savedByPath.set(filePath, contents)
    })
    mockedReadSaved.mockImplementation(async (filePath) => {
      const data = savedByPath.get(filePath)
      return data ? { kind: 'data', data } : { kind: 'absent' }
    })

    const localBody = JSON.stringify({
      categories: [
        {
          title: 'Video',
          type: 'video',
          templates: [
            {
              uid: 'wf-offline-local-1',
              name: 'video_wan_offline_1',
              title: 'Wan Offline Cached Local',
              openSource: true,
              workflowUrl: '/api/v1/catalog/media/wan-off-1/v1'
            }
          ]
        }
      ]
    })
    const cloudBody = JSON.stringify({
      categories: [
        {
          title: 'Cloud',
          type: 'video',
          templates: [
            {
              uid: 'wf-offline-cloud-1',
              name: 'video_wan_offline_cloud_1',
              title: 'Wan Offline Cached Cloud',
              openSource: true,
              workflowUrl: '/api/v1/catalog/media/wan-cloud-1/v1'
            }
          ]
        }
      ]
    })

    const localWarm = await readLocalTemplatesOverlay({
      fetchOverlay: async () => ({
        status: 200,
        body: localBody,
        etag: '"loc-1"',
        snapshotId: 'snap-offline-local'
      })
    })
    const cloudWarm = await readCloudTemplatesOverlay({
      fetchOverlay: async () => ({
        status: 200,
        body: cloudBody,
        etag: '"cld-1"',
        snapshotId: 'snap-offline-cloud'
      })
    })
    expect(localWarm?.byName.has('video_wan_offline_1')).toBe(true)
    expect(cloudWarm?.byName.has('video_wan_offline_cloud_1')).toBe(true)

    await vi.waitFor(() => expect(savedByPath.size).toBe(2))

    _resetCatalogWorkflowsForTest()

    const restoredLocal = await readLocalTemplatesOverlay({
      fetchOverlay: async () => {
        throw new Error('net::ERR_CONNECTION_REFUSED')
      }
    })
    const restoredCloud = await readCloudTemplatesOverlay({
      fetchOverlay: async () => {
        throw new Error('net::ERR_CONNECTION_REFUSED')
      }
    })
    expect(restoredLocal?.snapshotId).toBe('snap-offline-local')
    expect(restoredLocal?.byName.has('video_wan_offline_1')).toBe(true)
    expect(restoredCloud?.snapshotId).toBe('snap-offline-cloud')
    expect(restoredCloud?.byName.has('video_wan_offline_cloud_1')).toBe(true)
    expect(listedWorkflow('wf-offline-local-1')?.templateName).toBe('video_wan_offline_1')
    expect(listedWorkflow('wf-offline-cloud-1')?.templateName).toBe('video_wan_offline_cloud_1')
  })

  it('clears 30s overlay failure cooldown via resetCatalogOverlayCooldowns and force refresh when network returns (QA-OF1)', async () => {
    let online = false
    const overlayFetch = vi.mocked(net.fetch)
    overlayFetch.mockImplementation(async () => {
      if (!online) throw new Error('net::ERR_CONNECTION_REFUSED')
      return new Response(
        JSON.stringify({
          categories: [
            {
              title: 'Image',
              type: 'image',
              templates: [
                {
                  uid: 'wf-upscale-photo-1',
                  name: 'upscale_photo_esrgan',
                  title: 'Upscale Photo ESRGAN',
                  openSource: true,
                  workflowUrl: '/api/v1/catalog/media/upscale-1/v1'
                }
              ]
            }
          ]
        }),
        {
          status: 200,
          headers: { etag: '"up-1"', 'x-catalog-snapshot': 'snap-of1' }
        }
      )
    })

    expect(await readLocalTemplatesOverlay({ now: 10_000 })).toBeNull()
    expect(await readCloudTemplatesOverlay({ now: 10_000 })).toBeNull()
    const callsAfterOffline = overlayFetch.mock.calls.length
    expect(callsAfterOffline).toBe(2)

    online = true
    expect(await readLocalTemplatesOverlay({ now: 15_000 })).toBeNull()
    expect(await readCloudTemplatesOverlay({ now: 15_000 })).toBeNull()
    expect(overlayFetch.mock.calls.length).toBe(callsAfterOffline)

    resetCatalogOverlayCooldowns()
    const recoveredLocal = await readLocalTemplatesOverlay({ now: 16_000 })
    const recoveredCloud = await readCloudTemplatesOverlay({ now: 16_000 })
    expect(recoveredLocal?.byName.has('upscale_photo_esrgan')).toBe(true)
    expect(recoveredCloud?.byName.has('upscale_photo_esrgan')).toBe(true)
    expect(listedWorkflow('wf-upscale-photo-1')?.templateName).toBe('upscale_photo_esrgan')
  })

  it('reads version 3 saved catalog files offline after upgrading to SAVED_CATALOG_VERSION 4', async () => {
    expect(SAVED_CATALOG_VERSION).toBe(4)
    const v3Saved = JSON.stringify({
      version: 3,
      issuer: CLOUD_CONFIG.issuer,
      loadedAt: Date.now() - 60_000,
      items: [
        catalogItem({
          uid: 'wf-v3-legacy',
          data: {
            template_name: 'image_v3_legacy_offline',
            title: 'Legacy V3 Offline Workflow',
            description: 'Persisted before v4 upgrade.'
          }
        })
      ]
    })
    mockedReadSaved.mockResolvedValue({ kind: 'data', data: v3Saved })
    mockedFetchJSON.mockRejectedValue(new Error('net::ERR_INTERNET_DISCONNECTED'))

    const savedOffline = await savedCatalogWorkflows('en')
    expect(savedOffline?.map((card) => card.id)).toEqual(['wf-v3-legacy'])
    expect(savedOffline?.[0]?.title).toBe('Legacy V3 Offline Workflow')

    const catalogOffline = await listCatalogWorkflows('en')
    expect(catalogOffline.map((card) => card.id)).toEqual(['wf-v3-legacy'])
    expect(catalogOffline[0]?.title).toBe('Legacy V3 Offline Workflow')
  })

  it('honors overlay failure cooldown even when an expired cached overlay exists, while still allowing force refresh', async () => {
    const localBody = JSON.stringify({
      categories: [
        {
          title: 'Image',
          type: 'image',
          templates: [
            {
              uid: 'wf-cooldown-local',
              name: 'cooldown_local_tpl',
              title: 'Cooldown Local',
              openSource: true,
              workflowUrl: '/api/v1/catalog/media/cd-local/v1'
            }
          ]
        }
      ]
    })
    const cloudBody = JSON.stringify({
      categories: [
        {
          title: 'Video',
          type: 'video',
          templates: [
            {
              uid: 'wf-cooldown-cloud',
              name: 'cooldown_cloud_tpl',
              title: 'Cooldown Cloud',
              openSource: true,
              workflowUrl: '/api/v1/catalog/media/cd-cloud/v1'
            }
          ]
        }
      ]
    })

    const fetchLocal = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        etag: '"cd-loc-1"',
        snapshotId: 'snap-cd-1',
        body: localBody
      })
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_REFUSED'))
      .mockResolvedValueOnce({
        status: 200,
        etag: '"cd-loc-2"',
        snapshotId: 'snap-cd-2',
        body: localBody
      })

    const fetchCloud = vi
      .fn()
      .mockResolvedValueOnce({
        status: 200,
        etag: '"cd-cld-1"',
        snapshotId: 'snap-cd-1',
        body: cloudBody
      })
      .mockRejectedValueOnce(new Error('net::ERR_CONNECTION_REFUSED'))
      .mockResolvedValueOnce({
        status: 200,
        etag: '"cd-cld-2"',
        snapshotId: 'snap-cd-2',
        body: cloudBody
      })

    const warmLocal = await readLocalTemplatesOverlay({ fetchOverlay: fetchLocal, now: 1_000 })
    const warmCloud = await readCloudTemplatesOverlay({ fetchOverlay: fetchCloud, now: 1_000 })
    expect(warmLocal?.snapshotId).toBe('snap-cd-1')
    expect(warmCloud?.snapshotId).toBe('snap-cd-1')
    expect(fetchLocal).toHaveBeenCalledTimes(1)
    expect(fetchCloud).toHaveBeenCalledTimes(1)

    const expiredAt = 1_000 + 60 * 60_000 + 1_000
    const failedLocal = await readLocalTemplatesOverlay({
      fetchOverlay: fetchLocal,
      now: expiredAt
    })
    const failedCloud = await readCloudTemplatesOverlay({
      fetchOverlay: fetchCloud,
      now: expiredAt
    })
    expect(failedLocal?.snapshotId).toBe('snap-cd-1')
    expect(failedCloud?.snapshotId).toBe('snap-cd-1')
    expect(fetchLocal).toHaveBeenCalledTimes(2)
    expect(fetchCloud).toHaveBeenCalledTimes(2)

    const duringCooldownLocal = await readLocalTemplatesOverlay({
      fetchOverlay: fetchLocal,
      now: expiredAt + 5_000
    })
    const duringCooldownCloud = await readCloudTemplatesOverlay({
      fetchOverlay: fetchCloud,
      now: expiredAt + 5_000
    })
    expect(duringCooldownLocal?.snapshotId).toBe('snap-cd-1')
    expect(duringCooldownCloud?.snapshotId).toBe('snap-cd-1')
    expect(fetchLocal).toHaveBeenCalledTimes(2)
    expect(fetchCloud).toHaveBeenCalledTimes(2)

    const forcedLocal = await readLocalTemplatesOverlay({
      force: true,
      fetchOverlay: fetchLocal,
      now: expiredAt + 6_000
    })
    const forcedCloud = await readCloudTemplatesOverlay({
      force: true,
      fetchOverlay: fetchCloud,
      now: expiredAt + 6_000
    })
    expect(forcedLocal?.snapshotId).toBe('snap-cd-2')
    expect(forcedCloud?.snapshotId).toBe('snap-cd-2')
    expect(fetchLocal).toHaveBeenCalledTimes(3)
    expect(fetchCloud).toHaveBeenCalledTimes(3)
  })

  it('prevents a local-only replacement reusing a template name from inheriting Run on Cloud or hidden state from a different UID, and supports rollback', () => {
    const rev1Local = parseLocalTemplatesOverlay(
      {
        categories: [
          {
            title: 'Image',
            type: 'image',
            templates: [
              {
                uid: 'uid-old-cloud',
                name: 'shared_tpl_name',
                title: 'Old Cloud-Eligible Workflow',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/old1/v1'
              }
            ]
          }
        ]
      },
      { issuer: CLOUD_CONFIG.issuer, snapshotId: 'snap-rev-1', loadedAt: 1_000 }
    )
    const staleCloudOverlay = parseLocalTemplatesOverlay(
      {
        categories: [
          {
            title: 'Cloud',
            type: 'image',
            templates: [
              {
                uid: 'uid-old-cloud',
                name: 'shared_tpl_name',
                title: 'Old Cloud-Eligible Workflow',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/old1/v1'
              },
              {
                uid: 'uid-old-hidden',
                name: 'reused_hidden_name',
                title: 'Old Hidden Workflow',
                openSource: true,
                searchVisibility: 'hidden',
                workflowUrl: '/api/v1/catalog/media/hid1/v1'
              }
            ]
          }
        ]
      },
      { issuer: CLOUD_CONFIG.issuer, snapshotId: 'snap-rev-1', loadedAt: 1_000 }
    )
    const rev2LocalReplacement = parseLocalTemplatesOverlay(
      {
        categories: [
          {
            title: 'Image',
            type: 'image',
            templates: [
              {
                uid: 'uid-new-local-only',
                name: 'shared_tpl_name',
                title: 'Local-Only Replacement',
                openSource: true,
                workflowUrl: '/api/v1/catalog/media/new1/v1'
              },
              {
                uid: 'uid-new-visible',
                name: 'reused_hidden_name',
                title: 'New Active Replacement',
                openSource: true,
                searchVisibility: 'generic',
                workflowUrl: '/api/v1/catalog/media/vis1/v1'
              }
            ]
          }
        ]
      },
      { issuer: CLOUD_CONFIG.issuer, snapshotId: 'snap-rev-2', loadedAt: 2_000 }
    )

    const rev2BaseCard: CatalogWorkflow = {
      id: 'uid-new-local-only',
      templateName: 'shared_tpl_name',
      title: 'Local-Only Replacement',
      description: '',
      thumbnailUrl: null,
      canOpenLocal: true,
      canOpenCloud: false,
      minComfyUIVersion: null,
      hubUrl: 'https://comfy.org/hub/workflows/shared-tpl-name',
      tutorialUrl: null,
      longDescription: null,
      author: null,
      generationType: 'image',
      useCases: [],
      models: [],
      uses: null,
      license: 'open-source',
      publishedAt: null,
      media: []
    }

    const applied = applyLocalTemplatesOverlay(
      [rev2BaseCard],
      rev2LocalReplacement,
      staleCloudOverlay
    )
    expect(applied).toHaveLength(1)
    expect(applied[0]?.id).toBe('uid-new-local-only')
    expect(applied[0]?.canOpenLocal).toBe(true)
    expect(applied[0]?.canOpenCloud).toBe(false)

    const mergedOverlayOnly = mergeSearchableCatalogWorkflows(
      [],
      rev2LocalReplacement,
      staleCloudOverlay
    )
    const newLocalCard = mergedOverlayOnly.find((c) => c.id === 'uid-new-local-only')
    expect(newLocalCard).toBeDefined()
    expect(newLocalCard?.canOpenLocal).toBe(true)
    expect(newLocalCard?.canOpenCloud).toBe(false)
    expect(listedWorkflow('uid-new-local-only')?.card.canOpenCloud).toBe(false)

    const newVisibleCard = mergedOverlayOnly.find((c) => c.id === 'uid-new-visible')
    expect(newVisibleCard).toBeDefined()
    expect(mergedOverlayOnly.find((c) => c.id === 'uid-old-hidden')).toBeUndefined()
    expect(listedWorkflow('uid-old-hidden')).toBeUndefined()

    const staleOldCard: CatalogWorkflow = {
      ...rev2BaseCard,
      id: 'uid-old-cloud',
      canOpenCloud: true
    }
    const mergedWithStaleCard = mergeSearchableCatalogWorkflows(
      [staleOldCard],
      rev2LocalReplacement,
      staleCloudOverlay
    )
    const preservedNewLocal = mergedWithStaleCard.find((c) => c.id === 'uid-new-local-only')
    expect(preservedNewLocal).toBeDefined()
    expect(preservedNewLocal?.canOpenLocal).toBe(true)
    expect(preservedNewLocal?.canOpenCloud).toBe(false)

    const rolledBack = mergeSearchableCatalogWorkflows([], rev1Local, staleCloudOverlay)
    const restoredOld = rolledBack.find((c) => c.id === 'uid-old-cloud')
    expect(restoredOld?.canOpenLocal).toBe(true)
    expect(restoredOld?.canOpenCloud).toBe(true)
  })

  it('prunes vanished workflows from listedWorkflow on authoritative overlay refresh without dropping other-surface items', async () => {
    const rev1LocalBody = JSON.stringify({
      categories: [
        {
          title: 'Image',
          templates: [
            {
              uid: 'uid-withdrawn',
              name: 'tpl_withdrawn',
              title: 'Will Be Withdrawn',
              workflowUrl: '/api/v1/catalog/media/wf-withdrawn/v1'
            },
            {
              uid: 'uid-shared',
              name: 'tpl_shared',
              title: 'Shared Local And Cloud',
              workflowUrl: '/api/v1/catalog/media/wf-shared/v1'
            }
          ]
        }
      ]
    })
    const rev1CloudBody = JSON.stringify({
      categories: [
        {
          title: 'Image',
          templates: [
            {
              uid: 'uid-shared',
              name: 'tpl_shared',
              title: 'Shared Local And Cloud',
              workflowUrl: '/api/v1/catalog/media/wf-shared/v1'
            }
          ]
        }
      ]
    })

    await readLocalTemplatesOverlay({
      force: true,
      now: 10_000,
      fetchOverlay: async () => ({
        status: 200,
        body: rev1LocalBody,
        etag: '"local-1"',
        snapshotId: 'snap-1'
      })
    })
    await readCloudTemplatesOverlay({
      force: true,
      now: 10_000,
      fetchOverlay: async () => ({
        status: 200,
        body: rev1CloudBody,
        etag: '"cloud-1"',
        snapshotId: 'snap-1'
      })
    })

    expect(listedWorkflow('uid-withdrawn')).toBeDefined()
    expect(listedWorkflow('uid-shared')).toBeDefined()

    const rev2LocalBody = JSON.stringify({
      categories: [
        {
          title: 'Image',
          templates: [
            {
              uid: 'uid-survivor',
              name: 'tpl_survivor',
              title: 'Still Live',
              workflowUrl: '/api/v1/catalog/media/wf-survivor/v1'
            }
          ]
        }
      ]
    })
    await readLocalTemplatesOverlay({
      force: true,
      now: 80_000,
      fetchOverlay: async () => ({
        status: 200,
        body: rev2LocalBody,
        etag: '"local-2"',
        snapshotId: 'snap-2'
      })
    })

    expect(listedWorkflow('uid-withdrawn')).toBeUndefined()
    expect(listedWorkflow('uid-shared')).toBeDefined()
    expect(listedWorkflow('uid-survivor')).toBeDefined()

    await readLocalTemplatesOverlay({
      force: true,
      now: 150_000,
      fetchOverlay: async () => ({
        status: 503,
        body: '',
        etag: null,
        snapshotId: null
      })
    })
    expect(listedWorkflow('uid-survivor')).toBeDefined()
  })
})
