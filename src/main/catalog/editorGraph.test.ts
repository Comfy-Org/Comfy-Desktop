import crypto from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const netState = vi.hoisted(() => ({
  online: true,
  fetch: vi.fn()
}))

vi.mock('electron', () => ({
  app: {
    getPath: () => os.tmpdir()
  },
  net: {
    fetch: (...args: unknown[]) => netState.fetch(...args),
    isOnline: () => netState.online
  }
}))

import {
  DISK_GRAPH_CACHE_LIMIT,
  _forgetEditorGraphsForTest,
  _setEditorGraphCacheDirForTest,
  evictEditorGraph,
  fetchEditorGraph
} from './editorGraph'

function graphResponse(graph: Record<string, unknown>): Response {
  return new Response(JSON.stringify(graph), {
    status: 200,
    headers: { 'content-type': 'application/json' }
  })
}

function makeGraph(id: number): Record<string, unknown> {
  return {
    nodes: [{ id, type: 'SaveImage', widgets_values: [`img_${id}`] }],
    links: []
  }
}

describe('editorGraph bounded on-disk LRU cache', () => {
  let cacheRoot = ''

  beforeEach(() => {
    cacheRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'editor-graph-lru-'))
    netState.online = true
    netState.fetch.mockReset()
    _setEditorGraphCacheDirForTest(cacheRoot)
    _forgetEditorGraphsForTest()
  })

  afterEach(() => {
    _forgetEditorGraphsForTest()
    _setEditorGraphCacheDirForTest(undefined)
    fs.rmSync(cacheRoot, { recursive: true, force: true })
  })

  it('persists downloaded graphs atomically on disk and serves them offline after memory cache clears', async () => {
    const url = 'https://comfy.org/api/v1/catalog/media/wf-1/ver-1'
    const graph = makeGraph(1)
    netState.fetch.mockResolvedValueOnce(graphResponse(graph))

    expect(await fetchEditorGraph(url)).toEqual(graph)
    expect(netState.fetch).toHaveBeenCalledTimes(1)

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.online = false
    netState.fetch.mockRejectedValue(new Error('offline'))

    expect(await fetchEditorGraph(url)).toEqual(graph)
    expect(netState.fetch).toHaveBeenCalledTimes(1)

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.online = true
    netState.fetch.mockRejectedValueOnce(new Error('network error'))

    expect(await fetchEditorGraph(url)).toEqual(graph)
    expect(netState.fetch).toHaveBeenCalledTimes(2)
  })

  it('evicts the oldest cached graphs past DISK_GRAPH_CACHE_LIMIT while keeping recent hits', async () => {
    const total = DISK_GRAPH_CACHE_LIMIT + 4
    for (let i = 0; i < total; i++) {
      const url = `https://comfy.org/api/v1/catalog/media/wf-${i}/ver-1`
      netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(i)))
      await fetchEditorGraph(url)
      const file = path.join(
        cacheRoot,
        `${crypto.createHash('sha256').update(url).digest('hex')}.json`
      )
      const ts = new Date(1_700_000_000_000 + i * 1_000)
      fs.utimesSync(file, ts, ts)
    }

    const remaining = fs.readdirSync(cacheRoot).filter((name) => name.endsWith('.json'))
    expect(remaining).toHaveLength(DISK_GRAPH_CACHE_LIMIT)

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.online = false
    netState.fetch.mockRejectedValue(new Error('offline'))

    const newestUrl = `https://comfy.org/api/v1/catalog/media/wf-${total - 1}/ver-1`
    expect(await fetchEditorGraph(newestUrl)).toEqual(makeGraph(total - 1))

    const oldestUrl = 'https://comfy.org/api/v1/catalog/media/wf-0/ver-1'
    await expect(fetchEditorGraph(oldestUrl)).rejects.toThrow('offline')
  })

  it('falls back cleanly when disk cache directory is unwritable or contains corrupt JSON', async () => {
    const url = 'https://comfy.org/api/v1/catalog/media/wf-corrupt/ver-1'
    const graph = makeGraph(99)
    netState.fetch.mockResolvedValueOnce(graphResponse(graph))
    await fetchEditorGraph(url)

    const [cachedFile] = fs.readdirSync(cacheRoot).filter((name) => name.endsWith('.json'))
    expect(cachedFile).toBeDefined()
    fs.writeFileSync(path.join(cacheRoot, cachedFile!), '{corrupt-json', 'utf8')

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.fetch.mockResolvedValueOnce(graphResponse(graph))
    expect(await fetchEditorGraph(url)).toEqual(graph)

    _setEditorGraphCacheDirForTest('/nonexistent-ro-dir/cannot-write')
    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.fetch.mockResolvedValueOnce(graphResponse(graph))
    expect(await fetchEditorGraph('https://comfy.org/api/v1/catalog/media/wf-ro/ver-1')).toEqual(
      graph
    )
  })

  it('touches disk mtime on memory hit, guards stale rejection deletion, and prunes orphaned tmp files (P2-2)', async () => {
    const keptUrl = 'https://comfy.org/api/v1/catalog/media/wf-keep/ver-1'
    netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(100)))
    await fetchEditorGraph(keptUrl)

    const keptFile = path.join(
      cacheRoot,
      `${crypto.createHash('sha256').update(keptUrl).digest('hex')}.json`
    )
    const oldTime = new Date(1_600_000_000_000)
    fs.utimesSync(keptFile, oldTime, oldTime)
    const orphanTmp = path.join(cacheRoot, 'orphan-crash.json.12345.deadbeef.tmp')
    fs.writeFileSync(orphanTmp, '{}', 'utf8')

    expect(await fetchEditorGraph(keptUrl)).toEqual(makeGraph(100))
    await vi.waitFor(() => {
      expect(fs.statSync(keptFile).mtimeMs).toBeGreaterThan(oldTime.getTime())
    })

    const nextUrl = 'https://comfy.org/api/v1/catalog/media/wf-next/ver-1'
    netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(101)))
    await fetchEditorGraph(nextUrl)
    expect(fs.existsSync(orphanTmp)).toBe(false)

    _setEditorGraphCacheDirForTest(null)
    const raceUrl = 'https://comfy.org/api/v1/catalog/media/wf-race/ver-1'
    let rejectFirst!: (err: Error) => void
    netState.fetch.mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          rejectFirst = reject
        })
    )
    const firstPromise = fetchEditorGraph(raceUrl)
    _forgetEditorGraphsForTest({ keepDisk: true })

    netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(202)))
    const secondResult = await fetchEditorGraph(raceUrl)
    expect(secondResult).toEqual(makeGraph(202))

    rejectFirst(new Error('stale failure'))
    await expect(firstPromise).rejects.toThrow('stale failure')

    netState.fetch.mockRejectedValue(new Error('should-not-refetch'))
    expect(await fetchEditorGraph(raceUrl)).toEqual(makeGraph(202))
  })

  it('continues pruning past skipped or un-unlinkable oldest entries so disk stays within DISK_GRAPH_CACHE_LIMIT (P2-2)', async () => {
    const fileFor = (i: number) => {
      const url = `https://comfy.org/api/v1/catalog/media/wf-prune-${i}/ver-1`
      return {
        url,
        file: path.join(cacheRoot, `${crypto.createHash('sha256').update(url).digest('hex')}.json`)
      }
    }

    for (let i = 0; i < DISK_GRAPH_CACHE_LIMIT; i++) {
      const { url, file } = fileFor(i)
      netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(i)))
      await fetchEditorGraph(url)
      const ts = new Date(1_700_000_000_000 + i * 1_000)
      fs.utimesSync(file, ts, ts)
    }

    const lockedOldest = fileFor(0).file
    const nextOldest = fileFor(1).file
    const realUnlink = fs.promises.unlink.bind(fs.promises)
    const unlinkSpy = vi.spyOn(fs.promises, 'unlink').mockImplementation(async (target) => {
      if (String(target) === lockedOldest) {
        const err = new Error('EACCES') as NodeJS.ErrnoException
        err.code = 'EACCES'
        throw err
      }
      return realUnlink(target)
    })

    try {
      const overflow = fileFor(DISK_GRAPH_CACHE_LIMIT)
      netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(DISK_GRAPH_CACHE_LIMIT)))
      await fetchEditorGraph(overflow.url)
    } finally {
      unlinkSpy.mockRestore()
    }

    const remaining = fs.readdirSync(cacheRoot).filter((name) => name.endsWith('.json'))
    expect(remaining).toHaveLength(DISK_GRAPH_CACHE_LIMIT)
    expect(fs.existsSync(lockedOldest)).toBe(true)
    expect(fs.existsSync(nextOldest)).toBe(false)
  })

  it('evicts cached graph on HTTP 410 and keeps offline fallback on HTTP 404 server errors', async () => {
    const url = 'https://comfy.org/api/v1/catalog/media/wf-withdrawn/ver-1'
    const graph = makeGraph(77)
    netState.fetch.mockResolvedValueOnce(graphResponse(graph))
    expect(await fetchEditorGraph(url)).toEqual(graph)

    const diskFile = path.join(
      cacheRoot,
      `${crypto.createHash('sha256').update(url).digest('hex')}.json`
    )
    expect(fs.existsSync(diskFile)).toBe(true)

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.fetch.mockResolvedValueOnce(new Response('Not Found', { status: 404 }))
    expect(await fetchEditorGraph(url)).toEqual(graph)
    expect(fs.existsSync(diskFile)).toBe(true)

    _forgetEditorGraphsForTest({ keepDisk: true })
    netState.fetch.mockResolvedValueOnce(new Response('Gone', { status: 410 }))
    await expect(fetchEditorGraph(url)).rejects.toThrow('HTTP 410')
    expect(fs.existsSync(diskFile)).toBe(false)

    netState.online = false
    netState.fetch.mockRejectedValueOnce(new Error('offline'))
    await expect(fetchEditorGraph(url)).rejects.toThrow('offline')
  })

  it('invalidates evicted graphs even when disk unlink fails or an in-flight download resolves late', async () => {
    const lockedUrl = 'https://comfy.org/api/v1/catalog/media/wf-locked/ver-1'
    netState.fetch.mockResolvedValueOnce(graphResponse(makeGraph(88)))
    expect(await fetchEditorGraph(lockedUrl)).toEqual(makeGraph(88))

    const unlinkSpy = vi.spyOn(fs.promises, 'unlink').mockRejectedValueOnce(new Error('EACCES'))
    try {
      await evictEditorGraph(lockedUrl)
    } finally {
      unlinkSpy.mockRestore()
    }

    netState.online = false
    netState.fetch.mockRejectedValueOnce(new Error('offline'))
    await expect(fetchEditorGraph(lockedUrl)).rejects.toThrow('offline')

    netState.online = true
    const racingUrl = 'https://comfy.org/api/v1/catalog/media/wf-racing/ver-1'
    let resolveFetch!: (res: Response) => void
    netState.fetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveFetch = resolve
        })
    )
    const pendingLoad = fetchEditorGraph(racingUrl)
    await evictEditorGraph(racingUrl)
    resolveFetch(graphResponse(makeGraph(89)))
    await expect(pendingLoad).rejects.toThrow('evicted')

    const racingFile = path.join(
      cacheRoot,
      `${crypto.createHash('sha256').update(racingUrl).digest('hex')}.json`
    )
    expect(fs.existsSync(racingFile)).toBe(false)
  })
})
