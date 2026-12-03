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

  it('asks Algolia the way the Manager does and maps its hits', async () => {
    fetchMock.mockResolvedValueOnce(
      json({
        hits: [
          {
            id: 'comfyui-impact-pack',
            name: 'ComfyUI Impact Pack',
            description: 'Detailers',
            total_install: 3_700_000,
            latest_version_status: 'NodeVersionStatusFlagged'
          },
          { id: '../escape', name: 'Bad' },
          { id: 'comfyui-impact-pack', name: 'Duplicate' }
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
      }
    ])
    const [url, init] = fetchCall(0)
    expect(url).toBe('https://APP123-dsn.algolia.net/1/indexes/nodes_index/query')
    expect(init?.method).toBe('POST')
    expect(init?.headers).toMatchObject({
      'X-Algolia-Application-Id': 'APP123',
      'X-Algolia-API-Key': 'search-key'
    })
    expect(JSON.parse(String(init?.body))).toMatchObject({ query: 'impact', hitsPerPage: 20 })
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
