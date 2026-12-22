import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { deployModels } from '../devplatform/deployModels'
import { ComfyBuilderClient } from './client'
import { ComfyBuilderApiError } from './errors'
import { localModelLookups } from './localModels'

type Send = Parameters<typeof localModelLookups>[0]

const filename = 'one.safetensors'
const file = { id: 'first', folder: 'loras', name: filename, size: 3 }
const data = Uint8Array.of(1, 2, 3)
const sha256 = createHash('sha256').update(data).digest('hex')
const sourceUri = 'https://civitai.com/api/download/models/123'
const match = { origin: 'table', sourceUri, sha256, sizeBytes: 3 }
const empty = { searchAvailable: true, results: [{}] }
const name = { kind: 'model', name: filename }

afterEach(() => {
  vi.unstubAllGlobals()
})

async function session(...responses: unknown[]) {
  const controller = new AbortController()
  const claims = JSON.stringify({ sub: 'user', workspace_id: 'workspace' })
  const access = vi.fn(async () => `header.${Buffer.from(claims).toString('base64url')}.signature`)
  const requests: { path: string; body: unknown }[] = []
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init: RequestInit) => {
      init.signal?.throwIfAborted()
      if (init.method === 'GET') return Response.json({ searchAvailable: true, maxModels: 512 })
      requests.push({ path: new URL(url).pathname, body: JSON.parse(String(init.body)) })
      const response = responses.shift()
      if (typeof response === 'function') return response()
      if (!response) throw new Error('Unexpected request')
      return Response.json(response)
    })
  )
  const client = new ComfyBuilderClient({
    baseUrl: 'https://example.invalid',
    auth: { getAccessToken: access }
  })
  const jobs = await client.modelLookups(controller.signal)
  return { jobs, controller, requests, access }
}

it('asks Comfy first, searches approved names and verifies the answer before prompting', async () => {
  const { jobs, controller, requests } = await session(
    empty,
    empty,
    { ...empty, searches: [name] },
    { names: [{ ...name, state: 'added' }] },
    { ...empty, results: [match] }
  )
  const approve = vi.fn()
  const result = await deployModels(
    [{ ...file, name: 'nested/' + filename }],
    { ids: [file.id] },
    {
      ...jobs,
      approve,
      progress: vi.fn(),
      createBlob: vi.fn(),
      upload: vi.fn(),
      checkFile: vi.fn(async () => {}),
      read: async function* () {
        yield data
      }
    },
    controller.signal
  )
  expect(result?.matches).toEqual([{ id: file.id, sourceUri, sha256 }])
  expect(approve).not.toHaveBeenCalled()
  const hashRequest = {
    path: '/v1/models/by-hash',
    body: { models: [{ folder: 'loras', filename, sizeBytes: 3, sha256 }] }
  }
  expect(requests).toEqual([
    { path: '/v1/models/local', body: { filenames: [filename] } },
    hashRequest,
    {
      path: '/v1/models/local',
      body: { filenames: [filename], searchOnline: true, trackFollowers: true }
    },
    { path: '/v1/workflows/searches', body: { names: [name] } },
    hashRequest
  ])
})

it('keeps matches from a new catalog host alongside existing sources', async () => {
  const added = 'https://models.example.invalid/pinned/123'
  const response = { ...empty, results: [{ ...match, sourceUri: added }, match] }
  const { jobs } = await session(response, response)
  const files = [file, { ...file, id: 'second', name: 'copy.safetensors' }]
  const expected = [
    { id: file.id, sourceUri: added },
    { id: 'second', sourceUri }
  ]
  expect(await jobs.matchNames(files)).toEqual(
    expected.map((item) => ({ ...item, sha256, sizeBytes: file.size }))
  )
  expect(await jobs.matchHashes(files.map((entry) => ({ ...entry, sha256 })))).toEqual(expected)
})

it.each([
  'http://models.example.invalid/123',
  'https://user:pass@models.example.invalid/123',
  'https://models.example.invalid/123#fragment'
])('rejects an unsafe catalog URL %s', async (unsafe) => {
  const { jobs } = await session({ ...empty, results: [{ ...match, sourceUri: unsafe }] })
  await expect(jobs.matchNames([file])).rejects.toThrow('Invalid model source.')
})

it('never tries the legacy provider search on an older server', async () => {
  const { jobs, requests } = await session(() => new Response(null, { status: 404 }))
  await expect(jobs.matchNames([file])).rejects.toMatchObject({ status: 404 })
  expect(requests).toEqual([{ path: '/v1/models/local', body: { filenames: [filename] } }])
})

it('rejects wrong bytes and never requests external hash sharing', async () => {
  const { jobs, requests } = await session({
    ...empty,
    results: [{ ...match, sha256: 'b'.repeat(64) }]
  })
  expect(await jobs.matchHashes([{ ...file, sha256 }])).toEqual([])
  expect(requests).toEqual([
    {
      path: '/v1/models/by-hash',
      body: { models: [{ folder: 'loras', filename, sizeBytes: 3, sha256 }] }
    }
  ])
})

it('does not send paths, oversized batches or requests after an account change', async () => {
  const { jobs, requests, access, controller } = await session()
  await expect(jobs.matchNames([{ id: 'other', name: 'private/' + filename }])).rejects.toThrow()
  await expect(
    jobs.search(
      Array.from({ length: 13 }, (_, i) => i + '.safetensors'),
      controller.signal
    )
  ).rejects.toThrow()
  access.mockResolvedValue('changed')
  await expect(jobs.matchNames([file])).rejects.toThrow('session changed')
  expect(requests).toEqual([])
})

it('never polls an unapproved name or a node search', async () => {
  const { jobs, requests, controller } = await session({
    ...empty,
    searches: [{ ...name, name: 'other.safetensors' }]
  })
  await expect(jobs.search([filename], controller.signal)).rejects.toThrow(
    'Unexpected model search names'
  )
  expect(requests).toHaveLength(1)
})

it.each([
  { searchId: 'legacy' },
  { searchId: 'disabled', trackFollowers: false },
  { trackFollowers: true }
])('polls by name and stops locally without confirmed tracking and an ID (%j)', async (reply) => {
  const { jobs, controller, requests } = await session(
    { ...empty, searches: [name], ...reply },
    () => {
      controller.abort()
      return Response.json({ names: [{ ...name, state: 'searching' }] })
    }
  )
  await expect(jobs.search([filename], controller.signal)).rejects.toThrow()
  expect(requests).toHaveLength(2)
  expect(requests[1]).toEqual({ path: '/v1/workflows/searches', body: { names: [name] } })
})

it('keeps separate search IDs when two lookups wait for the same model', async () => {
  const skip = new AbortController()
  const tracked = { ...empty, searches: [name], trackFollowers: true }
  const { jobs, controller, requests } = await session(
    { ...tracked, searchId: 'first' },
    async () => {
      await expect(jobs.search([filename], skip.signal)).rejects.toThrow()
      return Response.json({ names: [{ ...name, state: 'added' }] })
    },
    { ...tracked, searchId: 'second' },
    () => {
      skip.abort()
      return Response.json({ names: [{ ...name, state: 'searching' }] })
    },
    { cancelled: [] }
  )
  await jobs.search([filename], controller.signal)
  expect(requests.slice(1)).toEqual([
    { path: '/v1/workflows/searches', body: { names: [name], searchId: 'first' } },
    {
      path: '/v1/models/local',
      body: { filenames: [filename], searchOnline: true, trackFollowers: true }
    },
    { path: '/v1/workflows/searches', body: { names: [name], searchId: 'second' } },
    { path: '/v1/workflows/searches/cancel', body: { kind: 'model', searchId: 'second' } }
  ])
})

it.each(['skip', 'cancel'])('stops only the active search on %s', async (action) => {
  const skip = new AbortController()
  const { jobs, requests, controller } = await session(
    { ...empty, searches: [name], searchId: 'started-here', trackFollowers: true },
    () => {
      if (action === 'skip') skip.abort()
      else controller.abort()
      return Response.json({ names: [{ ...name, state: 'searching' }] })
    },
    { cancelled: [] }
  )
  await expect(jobs.search([filename], skip.signal)).rejects.toThrow()
  if (action === 'cancel') await expect(jobs.matchNames([file])).rejects.toThrow()
  expect(requests).toHaveLength(3)
  expect(requests[1]).toEqual({
    path: '/v1/workflows/searches',
    body: { names: [name], searchId: 'started-here' }
  })
  expect(requests.at(-1)).toEqual({
    path: '/v1/workflows/searches/cancel',
    body: { kind: 'model', searchId: 'started-here' }
  })
})

it('does not send a search cancellation from another workspace', async () => {
  const { jobs, requests, controller, access } = await session(
    { ...empty, searches: [name], searchId: 'started-here', trackFollowers: true },
    () => {
      const claims = JSON.stringify({ sub: 'user', workspace_id: 'other' })
      access.mockResolvedValue(`header.${Buffer.from(claims).toString('base64url')}.signature`)
      controller.abort()
      return Response.json({ names: [{ ...name, state: 'searching' }] })
    }
  )
  await expect(jobs.search([filename], controller.signal)).rejects.toThrow()
  expect(requests.map(({ path }) => path)).toEqual(['/v1/models/local', '/v1/workflows/searches'])
})

it('drops a stale search choice if Cloud disables search during matching', async () => {
  const { jobs, controller, requests } = await session(empty, { ...empty, searchAvailable: false })
  const result = await deployModels(
    [file],
    { ids: [file.id] },
    {
      ...jobs,
      checkFile: vi.fn(async () => {}),
      read: async function* () {
        yield data
      },
      progress: vi.fn(),
      upload: vi.fn(),
      approve: async (_, budget) => {
        expect(budget.remaining).toBe(0)
        return { action: 'continue', uploadIds: [] }
      }
    },
    controller.signal
  )
  expect(result?.resolvedModels).toEqual([])
  expect(result?.leftOut).toEqual([file.id])
  expect(requests.map((request) => request.path)).toEqual([
    '/v1/models/local',
    '/v1/models/by-hash'
  ])
})

describe('files the workspace already has', () => {
  const sha256 = 'a'.repeat(64)
  const model = { id: '0', folder: 'loras', name: 'one.safetensors', size: 3, sha256 }
  const blob = { blobId: 'earlier', filename: model.name, sizeBytes: 3, sha256 }
  const asked = { kind: 'model' as const, filename: model.name, sha256, sizeBytes: 3 }
  const refusal = (code: string) => new ComfyBuilderApiError('server', '', 409, code)

  function lookups(replies: Record<string, unknown>) {
    const routes: string[] = []
    const send = async (route: string) => {
      routes.push(route)
      const reply = replies[route]
      if (reply instanceof Error) throw reply
      return reply
    }
    const jobs = localModelLookups(send as Send, new AbortController().signal, {
      searchAvailable: false,
      maxModels: 512
    })
    return { jobs, routes }
  }

  it('finds a finished upload by its content', async () => {
    const { jobs, routes } = lookups({
      '/v1/blobs?kind=model&limit=100': { blobs: [{ ...blob, sizeBytes: 4 }, blob] },
      '/v1/blobs/earlier/parts': refusal('UPLOAD_COMPLETE'),
      '/v1/blobs': { blobId: 'held', deduplicated: true }
    })
    expect(await jobs.findUploaded([model])).toEqual([{ id: '0', blobId: 'held' }])
    expect(routes).toHaveLength(3)
  })

  it('carries on with an unfinished upload instead of starting another', async () => {
    const parts = [{ partNumber: 2, offsetBytes: 2, sizeBytes: 1, uploadUrl: '' }]
    const { jobs, routes } = lookups({
      '/v1/blobs?kind=model&limit=100': { blobs: [blob] },
      '/v1/blobs/earlier/parts': { parts }
    })
    expect(await jobs.findUploaded([model])).toEqual([])
    expect(await jobs.createBlob({ ...asked, reuse: true })).toEqual({
      blobId: 'earlier',
      deduplicated: false,
      parts
    })
    expect(routes).not.toContain('/v1/blobs')
  })

  it('keeps an unfinished upload for the file it was started under', async () => {
    const parts = [{ partNumber: 2, offsetBytes: 2, sizeBytes: 1, uploadUrl: '' }]
    const fresh = { blobId: 'fresh', deduplicated: false, parts: [] }
    const { jobs } = lookups({
      '/v1/blobs?kind=model&limit=100': { blobs: [blob] },
      '/v1/blobs/earlier/parts': { parts },
      '/v1/blobs': fresh
    })
    await jobs.findUploaded([{ ...model, id: '1', name: 'copy.safetensors' }, model])
    const copy = { ...asked, filename: 'copy.safetensors', reuse: true as const }
    expect(await jobs.createBlob(copy)).toEqual(fresh)
    expect(await jobs.createBlob({ ...asked, reuse: true })).toMatchObject({ blobId: 'earlier' })
  })

  it('hands an unfinished upload to only one of two files with the same content', async () => {
    const parts = [{ partNumber: 2, offsetBytes: 2, sizeBytes: 1, uploadUrl: '' }]
    const stored = { blobId: 'earlier', deduplicated: true }
    const { jobs } = lookups({
      '/v1/blobs?kind=model&limit=100': { blobs: [blob] },
      '/v1/blobs/earlier/parts': { parts },
      '/v1/blobs': stored
    })
    await jobs.findUploaded([model])
    expect(await jobs.createBlob({ ...asked, reuse: true })).toMatchObject({ parts })
    expect(await jobs.createBlob({ ...asked, reuse: true })).toEqual(stored)
  })

  it.each(['UPLOAD_NOT_IN_PARTS', 'NOT_FOUND'])(
    'starts a new upload when the earlier one answers %s',
    async (code) => {
      const fresh = { blobId: 'fresh', deduplicated: false, parts: [] }
      const { jobs } = lookups({
        '/v1/blobs?kind=model&limit=100': { blobs: [blob] },
        '/v1/blobs/earlier/parts': refusal(code),
        '/v1/blobs': fresh
      })
      expect(await jobs.findUploaded([model])).toEqual([])
      expect(await jobs.createBlob({ ...asked, reuse: true })).toEqual(fresh)
    }
  )
})
