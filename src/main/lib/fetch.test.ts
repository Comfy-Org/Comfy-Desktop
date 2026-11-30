import { EventEmitter } from 'events'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { R2_BASE_URL, R2_MIRROR_BASE_URL } from './r2Mirror'

vi.mock('./paths', () => ({ cacheDir: () => '/tmp/desktop-test-cache' }))
vi.mock('./safe-file', () => ({ writeFileSafe: vi.fn() }))

interface FakeRequest extends EventEmitter {
  setHeader: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  __url: string
  __headers: Record<string, string>
}

const requests: FakeRequest[] = []

vi.mock('electron', () => ({
  net: {
    request: vi.fn((opts: { url: string }) => {
      const headers: Record<string, string> = {}
      const req = Object.assign(new EventEmitter(), {
        setHeader: vi.fn((k: string, v: string) => {
          headers[k] = v
        }),
        end: vi.fn(),
        __url: opts.url,
        __headers: headers
      }) as FakeRequest
      requests.push(req)
      return req
    })
  }
}))

import { _resetCacheForTest, fetchJSON, forgetCachedResponses } from './fetch'
import { writeFileSafe } from './safe-file'

function makeResponse(
  statusCode: number,
  body: string,
  headers: Record<string, string> = {}
): EventEmitter & { statusCode: number; headers: Record<string, string> } {
  const res = Object.assign(new EventEmitter(), { statusCode, headers })
  setImmediate(() => {
    res.emit('data', body)
    res.emit('end')
  })
  return res
}

const PRIMARY = `${R2_BASE_URL}/latest.json`
const MIRROR = `${R2_MIRROR_BASE_URL}/latest.json`

describe('fetchJSON — happy path preserved by refactor', () => {
  beforeEach(() => {
    requests.length = 0
    _resetCacheForTest()
  })

  it('returns primary body on 200', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('response', makeResponse(200, '{"ok":true}', { etag: '"v1"' }))
    await expect(p).resolves.toEqual({ ok: true })
    expect(requests.length).toBe(1)
  })

  it('rejects with the primary HTTP error when the mirror retry also fails, no cached fallback', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('response', makeResponse(500, ''))
    await new Promise((r) => setImmediate(r))
    expect(requests[1]?.__url).toBe(MIRROR)
    requests[1]!.emit('error', new Error('mirror down'))
    await expect(p).rejects.toThrow(/HTTP 500/)
  })

  it('rejects with the primary parse error when the mirror retry also fails, no cached fallback', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('response', makeResponse(200, '{not valid'))
    await new Promise((r) => setImmediate(r))
    expect(requests[1]?.__url).toBe(MIRROR)
    requests[1]!.emit('error', new Error('mirror down'))
    await expect(p).rejects.toThrow(/Invalid JSON/)
  })
})

describe('fetchJSON — mirror fallback semantics', () => {
  beforeEach(() => {
    requests.length = 0
    _resetCacheForTest()
  })

  it('retries the mirror when the primary connection errors', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('error', new Error('ECONNRESET'))
    await new Promise((r) => setImmediate(r))
    expect(requests[1]?.__url).toBe(MIRROR)
    requests[1]!.emit('response', makeResponse(200, '{"from":"mirror"}'))
    await expect(p).resolves.toEqual({ from: 'mirror' })
  })

  it('does NOT send the primary If-None-Match to the mirror', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('response', makeResponse(500, ''))
    await new Promise((r) => setImmediate(r))
    const mirrorReq = requests[1]!
    expect(mirrorReq.__url).toBe(MIRROR)
    expect(mirrorReq.__headers['If-None-Match']).toBeUndefined()
    mirrorReq.emit('response', makeResponse(200, '{"ok":true}', { etag: '"mirror-etag"' }))
    await expect(p).resolves.toEqual({ ok: true })
  })

  it('rejects with the primary error when both legs fail and no cache exists', async () => {
    const p = fetchJSON(PRIMARY)
    requests[0]!.emit('error', new Error('PRIMARY_DOWN'))
    await new Promise((r) => setImmediate(r))
    requests[1]!.emit('error', new Error('MIRROR_DOWN'))
    await expect(p).rejects.toThrow(/PRIMARY_DOWN/)
  })

  it('does not retry the mirror for URLs outside the R2 namespace', async () => {
    const p = fetchJSON('https://api.github.com/repos/x/y/releases')
    requests[0]!.emit('error', new Error('NETWORK_DOWN'))
    await expect(p).rejects.toThrow(/NETWORK_DOWN/)
    expect(requests.length).toBe(1)
  })
})

describe('fetchJSON — mirror is not allowed to poison the cache', () => {
  beforeEach(() => {
    requests.length = 0
    _resetCacheForTest()
  })

  it('does NOT write a cache entry when the response came from the mirror', async () => {
    const p1 = fetchJSON(PRIMARY)
    requests[0]!.emit('error', new Error('PRIMARY_DOWN'))
    await new Promise((r) => setImmediate(r))
    requests[1]!.emit('response', makeResponse(200, '{"v":1}', { etag: '"mirror-etag-1"' }))
    await expect(p1).resolves.toEqual({ v: 1 })

    requests.length = 0
    const p2 = fetchJSON(PRIMARY)
    expect(requests[0]!.__headers['If-None-Match']).toBeUndefined()
    requests[0]!.emit('response', makeResponse(200, '{"v":2}', { etag: '"primary-etag"' }))
    await expect(p2).resolves.toEqual({ v: 2 })
  })

  it('DOES write a cache entry when the response came from the primary', async () => {
    const p1 = fetchJSON(PRIMARY)
    requests[0]!.emit('response', makeResponse(200, '{"v":1}', { etag: '"primary-etag-1"' }))
    await p1

    requests.length = 0
    const p2 = fetchJSON(PRIMARY)
    expect(requests[0]!.__headers['If-None-Match']).toBe('"primary-etag-1"')
    requests[0]!.emit('response', makeResponse(304, ''))
    await expect(p2).resolves.toEqual({ v: 1 })
  })
})

describe('fetchJSON — responses it is asked not to keep', () => {
  const OTHER = `${R2_BASE_URL}/other.json`

  beforeEach(() => {
    requests.length = 0
    _resetCacheForTest()
    vi.mocked(writeFileSafe).mockClear()
  })

  async function fetchWithEtag(url: string, etag: string, opts?: { remember?: boolean }) {
    const pending = fetchJSON(url, opts)
    requests.at(-1)!.emit('response', makeResponse(200, '{"v":1}', { etag }))
    await pending
  }

  function revalidates(url: string): string | undefined {
    requests.length = 0
    void fetchJSON(url).catch(() => {})
    return requests[0]!.__headers['If-None-Match']
  }

  it('does not keep a response fetched with remember: false', async () => {
    await fetchWithEtag(PRIMARY, '"not-kept"', { remember: false })

    expect(writeFileSafe).not.toHaveBeenCalled()
    expect(revalidates(PRIMARY)).toBeUndefined()
  })

  it('forgets only the kept responses that match, and saves the smaller cache', async () => {
    await fetchWithEtag(PRIMARY, '"forgotten"')
    await fetchWithEtag(OTHER, '"kept"')
    vi.mocked(writeFileSafe).mockClear()

    forgetCachedResponses((url) => url === PRIMARY)

    expect(writeFileSafe).toHaveBeenCalledOnce()
    expect(revalidates(PRIMARY)).toBeUndefined()
    expect(revalidates(OTHER)).toBe('"kept"')
  })

  it('leaves the cache file alone when nothing matches', async () => {
    await fetchWithEtag(OTHER, '"kept"')
    vi.mocked(writeFileSafe).mockClear()

    forgetCachedResponses(() => false)

    expect(writeFileSafe).not.toHaveBeenCalled()
  })
})
