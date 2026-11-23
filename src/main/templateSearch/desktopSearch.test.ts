import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  sitePackages: '/sp' as string | null,
  modelOnDisk: vi.fn(
    async (_ctx: unknown, _base: string, _directory: string, _filename: string): Promise<boolean> =>
      false
  )
}))

vi.mock('electron', () => ({ app: { getPath: () => '/tmp/userdata' }, net: {} }))
vi.mock('../installations', () => ({ list: mocks.list }))
vi.mock('../lib/modelDownloadPaths', () => ({
  resolveDownloadContext: () => ({
    modelRoots: [],
    extraPaths: [],
    downloadBaseDir: '/build-models'
  }),
  modelOnDisk: mocks.modelOnDisk
}))
vi.mock('./buildRuntime', () => ({
  buildRuntime: (build: { id: string }) => ({
    python: '/py',
    sitePackages: mocks.sitePackages && `${mocks.sitePackages}/${build.id}`
  })
}))

import { createDesktopSearch } from './desktopSearch'
import type { BuildTemplates, ModelOnDisk } from './buildTemplates'
import type { SidecarAnswer, SidecarRequest } from './service'

const LOCAL = { id: 'local-1', sourceId: 'standalone' }
const CLOUD = { id: 'cloud-1', sourceId: 'cloud' }

const MODEL = { tags: ['model_type:checkpoints'], loader_path: 'poster.safetensors' }

const REPLY = {
  protocol: 2,
  results: [
    {
      kind: 'template',
      id: 'poster_template',
      fit: 0.8,
      tags: [],
      why: ['best_match']
    },
    {
      kind: 'template',
      id: 'mural_template',
      fit: 0.8,
      tags: ['needs_download'],
      why: [],
      download_bytes: 18_000_000_000
    }
  ],
  total: 2,
  answer: 'templates',
  install_state: 'known',
  models_skipped: 0,
  data: { version: '2.3.0' }
}

const OFF: SidecarAnswer = { kind: 'unavailable', availability: { kind: 'off' } }

const ANSWERED: SidecarAnswer = {
  kind: 'answer',
  body: REPLY,
  coldStart: false,
  roundTripMs: 12,
  partnerSwitch: false
}

function setup(
  answer: SidecarAnswer = ANSWERED,
  on = true,
  { partnersOn = true, offersSwitch = false } = {}
) {
  let clock = 0
  const sent: Record<string, unknown>[] = []
  const searchProcess = vi.fn(async (request: SidecarRequest): Promise<SidecarAnswer> => {
    sent.push(request({ port: 4100, token: 't', partner: offersSwitch }) as Record<string, unknown>)
    return answer.kind === 'answer' ? { ...answer, partnerSwitch: offersSwitch } : answer
  })
  const readTemplates = vi.fn(
    async (_sitePackages: string, _modelOnDisk: ModelOnDisk): Promise<BuildTemplates> => ({
      templatesDir: '/sp/local-1/comfyui_workflow_templates/templates',
      models: [MODEL],
      labels: new Map([
        [
          'poster_template',
          { title: 'Bake sale poster', thumbnailUrl: 'https://t/p.webp', category: 'Image' }
        ]
      ])
    })
  )
  const search = createDesktopSearch({
    process: { search: searchProcess },
    isLocalInstallation: (b) => b.sourceId === 'standalone',
    terminalEnvOf: () => null,
    searchOn: () => on,
    partnersOn: () => partnersOn,
    readTemplates,
    now: () => clock
  })
  return { search, searchProcess, sent, readTemplates, tick: (ms: number) => (clock += ms) }
}

beforeEach(() => {
  vi.clearAllMocks()
  mocks.list.mockResolvedValue([LOCAL, CLOUD])
  mocks.sitePackages = '/sp'
})

describe('createDesktopSearch', () => {
  it("sends the build's templates folder and model files, and labels results from its own index", async () => {
    const { search, sent, readTemplates } = setup()
    const response = await search.search('a poster', 'local-1')

    expect(readTemplates.mock.calls[0]![0]).toBe('/sp/local-1')
    expect(sent[0]).toEqual({
      query: 'a poster',
      limit: expect.any(Number),
      templates: { dir: '/sp/local-1/comfyui_workflow_templates/templates' },
      models: [MODEL]
    })
    expect(response).toMatchObject({
      kind: 'result',
      result: {
        answer: 'templates',
        dataVersion: '2.3.0',
        results: [
          {
            templateId: 'poster_template',
            title: 'Bake sale poster',
            thumbnailUrl: 'https://t/p.webp',
            category: 'Image',
            best: true
          },
          { templateId: 'mural_template', needsDownload: true, downloadBytes: 18_000_000_000 }
        ]
      }
    })
  })

  it('passes on how long the search took to answer and whether it waited for a start', async () => {
    const { search } = setup({ ...ANSWERED, coldStart: true, roundTripMs: 42 })
    expect(await search.search('a poster', 'local-1')).toMatchObject({
      kind: 'result',
      result: { dataVersion: '2.3.0' },
      metrics: { processMs: 42, coldStart: true }
    })
  })

  it("looks for a template's models in the build's own model folder", async () => {
    const { search, readTemplates } = setup()
    await search.search('a poster', 'local-1')
    const onDisk = readTemplates.mock.calls[0]![1]

    expect(await onDisk('vae', 'v.safetensors')).toBe(false)
    mocks.modelOnDisk.mockResolvedValueOnce(true)
    expect(await onDisk('vae', 'v.safetensors')).toBe(true)
    expect(mocks.modelOnDisk).toHaveBeenCalledWith(
      expect.anything(),
      '/build-models',
      'vae',
      'v.safetensors'
    )
  })

  it('asks a search that can leave partner templates out to do so while the setting is off', async () => {
    const { search, sent } = setup(undefined, true, { partnersOn: false, offersSwitch: true })
    const response = await search.search('a poster', 'local-1')

    expect(sent[0]).toMatchObject({ exclude: ['partner'] })
    expect(response).toMatchObject({
      kind: 'result',
      result: { partnerSwitch: true, partnersShown: false }
    })
  })

  it('never asks a search that cannot leave partner templates out to do so', async () => {
    const { search, sent } = setup(undefined, true, { partnersOn: false, offersSwitch: false })
    const response = await search.search('a poster', 'local-1')

    expect(sent[0]).not.toHaveProperty('exclude')
    expect(response).toMatchObject({
      kind: 'result',
      result: { partnerSwitch: false, partnersShown: false }
    })
  })

  it('asks for partner templates as usual while the setting is on, and still offers the switch', async () => {
    const { search, sent } = setup(undefined, true, { offersSwitch: true })
    const response = await search.search('a poster', 'local-1')

    expect(sent[0]).not.toHaveProperty('exclude')
    expect(response).toMatchObject({
      kind: 'result',
      result: { partnerSwitch: true, partnersShown: true }
    })
  })

  it.each([
    ['no build', null],
    ['a build that is not local', 'cloud-1'],
    ['a build Desktop does not know', 'missing-1']
  ])('leaves the install state to the search for %s', async (_name, installationId) => {
    const { search, sent, readTemplates } = setup()
    await search.search('a poster', installationId)
    expect(readTemplates).not.toHaveBeenCalled()
    expect(sent[0]).not.toHaveProperty('models')
    expect(sent[0]).not.toHaveProperty('templates')
  })

  it('reads nothing about the build while search is off, and lets search stop itself', async () => {
    const { search, searchProcess, sent, readTemplates } = setup(OFF, false)
    expect(await search.search('a poster', 'local-1')).toEqual(OFF)
    expect(readTemplates).not.toHaveBeenCalled()
    expect(mocks.list).not.toHaveBeenCalled()
    expect(searchProcess).toHaveBeenCalledTimes(1)
    expect(sent[0]).not.toHaveProperty('models')
  })

  it("leaves the install state to the search for a build whose templates can't be read", async () => {
    const { search, sent, readTemplates } = setup()
    readTemplates.mockRejectedValueOnce(new Error('bad index'))
    expect((await search.search('a poster', 'local-1')).kind).toBe('result')
    expect(sent[0]).not.toHaveProperty('models')
  })

  it('leaves the install state to the search for a build whose runtime cannot be found', async () => {
    mocks.sitePackages = null
    const { search, sent, readTemplates } = setup()
    await search.search('a poster', 'local-1')
    expect(readTemplates).not.toHaveBeenCalled()
    expect(sent[0]).not.toHaveProperty('models')
  })

  it('reads a build once a minute at most, and again after it changes', async () => {
    const { search, readTemplates, tick } = setup()
    await search.search('a poster', 'local-1')
    await search.search('a banner', 'local-1')
    expect(readTemplates).toHaveBeenCalledTimes(1)

    search.forget('local-1')
    await search.search('a poster', 'local-1')
    expect(readTemplates).toHaveBeenCalledTimes(2)

    tick(60_001)
    await search.search('a poster', 'local-1')
    expect(readTemplates).toHaveBeenCalledTimes(3)
  })

  it('passes on why search cannot answer', async () => {
    const { search } = setup({ kind: 'unavailable', availability: { kind: 'waiting_for_build' } })
    expect(await search.search('a poster', 'local-1')).toEqual({
      kind: 'unavailable',
      availability: { kind: 'waiting_for_build' }
    })
  })

  it('reports an answer it cannot read as failed', async () => {
    const { search } = setup({ ...ANSWERED, body: { nothing: true } })
    expect(await search.search('a poster', 'local-1')).toEqual({ kind: 'failed' })
  })
})
