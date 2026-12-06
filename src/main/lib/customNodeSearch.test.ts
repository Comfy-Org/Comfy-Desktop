import { beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ net: { fetch: vi.fn() } }))

import { net } from 'electron'
import { searchCustomNodes } from './customNodeSearch'

const fetchMock = vi.mocked(net.fetch)
const ALGOLIA = { appId: 'APP123', apiKey: 'search-key' }

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function fetchCall(index: number): [string, RequestInit | undefined] {
  const call = fetchMock.mock.calls[index]
  if (!call) throw new Error(`fetch was not called ${index + 1} times`)
  return [String(call[0]), call[1]]
}

function registryNode(id: string, downloads: number, status = 'NodeVersionStatusActive') {
  return {
    id,
    name: id.toUpperCase(),
    description: `${id} nodes`,
    downloads,
    latest_version: { status }
  }
}

describe('searchCustomNodes', () => {
  beforeEach(() => {
    fetchMock.mockReset()
  })

  it('returns nothing for a query shorter than two letters', async () => {
    expect(await searchCustomNodes(' a ', ALGOLIA)).toEqual([])
    expect(await searchCustomNodes(42, ALGOLIA)).toEqual([])
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('flags an Algolia hit that uses the registry spelling of flagged', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        results: [
          {
            hits: [
              {
                id: 'comfyui-impact-pack',
                name: 'ComfyUI Impact Pack',
                total_install: 10,
                latest_version_status: 'NodeVersionStatusFlagged'
              }
            ]
          }
        ]
      })
    )

    const [result] = await searchCustomNodes('impact', ALGOLIA)

    expect(result?.flagged).toBe(true)
  })

  it('asks Algolia the way the Manager does and maps its hits', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        results: [
          {
            hits: [
              {
                id: 'comfyui-impact-pack',
                name: 'ComfyUI Impact Pack',
                description: 'Detailers',
                total_install: 3_700_000,
                latest_version_status: 'flagged'
              },
              {
                id: 'comfyui-impact-subpack',
                name: 'ComfyUI Impact Subpack',
                description: 'Detectors',
                total_install: 2_400_000,
                latest_version_status: 'active'
              },
              { id: '../escape', name: 'Bad' },
              { id: 'comfyui-impact-pack', name: 'Duplicate' }
            ]
          }
        ]
      })
    )

    const results = await searchCustomNodes('  impact  ', ALGOLIA)

    expect(results).toEqual([
      {
        id: 'comfyui-impact-pack',
        name: 'ComfyUI Impact Pack',
        description: 'Detailers',
        downloads: 3_700_000,
        flagged: true
      },
      {
        id: 'comfyui-impact-subpack',
        name: 'ComfyUI Impact Subpack',
        description: 'Detectors',
        downloads: 2_400_000,
        flagged: false
      }
    ])
    const [url, init] = fetchCall(0)
    expect(url).toBe('https://APP123-dsn.algolia.net/1/indexes/*/queries')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      'X-Algolia-Application-Id': 'APP123',
      'X-Algolia-API-Key': 'search-key'
    })
    expect(JSON.parse(String(init?.body))).toEqual({
      strategy: 'none',
      requests: [
        {
          indexName: 'nodes_index',
          query: 'impact',
          attributesToRetrieve: [
            'id',
            'name',
            'description',
            'total_install',
            'latest_version_status'
          ],
          restrictSearchableAttributes: ['name', 'description'],
          hitsPerPage: 64,
          page: 0
        }
      ]
    })
  })

  it('ranks the Manager page by downloads, like the Manager, and keeps the top 20', async () => {
    const hits = Array.from({ length: 64 }, (_, i) => ({
      objectID: `pack-${i}`,
      name: `Pack ${i}`,
      total_install: i * 10
    }))
    fetchMock.mockResolvedValueOnce(json({ results: [{ hits }] }))

    const results = await searchCustomNodes('pack', ALGOLIA)

    expect(results).toHaveLength(20)
    expect(results[0]?.id).toBe('pack-63')
    expect(results.at(-1)?.id).toBe('pack-44')
  })

  it('retries a GitHub link as its repository name when it finds nothing, like the Manager', async () => {
    fetchMock.mockResolvedValueOnce(json({ results: [{ hits: [] }] })).mockResolvedValueOnce(
      json({
        results: [
          { hits: [{ id: 'comfyui-kjnodes', name: 'ComfyUI-KJNodes', total_install: 4 }] },
          { hits: [{ id: 'comfyui-kjnodes', name: 'ComfyUI-KJNodes', total_install: 4 }] }
        ]
      })
    )

    const results = await searchCustomNodes('https://github.com/kijai/ComfyUI-KJNodes.git', ALGOLIA)

    expect(results.map((result) => result.id)).toEqual(['comfyui-kjnodes'])
    const retried = JSON.parse(String(fetchCall(1)[1]?.body)) as {
      requests: Array<{ query: string }>
    }
    expect(retried.requests.map((request) => request.query)).toEqual([
      'ComfyUI-KJNodes',
      'ComfyUI KJNodes'
    ])
  })

  it('falls back to the registry when the repository-name retry fails', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ results: [{ hits: [] }] }))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(json({ nodes: [registryNode('comfyui-kjnodes', 4)] }))

    const results = await searchCustomNodes('kijai/ComfyUI-KJNodes', ALGOLIA)

    expect(results.map((result) => result.id)).toEqual(['comfyui-kjnodes'])
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(new URL(fetchCall(2)[0]).pathname).toBe('/nodes/search')
  })

  it('keeps an empty answer when the repository-name retry finds nothing', async () => {
    fetchMock
      .mockResolvedValueOnce(json({ results: [{ hits: [] }] }))
      .mockResolvedValueOnce(json({ results: [{ hits: [] }, { hits: [] }] }))
    expect(await searchCustomNodes('kijai/ComfyUI-KJNodes', ALGOLIA)).toEqual([])
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('falls back to the registry, most downloaded first, when Algolia fails', async () => {
    fetchMock.mockResolvedValueOnce(json({ message: 'nope' }, 403)).mockResolvedValueOnce(
      json({
        nodes: [
          registryNode('small-pack', 10),
          registryNode('big-pack', 5000, 'NodeVersionStatusFlagged'),
          registryNode('mid-pack', 300)
        ]
      })
    )

    const results = await searchCustomNodes('pack', ALGOLIA)

    expect(results.map((result) => result.id)).toEqual(['big-pack', 'mid-pack', 'small-pack'])
    expect(results[0]?.flagged).toBe(true)
    const registryUrl = new URL(fetchCall(1)[0])
    expect(registryUrl.origin + registryUrl.pathname).toBe('https://api.comfy.org/nodes/search')
    expect(registryUrl.searchParams.get('search')).toBe('pack')
    expect(registryUrl.searchParams.get('limit')).toBe('64')
  })

  it('goes straight to the registry when the build has no Algolia keys', async () => {
    fetchMock.mockResolvedValueOnce(json({ nodes: [registryNode('video-pack', 1)] }))

    const results = await searchCustomNodes('video', null)

    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(fetchCall(0)[0]).toContain('api.comfy.org')
    expect(results).toEqual([
      {
        id: 'video-pack',
        name: 'VIDEO-PACK',
        description: 'video-pack nodes',
        downloads: 1,
        flagged: false
      }
    ])
  })

  it('fails when the registry fails too', async () => {
    fetchMock.mockRejectedValueOnce(new Error('offline'))
    await expect(searchCustomNodes('video', null)).rejects.toThrow('offline')
  })

  it('cuts a very long query to 100 characters', async () => {
    fetchMock.mockResolvedValueOnce(json({ nodes: [] }))
    await searchCustomNodes('x'.repeat(500), null)
    const registryUrl = new URL(fetchCall(0)[0])
    expect(registryUrl.searchParams.get('search')).toHaveLength(100)
  })
})
