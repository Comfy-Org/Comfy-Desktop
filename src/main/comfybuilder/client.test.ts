import { createHash } from 'node:crypto'
import { deployModelDraft } from '../devplatform/deployModels'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { ComfyBuilderApiError, ComfyBuilderClient } from './client'
import type { TokenProvider } from './types'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'

const auth = (token: string | null, onUnauthorized = vi.fn()): TokenProvider => ({
  getAccessToken: async () => token,
  onUnauthorized
})

function lookupToken(sub = 'user', workspaceId = 'workspace', iat = 1) {
  const payload = JSON.stringify({ sub, workspace_id: workspaceId, iat })
  return `header.${Buffer.from(payload).toString('base64url')}.signature`
}

function mockFetch(status: number, body: unknown): typeof fetch {
  return vi.fn(
    async () =>
      new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' }
      })
  ) as unknown as typeof fetch
}

function snapshotExport(installationName = 'Local One'): SnapshotUploadEnvelope {
  return {
    type: 'comfyui-desktop-2-snapshot',
    version: 3,
    exportedAt: '2026-08-21T00:00:00.000Z',
    installationName,
    snapshots: [
      {
        version: 2,
        createdAt: '2026-08-21T00:00:00.000Z',
        trigger: 'manual',
        label: null,
        comfyui: {
          ref: 'v0.28.2',
          commit: null,
          releaseTag: 'v0.28.2',
          variant: 'nvidia'
        },
        customNodes: [],
        pipPackages: {},
        pythonVersion: '3.13.1'
      }
    ],
    models: [{ folder: 'loras', name: 'sdxl/detail.safetensors', size: 1024 }],
    modelsTruncated: false
  }
}

function snapshotBuild(id = 'build/id+1', workspaceId = 'workspace/id+1') {
  return {
    build: {
      id,
      workspaceId,
      name: 'Local One',
      importReport: { unresolvedNodes: ['missing-pack'], pythonSatisfied: true }
    },
    report: { unresolvedNodes: ['missing-pack'], pythonSatisfied: true }
  }
}

describe('ComfyBuilderClient', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('saves a verified link and an approved existing upload without sending the inventory', async () => {
    const signal = new AbortController().signal
    const data = Uint8Array.of(1, 2, 3)
    const sha256 = createHash('sha256').update(data).digest('hex')
    const sourceUri = 'https://civitai.com/api/download/models/123'
    const models = [
      { type: 'loras/nested', filename: 'one.safetensors', sourceUri, sha256 },
      { type: 'loras', filename: 'two.safetensors', blobId: 'held' }
    ]
    const created = snapshotBuild()
    const responses = [
      { searchAvailable: false, maxModels: 512 },
      {
        searchAvailable: false,
        results: [{ origin: 'table', sourceUri, sha256, sizeBytes: 3 }, {}, {}]
      },
      { searchAvailable: false, results: [{}, {}] },
      { blobs: [] },
      { blobId: 'held', deduplicated: true },
      { ...created, build: { ...created.build, definition: { models } } }
    ]
    const requests: { path: string; body: unknown }[] = []
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init: RequestInit) => {
        requests.push({
          path: new URL(url).pathname,
          body: init.body ? JSON.parse(String(init.body)) : undefined
        })
        return Response.json(responses.shift())
      })
    )
    const client = new ComfyBuilderClient({
      baseUrl: 'https://example.invalid',
      auth: auth(lookupToken())
    })
    const session = await client.modelLookups(signal)
    expect(session.searchAvailable()).toBe(false)
    const inventory = ['nested/one', 'two', 'three', 'private'].map((name) => ({
      folder: 'loras',
      name: name + '.safetensors',
      size: 3
    }))
    const upload = vi.fn()
    const checkFile = vi.fn(async (_id: string) => {})
    const result = await deployModelDraft(
      { ...snapshotExport(), models: inventory },
      { ids: ['0', '1', '2'] },
      {
        ...session,
        checkFile,
        progress: vi.fn(),
        upload,
        read: async function* (id) {
          expect(id).not.toBe('3')
          yield data
        },
        approve: async (files, budget) => {
          expect(files.map((file) => file.id)).toEqual(['1', '2'])
          expect(budget.remaining).toBe(0)
          expect(requests).toHaveLength(4)
          return { action: 'continue', uploadIds: ['1'] }
        }
      },
      signal
    )
    expect(upload).not.toHaveBeenCalled()
    expect(checkFile.mock.calls.map(([id]) => id)).toEqual(['1', '0', '1'])
    expect(result).toMatchObject({ draft: { buildId: created.build.id }, leftOut: ['2'] })
    const { type, version, exportedAt, installationName, snapshots } = snapshotExport()
    const snapshot = { type, version, exportedAt, installationName, snapshots }
    expect(requests).toEqual([
      { path: '/v1/models/local', body: undefined },
      {
        path: '/v1/models/local',
        body: { filenames: ['one.safetensors', 'two.safetensors', 'three.safetensors'] }
      },
      {
        path: '/v1/models/by-hash',
        body: {
          models: ['two.safetensors', 'three.safetensors'].map((filename) => ({
            folder: 'loras',
            filename,
            sizeBytes: 3,
            sha256
          }))
        }
      },
      { path: '/v1/blobs', body: undefined },
      {
        path: '/v1/blobs',
        body: {
          kind: 'model',
          filename: 'two.safetensors',
          sha256,
          sizeBytes: 3,
          reuse: true,
          parts: true
        }
      },
      {
        path: '/v1/builds/from-snapshot',
        body: {
          name: snapshot.installationName,
          snapshot,
          uiOrigin: 'desktop-snapshot',
          resolvedModels: models
        }
      }
    ])
  })

  it('calls a reply that is cut off midway a connection failure', async () => {
    const body = new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('{"searchAvailable":'))
        controller.error(new TypeError('terminated'))
      }
    })
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(body))
    )
    const client = new ComfyBuilderClient({
      baseUrl: 'https://example.invalid',
      auth: auth(lookupToken())
    })
    await expect(client.modelLookups(new AbortController().signal)).rejects.toMatchObject({
      kind: 'network'
    })
  })

  it('sends only the reviewed model selection with the original build revision', async () => {
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({ searchAvailable: false, maxModels: 512, publishSnapshot: true })
      )
      .mockResolvedValueOnce(Response.json({ releaseId: 'published' }))
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: auth(lookupToken()) })
    const session = await client.modelLookups(new AbortController().signal)
    const destination = {
      buildId: 'selected',
      name: 'Local One',
      workspaceId: 'workspace',
      updatedAt: '2026-12-10T10:00:00.123456Z',
      targets: ['windows' as const]
    }
    const models = [
      {
        type: 'loras',
        filename: 'sub/file.safetensors',
        sourceUri: 'https://example.com/file',
        sha256: 'a'.repeat(64)
      },
      { type: 'vae', filename: 'v.pt', blobId: 'upload' }
    ]
    await expect(
      session.publishSnapshot!(
        { ...destination, workspaceId: 'other' },
        'attempt',
        snapshotExport(),
        models
      )
    ).rejects.toThrow('Review')
    await expect(
      session.publishSnapshot!(destination, 'attempt', snapshotExport(), models)
    ).resolves.toBe('published')
    expect(f).toHaveBeenCalledTimes(2)
    const [url, init] = f.mock.calls[1]!
    expect(String(url)).toMatch(/builds\/selected\/snapshot-releases$/)
    const body = JSON.parse(String(init?.body))
    expect(body).toMatchObject({
      attemptId: 'attempt',
      expectedUpdatedAt: destination.updatedAt,
      resolvedModels: models,
      targets: [{ os: 'windows', gpu: 'nvidia' }]
    })
    expect(body.snapshot).not.toHaveProperty('models')
  })

  it('uses renewed credentials for model lookups and saving the draft', async () => {
    const first = lookupToken()
    const renewed = lookupToken('user', 'workspace', 2)
    const latest = lookupToken('user', 'workspace', 3)
    const getAccessToken = vi.fn(async () => first)
    const draft = snapshotBuild('draft', 'workspace')
    const f = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(Response.json({ searchAvailable: false, maxModels: 512 }))
      .mockResolvedValueOnce(Response.json({ searchAvailable: false, results: [{}] }))
      .mockResolvedValueOnce(
        Response.json({ build: { ...draft.build, definition: { models: [] } } })
      )
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: { getAccessToken } })
    const session = await client.modelLookups(new AbortController().signal)
    getAccessToken.mockResolvedValue(renewed)
    await session.matchNames([{ id: 'file', name: 'one.pt' }])
    getAccessToken.mockResolvedValue(latest)
    expect(session.publishSnapshot).toBeUndefined()
    const saved = await session.saveDraft(snapshotExport(), [])
    expect(saved.buildId).toBe('draft')
    const headers = f.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization'))
    expect(headers).toEqual([`Bearer ${first}`, `Bearer ${renewed}`, `Bearer ${latest}`])
  })

  it.each([
    ['account', lookupToken('other')],
    ['workspace', lookupToken('user', 'other')],
    ['missing workspace', lookupToken('user', '')],
    ['missing account', lookupToken('')]
  ])('blocks model lookups and draft saves after an identity change (%s)', async (_, token) => {
    const getAccessToken = vi.fn(async () => lookupToken())
    const f = mockFetch(200, { searchAvailable: false, maxModels: 512 })
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: { getAccessToken } })
    const session = await client.modelLookups(new AbortController().signal)
    getAccessToken.mockResolvedValue(token)
    const files = [{ id: 'file', name: 'one.pt' }]
    await expect(session.matchNames(files)).rejects.toThrow('session changed')
    await expect(session.saveDraft(snapshotExport(), [])).rejects.toThrow('session changed')
    expect(f).toHaveBeenCalledOnce()
  })

  it('stops at a metadata-free request if the builder lacks the new routes', async () => {
    const f = mockFetch(404, {})
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({
      baseUrl: 'https://example.invalid',
      auth: auth(lookupToken())
    })
    await expect(client.modelLookups(new AbortController().signal)).rejects.toMatchObject({
      status: 404
    })
    expect(f).toHaveBeenCalledTimes(1)
    const [url, init] = vi.mocked(f).mock.calls[0]!
    expect(url).toBe('https://example.invalid/v1/models/local')
    expect(init?.method).toBe('GET')
    expect(init?.body).toBeUndefined()
  })

  it('refuses to open a draft that lost the chosen models', async () => {
    const f = vi
      .fn()
      .mockResolvedValueOnce(Response.json({ searchAvailable: false, maxModels: 512 }))
      .mockResolvedValueOnce(Response.json(snapshotBuild()))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({
      baseUrl: 'https://example.invalid',
      auth: auth(lookupToken())
    })
    const session = await client.modelLookups(new AbortController().signal)
    await expect(
      session.saveDraft(snapshotExport(), [
        { type: 'loras', filename: 'mine.safetensors', blobId: 'held' }
      ])
    ).rejects.toThrow('did not retain')
    expect(f).toHaveBeenLastCalledWith(
      'https://example.invalid/v1/builds/build%2Fid%2B1',
      expect.objectContaining({ method: 'DELETE' })
    )
  })

  it('lists builds with a Bearer token at the right path', async () => {
    const f = mockFetch(200, { builds: [{ id: 'b1', name: 'Build One' }] })
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: auth('tok-123')
    })
    const builds = await client.listBuilds()
    expect(builds).toEqual([{ id: 'b1', name: 'Build One' }])
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(call[0]).toBe('https://api.test/builder/v1/builds?limit=100')
    expect((call[1].headers as Record<string, string>).Authorization).toBe('Bearer tok-123')
  })

  it('follows the Build cursor until every build is loaded', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      const body = url.includes('cursor=next%2Fpage%2B2')
        ? { builds: [{ id: 'b2', name: 'Build Two' }] }
        : {
            builds: [{ id: 'b1', name: 'Build One' }],
            nextCursor: 'next/page+2'
          }
      return new Response(JSON.stringify(body), { status: 200 })
    }) as unknown as typeof fetch
    vi.stubGlobal('fetch', f)
    const getAccessToken = vi.fn(async () => 'tok-123')
    const client = new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: { getAccessToken }
    })

    await expect(client.listBuilds()).resolves.toEqual([
      { id: 'b1', name: 'Build One' },
      { id: 'b2', name: 'Build Two' }
    ])
    expect(f).toHaveBeenCalledTimes(2)
    expect((f as unknown as ReturnType<typeof vi.fn>).mock.calls[1]![0]).toBe(
      'https://api.test/builder/v1/builds?limit=100&cursor=next%2Fpage%2B2'
    )
    expect(getAccessToken).toHaveBeenCalledOnce()
  })

  it('throws instead of paging forever when the Builder repeats a cursor', async () => {
    const f = vi.fn(
      async () =>
        new Response(
          JSON.stringify({ builds: [{ id: 'b1', name: 'Build One' }], nextCursor: 'same' }),
          { status: 200 }
        )
    ) as unknown as typeof fetch
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: auth('tok-123')
    })

    await expect(client.listBuilds()).rejects.toThrow(/repeated build cursor/)
    expect(f).toHaveBeenCalledTimes(2)
  })

  it('uses the deployed Build and release routes for the complete install flow', async () => {
    const f = vi.fn(async (input: string | URL | Request) => {
      const url = String(input)
      let status = 200
      let body: unknown
      if (url.includes('/v1/builds?')) {
        body = { builds: [{ id: 'build/one', name: 'Build One' }] }
      } else if (url.endsWith('/v1/builds/build%2Fone/releases')) {
        body = { releases: [{ id: 'release/one', version: 1, status: 'complete' }] }
      } else if (url.endsWith('/v1/releases/release%2Fone/manifest')) {
        body = { models: [] }
      } else if (url.endsWith('/v1/releases/release%2Fone')) {
        body = {
          version: 1,
          artifacts: [
            {
              id: 'archive-one',
              os: 'windows',
              gpu: 'cpu',
              status: 'ready',
              archiveRef: 'archives/one',
              archiveSha256: 'a'.repeat(64)
            },
            {
              id: 'image-one',
              os: 'linux',
              gpu: 'nvidia',
              status: 'ready',
              imageRef: 'images/one',
              imageDigest: `sha256:${'b'.repeat(64)}`
            }
          ]
        }
      } else if (url.endsWith('/v1/build-artifacts/archive-one/download')) {
        body = { downloadUrl: 'https://storage.test/archive-one' }
      } else if (url.endsWith('/v1/builds/from-snapshot')) {
        body = snapshotBuild('draft-one', 'workspace-one')
      } else {
        status = 500
        body = { message: `Unexpected test URL: ${url}` }
      }
      return new Response(JSON.stringify(body), { status })
    }) as unknown as typeof fetch
    vi.stubGlobal('fetch', f)
    const getAccessToken = vi.fn(async () => 'team-token')
    const client = new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: { getAccessToken }
    })

    await expect(client.listBuilds()).resolves.toEqual([{ id: 'build/one', name: 'Build One' }])
    await expect(client.listVersions('build/one')).resolves.toHaveLength(1)
    await expect(client.getVersion('release/one')).resolves.toEqual({
      version: 1,
      artifacts: [
        {
          id: 'archive-one',
          os: 'windows',
          gpu: 'cpu',
          accelVariant: '',
          status: 'ready',
          archiveRef: 'archives/one',
          archiveSha256: 'a'.repeat(64)
        }
      ],
      hasCloudImage: true
    })
    await expect(client.fetchModelManifest('release/one')).resolves.toEqual({
      models: [],
      modelPolicy: null,
      partnerNodePolicy: null,
      customNodePolicy: null
    })
    await expect(client.resolveDownloadUrl('archive-one')).resolves.toBe(
      'https://storage.test/archive-one'
    )
    await expect(client.createBuildDraft(snapshotExport())).resolves.toMatchObject({
      buildId: 'draft-one',
      workspaceId: 'workspace-one'
    })

    const urls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls.map((call) => call[0])
    expect(urls).toEqual([
      'https://api.test/builder/v1/builds?limit=100',
      'https://api.test/builder/v1/builds/build%2Fone/releases',
      'https://api.test/builder/v1/releases/release%2Fone',
      'https://api.test/builder/v1/releases/release%2Fone/manifest',
      'https://api.test/builder/v1/build-artifacts/archive-one/download',
      'https://api.test/builder/v1/builds/from-snapshot'
    ])
    expect(getAccessToken).toHaveBeenCalledTimes(6)
  })

  it('creates the Build draft from the snapshot in one call, so the builder keeps its report and the desktop-snapshot origin', async () => {
    const f = mockFetch(200, snapshotBuild())
    vi.stubGlobal('fetch', f)
    const getAccessToken = vi.fn(async () => 'tok-123')
    const client = new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: { getAccessToken }
    })
    const snapshot = snapshotExport(' Local One ')

    await expect(client.createBuildDraft(snapshot)).resolves.toEqual({
      buildId: 'build/id+1',
      workspaceId: 'workspace/id+1',
      editUrl: '/profile/builds/new?workspace=workspace%2Fid%2B1&edit=build%2Fid%2B1'
    })
    const calls = (f as unknown as ReturnType<typeof vi.fn>).mock.calls
    expect(calls).toHaveLength(1)
    expect(calls[0]![0]).toBe('https://api.test/builder/v1/builds/from-snapshot')
    expect(calls[0]![1]).toMatchObject({
      method: 'POST',
      headers: {
        Accept: 'application/json',
        Authorization: 'Bearer tok-123',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        name: 'Local One',
        snapshot: { ...snapshot, installationName: 'Local One' },
        uiOrigin: 'desktop-snapshot'
      })
    })
    expect(getAccessToken).toHaveBeenCalledOnce()
  })

  it.each([
    { case: 'no build', body: {} },
    { case: 'a build without opaque IDs', body: { build: { id: '' }, report: {} } },
    { case: 'a build without a workspace', body: { build: { id: 'b1' }, report: {} } },
    { case: 'a build that is not an object', body: { build: 'draft', report: {} } }
  ])('rejects a response with $case', async ({ body }) => {
    vi.stubGlobal('fetch', mockFetch(200, body))
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.createBuildDraft(snapshotExport())).rejects.toMatchObject({
      kind: 'server'
    })
  })

  it('keeps the Builder error code from a long body and on a 403', async () => {
    vi.stubGlobal('fetch', mockFetch(403, { error: 'BUILD_LIMIT', message: 'x'.repeat(2_000) }))
    const client = new ComfyBuilderClient({ auth: auth('t') })

    const err = await client.createBuildDraft(snapshotExport()).catch((e: unknown) => e)

    expect(err).toMatchObject({ kind: 'forbidden', code: 'BUILD_LIMIT' })
    expect((err as Error).message.length).toBeLessThan(400)
  })

  it('takes no code from an error that is a sentence', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(409, { error: 'workspace holds 10 builds against its build limit of 10' })
    )
    const client = new ComfyBuilderClient({ auth: auth('t') })

    const err = await client.createBuildDraft(snapshotExport()).catch((e: unknown) => e)

    expect(err).toMatchObject({ kind: 'server', status: 409 })
    expect((err as { code?: string }).code).toBeUndefined()
  })

  it('keeps the Builder error code on a refused draft', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(409, {
        error: 'BUILD_LIMIT',
        message: 'workspace holds 10 builds against its build limit of 10'
      })
    )
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.createBuildDraft(snapshotExport())).rejects.toMatchObject({
      kind: 'server',
      status: 409,
      code: 'BUILD_LIMIT'
    })
  })

  it.each([
    { case: 'an empty snapshot list', snapshots: [] },
    {
      case: 'retained snapshot history',
      snapshots: [snapshotExport().snapshots[0]!, snapshotExport().snapshots[0]!]
    }
  ])('rejects $case', async ({ snapshots }) => {
    const f = mockFetch(200, snapshotBuild())
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.createBuildDraft({ ...snapshotExport(), snapshots })).rejects.toMatchObject(
      {
        kind: 'server'
      }
    )
    expect(f).not.toHaveBeenCalled()
  })

  it('resolveDownloadUrl returns the presigned url', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { downloadUrl: 'https://gcs/signed', expiresAt: 'x' }))
    const client = new ComfyBuilderClient({ auth: auth('t') })
    expect(await client.resolveDownloadUrl('a1')).toBe('https://gcs/signed')
  })

  it('reads which Build a release belongs to, and a Build by id', async () => {
    const f = vi.fn(async (url: string) =>
      url.endsWith('/v1/releases/r1')
        ? new Response(JSON.stringify({ id: 'r1', buildId: 'b9', version: 4 }), { status: 200 })
        : new Response(JSON.stringify({ id: 'b9', name: 'Teammate build' }), { status: 200 })
    )
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.getReleaseOwner('r1')).resolves.toEqual({ buildId: 'b9', version: 4 })
    await expect(client.getBuild('b9')).resolves.toMatchObject({ name: 'Teammate build' })
  })

  it('refuses a release that names no Build', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { id: 'r1', version: 4 }))
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.getReleaseOwner('r1')).rejects.toMatchObject({ kind: 'server' })
  })

  it('reads the workspace limits and deletes versions and builds', async () => {
    const limits = { maxTotalReleases: 5, used: { totalReleases: 5 } }
    const f = vi.fn(async (_url: string, init: RequestInit) =>
      init.method === 'GET' ? Response.json(limits) : new Response(null, { status: 204 })
    )
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })

    await expect(client.getLimits()).resolves.toEqual(limits)
    await client.deleteVersion('r 1')
    await client.deleteBuild('b1')
    expect(f.mock.calls.map(([url, init]) => [init.method, url])).toEqual([
      ['GET', 'https://api.test/builder/v1/limits'],
      ['DELETE', 'https://api.test/builder/v1/releases/r%201'],
      ['DELETE', 'https://api.test/builder/v1/builds/b1']
    ])
  })

  it('says which deployment rule refused a version delete', async () => {
    vi.stubGlobal('fetch', mockFetch(409, { error: 'RELEASE_IN_USE', message: 'In use' }))
    const client = new ComfyBuilderClient({ auth: auth('t') })

    await expect(client.deleteVersion('r1')).rejects.toMatchObject({ code: 'RELEASE_IN_USE' })
  })

  it('lists versions from the release path', async () => {
    const f = mockFetch(200, { releases: [{ id: 'v1', version: 1, status: 'complete' }] })
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })

    await expect(client.listVersions('build/one')).resolves.toHaveLength(1)
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(call[0]).toBe('https://api.test/builder/v1/builds/build%2Fone/releases')
  })

  it('follows release cursors past the first page', async () => {
    const pageOne = Array.from({ length: 20 }, (_, index) => ({
      id: `v${22 - index}`,
      version: 22 - index,
      status: 'complete'
    }))
    const f = vi.fn(async (url: string) => {
      const body = url.includes('cursor=next')
        ? { releases: [{ id: 'v2', version: 2, status: 'complete', deployable: true }] }
        : { releases: pageOne, nextCursor: 'next' }
      return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' }
      })
    })
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })

    const versions = await client.listVersions('b1')
    expect(versions).toHaveLength(21)
    expect(versions.at(-1)).toMatchObject({ id: 'v2', deployable: true })
    expect(f.mock.calls[1]?.[0]).toBe('https://api.test/builder/v1/builds/b1/releases?cursor=next')
  })

  it('stops on a repeated release cursor', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { releases: [], nextCursor: 'same' }))
    const client = new ComfyBuilderClient({ auth: auth('t') })
    await expect(client.listVersions('b1')).rejects.toMatchObject({ kind: 'server' })
  })

  it('rejects a non-HTTPS artifact URL outside loopback', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { downloadUrl: 'http://storage.example/a.tar.gz' }))
    const client = new ComfyBuilderClient({ auth: auth('t') })
    await expect(client.resolveDownloadUrl('a1')).rejects.toMatchObject({ kind: 'server' })
  })

  it('fetchModelManifest hits the release manifest path and normalizes absent fields', async () => {
    const f = mockFetch(200, {
      models: [
        {
          type: 'checkpoints',
          filename: 'sd.safetensors',
          sha256: 'a'.repeat(64),
          downloadUrl: 'https://x/sd'
        }
      ]
    })
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })
    const m = await client.fetchModelManifest('ver-9')
    expect(m.models).toHaveLength(1)
    expect(m.modelPolicy).toBeNull()
    expect(m.partnerNodePolicy).toBeNull()
    expect(m.customNodePolicy).toBeNull()
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(call[0]).toBe('https://api.test/builder/v1/releases/ver-9/manifest')
  })

  it('fetchModelManifest carries the custom-node policy the manager answer rides on', async () => {
    vi.stubGlobal('fetch', mockFetch(200, { models: [], customNodePolicy: { mode: 'allowlist' } }))
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })
    const m = await client.fetchModelManifest('ver-9')
    expect(m.customNodePolicy).toEqual({ mode: 'allowlist' })
  })

  it('rejects a manifest response without an explicit model list', async () => {
    vi.stubGlobal('fetch', mockFetch(200, {}))
    const client = new ComfyBuilderClient({ auth: auth('t') })
    await expect(client.fetchModelManifest('ver-9')).rejects.toMatchObject({ kind: 'server' })
  })

  it.each([undefined, '', '   '])('allows a model without SHA-256 integrity', async (sha256) => {
    vi.stubGlobal(
      'fetch',
      mockFetch(200, {
        models: [
          { type: 'checkpoints', filename: 'sd.safetensors', sha256, downloadUrl: 'https://x/sd' }
        ]
      })
    )
    const client = new ComfyBuilderClient({ auth: auth('t') })
    await expect(client.fetchModelManifest('ver-9')).resolves.toMatchObject({
      models: [{ type: 'checkpoints', filename: 'sd.safetensors' }]
    })
  })

  it.each(['not-a-sha256', 'sha256:'])(
    'identifies a model with malformed SHA-256 before returning the manifest',
    async (sha256) => {
      vi.stubGlobal(
        'fetch',
        mockFetch(200, {
          models: [
            { type: 'checkpoints', filename: 'sd.safetensors', sha256, downloadUrl: 'https://x/sd' }
          ]
        })
      )
      const client = new ComfyBuilderClient({ auth: auth('t') })
      await expect(client.fetchModelManifest('ver-9')).rejects.toMatchObject({
        kind: 'server',
        message: `Manifest for version ver-9 has invalid model integrity for checkpoints/sd.safetensors: expected SHA-256 as 64 hexadecimal characters, optionally prefixed with "sha256:", but received ${JSON.stringify(sha256)} (${sha256.length} characters).`
      })
    }
  )

  it('getVersion surfaces the wire archiveSha256/archiveRef so the archive can be verified', async () => {
    const f = mockFetch(200, {
      version: 3,
      artifacts: [
        {
          id: 'a1',
          os: 'linux',
          gpu: 'nvidia',
          accelVariant: 'cu128',
          status: 'ready',
          archiveRef: 'blob/a1',
          archiveSha256: 'deadbeef'
        }
      ]
    })
    vi.stubGlobal('fetch', f)
    const { version, artifacts } = await new ComfyBuilderClient({
      baseUrl: 'https://api.test/builder',
      auth: auth('t')
    }).getVersion('version/one')
    expect(version).toBe(3)
    expect(artifacts[0]).toMatchObject({
      id: 'a1',
      archiveSha256: 'deadbeef',
      archiveRef: 'blob/a1'
    })
    const call = (f as unknown as ReturnType<typeof vi.fn>).mock.calls[0]!
    expect(call[0]).toBe('https://api.test/builder/v1/releases/version%2Fone')
  })

  it('throws unauthorized (no network) when signed out', async () => {
    const f = mockFetch(200, {})
    vi.stubGlobal('fetch', f)
    const client = new ComfyBuilderClient({ auth: auth(null) })
    await expect(client.listBuilds()).rejects.toMatchObject({ kind: 'unauthorized' })
    expect(f).not.toHaveBeenCalled()
  })

  it('maps 401 to unauthorized and calls onUnauthorized', async () => {
    const onUnauthorized = vi.fn()
    vi.stubGlobal('fetch', mockFetch(401, { message: 'nope' }))
    const client = new ComfyBuilderClient({ auth: auth('stale', onUnauthorized) })
    await expect(client.listVersions('d1')).rejects.toBeInstanceOf(ComfyBuilderApiError)
    expect(onUnauthorized).toHaveBeenCalledExactlyOnceWith('stale')
  })

  it('maps 404 to not-found and 500 to server', async () => {
    vi.stubGlobal('fetch', mockFetch(404, {}))
    await expect(
      new ComfyBuilderClient({ auth: auth('t') }).getVersion('v1')
    ).rejects.toMatchObject({ kind: 'not-found' })
    vi.stubGlobal('fetch', mockFetch(500, {}))
    await expect(
      new ComfyBuilderClient({ auth: auth('t') }).getVersion('v1')
    ).rejects.toMatchObject({ kind: 'server' })
  })

  it('surfaces the server-provided reason in the error message', async () => {
    vi.stubGlobal('fetch', mockFetch(502, { message: 'upstream exploded' }))
    await expect(
      new ComfyBuilderClient({ auth: auth('t') }).getVersion('v1')
    ).rejects.toMatchObject({
      kind: 'server',
      message: expect.stringContaining('upstream exploded')
    })
  })

  it('names the timeout budget when the request times out', async () => {
    const timeoutErr = new Error('The operation was aborted due to timeout')
    timeoutErr.name = 'TimeoutError'
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw timeoutErr
      }) as unknown as typeof fetch
    )
    await expect(
      new ComfyBuilderClient({ auth: auth('t'), timeoutMs: 1234 }).getVersion('v1')
    ).rejects.toMatchObject({
      kind: 'network',
      message: expect.stringContaining('timed out after 1234ms')
    })
  })

  it('maps 403 to forbidden WITHOUT signing the user out', async () => {
    const onUnauthorized = vi.fn()
    vi.stubGlobal('fetch', mockFetch(403, {}))
    await expect(
      new ComfyBuilderClient({ auth: auth('t', onUnauthorized) }).listBuilds()
    ).rejects.toMatchObject({ kind: 'forbidden' })
    expect(onUnauthorized).not.toHaveBeenCalled()
  })

  it('maps an empty/non-JSON 2xx body to a typed server error', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('', { status: 200 })) as unknown as typeof fetch
    )
    await expect(new ComfyBuilderClient({ auth: auth('t') }).listBuilds()).rejects.toMatchObject({
      kind: 'server'
    })
  })

  it('a throwing onUnauthorized does not mask the unauthorized error', async () => {
    vi.stubGlobal('fetch', mockFetch(401, {}))
    const client = new ComfyBuilderClient({
      auth: auth(
        't',
        vi.fn(() => {
          throw new Error('boom')
        })
      )
    })
    await expect(client.listVersions('d1')).rejects.toMatchObject({ kind: 'unauthorized' })
  })
  it('marks the base image the builder names as its default', async () => {
    vi.stubGlobal(
      'fetch',
      mockFetch(200, {
        baseImages: [
          { id: 'cu128', cuda: '12.8', python: '3.12', torch: '2.8.0', default: false },
          { id: 'cu130', cuda: '13.0', python: '3.13', torch: '2.12.1', default: true }
        ]
      })
    )
    const client = new ComfyBuilderClient({ baseUrl: 'https://api.test/builder', auth: auth('t') })
    await expect(client.listBaseImages()).resolves.toEqual([
      { id: 'cu128', cuda: '12.8', python: '3.12', torch: '2.8.0' },
      { id: 'cu130', cuda: '13.0', python: '3.13', torch: '2.12.1', isDefault: true }
    ])
  })
})
