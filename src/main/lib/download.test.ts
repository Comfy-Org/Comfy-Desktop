import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { setTimeout as wait } from 'node:timers/promises'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { R2_BASE_URL, R2_MIRROR_BASE_URL } from './r2Mirror'

interface FakeRequest extends EventEmitter {
  setHeader: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  followRedirect: ReturnType<typeof vi.fn>
  __url: string
  __redirect: string | undefined
}

const requests: FakeRequest[] = []
const settingsState: Record<string, unknown> = {}

vi.mock('node:timers/promises', { spy: true })

vi.mock('../settings', () => ({
  get: (key: string) => settingsState[key],
  set: (key: string, value: unknown) => {
    settingsState[key] = value
  }
}))

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() },
  net: {
    request: vi.fn((arg: string | { url: string; redirect?: string }) => {
      const req = Object.assign(new EventEmitter(), {
        setHeader: vi.fn(),
        end: vi.fn(),
        abort: vi.fn(),
        followRedirect: vi.fn(),
        __url: typeof arg === 'string' ? arg : arg.url,
        __redirect: typeof arg === 'string' ? undefined : arg.redirect
      }) as FakeRequest
      requests.push(req)
      return req
    })
  }
}))

import { download, downloadMetaPath, isDownloadComplete } from './download'
import { downloadAndExtract } from './installer'
import { createCache } from './cache'
import { init } from './i18n'
import { install } from '../sources/standalone/install'
import { emit } from './telemetry'

vi.mock('./telemetry', () => ({ emit: vi.fn() }))

function makeResponse(
  statusCode: number,
  body: Buffer | string,
  headers: Record<string, string | string[]> = {}
): EventEmitter & { statusCode: number; headers: Record<string, string | string[]> } {
  const res = Object.assign(new EventEmitter(), { statusCode, headers })
  const buf = typeof body === 'string' ? Buffer.from(body) : body
  if (!headers['content-length']) headers['content-length'] = String(buf.length)
  setImmediate(() => {
    res.emit('data', buf)
    res.emit('end')
  })
  return res
}

const PRIMARY_BIN = `${R2_BASE_URL}/linux-nvidia/v0.20.1-env1/bundle.7z`
const MIRROR_BIN = `${R2_MIRROR_BASE_URL}/linux-nvidia/v0.20.1-env1/bundle.7z`

describe('download — R2 mirror fallback for binaries', () => {
  let tmpDir: string

  beforeEach(() => {
    requests.length = 0
    for (const k of Object.keys(settingsState)) delete settingsState[k]
    settingsState['useChineseMirrors'] = true
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-test-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('retries against the mirror when the primary connection errors before any bytes arrive', async () => {
    const dest = path.join(tmpDir, 'bundle.7z')
    const p = download(PRIMARY_BIN, dest, null)
    requests[0]!.emit('error', new Error('ECONNRESET'))
    await new Promise((r) => setImmediate(r))
    expect(requests[1]?.__url).toBe(MIRROR_BIN)
    const body = Buffer.from('mirror-served-bytes')
    requests[1]!.emit('response', makeResponse(200, body))
    await expect(p).resolves.toBe(dest)
    expect(fs.readFileSync(dest, 'utf-8')).toBe('mirror-served-bytes')
  })

  it('retries against the mirror when the primary responds with HTTP error and no bytes have been received', async () => {
    const dest = path.join(tmpDir, 'bundle.7z')
    const p = download(PRIMARY_BIN, dest, null)
    requests[0]!.emit('response', makeResponse(503, ''))
    await new Promise((r) => setImmediate(r))
    expect(requests[1]?.__url).toBe(MIRROR_BIN)
    requests[1]!.emit('response', makeResponse(200, Buffer.from('ok-via-mirror')))
    await expect(p).resolves.toBe(dest)
    expect(fs.readFileSync(dest, 'utf-8')).toBe('ok-via-mirror')
  })

  it('rejects with the primary error when both legs fail', async () => {
    const dest = path.join(tmpDir, 'bundle.7z')
    const p = download(PRIMARY_BIN, dest, null)
    requests[0]!.emit('error', new Error('PRIMARY_DOWN'))
    await new Promise((r) => setImmediate(r))
    requests[1]!.emit('error', new Error('MIRROR_DOWN'))
    await expect(p).rejects.toThrow(/PRIMARY_DOWN/)
  })

  it('does not retry the mirror for URLs outside the R2 namespace', async () => {
    const dest = path.join(tmpDir, 'other.7z')
    const p = download('https://example.com/other.7z', dest, null)
    requests[0]!.emit('error', new Error('NETWORK_DOWN'))
    await expect(p).rejects.toThrow(/NETWORK_DOWN/)
    expect(requests.length).toBe(1)
  })

  it('does NOT retry the mirror when useChineseMirrors is off (avoids thundering-herd on R2 blips)', async () => {
    settingsState['useChineseMirrors'] = false
    const dest = path.join(tmpDir, 'bundle.7z')
    const p = download(PRIMARY_BIN, dest, null)
    requests[0]!.emit('error', new Error('R2_BLIP'))
    await expect(p).rejects.toThrow(/R2_BLIP/)
    expect(requests.length).toBe(1)
  })

  it('does not retry the mirror when the recursive _skipMirror is set (no bounce-back)', async () => {
    const dest = path.join(tmpDir, 'bundle.7z')
    const p = download(MIRROR_BIN, dest, null, { _skipMirror: true } as unknown as {
      _skipMirror: boolean
    })
    requests[0]!.emit('error', new Error('SECOND_DOWN'))
    await expect(p).rejects.toThrow(/SECOND_DOWN/)
    expect(requests.length).toBe(1)
  })
})

describe('download — no-progress watchdog', () => {
  let tmpDir: string
  const URL = 'https://huggingface.co/x/model.safetensors'

  beforeEach(() => {
    requests.length = 0
    for (const k of Object.keys(settingsState)) delete settingsState[k]
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-stall-'))
    vi.useFakeTimers()
  })

  afterEach(() => {
    vi.useRealTimers()
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function openStreaming(req: FakeRequest, totalLen: number): EventEmitter {
    const res = Object.assign(new EventEmitter(), {
      statusCode: 200,
      headers: { 'content-length': String(totalLen) } as Record<string, string>
    })
    req.emit('response', res)
    return res
  }

  it('aborts and rejects when no bytes arrive within idleTimeoutMs', async () => {
    const dest = path.join(tmpDir, 'model.safetensors')
    const p = download(URL, dest, null, { idleTimeoutMs: 1000 })
    const rejection = expect(p).rejects.toThrow(/stalled/i)
    const res = openStreaming(requests[0]!, 100)
    res.emit('data', Buffer.from('ab'))
    await vi.advanceTimersByTimeAsync(1000)
    await rejection
    expect(requests[0]!.abort).toHaveBeenCalled()
  })

  it('preserves idleTimeoutMs across redirects', async () => {
    const dest = path.join(tmpDir, 'redirected.safetensors')
    const p = download(URL, dest, null, { idleTimeoutMs: 150 })
    const rejection = expect(p).rejects.toThrow('Download stalled: no data for 0s')
    requests[0]!.emit('redirect', 302, 'GET', `${URL}?redirected=1`)
    expect(requests[0]!.followRedirect).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(0)
    openStreaming(requests[0]!, 100)
    await vi.advanceTimersByTimeAsync(150)
    await rejection
    expect(requests[0]!.abort).toHaveBeenCalled()
  })

  it('does not fire while bytes keep arriving (timer rearms per chunk)', async () => {
    const dest = path.join(tmpDir, 'model.safetensors')
    const body = Buffer.from('hello world bytes!!!')
    const p = download(URL, dest, null, { idleTimeoutMs: 1000, expectedSize: body.length })
    const res = openStreaming(requests[0]!, body.length)
    for (const ch of [body.subarray(0, 7), body.subarray(7, 14), body.subarray(14)]) {
      res.emit('data', ch)
      await vi.advanceTimersByTimeAsync(800)
    }
    res.emit('end')
    await vi.advanceTimersByTimeAsync(0)
    await expect(p).resolves.toBe(dest)
    expect(requests[0]!.abort).not.toHaveBeenCalled()
  })
})

describe('download URL policy', () => {
  let tmpDir: string

  beforeEach(() => {
    requests.length = 0
    for (const k of Object.keys(settingsState)) delete settingsState[k]
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'download-policy-'))
  })

  afterEach(() => {
    fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  it('rejects a redirect that violates the caller URL policy', async () => {
    const dest = path.join(tmpDir, 'artifact.tar.gz')
    const validateUrl = (url: string): boolean => new URL(url).protocol === 'https:'
    const result = download('https://storage.example/artifact', dest, null, { validateUrl })
    requests[0]!.emit('redirect', 302, 'GET', 'http://storage.example/artifact')

    await expect(result).rejects.toThrow(/not allowed/i)
    expect(requests).toHaveLength(1)
    expect(requests[0]!.followRedirect).not.toHaveBeenCalled()
    expect(requests[0]!.abort).toHaveBeenCalled()
  })

  it('handles redirects itself instead of letting Chromium follow them', async () => {
    const dest = path.join(tmpDir, 'artifact.bin')
    void download('https://storage.example/artifact', dest, null).catch(() => {})
    expect(requests[0]!.__redirect).toBe('manual')
  })

  it('applies the baseline policy to the first URL when the caller supplies none', async () => {
    const dest = path.join(tmpDir, 'artifact.bin')
    await expect(download('file:///etc/passwd', dest, null)).rejects.toThrow(/not allowed/i)
    await expect(download('http://169.254.169.254/latest/meta-data/', dest, null)).rejects.toThrow(
      /not allowed/i
    )
    expect(requests).toHaveLength(0)
  })

  it.each([
    ['instance metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['embedded credentials', 'https://user:pw@cdn.example/artifact'],
    ['non-http scheme', 'file:///etc/passwd'],
    ['HTTPS to HTTP downgrade', 'http://cdn.example/artifact']
  ])('refuses a redirect hop to %s with the baseline policy', async (_label, hop) => {
    const dest = path.join(tmpDir, 'artifact.bin')
    const result = download('https://storage.example/artifact', dest, null)
    requests[0]!.emit('redirect', 302, 'GET', hop)
    await expect(result).rejects.toThrow('Download failed: redirected to a URL that is not allowed')
    expect(requests[0]!.followRedirect).not.toHaveBeenCalled()
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('checks every hop and keeps the original URL as the resume identity', async () => {
    const dest = path.join(tmpDir, 'artifact.bin')
    const seen: string[] = []
    const validateUrl = (url: string): boolean => {
      seen.push(url)
      return !url.includes('blocked')
    }
    const result = download('https://storage.example/artifact', dest, null, { validateUrl })
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', 'https://cdn.example/hop/1')
    req.emit('redirect', 302, 'GET', 'https://cdn.example/hop/2')
    expect(req.followRedirect).toHaveBeenCalledTimes(2)
    req.emit('redirect', 302, 'GET', 'https://cdn.example/blocked')
    await expect(result).rejects.toThrow(/not allowed/i)
    expect(seen).toEqual([
      'https://storage.example/artifact',
      'https://cdn.example/hop/1',
      'https://cdn.example/hop/2',
      'https://cdn.example/blocked'
    ])
  })

  it('follows a permitted redirect on the same request and completes', async () => {
    const dest = path.join(tmpDir, 'artifact.bin')
    const result = download('https://storage.example/artifact', dest, null)
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', 'https://cdn.example/blob')
    req.emit('response', makeResponse(200, 'payload'))
    await expect(result).resolves.toBe(dest)
    expect(requests).toHaveLength(1)
    expect(fs.readFileSync(dest, 'utf-8')).toBe('payload')
  })

  it('fails after too many redirects', async () => {
    const dest = path.join(tmpDir, 'artifact.bin')
    const result = download('https://storage.example/artifact', dest, null, { _maxRedirects: 2 })
    const req = requests[0]!
    for (let i = 0; i < 3; i++) req.emit('redirect', 302, 'GET', `https://cdn.example/hop/${i}`)
    await expect(result).rejects.toThrow('Download failed: too many redirects')
    expect(req.followRedirect).toHaveBeenCalledTimes(2)
  })
})

describe('installer archive transfers', () => {
  const url = PRIMARY_BIN
  let root: string
  let dest: string
  let controller: AbortController
  const sendProgress = vi.fn()
  const extract = vi.fn(async () => {})
  const onPhase = vi.fn()

  beforeEach(() => {
    requests.length = 0
    vi.clearAllMocks()
    settingsState['useChineseMirrors'] = false
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'installer-resume-'))
    dest = path.join(root, 'cache', 'bundle.7z')
    controller = new AbortController()
    init('en')
    vi.mocked(wait).mockReset().mockResolvedValue(undefined)
  })

  afterEach(() => {
    controller.abort()
    vi.useRealTimers()
    fs.rmSync(root, { recursive: true, force: true })
  })

  function context() {
    return {
      download,
      cache: createCache(root, 2),
      sendProgress,
      extract,
      onPhase,
      signal: controller.signal
    }
  }

  function start(expectedSize?: number) {
    const transfer = downloadAndExtract(url, root, 'cache', context(), expectedSize)
    transfer.catch(() => {})
    return transfer
  }

  function respond(
    offset = 0,
    headers: Record<string, string | string[] | undefined> = {}
  ): EventEmitter {
    const response = Object.assign(new EventEmitter(), {
      statusCode: offset ? 206 : 200,
      headers: {
        etag: '"archive"',
        'content-length': String(10 - offset),
        ...(offset ? { 'content-range': `bytes ${offset}-9/10` } : {}),
        ...headers
      }
    })
    requests.at(-1)!.emit('response', response)
    return response
  }

  async function reconnect(ms = 2000) {
    const previous = requests.length
    await vi.waitFor(() => expect(requests).toHaveLength(previous + 1), { interval: 5 })
    expect(wait).toHaveBeenLastCalledWith(ms, undefined, { signal: controller.signal })
    return requests.at(-1)!
  }

  function interrupt(offset = 0, bytes = '1234', message = 'net::ERR_CONNECTION_RESET') {
    const stream = respond(offset)
    stream.emit('data', Buffer.from(bytes))
    stream.emit('error', new Error(message))
    return stream
  }

  function finish(offset: number, bytes: string) {
    const stream = respond(offset)
    stream.emit('data', Buffer.from(bytes))
    stream.emit('end')
  }

  it('gives each split archive part its own retry budget and reports unique reused bytes once', async () => {
    const files = ['bundle.7z.001', 'bundle.7z.002'].map((filename) => ({
      url: `https://dl.example/${filename}`,
      filename,
      size: 10
    }))
    const transfer = install(
      {
        id: 'instance',
        sourceId: 'standalone',
        name: 'Test build',
        createdAt: new Date().toISOString(),
        variant: 'nvidia',
        releaseTag: 'v1',
        installPath: root,
        downloadFiles: files
      },
      context()
    )
    interrupt(0, '1234', 'net::ERR_CONTENT_LENGTH_MISMATCH')
    await reconnect()
    interrupt(4, '56', 'net::ERR_HTTP2_PROTOCOL_ERROR')
    await reconnect(10000)
    interrupt(6, '78', 'net::ERR_CONNECTION_CLOSED')
    const last = await reconnect(30000)
    expect(last.setHeader).toHaveBeenCalledWith('Range', 'bytes=8-')
    finish(8, '90')
    await vi.waitFor(() => expect(requests).toHaveLength(5), { interval: 5 })
    interrupt(0, 'ab')
    await reconnect()
    expect(sendProgress).toHaveBeenLastCalledWith('download', {
      percent: 60,
      status: 'Reconnecting…'
    })
    expect(extract).not.toHaveBeenCalled()
    finish(2, 'cdefghij')
    await transfer
    expect(requests.map((req) => req.__url)).toEqual([
      ...Array(4).fill(files[0]!.url),
      files[1]!.url,
      files[1]!.url
    ])
    const paths = files.map((file) => path.join(root, 'v1_nvidia', file.filename))
    expect(paths.map((file) => fs.readFileSync(file, 'utf8'))).toEqual(['1234567890', 'abcdefghij'])
    expect(extract).toHaveBeenCalledTimes(1)
    expect(extract).toHaveBeenCalledWith(paths[0], root, expect.any(Function), {
      signal: controller.signal
    })
    const phase = { installation_id: 'instance', variant: 'nvidia', phase: 'download' }
    expect(vi.mocked(emit).mock.calls.filter(([, props]) => props?.phase === 'download')).toEqual([
      ['comfy.platform.install.phase', { ...phase, status: 'start' }],
      [
        'comfy.platform.install.phase',
        {
          ...phase,
          status: 'end',
          duration_ms: expect.any(Number),
          auto_resume_attempts: 4,
          auto_resume_bytes: 10
        }
      ]
    ])
  })

  it('ignores paired request and response errors without racing a new mirror download', async () => {
    settingsState['useChineseMirrors'] = true
    const transfer = start()
    const first = interrupt()
    requests[0]!.emit('error', new Error('net::ERR_CONNECTION_RESET'))
    first.emit('end')
    const next = await reconnect()
    expect(sendProgress).toHaveBeenLastCalledWith('download', {
      percent: 40,
      status: 'Reconnecting…'
    })
    expect(next.__url).toBe(url)
    expect(next.setHeader).toHaveBeenCalledWith('If-Range', '"archive"')
    expect(next.setHeader).toHaveBeenCalledWith('Range', 'bytes=4-')
    const rest = respond(4)
    first.emit('data', Buffer.from('junk'))
    first.emit('error', new Error('net::ERR_CONNECTION_CLOSED'))
    rest.emit('data', Buffer.from('567890'))
    expect(sendProgress).toHaveBeenLastCalledWith('download', {
      percent: 100,
      status: expect.stringContaining('Downloading…')
    })
    rest.emit('end')
    await transfer
    expect(requests).toHaveLength(2)
    expect(fs.readFileSync(dest, 'utf8')).toBe('1234567890')
    expect(isDownloadComplete(dest)).toBe(true)
    expect(extract).toHaveBeenCalledTimes(1)
    expect(onPhase.mock.calls.filter(([phase]) => phase === 'download')).toEqual([
      ['download', 'start', undefined],
      [
        'download',
        'end',
        { durationMs: expect.any(Number), autoResumeAttempts: 1, autoResumeBytes: 4 }
      ]
    ])
  })

  it('stops after three more drops without progress and leaves a resumable prefix', async () => {
    const transfer = start()
    interrupt()
    for (const delay of [2000, 10000, 30000]) {
      const next = await reconnect(delay)
      expect(next.setHeader).toHaveBeenCalledWith('Range', 'bytes=4-')
      next.emit('error', new Error('net::ERR_CONNECTION_CLOSED'))
    }
    await expect(transfer).rejects.toThrow('net::ERR_CONNECTION_CLOSED')
    expect(wait).toHaveBeenCalledTimes(3)
    expect(requests).toHaveLength(4)
    expect(onPhase).toHaveBeenLastCalledWith(
      'download',
      'error',
      expect.objectContaining({ autoResumeAttempts: 3 })
    )
    expect(isDownloadComplete(dest)).toBe(false)
    const manual = start()
    expect(requests[4]!.setHeader).toHaveBeenCalledWith('Range', 'bytes=4-')
    finish(4, '567890')
    await manual
    expect(fs.readFileSync(dest, 'utf8')).toBe('1234567890')
  })

  it('continues a stalled stream and preserves the last percentage while waiting', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    init('zh')
    const transfer = start()
    const response = respond()
    response.emit('data', Buffer.from('1234'))
    await vi.advanceTimersByTimeAsync(60_000)
    await vi.waitFor(() => expect(requests).toHaveLength(2), { interval: 5 })
    expect(requests[0]!.abort).toHaveBeenCalledOnce()
    expect(sendProgress).toHaveBeenLastCalledWith('download', {
      percent: 40,
      status: '正在重新连接…'
    })
    finish(4, '567890')
    await transfer
    expect(fs.readFileSync(dest, 'utf8')).toBe('1234567890')
  })

  it('keeps the file lock while reconnecting and cancels the wait without starting an attempt', async () => {
    vi.mocked(wait).mockReset()
    const transfer = start()
    interrupt()
    await vi.waitFor(() => expect(wait).toHaveBeenCalledOnce(), { interval: 5 })
    const other = downloadAndExtract(url, root, 'cache', { ...context(), signal: undefined })
    expect(sendProgress).toHaveBeenLastCalledWith(
      'download',
      expect.objectContaining({ status: expect.stringContaining('Waiting for another build') })
    )
    controller.abort()
    await expect(transfer).rejects.toThrow('Download cancelled')
    expect(onPhase).toHaveBeenCalledWith('download', 'error', {
      durationMs: expect.any(Number),
      error: expect.any(Error)
    })
    await vi.waitFor(() => expect(requests).toHaveLength(2), { interval: 5 })
    finish(4, '567890')
    await other
    expect(extract).toHaveBeenCalledTimes(1)
  })

  it('does not expose a cancelled response as complete even if all bytes reached disk', async () => {
    const transfer = start()
    interrupt()
    const next = await reconnect()
    const response = respond(4)
    response.emit('data', Buffer.from('567890'))
    controller.abort()
    response.emit('end')
    await expect(transfer).rejects.toThrow('Download cancelled')
    expect(next.abort).toHaveBeenCalledOnce()
    expect(isDownloadComplete(dest)).toBe(false)
    expect(extract).not.toHaveBeenCalled()
    controller = new AbortController()
    const manual = start()
    expect(requests[2]!.setHeader).not.toHaveBeenCalledWith('Range', expect.anything())
    finish(0, 'abcdefghij')
    await manual
    expect(fs.readFileSync(dest, 'utf8')).toBe('abcdefghij')
  })

  it.each([
    ['no bytes', '', {}],
    ['missing ETag', '1234', { etag: undefined }],
    ['weak ETag', '1234', { etag: 'W/"archive"' }],
    ['malformed ETag', '1234', { etag: 'archive' }],
    ['unknown length', '1234', { 'content-length': undefined }],
    ['encoded bytes', '1234', { 'content-encoding': 'gzip' }]
  ] as const)('does not reconnect after a drop with %s', async (_label, bytes, headers) => {
    const transfer = start()
    const response = respond(0, headers)
    if (bytes) response.emit('data', Buffer.from(bytes))
    response.emit('error', new Error('net::ERR_CONNECTION_RESET'))
    await expect(transfer).rejects.toThrow('net::ERR_CONNECTION_RESET')
    expect(wait).not.toHaveBeenCalled()
    expect(isDownloadComplete(dest)).toBe(false)
  })

  it.each([
    'net::ERR_CERT_AUTHORITY_INVALID',
    'net::ERR_PROXY_CONNECTION_FAILED',
    'net::ERR_FAILED'
  ])('fails immediately on %s', async (message) => {
    const transfer = start()
    interrupt(0, '1234', message)
    await expect(transfer).rejects.toThrow(message)
    expect(wait).not.toHaveBeenCalled()
    expect(extract).not.toHaveBeenCalled()
  })

  it('never starts a full download or exposes the partial if its marker vanishes during backoff', async () => {
    vi.mocked(wait).mockImplementationOnce(async () => fs.unlinkSync(downloadMetaPath(dest)))
    const transfer = start()
    interrupt()
    await expect(transfer).rejects.toThrow('partial file changed')
    expect(requests).toHaveLength(1)
    expect(isDownloadComplete(dest)).toBe(false)
  })

  it('fails on disk errors before writing unmarked bytes', async () => {
    const transfer = start()
    fs.mkdirSync(downloadMetaPath(dest))
    finish(0, '1234567890')
    await expect(transfer).rejects.toThrow()
    expect(wait).not.toHaveBeenCalled()
    expect(fs.existsSync(dest)).toBe(false)
  })

  it('fails on a size mismatch from the initial response', async () => {
    const transfer = start(20)
    respond()
    await expect(transfer).rejects.toThrow('Download size mismatch')
    expect(wait).not.toHaveBeenCalled()
  })

  it('does not change retry behavior for ordinary downloads', async () => {
    const transfer = download(url, dest, null)
    interrupt()
    await expect(transfer).rejects.toThrow('net::ERR_CONNECTION_RESET')
    expect(wait).not.toHaveBeenCalled()
  })

  it.each([200, 403, 416, 503])('never accepts an automatic HTTP %i restart', async (status) => {
    const transfer = start()
    interrupt()
    const next = await reconnect()
    next.emit('response', makeResponse(status, 'abcdefghij'))
    await expect(transfer).rejects.toThrow()
    expect(next.abort).toHaveBeenCalledOnce()
    expect(requests).toHaveLength(2)
    expect(isDownloadComplete(dest)).toBe(false)
    expect(extract).not.toHaveBeenCalled()
  })

  it('checks the URL policy on a redirected continuation', async () => {
    const transfer = start()
    interrupt()
    const next = await reconnect()
    next.emit('redirect', 302, 'GET', 'http://169.254.169.254/')
    await expect(transfer).rejects.toThrow('not allowed')
    expect(next.followRedirect).not.toHaveBeenCalled()
    expect(requests).toHaveLength(2)
  })

  it('allows a manual 200 to replace the partial from the beginning', async () => {
    const transfer = start()
    interrupt(0, '1234', 'net::ERR_FAILED')
    await expect(transfer).rejects.toThrow()
    const retry = start()
    expect(requests[1]!.setHeader).toHaveBeenCalledWith('Range', 'bytes=4-')
    finish(0, 'abcdefghij')
    await retry
    expect(fs.readFileSync(dest, 'utf8')).toBe('abcdefghij')
  })

  it('rejects a changed ETag even if the server accepted the automatic If-Range', async () => {
    const transfer = start()
    interrupt()
    await reconnect()
    const response = respond(4, { etag: '"changed"' })
    response.emit('data', Buffer.from('abcdef'))
    response.emit('end')
    await expect(transfer).rejects.toThrow('invalid response')
    expect(isDownloadComplete(dest)).toBe(false)
    expect(extract).not.toHaveBeenCalled()
  })

  it.each([
    { etag: '"new"' },
    { etag: ['"archive"', '"changed"'] },
    { 'content-encoding': 'gzip' },
    { 'content-range': 'bytes 3-8/10' },
    { 'content-range': 'bytes 4-9/11' },
    { 'content-length': '7' }
  ])('refuses an unverified manual 206 %j and permits a clean manual retry', async (headers) => {
    fs.mkdirSync(path.dirname(dest))
    fs.writeFileSync(dest, '1234')
    fs.writeFileSync(
      downloadMetaPath(dest),
      JSON.stringify({ url, etag: '"archive"', expectedSize: 10 })
    )
    const transfer = start()
    const stream = respond(4, headers)
    stream.emit('data', Buffer.from('ABCDEF'))
    stream.emit('end')
    await expect(transfer).rejects.toThrow()
    expect(isDownloadComplete(dest)).toBe(false)
    expect(extract).not.toHaveBeenCalled()
    const retry = start()
    expect(requests[1]!.setHeader).not.toHaveBeenCalledWith('Range', expect.anything())
    requests[1]!.emit('response', makeResponse(200, 'abcdefghij'))
    await retry
    expect(fs.readFileSync(dest, 'utf8')).toBe('abcdefghij')
  })
})
