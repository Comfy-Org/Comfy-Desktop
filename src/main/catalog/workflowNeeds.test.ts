import { EventEmitter } from 'node:events'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  request: vi.fn(),
  huggingFace: { partition: 'persist:huggingface' },
  listed: vi.fn(),
  builds: vi.fn(),
  missing: vi.fn(),
  folder: vi.fn(),
  missingInputs: vi.fn()
}))

vi.mock('electron', () => ({
  app: { getPath: () => '/nonexistent' },
  ipcMain: { handle: vi.fn() },
  net: { fetch: mocks.fetch, request: mocks.request },
  session: {
    fromPartition: (partition: string) =>
      partition === 'persist:huggingface' ? mocks.huggingFace : { partition }
  }
}))
vi.mock('../settings', () => ({ get: () => undefined, defaults: { modelsDirs: [] } }))
vi.mock('../lib/pythonEnv', () => ({ getActiveVenvDir: () => null }))
vi.mock('../sources/standalone/envPaths', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  findSitePackages: () => null
}))
vi.mock('../sources/standalone/curatedTemplates', () => ({
  RAW_TEMPLATES_BASE: ''
}))
vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn() }))
vi.mock('./workflows', () => ({ listedWorkflow: mocks.listed }))
vi.mock('../apps/localBuild', () => ({ usableLocalBuilds: mocks.builds }))
vi.mock('../lib/modelDownloadPaths', () => ({
  missingModelFiles: mocks.missing,
  modelsFolderOf: mocks.folder
}))
vi.mock('../sources/standalone/templateInputAssets', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  missingInputFiles: mocks.missingInputs
}))

import { TEMPLATE_INPUT_BASE } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import { _forgetEditorGraphsForTest } from './editorGraph'
import {
  _forgetModelSizesForTest,
  catalogWorkflowNeeds,
  forgetGatedLookups,
  gatedModels
} from './workflowNeeds'

const GRAPH_URL = 'https://cloud.comfy.org/api/v1/catalog/media/graph/version'
const VAE = 'https://huggingface.co/Comfy-Org/repo/resolve/main/vae/ltx_vae.safetensors'
const UNET = 'https://huggingface.co/Comfy-Org/repo/resolve/main/unet/ltx_fp8.safetensors'
const RENAMED = 'https://huggingface.co/Comfy-Org/renamed/resolve/main/unet/ltx_fp8.safetensors'
const CDN = 'https://cdn.example.test/ltx_fp8.safetensors'
const GATED = { status: 403, headers: { 'X-Error-Code': ['GatedRepo'] } }
const SOFA = `${TEMPLATE_INPUT_BASE}/leather_sofa.png`
const FUR = `${TEMPLATE_INPUT_BASE}/texture_fur.png`

interface Answer {
  status: number
  headers?: Record<string, string[]>
  to?: string
}

let answers: Record<string, Answer> = {}

function answerSizeRequests(): void {
  mocks.request.mockImplementation(({ url }: { url: string }) => {
    let followed = false
    const answer = (at: string): void => {
      const { status, headers = {}, to } = answers[at] ?? { status: 404 }
      if (to === undefined) {
        request.emit('response', { statusCode: status, headers })
        return
      }
      followed = false
      request.emit('redirect', status, 'HEAD', to, headers)
      if (followed) queueMicrotask(() => answer(to))
      else if (!request.abort.mock.calls.length) request.emit('error', new Error('cancelled'))
    }
    const request = Object.assign(new EventEmitter(), {
      end: () => queueMicrotask(() => answer(url)),
      abort: vi.fn(),
      followRedirect: () => {
        followed = true
      }
    })
    return request
  })
}

const GRAPH = {
  nodes: [
    {
      id: 1,
      type: 'VAELoader',
      widgets_values: ['ltx_vae.safetensors'],
      properties: { models: [{ name: 'ltx_vae.safetensors', url: VAE, directory: 'vae' }] }
    },
    {
      id: 2,
      type: 'UNETLoader',
      widgets_values: ['ltx_fp8.safetensors', 'default'],
      properties: {
        models: [{ name: 'ltx_fp8.safetensors', url: UNET, directory: 'diffusion_models' }]
      }
    }
  ],
  links: []
}

beforeEach(() => {
  vi.resetAllMocks()
  _forgetEditorGraphsForTest()
  _forgetModelSizesForTest()
  mocks.listed.mockImplementation((id: string) =>
    id === 'ltx' ? { card: { id: 'ltx' }, editorGraphUrl: GRAPH_URL } : undefined
  )
  mocks.fetch.mockImplementation(async () => Response.json(GRAPH))
  answers = {
    [UNET]: { status: 302, to: CDN, headers: { 'X-Linked-Size': ['33700000000'] } },
    [VAE]: { status: 302, to: CDN }
  }
  answerSizeRequests()
  mocks.builds.mockResolvedValue([{ id: 'lab' }, { id: 'sandbox' }])
  mocks.missing.mockImplementation(async (build: string, models: { filename: string }[]) =>
    build === 'sandbox' ? models : []
  )
  mocks.missingInputs.mockImplementation(async (build: string, files: { filename: string }[]) =>
    build === 'sandbox' ? files : []
  )
  mocks.folder.mockImplementation(async (build: string) =>
    build === 'sandbox' ? { path: '/shared/models', shared: true } : null
  )
})

describe('what a catalog workflow needs', () => {
  it('lists the graph’s models with the sizes Hugging Face reports, and what each build is missing', async () => {
    expect(await catalogWorkflowNeeds('ltx')).toEqual({
      graph: GRAPH,
      models: [
        { filename: 'ltx_vae.safetensors', directory: 'vae', sizeBytes: null },
        { filename: 'ltx_fp8.safetensors', directory: 'diffusion_models', sizeBytes: 33700000000 }
      ],
      inputs: [],
      inputs3d: 0,
      missingByBuild: {
        lab: [],
        sandbox: ['vae/ltx_vae.safetensors', 'diffusion_models/ltx_fp8.safetensors']
      },
      missingInputsByBuild: { lab: [], sandbox: [] },
      modelsFolderByBuild: { sandbox: { path: '/shared/models', shared: true } }
    })
  })

  it('lists the files the Load nodes read from the input folder, with their sizes, a link to show them and what each build is missing', async () => {
    const material = {
      nodes: [
        { id: 1, type: 'LoadImage', mode: 0, widgets_values: ['leather_sofa.png', 'image'] },
        { id: 2, type: 'LoadImage', mode: 4, widgets_values: ['bypassed.png', 'image'] },
        { id: 3, type: 'LoadImage', mode: 2, widgets_values: ['muted.png', 'image'] },
        { id: 4, type: 'Material', mode: 0 }
      ],
      links: [],
      definitions: {
        subgraphs: [
          {
            name: 'Material',
            nodes: [{ id: 5, type: 'LoadImage', widgets_values: ['texture_fur.png', 'image'] }]
          }
        ]
      }
    }
    mocks.fetch.mockImplementation(async () => Response.json(material))
    answers = {
      [SOFA]: { status: 200, headers: { 'content-length': ['812345'] } },
      [FUR]: { status: 404 }
    }
    mocks.missingInputs.mockImplementation(async (build: string, files: { filename: string }[]) =>
      build === 'sandbox' ? files.filter(({ filename }) => filename === 'texture_fur.png') : []
    )

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.inputs).toEqual([
      { filename: 'leather_sofa.png', mediaType: 'image', sizeBytes: 812345, previewUrl: SOFA },
      { filename: 'texture_fur.png', mediaType: 'image', sizeBytes: null, previewUrl: FUR }
    ])
    expect(needs?.missingInputsByBuild).toEqual({ lab: [], sandbox: ['texture_fur.png'] })
    expect(
      mocks.missingInputs.mock.calls[0]?.[1].map(({ filename }: { filename: string }) => filename),
      'a bypassed or muted Load node never runs, so its file is not needed'
    ).toEqual(['leather_sofa.png', 'texture_fur.png'])
  })

  it('counts the 3D models the active Load 3D nodes read, each file once', async () => {
    mocks.fetch.mockImplementation(async () =>
      Response.json({
        nodes: [
          {
            id: 1,
            type: 'Load3D',
            mode: 0,
            widgets_values: ['toy.glb', 'upload3dmodel', '', 1024]
          },
          { id: 2, type: 'Load3DAdvanced', mode: 0, widgets_values: ['sir_frog.obj', '', 1024] },
          {
            id: 3,
            type: 'Load3D',
            mode: 0,
            widgets_values: ['toy.glb', 'upload3dmodel', '', 1024]
          },
          { id: 4, type: 'Load3D', mode: 4, widgets_values: ['bypassed.glb', 'upload3dmodel'] }
        ],
        links: []
      })
    )

    expect((await catalogWorkflowNeeds('ltx'))?.inputs3d).toBe(2)
  })

  it('leaves out a build whose input folder could not be read, so it is not counted as having every file', async () => {
    const material = {
      nodes: [{ id: 1, type: 'LoadImage', mode: 0, widgets_values: ['leather_sofa.png', 'image'] }],
      links: []
    }
    mocks.fetch.mockImplementation(async () => Response.json(material))
    answers = { [SOFA]: { status: 200, headers: { 'content-length': ['812345'] } } }
    mocks.missingInputs.mockImplementation(async (build: string) => (build === 'lab' ? null : []))

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.missingInputsByBuild).toEqual({ sandbox: [] })
  })

  it('needs only the models the loaders select, as ComfyUI reads them', async () => {
    const turbo = 'https://huggingface.co/Comfy-Org/z_image/resolve/main/z_image_bf16.safetensors'
    const enhancer = {
      nodes: [{ id: 9, type: 'Img2Img', mode: 0 }],
      links: [],
      models: [{ name: 'ae.safetensors', url: VAE, directory: 'vae' }],
      definitions: {
        subgraphs: [
          {
            name: 'Img2Img',
            nodes: [
              {
                id: 127,
                type: 'UNETLoader',
                widgets_values: ['z_image_turbo_bf16.safetensors', 'default'],
                properties: {
                  models: [
                    { name: 'z_image_bf16.safetensors', url: turbo, directory: 'diffusion_models' }
                  ]
                }
              },
              {
                id: 128,
                type: 'UNETLoader',
                mode: 4,
                widgets_values: ['ltx_fp8.safetensors', 'default'],
                properties: {
                  models: [
                    { name: 'ltx_fp8.safetensors', url: UNET, directory: 'diffusion_models' }
                  ]
                }
              },
              { id: 130, type: 'VAELoader', widgets_values: ['ae.safetensors'] }
            ]
          }
        ]
      }
    }
    mocks.fetch.mockImplementation(async () => Response.json(enhancer))

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.models.map(({ filename }) => filename)).toEqual(['ae.safetensors'])
    expect(needs?.missingByBuild.sandbox).toEqual(['vae/ae.safetensors'])
  })

  it('asks for the graph and each size once while the answers are known', async () => {
    await catalogWorkflowNeeds('ltx')
    await catalogWorkflowNeeds('ltx')

    const unetLookups = mocks.request.mock.calls.filter(([{ url }]) => url === UNET)
    expect(mocks.fetch).toHaveBeenCalledOnce()
    expect(unetLookups).toHaveLength(1)
  })

  it('does not ask again for a size it could not get until a few minutes have passed', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      answers[UNET] = { status: 401 }
      const lookups = (): number =>
        mocks.request.mock.calls.filter(([{ url }]) => url === UNET).length

      expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.sizeBytes).toBeNull()
      await catalogWorkflowNeeds('ltx')
      expect(lookups(), 'a gated repository is not asked on every page open').toBe(1)

      await vi.advanceTimersByTimeAsync(5 * 60_000)
      await catalogWorkflowNeeds('ltx')
      expect(lookups()).toBe(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it('reads the size without following Hugging Face to the file host', async () => {
    await catalogWorkflowNeeds('ltx')

    expect(mocks.request).toHaveBeenCalledWith(
      expect.objectContaining({ url: UNET, method: 'HEAD', redirect: 'manual' })
    )
    expect(mocks.request.mock.calls.map(([{ url }]) => url)).not.toContain(CDN)
  })

  it('follows a renamed Hugging Face repository to the size', async () => {
    answers = {
      [UNET]: { status: 307, to: RENAMED },
      [RENAMED]: { status: 302, to: CDN, headers: { 'x-linked-size': ['33700000000'] } },
      [VAE]: { status: 200, headers: { 'content-length': ['1200'] } }
    }

    expect((await catalogWorkflowNeeds('ltx'))?.models.map(({ sizeBytes }) => sizeBytes)).toEqual([
      1200, 33700000000
    ])
  })

  it('marks a model whose Hugging Face repository is gated, with the repository page to get access', async () => {
    answers[UNET] = GATED

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.models).toEqual([
      { filename: 'ltx_vae.safetensors', directory: 'vae', sizeBytes: null },
      {
        filename: 'ltx_fp8.safetensors',
        directory: 'diffusion_models',
        sizeBytes: null,
        gatedRepoUrl: 'https://huggingface.co/Comfy-Org/repo'
      }
    ])
  })

  it('gets a gated model’s size from Hugging Face’s public file list, without signing in', async () => {
    const listing = 'https://huggingface.co/api/models/Comfy-Org/repo/tree/main/unet'
    answers[UNET] = GATED
    mocks.fetch.mockImplementation(async (url: string) =>
      url === listing
        ? Response.json([
            { type: 'file', path: 'unet/other.safetensors', size: 5 },
            { type: 'file', path: 'unet/ltx_fp8.safetensors', size: 33700000000 }
          ])
        : Response.json(GRAPH)
    )

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]).toEqual({
      filename: 'ltx_fp8.safetensors',
      directory: 'diffusion_models',
      sizeBytes: 33700000000,
      gatedRepoUrl: 'https://huggingface.co/Comfy-Org/repo'
    })
    expect(mocks.fetch).toHaveBeenCalledWith(
      listing,
      expect.objectContaining({ credentials: 'omit' })
    )
  })

  it('reads further pages of a long file list to find a gated model’s size', async () => {
    const listing = 'https://huggingface.co/api/models/Comfy-Org/repo/tree/main/unet'
    const second = `${listing}?cursor=abc`
    answers[UNET] = GATED
    mocks.fetch.mockImplementation(async (url: string) => {
      if (url === listing) {
        return Response.json([{ type: 'file', path: 'unet/first.safetensors', size: 5 }], {
          headers: { Link: `<${second}>; rel="next"` }
        })
      }
      if (url === second) {
        return Response.json([
          { type: 'file', path: 'unet/ltx_fp8.safetensors', size: 33700000000 }
        ])
      }
      return Response.json(GRAPH)
    })

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.sizeBytes).toBe(33700000000)
  })

  it('never follows a file list page off huggingface.co', async () => {
    const listing = 'https://huggingface.co/api/models/Comfy-Org/repo/tree/main/unet'
    const elsewhere = 'https://example.test/page-2'
    answers[UNET] = GATED
    mocks.fetch.mockImplementation(async (url: string) =>
      url === listing
        ? Response.json([], { headers: { Link: `<${elsewhere}>; rel="next"` } })
        : Response.json(GRAPH)
    )

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.sizeBytes).toBeNull()
    expect(mocks.fetch).not.toHaveBeenCalledWith(elsewhere, expect.anything())
  })

  it('leaves a gated model’s size empty when the file list does not answer', async () => {
    answers[UNET] = GATED
    mocks.fetch.mockImplementation(async (url: string) =>
      url.includes('/api/models/') ? new Response(null, { status: 401 }) : Response.json(GRAPH)
    )

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.sizeBytes).toBeNull()
  })

  it('asks again about a gated model after a few minutes, even when its size is known', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    try {
      answers[UNET] = GATED
      mocks.fetch.mockImplementation(async (url: string) =>
        url.includes('/api/models/')
          ? Response.json([{ type: 'file', path: 'unet/ltx_fp8.safetensors', size: 33700000000 }])
          : Response.json(GRAPH)
      )
      await catalogWorkflowNeeds('ltx')

      answers[UNET] = { status: 302, to: CDN, headers: { 'x-linked-size': ['33700000000'] } }
      await vi.advanceTimersByTimeAsync(5 * 60_000)

      expect((await catalogWorkflowNeeds('ltx'))?.models[1]).not.toHaveProperty('gatedRepoUrl')
    } finally {
      vi.useRealTimers()
    }
  })

  it.each([401, 451])('reads HTTP %i with the gated error code as gated too', async (status) => {
    answers[UNET] = { status, headers: { 'x-error-code': ['GatedRepo'] } }

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.gatedRepoUrl).toBe(
      'https://huggingface.co/Comfy-Org/repo'
    )
  })

  it('does not call a refusal gated without Hugging Face’s gated error code', async () => {
    answers[UNET] = { status: 401, headers: { 'x-error-code': ['RepoNotFound'] } }

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]).not.toHaveProperty('gatedRepoUrl')
  })

  it('does not call a file gated when it is not on huggingface.co', async () => {
    const lookalike = 'https://civitai.com/api/download/models/x.safetensors'
    mocks.fetch.mockImplementation(async () =>
      Response.json({
        nodes: [
          {
            id: 1,
            type: 'VAELoader',
            widgets_values: ['x.safetensors'],
            properties: { models: [{ name: 'x.safetensors', url: lookalike, directory: 'vae' }] }
          }
        ],
        links: []
      })
    )
    answers = { [lookalike]: GATED }

    expect((await catalogWorkflowNeeds('ltx'))?.models[0]).not.toHaveProperty('gatedRepoUrl')
  })

  it('asks Hugging Face with the shared Hugging Face sign-in, and other hosts with no cookies', async () => {
    const material = {
      nodes: [
        { id: 1, type: 'LoadImage', mode: 0, widgets_values: ['leather_sofa.png', 'image'] },
        ...GRAPH.nodes
      ],
      links: []
    }
    mocks.fetch.mockImplementation(async () => Response.json(material))

    await catalogWorkflowNeeds('ltx')

    const optionsFor = (wanted: string) =>
      mocks.request.mock.calls.find(([{ url }]) => url === wanted)?.[0]
    expect(optionsFor(UNET)).toEqual(
      expect.objectContaining({ session: mocks.huggingFace, useSessionCookies: true })
    )
    expect(optionsFor(UNET)).not.toHaveProperty('credentials')
    expect(optionsFor(SOFA)).toEqual(expect.objectContaining({ credentials: 'omit' }))
    expect(optionsFor(SOFA)).not.toHaveProperty('session')
  })

  it('asks again about a gated model once its access window closes, and drops the mark when access is granted', async () => {
    answers[UNET] = GATED
    expect((await catalogWorkflowNeeds('ltx'))?.models[1]?.gatedRepoUrl).toBeDefined()

    answers[UNET] = { status: 302, to: CDN, headers: { 'x-linked-size': ['33700000000'] } }
    expect(
      (await catalogWorkflowNeeds('ltx'))?.models[1]?.gatedRepoUrl,
      'the gated answer is kept until something can have changed it'
    ).toBeDefined()

    forgetGatedLookups()

    expect((await catalogWorkflowNeeds('ltx'))?.models[1]).toEqual({
      filename: 'ltx_fp8.safetensors',
      directory: 'diffusion_models',
      sizeBytes: 33700000000
    })
  })

  it('keeps the sizes it knows when it forgets the gated answers', async () => {
    answers[UNET] = GATED
    await catalogWorkflowNeeds('ltx')
    const lookups = (url: string): number =>
      mocks.request.mock.calls.filter(([options]) => options.url === url).length

    forgetGatedLookups()
    await catalogWorkflowNeeds('ltx')

    expect(lookups(UNET)).toBe(2)
    expect(lookups(VAE)).toBe(1)
  })

  it('asks again about a model still being checked when its access window closes, and keeps no late gated answer', async () => {
    answers[UNET] = GATED
    const answerAtOnce = mocks.request.getMockImplementation()!
    let answerHeldCheck: () => void = () => {}
    let holding = true
    mocks.request.mockImplementation((options: { url: string }) => {
      const request = answerAtOnce(options)
      if (options.url === UNET && holding) {
        holding = false
        const answer = request.end
        request.end = () => {
          answerHeldCheck = answer
        }
      }
      return request
    })

    const checking = catalogWorkflowNeeds('ltx')
    await vi.waitFor(() =>
      expect(mocks.request).toHaveBeenCalledWith(expect.objectContaining({ url: UNET }))
    )
    forgetGatedLookups()
    answerHeldCheck()
    expect(
      (await checking)?.models[1]?.gatedRepoUrl,
      'the check that started before access was granted'
    ).toBeDefined()

    answers[UNET] = { status: 302, to: CDN, headers: { 'x-linked-size': ['33700000000'] } }
    expect((await catalogWorkflowNeeds('ltx'))?.models[1]).toEqual({
      filename: 'ltx_fp8.safetensors',
      directory: 'diffusion_models',
      sizeBytes: 33700000000
    })
  })

  it('checks the gate afresh for each model it is asked about, and answers the ones still gated', async () => {
    answers[UNET] = GATED
    await catalogWorkflowNeeds('ltx')
    const vae = { filename: 'ltx_vae.safetensors', directory: 'vae', url: VAE }
    const unet = { filename: 'ltx_fp8.safetensors', directory: 'diffusion_models', url: UNET }

    expect(await gatedModels([vae, unet])).toEqual([unet])

    answers[UNET] = { status: 302, to: CDN, headers: { 'x-linked-size': ['33700000000'] } }
    expect(await gatedModels([vae, unet]), 'the access was granted somewhere else').toEqual([])
  })

  it('checks the gate afresh for a model it last saw as open, and answers it once it is gated', async () => {
    await catalogWorkflowNeeds('ltx')
    const vae = { filename: 'ltx_vae.safetensors', directory: 'vae', url: VAE }
    expect(await gatedModels([vae])).toEqual([])

    answers[VAE] = GATED
    expect(await gatedModels([vae]), 'the access was taken away').toEqual([vae])
  })

  it('answers nothing for a workflow Explore is not showing', async () => {
    expect(await catalogWorkflowNeeds('https://example.com')).toBeNull()
    expect(mocks.fetch).not.toHaveBeenCalled()
    expect(mocks.request).not.toHaveBeenCalled()
  })

  it('fails, rather than needing nothing, when the graph cannot be downloaded', async () => {
    mocks.fetch.mockRejectedValue(new Error('offline'))

    await expect(catalogWorkflowNeeds('ltx')).rejects.toThrow('offline')
  })

  it('needs nothing for a workflow that has no graph to open locally', async () => {
    mocks.listed.mockReturnValue({ card: { id: 'partner' }, editorGraphUrl: null })

    expect(await catalogWorkflowNeeds('partner')).toEqual({
      graph: null,
      models: [],
      inputs: [],
      inputs3d: 0,
      missingByBuild: {},
      missingInputsByBuild: {}
    })
    expect(mocks.fetch).not.toHaveBeenCalled()
  })

  it('keeps every model the graph needs, and past the first 24 asks only Hugging Face', async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      name: `model-${index}.safetensors`,
      url:
        index < 28
          ? `https://civitai.com/models/model-${index}.safetensors`
          : `https://huggingface.co/Comfy-Org/repo-${index}/resolve/main/model-${index}.safetensors`,
      directory: 'checkpoints'
    }))
    const big = {
      nodes: [
        {
          id: 1,
          type: 'Loader',
          widgets_values: many.map(({ name }) => name),
          properties: { models: many }
        }
      ],
      links: []
    }
    mocks.fetch.mockImplementation(async () => Response.json(big))
    answers = {}

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.models).toHaveLength(30)
    expect(needs?.missingByBuild.sandbox).toHaveLength(30)
    expect(mocks.request).toHaveBeenCalledTimes(26)
    const askedUrls = mocks.request.mock.calls.map(([{ url }]) => url)
    expect(askedUrls, 'other hosts past the first 24 are not asked').not.toContain(many[24]!.url)
  })

  it('marks a gated Hugging Face model past the first 24 so Get access is offered for it', async () => {
    const many = Array.from({ length: 30 }, (_, index) => ({
      name: `model-${index}.safetensors`,
      url: `https://huggingface.co/Comfy-Org/repo-${index}/resolve/main/model-${index}.safetensors`,
      directory: 'checkpoints'
    }))
    const big = {
      nodes: [
        {
          id: 1,
          type: 'Loader',
          widgets_values: many.map(({ name }) => name),
          properties: { models: many }
        }
      ],
      links: []
    }
    mocks.fetch.mockImplementation(async () => Response.json(big))
    answers = { [many[27]!.url]: GATED }

    const needs = await catalogWorkflowNeeds('ltx')

    expect(needs?.models[27]).toMatchObject({
      filename: 'model-27.safetensors',
      gatedRepoUrl: 'https://huggingface.co/Comfy-Org/repo-27'
    })
    expect(needs?.models.filter((model) => model.gatedRepoUrl)).toHaveLength(1)
    expect(
      (await gatedModels(many)).map(({ name }) => name),
      'launch refuses the same model the page offers Get access for'
    ).toEqual(['model-27.safetensors'])
  })
})
