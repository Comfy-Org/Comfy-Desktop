import { createHash } from 'crypto'
import { EventEmitter } from 'events'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { R2_BASE_URL, R2_MIRROR_BASE_URL } from './r2Mirror'
import {
  readStagedMeta,
  stagingMetaPathFor,
  stagingPathFor,
  writeStagedMeta,
  type StagedDownloadMeta
} from './modelDownloadStaging'

interface FakeRequest extends EventEmitter {
  setHeader: ReturnType<typeof vi.fn>
  end: ReturnType<typeof vi.fn>
  abort: ReturnType<typeof vi.fn>
  followRedirect: ReturnType<typeof vi.fn>
  __url: string
  __options: Record<string, unknown>
}

const requests: FakeRequest[] = []
const settingsState: Record<string, unknown> = {}
const sparseFlag = { needed: false, mark: vi.fn<(filePath: string) => Promise<boolean>>() }

vi.mock('./modelDownloadSparse', () => ({
  stagingNeedsSparseFlag: () => sparseFlag.needed,
  markSparse: (filePath: string) => sparseFlag.mark(filePath)
}))

vi.mock('../settings', () => ({
  get: (key: string) => settingsState[key],
  set: (key: string, value: unknown) => {
    settingsState[key] = value
  }
}))

vi.mock('electron', () => ({
  session: {
    fromPartition: vi.fn((partition: string) => ({ __partition: partition }))
  },
  net: {
    request: vi.fn((options: { url: string } & Record<string, unknown>) => {
      const req = Object.assign(new EventEmitter(), {
        setHeader: vi.fn(),
        end: vi.fn(),
        abort: vi.fn(),
        followRedirect: vi.fn(),
        __url: options.url,
        __options: options
      }) as FakeRequest
      requests.push(req)
      return req
    })
  }
}))

import { startModelTransfer, type ModelTransferOptions } from './modelDownloadTransport'
import { isGatedDownloadError } from './huggingFaceGate'
import { DEFAULT_SEGMENT_TUNING, planSegments, type SegmentTuning } from './modelDownloadSegments'
import { DISK_SPACE_RESERVE_BYTES, SPACE_PAUSE_RETENTION_MS } from './modelDownloadSpace'
import { isSecurePublicDownloadUrl } from './downloadUrlPolicy'

interface FakeResponse extends EventEmitter {
  statusCode: number
  headers: Record<string, string | string[]>
  pause: ReturnType<typeof vi.fn>
  resume: ReturnType<typeof vi.fn>
}

function makeResponse(
  statusCode: number,
  headers: Record<string, string | string[]> = {}
): FakeResponse {
  return Object.assign(new EventEmitter(), {
    statusCode,
    headers,
    pause: vi.fn(),
    resume: vi.fn()
  }) as FakeResponse
}

async function flush(turns = 4): Promise<void> {
  for (let i = 0; i < turns; i++) {
    await new Promise((r) => setImmediate(r))
  }
}

const URL_MAIN = 'https://example.com/models/model.safetensors'

let tmpDir: string
let finalPath: string

function baseOpts(overrides: Partial<ModelTransferOptions> = {}): ModelTransferOptions {
  return {
    url: URL_MAIN,
    finalPath,
    directory: 'checkpoints',
    filename: 'model.safetensors',
    ...overrides
  }
}

function stagedMeta(overrides: Partial<StagedDownloadMeta> = {}): StagedDownloadMeta {
  return {
    version: 2,
    url: URL_MAIN,
    responseUrlSha256: createHash('sha256')
      .update(overrides.url ?? URL_MAIN)
      .digest('hex'),
    expectedSize: 10,
    etag: '"v1"',
    directory: 'checkpoints',
    filename: 'model.safetensors',
    ...overrides
  }
}

function headerCalls(req: FakeRequest): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [name, value] of req.setHeader.mock.calls as [string, string][]) {
    out[name] = value
  }
  return out
}

const diskFullMessage = 'Disk full. Free up space and try again.'

function diskFullError(): NodeJS.ErrnoException {
  return Object.assign(new Error('no space left on device'), { code: 'ENOSPC' })
}

function failNextWrite(error: NodeJS.ErrnoException): void {
  vi.spyOn(fs, 'write').mockImplementationOnce((...args) => {
    const callback = args.at(-1) as (error: Error, written: number) => void
    setImmediate(callback, error, 0)
  })
}

function writeOnlyFirstByte(): number[] {
  const requestedLengths: number[] = []
  const realWrite = fs.write
  vi.spyOn(fs, 'write').mockImplementation(((...args: unknown[]) => {
    const [fd, buffer, offset, length, position, callback] = args as [
      number,
      Buffer,
      number,
      number,
      number | null,
      (error: Error | null, written: number, buffer: Buffer) => void
    ]
    requestedLengths.push(length)
    realWrite(fd, buffer, offset, 1, position, (error) => callback(error, length, buffer))
  }) as never)
  return requestedLengths
}

function expectStagingRemoved(): void {
  expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  expect(fs.existsSync(stagingMetaPathFor(finalPath) + '.tmp')).toBe(false)
}

beforeEach(() => {
  requests.length = 0
  for (const k of Object.keys(settingsState)) delete settingsState[k]
  sparseFlag.needed = false
  sparseFlag.mark.mockReset()
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-transport-test-'))
  finalPath = path.join(tmpDir, 'checkpoints', 'model.safetensors')
})

afterEach(() => {
  vi.restoreAllMocks()
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

describe('completion', () => {
  it('stages bytes in .part, then atomically finalizes and removes the sidecar', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    expect(req.__url).toBe(URL_MAIN)

    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    await flush()

    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(true)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(URL_MAIN)

    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })

  it('reports progress with received and total bytes', async () => {
    const progress: { receivedBytes: number; totalBytes: number }[] = []
    const handle = startModelTransfer(baseOpts({ onProgress: (p) => progress.push({ ...p }) }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '4' })
    req.emit('response', res)
    res.emit('data', Buffer.from('ab'))
    res.emit('data', Buffer.from('cd'))
    res.emit('end')
    await handle.done
    expect(progress).toEqual([
      { receivedBytes: 2, totalBytes: 4 },
      { receivedBytes: 4, totalBytes: 4 }
    ])
  })

  it('carries the originating session with useSessionCookies', () => {
    const session = { __fake: 'session' } as unknown as Electron.Session
    startModelTransfer(baseOpts({ session }))
    const options = requests[0]!.__options
    expect(options['session']).toBe(session)
    expect(options['useSessionCookies']).toBe(true)
  })

  it('validates a caller-expected size against the server and discards staged bytes on mismatch', async () => {
    const handle = startModelTransfer(baseOpts({ expectedSize: 999 }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download size mismatch: expected 999 bytes but server reported 10'
    })
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('never finalizes a body whose total size cannot be verified', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, {})
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/did not report a size/)
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(URL_MAIN)
  })

  it('keeps a short body as staged bytes so retry can resume', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, {
      'content-length': '10',
      etag: '"v1"'
    })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download incomplete: expected 10 bytes but got 4'
    })
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(4)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))).toMatchObject({
      url: URL_MAIN,
      expectedSize: 10,
      etag: '"v1"'
    })
  })
})

describe('pause / cancel', () => {
  it('pause aborts the network and keeps staged bytes + sidecar', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))

    expect(handle.pause()).toBe(true)
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'paused' })
    expect(req.abort).toHaveBeenCalled()
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(5)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.etag).toBe('"v1"')
    expect(handle.pause()).toBe(false)
    expect(handle.cancel()).toBe(false)
  })

  it('cancel aborts the network and deletes staged bytes + sidecar', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))

    expect(handle.cancel()).toBe(true)
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'cancelled' })
    expect(req.abort).toHaveBeenCalled()
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })
})

describe('network failure', () => {
  it('keeps staged bytes on a mid-body error so retry resumes', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456'))
    res.emit('error', new Error('ECONNRESET'))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: ECONNRESET' })
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(7)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))).not.toBeNull()
  })

  it('keeps the Hugging Face session name in the staged metadata so a restart resumes in it', async () => {
    const handle = startModelTransfer(baseOpts({ sessionName: 'huggingface' }))
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.sessionName).toBe('huggingface')
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456'))
    res.emit('error', new Error('ECONNRESET'))
    await handle.done
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.sessionName).toBe('huggingface')
  })

  it('fails on a pre-response connection error', async () => {
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('error', new Error('ENOTFOUND'))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: ENOTFOUND' })
  })

  it('fails on an HTTP error status', async () => {
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(503))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: HTTP 503' })
  })

  it.each([401, 403])(
    'says a Hugging Face model is gated, and how to get it, when Hugging Face answers HTTP %i',
    async (status) => {
      const gatedUrl =
        'https://huggingface.co/black-forest-labs/flux-gated/resolve/main/model.safetensors'
      const handle = startModelTransfer(baseOpts({ url: gatedUrl }))
      requests[0]!.emit('response', makeResponse(status, { 'x-error-code': 'GatedRepo' }))
      const outcome = await handle.done
      expect(outcome).toEqual({
        outcome: 'error',
        error: `Download failed: this model is gated on Hugging Face (HTTP ${status}). Sign in to Hugging Face and accept its license, then try again.`
      })
      expect(
        outcome.outcome === 'error' && isGatedDownloadError(outcome.error),
        'the gated failure can be told apart from other failures'
      ).toBe(true)
    }
  )

  it.each([
    [401, 'RepoNotFound'],
    [403, 'RepoNotFound'],
    [401, undefined]
  ])(
    'keeps the plain HTTP failure when Hugging Face refuses with HTTP %i and error code %s',
    async (status, errorCode) => {
      const refusedUrl =
        'https://huggingface.co/black-forest-labs/flux-missing/resolve/main/model.safetensors'
      const handle = startModelTransfer(baseOpts({ url: refusedUrl }))
      requests[0]!.emit(
        'response',
        makeResponse(status, errorCode ? { 'x-error-code': errorCode } : {})
      )
      const outcome = await handle.done
      expect(outcome).toEqual({ outcome: 'error', error: `Download failed: HTTP ${status}` })
    }
  )

  it('keeps the plain HTTP failure for a refusal from a host that is not Hugging Face', async () => {
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(401))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: HTTP 401' })
    expect(isGatedDownloadError('Download failed: HTTP 401')).toBe(false)
  })

  it('aborts a stalled transfer and keeps staged bytes', async () => {
    vi.useFakeTimers()
    let handle!: ReturnType<typeof startModelTransfer>
    let req!: (typeof requests)[number]
    try {
      handle = startModelTransfer(baseOpts({ idleTimeoutMs: 25 }))
      req = requests[0]!
      const res = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
      req.emit('response', res)
      res.emit('data', Buffer.from('012'))
      await vi.advanceTimersByTimeAsync(30)
    } finally {
      vi.useRealTimers()
    }
    const outcome = await handle.done
    expect(outcome).toMatchObject({
      outcome: 'error',
      error: expect.stringMatching(/stalled/),
      stalled: true
    })
    expect(req.abort).toHaveBeenCalled()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(3)
  })
})

describe('resume', () => {
  function preStage(bytes: string, meta: StagedDownloadMeta): void {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), bytes)
    writeStagedMeta(stagingMetaPathFor(finalPath), meta)
  }

  it('sends Range and If-Range for retained staged bytes and appends on a well-formed 206', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const headers = headerCalls(req)
    expect(headers['Range']).toBe('bytes=5-')
    expect(headers['If-Range']).toBe('"v1"')

    const res = makeResponse(206, { 'content-length': '5', 'content-range': 'bytes 5-9/10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('BBBBB'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('AAAAABBBBB')
  })

  it('rejects a resumed 206 that omits Content-Range, keeping staged bytes for retry', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-length': '5' })
    req.emit('response', res)
    res.emit('data', Buffer.from('BBBBB'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/Content-Range/)
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('AAAAA')
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.expectedSize).toBe(10)
  })

  it('rejects a 206 whose Content-Length disagrees with its Content-Range span', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-length': '4', 'content-range': 'bytes 5-9/10' })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(req.abort).toHaveBeenCalled()
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('rejects a 206 that resumes at the wrong offset instead of splicing it in', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-length': '8', 'content-range': 'bytes 2-9/10' })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(req.abort).toHaveBeenCalled()
    await flush()
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('prefers the ETag validator but falls back to Last-Modified', () => {
    preStage('AAAAA', stagedMeta({ etag: undefined, lastModified: 'Wed, 01 Jan 2026' }))
    startModelTransfer(baseOpts())
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBe('bytes=5-')
    expect(headers['If-Range']).toBe('Wed, 01 Jan 2026')
  })

  it('restarts from zero when the server answers a Range request with 200', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10', etag: '"v2"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('CCCCCCCCCC'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('CCCCCCCCCC')
  })

  it('restarts clean when the sidecar has no validator', async () => {
    preStage('AAAAA', stagedMeta({ etag: undefined, lastModified: undefined }))
    const handle = startModelTransfer(baseOpts())
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(URL_MAIN)
    handle.cancel()
    await handle.done
  })

  it('restarts clean when a different URL owns the staged bytes', async () => {
    preStage('AAAAA', stagedMeta({ url: 'https://other.example.com/model.safetensors' }))
    const handle = startModelTransfer(baseOpts())
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(URL_MAIN)
    handle.cancel()
    await handle.done
  })

  it('finalizes without any network when the staged bytes already equal the expected size', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(requests).toHaveLength(0)
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('fetches a full-sized file again after a stall without a checksum', async () => {
    preStage('0123456789', stagedMeta())
    const handle = startModelTransfer(baseOpts({ retryAfterStall: true }))
    expect(requests).toHaveLength(1)
    expect(headerCalls(requests[0]!)['Range']).toBeUndefined()
    expect(fs.existsSync(finalPath)).toBe(false)
    const response = makeResponse(200, { 'content-length': '10' })
    requests[0]!.emit('response', response)
    response.emit('data', Buffer.from('abcdefghij'))
    response.emit('end')
    await expect(handle.done).resolves.toMatchObject({ outcome: 'completed' })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('abcdefghij')
  })

  it('never treats staged bytes EXCEEDING the expected size as complete', async () => {
    preStage('0123456789X', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    expect(requests).toHaveLength(1)
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(fs.existsSync(finalPath)).toBe(false)
    handle.cancel()
    await handle.done
  })

  it('starts over if older metadata identifies only the requested URL', async () => {
    preStage('AAAAA', stagedMeta({ responseUrlSha256: undefined }))
    const handle = startModelTransfer(baseOpts())
    const tail = makeResponse(206, { 'content-range': 'bytes 5-9/10', etag: '"v1"' })
    requests[0]!.emit('response', tail)
    expect(headerCalls(requests[1]!)['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    handle.cancel()
    await handle.done
  })

  it('finalizes on HTTP 416 when the total and strong ETag match', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 0 }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    expect(headerCalls(req)['Range']).toBe('bytes=10-')
    req.emit('response', makeResponse(416, { 'content-range': 'bytes */10', etag: '"v1"' }))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it.each([undefined, '"v2"', 'W/"v1"'])(
    'starts over when a 416 confirms only the size with ETag %s',
    async (etag) => {
      preStage('0123456789', stagedMeta({ expectedSize: 0 }))
      const handle = startModelTransfer(baseOpts())
      const headers: Record<string, string> = { 'content-range': 'bytes */10' }
      if (etag) headers.etag = etag
      requests[0]!.emit('response', makeResponse(416, headers))

      expect(requests[0]!.abort).toHaveBeenCalled()
      expect(requests).toHaveLength(2)
      expect(headerCalls(requests[1]!)['Range']).toBeUndefined()
      expect(headerCalls(requests[1]!)['If-Range']).toBeUndefined()
      expect(fs.existsSync(finalPath)).toBe(false)
      const response = makeResponse(200, { 'content-length': '10' })
      requests[1]!.emit('response', response)
      response.emit('data', Buffer.from('abcdefghij'))
      response.emit('end')
      await expect(handle.done).resolves.toMatchObject({ outcome: 'completed' })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('abcdefghij')
    }
  )

  it('discards the partial on a bare HTTP 416 without Content-Range proof', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(416))
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: server rejected resume (HTTP 416)'
    })
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  })

  it('treats a malformed 416 Content-Range as failure, not as absent', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 0 }))
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(416, { 'content-range': 'bytes */banana' }))
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('does not finalize on HTTP 416 when the server reports a different total', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 0 }))
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(416, { 'content-range': 'bytes */12' }))
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  })

  it('does not finalize on HTTP 416 when the caller expects a different total', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 0 }))
    const handle = startModelTransfer(baseOpts({ expectedSize: 12 }))
    requests[0]!.emit('response', makeResponse(416, { 'content-range': 'bytes */10' }))
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('rejects a 206 whose Content-Range total contradicts the staged expected size', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-length': '15', 'content-range': 'bytes 5-19/20' })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(req.abort).toHaveBeenCalled()
    await flush()
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('rejects a malformed Content-Range instead of trusting the body', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-length': '5', 'content-range': 'bytes 5-' })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(req.abort).toHaveBeenCalled()
  })

  it('rejects a 206 whose validator contradicts the staged one', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, {
      'content-length': '5',
      'content-range': 'bytes 5-9/10',
      etag: '"v2"'
    })
    req.emit('response', res)
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect(req.abort).toHaveBeenCalled()
    await flush()
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  })

  it.each([undefined, 'W/"v1"', '"v1"'])(
    'starts over after a stall when a 206 repeats only Last-Modified with staged ETag %s',
    async (etag) => {
      const lastModified = 'Thu, 01 Jan 2026 00:00:00 GMT'
      preStage('AAAAA', stagedMeta({ etag, lastModified }))
      const handle = startModelTransfer(baseOpts({ retryAfterStall: true }))
      const tail = makeResponse(206, {
        'content-range': 'bytes 5-9/10',
        'last-modified': lastModified
      })
      requests[0]!.emit('response', tail)
      expect(requests[0]!.abort).toHaveBeenCalled()
      expect(headerCalls(requests[1]!)['Range']).toBeUndefined()
      const fresh = makeResponse(200, { 'content-length': '10' })
      requests[1]!.emit('response', fresh)
      fresh.emit('data', Buffer.from('0123456789'))
      fresh.emit('end')
      await expect(handle.done).resolves.toMatchObject({ outcome: 'completed' })
      expect(fs.readFileSync(finalPath, 'utf8')).toBe('0123456789')
    }
  )

  it.each([false, true])(
    'accepts a 206 with a matching strong ETag (after stall %s)',
    async (retryAfterStall) => {
      preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
      const handle = startModelTransfer(baseOpts({ retryAfterStall }))
      const req = requests[0]!
      const res = makeResponse(206, {
        'content-length': '5',
        'content-range': 'bytes 5-9/10',
        etag: '"v1"'
      })
      req.emit('response', res)
      res.emit('data', Buffer.from('BBBBB'))
      res.emit('end')
      const outcome = await handle.done
      expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('AAAAABBBBB')
    }
  )

  it('keeps the persisted expected size when a resumed response omits Content-Length', async () => {
    preStage('AAAAA', stagedMeta({ expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(206, { 'content-range': 'bytes 5-9/10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('BBB'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download incomplete: expected 10 bytes but got 8'
    })
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('AAAAABBB')
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.expectedSize).toBe(10)
  })

  it('restarts clean instead of finalizing when the caller expects a different size', async () => {
    preStage('0123456789', stagedMeta({ expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts({ expectedSize: 12 }))
    expect(requests).toHaveLength(1)
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(fs.existsSync(finalPath)).toBe(false)
    handle.cancel()
    await handle.done
  })

  it('uses Last-Modified for If-Range when the staged ETag is weak', () => {
    preStage('AAAAA', stagedMeta({ etag: 'W/"v1"', lastModified: 'Wed, 01 Jan 2026' }))
    startModelTransfer(baseOpts())
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBe('bytes=5-')
    expect(headers['If-Range']).toBe('Wed, 01 Jan 2026')
  })

  it('restarts clean when the only staged validator is a weak ETag', async () => {
    preStage('AAAAA', stagedMeta({ etag: 'W/"v1"', lastModified: undefined }))
    const handle = startModelTransfer(baseOpts())
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(headers['If-Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    handle.cancel()
    await handle.done
  })
})

describe('sha-256 integrity', () => {
  const SHA_0123456789 = '84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882'
  const SHA_AAAAABBBBB = '59158e9f11434e40f5af83230f07877ecf9acd90b9fbeb6002a5e836b6edecee'

  function preStage(bytes: string, meta: StagedDownloadMeta): void {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), bytes)
    writeStagedMeta(stagingMetaPathFor(finalPath), meta)
  }

  it('verifies a 206 without an ETag against the saved checksum after a stall', async () => {
    preStage('AAAAA', stagedMeta({ sha256: SHA_AAAAABBBBB }))
    const handle = startModelTransfer(baseOpts({ retryAfterStall: true }))
    const tail = makeResponse(206, { 'content-range': 'bytes 5-9/10' })
    requests[0]!.emit('response', tail)
    tail.emit('data', Buffer.from('BBBBB'))
    tail.emit('end')
    await expect(handle.done).resolves.toMatchObject({ outcome: 'completed' })
    expect(requests).toHaveLength(1)
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('AAAAABBBBB')
  })

  it('checks the staged checksum before accepting a 416 without an ETag', async () => {
    preStage('abcdefghij', stagedMeta({ expectedSize: 0, sha256: SHA_0123456789 }))
    const handle = startModelTransfer(baseOpts())
    requests[0]!.emit('response', makeResponse(416, { 'content-range': 'bytes */10' }))
    await expect(handle.done).resolves.toMatchObject({
      outcome: 'error',
      code: 'checksum-mismatch'
    })
    expect(fs.existsSync(finalPath)).toBe(false)
    expectStagingRemoved()
  })

  it('persists the expected hash in the sidecar and finalizes when the bytes match', async () => {
    const handle = startModelTransfer(baseOpts({ sha256: SHA_0123456789 }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    await flush()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.sha256).toBe(SHA_0123456789)

    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('discards staged bytes and reports checksum-mismatch when the download is corrupt', async () => {
    const handle = startModelTransfer(baseOpts({ sha256: SHA_AAAAABBBBB }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect((outcome as { code?: string }).code).toBe('checksum-mismatch')
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })

  it('resumes staged bytes across a rotated presigned URL when the persisted hash matches', async () => {
    preStage(
      'AAAAA',
      stagedMeta({
        url: 'https://example.com/models/model.safetensors?sig=expired',
        sha256: SHA_AAAAABBBBB,
        expectedSize: 10,
        etag: '"v1"'
      })
    )
    const handle = startModelTransfer(baseOpts({ sha256: SHA_AAAAABBBBB }))
    const req = requests[0]!
    const headers = headerCalls(req)
    expect(headers['Range']).toBe('bytes=5-')
    expect(headers['If-Range']).toBe('"v1"')

    const res = makeResponse(206, { 'content-length': '5', 'content-range': 'bytes 5-9/10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('BBBBB'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('AAAAABBBBB')
  })

  it('restarts clean when the staged pair was written for different expected content', async () => {
    preStage('AAAAA', stagedMeta({ sha256: SHA_0123456789, expectedSize: 10, etag: '"v1"' }))
    const handle = startModelTransfer(baseOpts({ sha256: SHA_AAAAABBBBB }))
    const headers = headerCalls(requests[0]!)
    expect(headers['Range']).toBeUndefined()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.sha256).toBe(SHA_AAAAABBBBB)
    handle.cancel()
    await handle.done
  })

  it('verifies a complete staged file against the sidecar hash when the caller sends none', async () => {
    preStage('0123456789', stagedMeta({ sha256: SHA_AAAAABBBBB, expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    expect(requests).toHaveLength(0)
    expect(outcome.outcome).toBe('error')
    expect((outcome as { code?: string }).code).toBe('checksum-mismatch')
    expect(fs.existsSync(finalPath)).toBe(false)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  })

  it('finalizes after a stall without network when the sidecar hash matches', async () => {
    preStage('0123456789', stagedMeta({ sha256: SHA_0123456789, expectedSize: 10 }))
    const handle = startModelTransfer(baseOpts({ retryAfterStall: true }))
    const outcome = await handle.done
    expect(requests).toHaveLength(0)
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })
})

describe('redirects', () => {
  it('follows redirects while the sidecar keeps the ORIGINAL url as resume identity', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', 'https://cdn.example.net/blob/abc')
    expect(req.followRedirect).toHaveBeenCalledTimes(1)

    const res = makeResponse(200, { 'content-length': '10', etag: '"cdn"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    await flush()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(URL_MAIN)

    handle.pause()
    await handle.done

    const resumed = startModelTransfer(baseOpts())
    const req2 = requests[1]!
    expect(req2.__url).toBe(URL_MAIN)
    expect(headerCalls(req2)['Range']).toBe('bytes=5-')
    req2.emit('redirect', 302, 'GET', 'https://cdn.example.net/blob/abc')
    const tail = makeResponse(206, { 'content-range': 'bytes 5-9/10', etag: '"cdn"' })
    req2.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))
    tail.emit('end')
    await expect(resumed.done).resolves.toMatchObject({ outcome: 'completed' })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it.each([206, 416])(
    'starts over on HTTP %i when a different redirect target reuses the ETag',
    async (status) => {
      const first = startModelTransfer(baseOpts())
      requests[0]!.emit('redirect', 302, 'GET', 'https://cdn.example.net/blob?id=1')
      const initial = makeResponse(200, { etag: '"cdn"' })
      requests[0]!.emit('response', initial)
      initial.emit('data', Buffer.from('01234'))
      first.pause()
      await expect(first.done).resolves.toMatchObject({ outcome: 'paused' })
      expect(fs.readFileSync(stagingMetaPathFor(finalPath), 'utf-8')).not.toContain('blob?id=1')

      const resumed = startModelTransfer(baseOpts())
      const retry = requests[1]!
      expect(headerCalls(retry)['Range']).toBe('bytes=5-')
      retry.emit('redirect', 302, 'GET', 'https://cdn.example.net/blob?id=2')
      const range = status === 206 ? 'bytes 5-9/10' : 'bytes */5'
      retry.emit('response', makeResponse(status, { 'content-range': range, etag: '"cdn"' }))

      expect(retry.abort).toHaveBeenCalled()
      expect(fs.existsSync(finalPath)).toBe(false)
      const fresh = requests[2]!
      expect(fresh.__url).toBe(URL_MAIN)
      expect(headerCalls(fresh)['Range']).toBeUndefined()
      expect(headerCalls(fresh)['If-Range']).toBeUndefined()
      const response = makeResponse(200, { 'content-length': '10' })
      fresh.emit('response', response)
      response.emit('data', Buffer.from('abcdefghij'))
      response.emit('end')
      await expect(resumed.done).resolves.toMatchObject({ outcome: 'completed' })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('abcdefghij')
    }
  )

  it('fails after too many redirects', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    for (let i = 0; i < 11; i++) {
      req.emit('redirect', 302, 'GET', `https://cdn.example.net/hop/${i}`)
    }
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: too many redirects' })
    expect(req.abort).toHaveBeenCalled()
  })
})

describe('URL policy', () => {
  it('records a named policy in the staging metadata so a restart keeps it', async () => {
    const handle = startModelTransfer(baseOpts({ validateUrl: isSecurePublicDownloadUrl }))
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.urlPolicy).toBe('secure-public')
    const res = makeResponse(200, { 'content-length': '10', etag: '"e"' })
    requests[0]!.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    await flush()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.urlPolicy).toBe('secure-public')
    handle.pause()
    await handle.done
  })

  it('records no policy for the baseline', async () => {
    const handle = startModelTransfer(baseOpts())
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.urlPolicy).toBeUndefined()
    handle.cancel()
    await handle.done
  })

  it('refuses a disallowed first URL without issuing a request', async () => {
    const handle = startModelTransfer(baseOpts({ url: 'file:///etc/passwd' }))
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: the download URL is not allowed'
    })
    expect(requests).toHaveLength(0)
  })

  it('applies a caller-supplied policy to the first URL', async () => {
    const handle = startModelTransfer(
      baseOpts({ url: 'https://example.com/m.safetensors', validateUrl: () => false })
    )
    expect(await handle.done).toEqual({
      outcome: 'error',
      error: 'Download failed: the download URL is not allowed'
    })
    expect(requests).toHaveLength(0)
  })

  it.each([
    ['instance metadata', 'http://169.254.169.254/latest/meta-data/'],
    ['embedded credentials', 'https://user:pass@cdn.example.net/blob'],
    ['non-http scheme', 'file:///etc/passwd'],
    ['HTTPS to HTTP downgrade', 'http://cdn.example.net/blob']
  ])('refuses a redirect hop to %s without following it', async (_label, hop) => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', hop)
    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: redirected to a URL that is not allowed'
    })
    expect(req.followRedirect).not.toHaveBeenCalled()
    expect(req.abort).toHaveBeenCalled()
  })

  it('checks every hop, not just the first', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', 'https://cdn.example.net/hop/1')
    req.emit('redirect', 302, 'GET', 'https://cdn.example.net/hop/2')
    req.emit('redirect', 302, 'GET', 'http://169.254.169.254/latest/meta-data/')
    expect(await handle.done).toEqual({
      outcome: 'error',
      error: 'Download failed: redirected to a URL that is not allowed'
    })
    expect(req.followRedirect).toHaveBeenCalledTimes(2)
  })

  it('applies a caller-supplied policy to each hop', async () => {
    const validateUrl = vi.fn((url: string) => !url.includes('blocked'))
    const handle = startModelTransfer(baseOpts({ validateUrl }))
    const req = requests[0]!
    req.emit('redirect', 302, 'GET', 'https://cdn.example.net/blocked/blob')
    expect((await handle.done).outcome).toBe('error')
    expect(validateUrl).toHaveBeenCalledWith('https://cdn.example.net/blocked/blob')
  })
})

describe('R2 mirror fallback', () => {
  const PRIMARY = `${R2_BASE_URL}/models/big.safetensors`
  const MIRROR = `${R2_MIRROR_BASE_URL}/models/big.safetensors`

  it('retries once against the mirror pre-bytes for opted-in users, keeping the original identity', async () => {
    settingsState['useChineseMirrors'] = true
    const handle = startModelTransfer(baseOpts({ url: PRIMARY }))
    requests[0]!.emit('error', new Error('ECONNRESET'))
    await flush()
    expect(requests[1]?.__url).toBe(MIRROR)

    const res = makeResponse(200, { 'content-length': '5' })
    requests[1]!.emit('response', res)
    res.emit('data', Buffer.from('ABC'))
    await flush()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.url).toBe(PRIMARY)
    res.emit('data', Buffer.from('DE'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 5 })
  })

  it('does not try the mirror when the user has not opted in', async () => {
    const handle = startModelTransfer(baseOpts({ url: PRIMARY }))
    requests[0]!.emit('error', new Error('ECONNRESET'))
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: ECONNRESET' })
    expect(requests).toHaveLength(1)
  })
})

describe('durable staging placeholder', () => {
  it('persists a hydratable pair before any network response arrives', async () => {
    const handle = startModelTransfer(baseOpts({ jobId: 'job-1', expectedSize: 10 }))
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))).toMatchObject({
      url: URL_MAIN,
      jobId: 'job-1',
      expectedSize: 10
    })
    handle.cancel()
    await handle.done
  })

  it('aborts a connect that never responds, keeping the hydratable pair', async () => {
    const handle = startModelTransfer(baseOpts({ idleTimeoutMs: 25 }))
    const outcome = await handle.done
    expect(outcome).toMatchObject({
      outcome: 'error',
      error: expect.stringMatching(/stalled/),
      stalled: true
    })
    expect(requests[0]!.abort).toHaveBeenCalled()
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(true)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(true)
  })
})

describe('staging durability failures', () => {
  function failWritesMatching(match: (file: string) => boolean): ReturnType<typeof vi.spyOn> {
    const realWriteFileSync = fs.writeFileSync.bind(fs)
    return vi.spyOn(fs, 'writeFileSync').mockImplementation(((
      file: Parameters<typeof fs.writeFileSync>[0],
      data: Parameters<typeof fs.writeFileSync>[1],
      options?: Parameters<typeof fs.writeFileSync>[2]
    ) => {
      if (typeof file === 'string' && match(file)) throw new Error('disk full')
      return realWriteFileSync(file, data, options)
    }) as typeof fs.writeFileSync)
  }

  it('fails before any network activity when the staging file cannot be created', async () => {
    const spy = failWritesMatching((file) => file === stagingPathFor(finalPath))
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    spy.mockRestore()
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/cannot create staging file/)
    expect(requests.length).toBe(0)
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('fails before any network activity when the initial sidecar cannot be written', async () => {
    const spy = failWritesMatching((file) => file.endsWith('.dl-meta.tmp'))
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    spy.mockRestore()
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: cannot write staging metadata'
    })
    expect(requests.length).toBe(0)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(true)
  })

  it('refuses body bytes when the response-phase sidecar rewrite fails', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const spy = failWritesMatching((file) => file.endsWith('.dl-meta.tmp'))
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    const outcome = await handle.done
    spy.mockRestore()
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: cannot write staging metadata'
    })
    expect(req.abort).toHaveBeenCalled()
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    await flush()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(true)
    expect(fs.existsSync(finalPath)).toBe(false)
  })
})

describe('orphan staged bytes (no sidecar)', () => {
  it('parks orphan .part bytes aside instead of truncating them', async () => {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), 'foreign bytes')
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    expect(headerCalls(req)['Range']).toBeUndefined()
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    expect(fs.readFileSync(stagingPathFor(finalPath) + '.orphan', 'utf-8')).toBe('foreign bytes')
  })

  it('starts no request when the orphan bytes cannot be moved aside', async () => {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    const orphanPath = stagingPathFor(finalPath)
    fs.writeFileSync(orphanPath, 'foreign bytes')
    const realLinkSync = fs.linkSync.bind(fs)
    const linkSpy = vi.spyOn(fs, 'linkSync').mockImplementation(((
      from: Parameters<typeof fs.linkSync>[0],
      to: Parameters<typeof fs.linkSync>[1]
    ) => {
      if (from === orphanPath) throw Object.assign(new Error('locked'), { code: 'EPERM' })
      return realLinkSync(from, to)
    }) as typeof fs.linkSync)
    const realRenameSync = fs.renameSync.bind(fs)
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(((
      from: Parameters<typeof fs.renameSync>[0],
      to: Parameters<typeof fs.renameSync>[1]
    ) => {
      if (from === orphanPath) throw new Error('locked')
      return realRenameSync(from, to)
    }) as typeof fs.renameSync)
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    linkSpy.mockRestore()
    renameSpy.mockRestore()
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/unidentified staged bytes/)
    expect(requests.length).toBe(0)
    expect(fs.readFileSync(orphanPath, 'utf-8')).toBe('foreign bytes')
    expect(fs.existsSync(finalPath)).toBe(false)
  })
})

describe('setup failures settle the transfer', () => {
  it('settles with a retained error when net.request itself throws', async () => {
    const { net } = await import('electron')
    vi.mocked(net.request).mockImplementationOnce(() => {
      throw new Error('bad url')
    })
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: bad url' })
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(true)
  })

  it('settles with a retained error when setHeader throws', async () => {
    const { net } = await import('electron')
    const original = vi.mocked(net.request).getMockImplementation()!
    vi.mocked(net.request).mockImplementationOnce((options) => {
      const req = original(options)
      ;(req as unknown as { setHeader: unknown }).setHeader = vi.fn(() => {
        throw new Error('invalid header value')
      })
      return req
    })
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: invalid header value' })
  })

  it('settles with a retained error when request.end throws', async () => {
    const { net } = await import('electron')
    const original = vi.mocked(net.request).getMockImplementation()!
    vi.mocked(net.request).mockImplementationOnce((options) => {
      const req = original(options)
      ;(req as unknown as { end: unknown }).end = vi.fn(() => {
        throw new Error('socket gone')
      })
      return req
    })
    const handle = startModelTransfer(baseOpts())
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: socket gone' })
  })
})

describe('terminal race safety', () => {
  it('pause after the body ended is a no-op that cannot corrupt the finalize', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '4' })
    req.emit('response', res)
    res.emit('data', Buffer.from('abcd'))
    res.emit('end')
    expect(handle.pause()).toBe(false)
    expect(handle.cancel()).toBe(false)
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 4 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('abcd')
  })

  it('late response events after cancel cannot resurrect staged files', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    expect(handle.cancel()).toBe(true)
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'cancelled' })
    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    res.emit('error', new Error('aborted'))
    await flush()
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(finalPath)).toBe(false)
  })
})

describe('final destination conflicts', () => {
  it('does not clobber a different file that appeared at the final path', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    fs.writeFileSync(finalPath, 'XXX')
    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/already exists/)
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('XXX')
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
  })

  it('accepts an existing final file with identical bytes as completed (idempotent)', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    fs.writeFileSync(finalPath, '0123456789')
    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })

  it('rejects a same-size final file whose bytes differ (size is not integrity proof)', async () => {
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('01234'))
    fs.writeFileSync(finalPath, 'ZZZZZZZZZZ')
    res.emit('data', Buffer.from('56789'))
    res.emit('end')
    const outcome = await handle.done
    expect(outcome.outcome).toBe('error')
    expect((outcome as { error: string }).error).toMatch(/already exists/)
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('ZZZZZZZZZZ')
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
  })

  it('fails closed when hard links are unsupported', async () => {
    const linkSpy = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      const err = new Error('EPERM: operation not permitted') as NodeJS.ErrnoException
      err.code = 'EPERM'
      throw err
    })
    const openSpy = vi.spyOn(fs, 'openSync')
    const renameSpy = vi.spyOn(fs, 'renameSync')
    try {
      const handle = startModelTransfer(baseOpts())
      const req = requests[0]!
      const res = makeResponse(200, { 'content-length': '10' })
      req.emit('response', res)
      res.emit('data', Buffer.from('0123456789'))
      res.emit('end')
      const outcome = await handle.done
      expect(outcome.outcome).toBe('error')
      expect((outcome as { error: string }).error).toMatch(/atomic no-replace/)
      expect(fs.existsSync(finalPath)).toBe(false)
      expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
      expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(true)
      expect(openSpy).not.toHaveBeenCalledWith(finalPath, 'wx')
      expect(renameSpy).not.toHaveBeenCalledWith(stagingPathFor(finalPath), finalPath)
    } finally {
      renameSpy.mockRestore()
      openSpy.mockRestore()
      linkSpy.mockRestore()
    }
  })

  it('fails closed on a real link error instead of degrading to claim+rename', async () => {
    const linkSpy = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      const err = new Error('EIO: i/o error') as NodeJS.ErrnoException
      err.code = 'EIO'
      throw err
    })
    try {
      const handle = startModelTransfer(baseOpts())
      const req = requests[0]!
      const res = makeResponse(200, { 'content-length': '10' })
      req.emit('response', res)
      res.emit('data', Buffer.from('0123456789'))
      res.emit('end')
      const outcome = await handle.done
      expect(outcome.outcome).toBe('error')
      expect((outcome as { error: string }).error).toMatch(/EIO/)
      expect(fs.existsSync(finalPath)).toBe(false)
      expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
      expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(true)
    } finally {
      linkSpy.mockRestore()
    }
  })

  it('a link-less filesystem still refuses to clobber a file at the final name', async () => {
    const linkSpy = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      const err = new Error('EPERM: operation not permitted') as NodeJS.ErrnoException
      err.code = 'EPERM'
      throw err
    })
    try {
      const handle = startModelTransfer(baseOpts())
      const req = requests[0]!
      const res = makeResponse(200, { 'content-length': '10' })
      req.emit('response', res)
      res.emit('data', Buffer.from('01234'))
      fs.writeFileSync(finalPath, 'XXX')
      res.emit('data', Buffer.from('56789'))
      res.emit('end')
      const outcome = await handle.done
      expect(outcome.outcome).toBe('error')
      expect((outcome as { error: string }).error).toMatch(/already exists/)
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('XXX')
      expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
    } finally {
      linkSpy.mockRestore()
    }
  })

  it('a link-less filesystem never creates a final-name claim marker', async () => {
    const linkSpy = vi.spyOn(fs, 'linkSync').mockImplementation(() => {
      const err = new Error('EPERM: operation not permitted') as NodeJS.ErrnoException
      err.code = 'EPERM'
      throw err
    })
    const openSpy = vi.spyOn(fs, 'openSync')
    try {
      const handle = startModelTransfer(baseOpts())
      const req = requests[0]!
      const res = makeResponse(200, { 'content-length': '10' })
      req.emit('response', res)
      res.emit('data', Buffer.from('0123456789'))
      res.emit('end')
      const outcome = await handle.done
      expect(outcome.outcome).toBe('error')
      expect(fs.existsSync(finalPath)).toBe(false)
      expect(fs.readFileSync(stagingPathFor(finalPath), 'utf-8')).toBe('0123456789')
      expect(openSpy).not.toHaveBeenCalledWith(finalPath, 'wx')
    } finally {
      openSpy.mockRestore()
      linkSpy.mockRestore()
    }
  })
})

describe('segment planning', () => {
  it('splits a large file into equal ranges with the remainder on the last one', () => {
    const tuning: SegmentTuning = {
      ...DEFAULT_SEGMENT_TUNING,
      minBytes: 8,
      minSegmentBytes: 3,
      maxSegments: 3
    }
    expect(planSegments(10, tuning)).toEqual([
      { start: 0, end: 2, done: 0 },
      { start: 3, end: 5, done: 0 },
      { start: 6, end: 9, done: 0 }
    ])
  })

  it('keeps small files and files without room for two segments on one stream', () => {
    expect(planSegments(63 * 1024 * 1024, DEFAULT_SEGMENT_TUNING)).toBeNull()
    expect(
      planSegments(10, { ...DEFAULT_SEGMENT_TUNING, minBytes: 8, minSegmentBytes: 6 })
    ).toBeNull()
  })

  it('caps a 20 GB model at eight segments', () => {
    const segments = planSegments(20_533_762_817, DEFAULT_SEGMENT_TUNING)!
    expect(segments).toHaveLength(8)
    expect(segments[0]!.start).toBe(0)
    expect(segments[7]!.end).toBe(20_533_762_816)
  })
})

describe('segmented download', () => {
  const tuning: Partial<SegmentTuning> = {
    minBytes: 8,
    maxSegments: 2,
    minSegmentBytes: 4,
    persistEveryBytes: 1_000_000,
    maxAttempts: 3
  }

  const CDN_URL = 'https://cdn.example.com/signed?expires=1'
  const callerSession = { __fake: 'caller' } as unknown as Electron.Session

  const probeHeaders = {
    'content-length': '10',
    'accept-ranges': 'bytes',
    etag: '"v1"'
  }

  function rangeResponse(from: number, to: number): FakeResponse {
    return makeResponse(206, {
      'content-range': `bytes ${from}-${to}/10`,
      'content-length': String(to - from + 1),
      etag: '"v1"'
    })
  }

  function startSegmented(overrides: Partial<ModelTransferOptions> = {}) {
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning, ...overrides }))
    const probe = requests[0]!
    probe.emit('response', makeResponse(200, probeHeaders))
    return { handle, probe }
  }

  function preStageSegments(bytes: Buffer, segments: StagedDownloadMeta['segments']): void {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), bytes)
    writeStagedMeta(
      stagingMetaPathFor(finalPath),
      stagedMeta({ version: 3, expectedSize: 10, etag: '"v1"', segments })
    )
  }

  it('clears staging if the drive fills while sizing the file for parallel writes', async () => {
    vi.spyOn(fs, 'ftruncateSync').mockImplementationOnce(() => {
      throw diskFullError()
    })
    const { handle } = startSegmented()

    await expect(handle.done).resolves.toEqual({
      outcome: 'error',
      error: diskFullMessage,
      code: 'disk-space'
    })
    expect(requests).toHaveLength(1)
    expectStagingRemoved()
  })

  it('stops every range and removes the partial model when a write runs out of space', async () => {
    const { handle } = startSegmented()
    const head = rangeResponse(0, 4)
    requests[1]!.emit('response', head)
    failNextWrite(diskFullError())
    head.emit('data', Buffer.from('012'))

    await expect(handle.done).resolves.toEqual({
      outcome: 'error',
      error: diskFullMessage,
      code: 'disk-space'
    })
    expect(requests[1]!.abort).toHaveBeenCalled()
    expect(requests[2]!.abort).toHaveBeenCalled()
    expectStagingRemoved()
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('resumes only the missing ranges after a disk-full write', async () => {
    const { handle } = startSegmented()
    const head = rangeResponse(0, 4)
    requests[1]!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    await vi.waitFor(() =>
      expect(fs.readFileSync(stagingPathFor(finalPath), 'utf8').slice(0, 5)).toBe('01234')
    )
    const tail = rangeResponse(5, 9)
    requests[2]!.emit('response', tail)
    failNextWrite(diskFullError())
    tail.emit('data', Buffer.from('56789'))
    await expect(handle.done).resolves.toMatchObject({
      outcome: 'paused',
      spacePause: { receivedBytes: 5, totalBytes: 10 }
    })
    const retry = startModelTransfer(baseOpts())
    expect(requests).toHaveLength(4)
    expect(headerCalls(requests[3]!).Range).toBe('bytes=5-9')
    const rest = rangeResponse(5, 9)
    requests[3]!.emit('response', rest)
    rest.emit('data', Buffer.from('56789'))
    rest.emit('end')
    await expect(retry.done).resolves.toMatchObject({ outcome: 'completed' })
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('0123456789')
    expectStagingRemoved()
  })

  it('keeps the last synced ranges if the next sync reports a full drive', async () => {
    preStageSegments(Buffer.from('01234.....'), [
      { start: 0, end: 4, done: 5 },
      { start: 5, end: 9, done: 0 }
    ])
    const { done } = startModelTransfer(baseOpts())
    const tail = rangeResponse(5, 9)
    requests[0]!.emit('response', tail)
    vi.spyOn(fs, 'fdatasync').mockImplementationOnce((_fd, callback) => {
      setImmediate(callback, diskFullError())
    })
    tail.emit('data', Buffer.from('56789'))

    await expect(done).resolves.toMatchObject({
      outcome: 'paused',
      spacePause: { receivedBytes: 5, totalBytes: 10 }
    })
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('does not install a model if the final disk sync reports a full drive', async () => {
    const { handle } = startSegmented()
    vi.spyOn(fs, 'fdatasync').mockImplementationOnce((_fd, callback) => {
      setImmediate(callback, diskFullError())
    })
    const head = rangeResponse(0, 4)
    const tail = rangeResponse(5, 9)
    requests[1]!.emit('response', head)
    requests[2]!.emit('response', tail)
    head.emit('data', Buffer.from('01234'))
    tail.emit('data', Buffer.from('56789'))

    await expect(handle.done).resolves.toEqual({
      outcome: 'error',
      error: diskFullMessage,
      code: 'disk-space'
    })
    expectStagingRemoved()
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('drops the probe, fetches each range from the original URL and assembles them in order', async () => {
    const progress: number[] = []
    const { handle, probe } = startSegmented({ onProgress: (p) => progress.push(p.receivedBytes) })

    expect(probe.abort).toHaveBeenCalled()
    expect(requests).toHaveLength(3)
    const [, first, second] = requests
    expect(first!.__url).toBe(URL_MAIN)
    expect(second!.__url).toBe(URL_MAIN)
    expect(headerCalls(first!)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })
    expect(headerCalls(second!)).toMatchObject({ Range: 'bytes=5-9', 'If-Range': '"v1"' })
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(10)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toEqual([
      { start: 0, end: 4, done: 0 },
      { start: 5, end: 9, done: 0 }
    ])

    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))
    tail.emit('end')
    const head = rangeResponse(0, 4)
    first!.emit('response', head)
    head.emit('data', Buffer.from('012'))
    head.emit('data', Buffer.from('34'))
    head.emit('end')

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
    expect(progress).toEqual([5, 8, 10])
  })

  it('resumes a partly done segmented download by asking only for the missing bytes', async () => {
    const staged = Buffer.alloc(10)
    staged.write('0123456', 0)
    preStageSegments(staged, [
      { start: 0, end: 4, done: 5 },
      { start: 5, end: 9, done: 2 }
    ])

    const progress: number[] = []
    const handle = startModelTransfer(
      baseOpts({ segmentTuning: tuning, onProgress: (p) => progress.push(p.receivedBytes) })
    )
    expect(requests).toHaveLength(1)
    const req = requests[0]!
    expect(headerCalls(req)).toMatchObject({ Range: 'bytes=7-9', 'If-Range': '"v1"' })

    const res = rangeResponse(7, 9)
    req.emit('response', res)
    res.emit('data', Buffer.from('789'))
    res.emit('end')

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    expect(progress).toEqual([10])
  })

  it('stays on one stream when the server does not advertise byte ranges', async () => {
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')

    const outcome = await handle.done
    expect(outcome.outcome).toBe('completed')
    expect(requests).toHaveLength(1)
    expect(req.abort).not.toHaveBeenCalled()
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('stays on one stream for a file under the size threshold', async () => {
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '6', 'accept-ranges': 'bytes', etag: '"v1"' })
    req.emit('response', res)
    res.emit('data', Buffer.from('012345'))
    res.emit('end')

    const outcome = await handle.done
    expect(outcome.outcome).toBe('completed')
    expect(requests).toHaveLength(1)
  })

  it('falls back to one plain stream from byte zero when a range gets a 200', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    first!.emit('response', makeResponse(200, probeHeaders))

    await vi.waitFor(() => expect(requests).toHaveLength(4))
    expect(second!.abort).toHaveBeenCalled()
    const plain = requests[3]!
    expect(plain.__url).toBe(URL_MAIN)
    expect(headerCalls(plain)['Range']).toBeUndefined()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toBeUndefined()

    const res = makeResponse(200, probeHeaders)
    plain.emit('response', res)
    expect(requests).toHaveLength(4)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('pause keeps every written segment byte and the next request continues from them', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    const head = rangeResponse(0, 4)
    first!.emit('response', head)
    head.emit('data', Buffer.from('012'))
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    expect(handle.pause()).toBe(true)
    expect(await handle.done).toEqual({ outcome: 'paused' })
    expect(first!.abort).toHaveBeenCalled()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(10)
    const meta = readStagedMeta(stagingMetaPathFor(finalPath))
    expect(meta?.version).toBe(3)
    expect(meta?.segments).toEqual([
      { start: 0, end: 4, done: 3 },
      { start: 5, end: 9, done: 5 }
    ])

    const before = requests.length
    const again = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    expect(requests).toHaveLength(before + 1)
    const rest = requests[before]!
    expect(headerCalls(rest)).toMatchObject({ Range: 'bytes=3-4', 'If-Range': '"v1"' })
    const res = rangeResponse(3, 4)
    rest.emit('response', res)
    res.emit('data', Buffer.from('34'))
    res.emit('end')

    const outcome = await again.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('aborts a range that sent all its bytes but never ended once the download completes', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    const head = rangeResponse(0, 4)
    first!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))
    tail.emit('end')

    expect(await handle.done).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(first!.abort).toHaveBeenCalled()
    expect(second!.abort).not.toHaveBeenCalled()
  })

  it('pause aborts a range that sent all its bytes but never ended', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    const head = rangeResponse(0, 4)
    first!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56'))

    expect(handle.pause()).toBe(true)
    expect(await handle.done).toEqual({ outcome: 'paused' })
    expect(first!.abort).toHaveBeenCalled()
    expect(second!.abort).toHaveBeenCalled()
  })

  it('aborts a range that sent all its bytes when its response does not end within the idle timeout', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { handle } = startSegmented({ idleTimeoutMs: 20 })
      const [, first, second] = requests
      const head = rangeResponse(0, 4)
      first!.emit('response', head)
      head.emit('data', Buffer.from('01234'))
      const tail = rangeResponse(5, 9)
      second!.emit('response', tail)
      tail.emit('data', Buffer.from('56'))
      vi.advanceTimersByTime(15)
      tail.emit('data', Buffer.from('7'))
      vi.advanceTimersByTime(15)

      expect(first!.abort).toHaveBeenCalled()
      expect(second!.abort).not.toHaveBeenCalled()
      expect(requests).toHaveLength(3)

      tail.emit('data', Buffer.from('89'))
      tail.emit('end')
      const outcome = await handle.done
      expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    } finally {
      vi.useRealTimers()
    }
  })

  it('cancel deletes the staged segments', async () => {
    const { handle } = startSegmented()
    const head = rangeResponse(0, 4)
    requests[1]!.emit('response', head)
    head.emit('data', Buffer.from('012'))

    expect(handle.cancel()).toBe(true)
    expect(await handle.done).toEqual({ outcome: 'cancelled' })
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })

  it('retries a failed range from the original URL so an expired signed redirect is resolved again', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    first!.emit('redirect', 302, 'GET', CDN_URL)
    expect(requests).toHaveLength(4)
    requests[3]!.emit('error', new Error('net::ERR_CONNECTION_RESET'))

    expect(requests).toHaveLength(5)
    const retried = requests[4]!
    expect(retried.__url).toBe(URL_MAIN)
    expect(retried.__options['session']).toBeUndefined()
    expect(headerCalls(retried)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })

    const head = rangeResponse(0, 4)
    retried.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    const outcome = await handle.done
    expect(outcome.outcome).toBe('completed')
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('fetches a part that redirects to another host on its own session without cookies', async () => {
    const { handle } = startSegmented({ session: callerSession })
    const [, first, second] = requests
    expect(first!.__options['session']).toBe(callerSession)
    expect(first!.__options['useSessionCookies']).toBe(true)

    first!.emit('redirect', 302, 'GET', CDN_URL)
    second!.emit('redirect', 302, 'GET', CDN_URL)

    expect(first!.abort).toHaveBeenCalled()
    expect(first!.followRedirect).not.toHaveBeenCalled()
    expect(requests).toHaveLength(5)
    const [, , , headPart, tailPart] = requests
    expect(headPart!.__url).toBe(CDN_URL)
    expect(headPart!.__options['session']).toEqual({ __partition: 'comfy-download-part-0' })
    expect(headPart!.__options['useSessionCookies']).toBeUndefined()
    expect(headPart!.__options['redirect']).toBe('manual')
    expect(headerCalls(headPart!)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })
    expect(tailPart!.__options['session']).toEqual({ __partition: 'comfy-download-part-1' })
    expect(headerCalls(tailPart!)).toMatchObject({ Range: 'bytes=5-9', 'If-Range': '"v1"' })

    const head = rangeResponse(0, 4)
    headPart!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    const tail = rangeResponse(5, 9)
    tailPart!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it("keeps a part on the caller's session when it is answered by the original host", async () => {
    const { handle } = startSegmented({ session: callerSession })
    const [, first, second] = requests

    first!.emit('redirect', 307, 'GET', 'https://example.com/api/resolve-cache/model.safetensors')
    expect(first!.followRedirect).toHaveBeenCalled()
    expect(requests).toHaveLength(3)

    const head = rangeResponse(0, 4)
    first!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    const outcome = await handle.done
    expect(outcome.outcome).toBe('completed')
    expect(requests).toHaveLength(3)
    for (const part of [first!, second!]) {
      expect(part.__options['session']).toBe(callerSession)
      expect(part.__options['useSessionCookies']).toBe(true)
    }
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it.each([401, 403])(
    "falls back once to the caller's session when a part session gets HTTP %i",
    async (status) => {
      const { handle } = startSegmented({ session: callerSession })
      const [, first, second] = requests
      first!.emit('redirect', 302, 'GET', CDN_URL)
      const partRequest = requests[3]!
      partRequest.emit('response', makeResponse(status, {}))

      expect(partRequest.abort).toHaveBeenCalled()
      expect(requests).toHaveLength(5)
      const fallback = requests[4]!
      expect(fallback.__url).toBe(URL_MAIN)
      expect(fallback.__options['session']).toBe(callerSession)
      expect(fallback.__options['useSessionCookies']).toBe(true)
      expect(headerCalls(fallback)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })

      fallback.emit('redirect', 302, 'GET', CDN_URL)
      expect(fallback.followRedirect).toHaveBeenCalled()
      expect(requests).toHaveLength(5)

      const head = rangeResponse(0, 4)
      fallback.emit('response', head)
      head.emit('data', Buffer.from('01234'))
      second!.emit('redirect', 302, 'GET', CDN_URL)
      expect(second!.followRedirect).toHaveBeenCalled()
      expect(requests).toHaveLength(5)
      const tail = rangeResponse(5, 9)
      second!.emit('response', tail)
      tail.emit('data', Buffer.from('56789'))

      const outcome = await handle.done
      expect(outcome.outcome).toBe('completed')
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    }
  )

  it('refuses a part redirect to a disallowed host and never requests it', async () => {
    const blocked = 'http://169.254.169.254/latest/meta-data/'
    const { handle } = startSegmented({ session: callerSession })
    const first = requests[1]!
    first.emit('redirect', 302, 'GET', blocked)

    expect(first.followRedirect).not.toHaveBeenCalled()
    expect(first.abort).toHaveBeenCalled()
    for (let attempt = 3; attempt < requests.length; attempt++) {
      requests[attempt]!.emit('redirect', 302, 'GET', blocked)
    }

    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: redirected to a URL that is not allowed'
    })
    expect(requests.map((r) => r.__url)).not.toContain(blocked)
  })

  it('applies a caller-supplied policy to a same-host part redirect', async () => {
    const validateUrl = vi.fn((url: string) => !url.includes('blocked'))
    const { handle } = startSegmented({ validateUrl })
    const first = requests[1]!
    const hop = 'https://example.com/blocked/model.safetensors'
    first.emit('redirect', 302, 'GET', hop)

    expect(validateUrl).toHaveBeenCalledWith(hop)
    expect(first.followRedirect).not.toHaveBeenCalled()
    for (let attempt = 3; attempt < requests.length; attempt++) {
      requests[attempt]!.emit('redirect', 302, 'GET', hop)
    }
    expect((await handle.done).outcome).toBe('error')
  })

  it('keeps staged segments after a range fails on every attempt', async () => {
    const { handle } = startSegmented()
    const tail = rangeResponse(5, 9)
    requests[2]!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))
    requests[1]!.emit('error', new Error('net::ERR_CONNECTION_RESET'))
    requests[3]!.emit('error', new Error('net::ERR_CONNECTION_RESET'))
    requests[4]!.emit('error', new Error('net::ERR_CONNECTION_RESET'))

    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: net::ERR_CONNECTION_RESET'
    })
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toEqual([
      { start: 0, end: 4, done: 0 },
      { start: 5, end: 9, done: 5 }
    ])
  })

  it('discards staged segments when the server says the content changed', async () => {
    const { handle } = startSegmented()
    const res = makeResponse(206, {
      'content-range': 'bytes 0-4/10',
      'content-length': '5',
      etag: '"v2"'
    })
    requests[1]!.emit('response', res)

    const outcome = await handle.done
    expect(outcome).toEqual({
      outcome: 'error',
      error: 'Download failed: content changed on the server during resume'
    })
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
  })

  it('waits for a running range to finish before asking again for a range answered 429', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    first!.emit('response', makeResponse(429, { 'retry-after': '0' }))

    expect(first!.abort).toHaveBeenCalled()
    expect(requests).toHaveLength(3)

    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    expect(requests).toHaveLength(4)
    const again = requests[3]!
    expect(headerCalls(again)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })
    const head = rangeResponse(0, 4)
    again.emit('response', head)
    head.emit('data', Buffer.from('01234'))

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('retries a range answered 503 after Retry-After when it runs alone, and keeps the bytes after the last attempt', async () => {
    const { handle } = startSegmented()
    const [, first, second] = requests
    const tail = rangeResponse(5, 9)
    second!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))

    first!.emit('response', makeResponse(503, { 'retry-after': '0' }))
    await vi.waitFor(() => expect(requests).toHaveLength(4))
    requests[3]!.emit('response', makeResponse(503, { 'retry-after': '0' }))
    await vi.waitFor(() => expect(requests).toHaveLength(5))
    requests[4]!.emit('response', makeResponse(503, { 'retry-after': '0' }))

    const outcome = await handle.done
    expect(outcome).toEqual({ outcome: 'error', error: 'Download failed: HTTP 503' })
    expect(requests).toHaveLength(5)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toEqual([
      { start: 0, end: 4, done: 0 },
      { start: 5, end: 9, done: 5 }
    ])
  })

  it.each([
    [
      'a Content-Range for other bytes',
      makeResponse(206, { 'content-range': 'bytes 1-4/10', 'content-length': '4', etag: '"v1"' })
    ],
    ['HTTP 416', makeResponse(416, { 'content-range': 'bytes */10' })]
  ])(
    'falls back to one plain stream from byte zero when a range gets %s',
    async (_label, answer) => {
      const { handle } = startSegmented()
      requests[1]!.emit('response', answer)

      await vi.waitFor(() => expect(requests).toHaveLength(4))
      expect(requests[2]!.abort).toHaveBeenCalled()
      const plain = requests[3]!
      expect(headerCalls(plain)['Range']).toBeUndefined()

      const res = makeResponse(200, probeHeaders)
      plain.emit('response', res)
      res.emit('data', Buffer.from('0123456789'))
      res.emit('end')

      const outcome = await handle.done
      expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    }
  )

  it('does not count a range as stalled while it waits for a connection and another range is receiving', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    try {
      const { handle } = startSegmented({ idleTimeoutMs: 20 })
      const [, first, second] = requests
      const tail = rangeResponse(5, 9)
      second!.emit('response', tail)
      tail.emit('data', Buffer.from('56'))
      vi.advanceTimersByTime(15)
      tail.emit('data', Buffer.from('7'))
      vi.advanceTimersByTime(15)
      tail.emit('data', Buffer.from('8'))
      vi.advanceTimersByTime(15)

      expect(first!.abort).not.toHaveBeenCalled()
      expect(requests).toHaveLength(3)

      tail.emit('data', Buffer.from('9'))
      const head = rangeResponse(0, 4)
      first!.emit('response', head)
      head.emit('data', Buffer.from('01234'))

      const outcome = await handle.done
      expect(outcome).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
      expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
    } finally {
      vi.useRealTimers()
    }
  })

  it('counts a range waiting for a connection as stalled when no other range is receiving', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { handle } = startSegmented({ idleTimeoutMs: 20 })
    try {
      const first = requests[1]!
      vi.advanceTimersByTime(25)

      expect(first.abort).toHaveBeenCalled()
      expect(requests.length).toBeGreaterThan(3)
      expect(headerCalls(requests[requests.length - 1]!)['Range']).toMatch(/^bytes=/)
    } finally {
      handle.cancel()
      await handle.done
      vi.useRealTimers()
    }
  })

  it('waits out Retry-After before asking again for a range parked behind a running one', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] })
    const { handle } = startSegmented()
    try {
      const [, first, second] = requests
      first!.emit('response', makeResponse(429, { 'retry-after': '20' }))
      const tail = rangeResponse(5, 9)
      second!.emit('response', tail)
      tail.emit('data', Buffer.from('56789'))

      expect(requests).toHaveLength(3)
      vi.advanceTimersByTime(19_000)
      expect(requests).toHaveLength(3)
      vi.advanceTimersByTime(1_000)
      expect(requests).toHaveLength(4)
      expect(headerCalls(requests[3]!)).toMatchObject({ Range: 'bytes=0-4', 'If-Range': '"v1"' })
    } finally {
      handle.cancel()
      await handle.done
      vi.useRealTimers()
    }
  })

  it('pauses a retried range that refills the write queue and resumes that same range once it drains', async () => {
    const MIB = 1024 * 1024
    const half = 16 * MIB
    const total = 2 * half
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    requests[0]!.emit(
      'response',
      makeResponse(200, { 'content-length': String(total), 'accept-ranges': 'bytes', etag: '"v1"' })
    )
    const part = (from: number, to: number): FakeResponse =>
      makeResponse(206, {
        'content-range': `bytes ${from}-${to}/${total}`,
        'content-length': String(to - from + 1),
        etag: '"v1"'
      })

    const dropped = part(0, half - 1)
    requests[1]!.emit('response', dropped)
    dropped.emit('data', Buffer.alloc(9 * MIB, 1))
    expect(dropped.pause).toHaveBeenCalled()
    dropped.emit('error', new Error('net::ERR_CONNECTION_RESET'))

    expect(requests).toHaveLength(4)
    expect(headerCalls(requests[3]!)['Range']).toBe(`bytes=${9 * MIB}-${half - 1}`)
    const replacement = part(9 * MIB, half - 1)
    requests[3]!.emit('response', replacement)
    replacement.emit('data', Buffer.alloc(MIB, 2))
    expect(replacement.pause).toHaveBeenCalled()

    await vi.waitFor(() => expect(replacement.resume).toHaveBeenCalled())
    expect(dropped.resume).not.toHaveBeenCalled()
    handle.cancel()
    await handle.done
  })

  it('keeps the saved SHA-256 when a resumed range falls back to one stream', async () => {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), Buffer.alloc(10))
    writeStagedMeta(
      stagingMetaPathFor(finalPath),
      stagedMeta({
        version: 3,
        expectedSize: 10,
        etag: '"v1"',
        sha256: '84d89877f0d4041efb6bf91a16f0248f2fd573e6af05c19f96bedb9f882f7882',
        segments: [
          { start: 0, end: 4, done: 0 },
          { start: 5, end: 9, done: 0 }
        ]
      })
    )
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    expect(requests).toHaveLength(2)
    requests[0]!.emit('response', makeResponse(200, probeHeaders))

    await vi.waitFor(() => expect(requests).toHaveLength(3))
    const plain = requests[2]!
    expect(headerCalls(plain)['Range']).toBeUndefined()
    const res = makeResponse(200, probeHeaders)
    plain.emit('response', res)
    res.emit('data', Buffer.from('abcdefghij'))
    res.emit('end')

    const outcome = await handle.done
    expect(outcome).toMatchObject({ outcome: 'error', code: 'checksum-mismatch' })
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('starts over rather than send a mirror validator to the original URL once mirrors are off', async () => {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), Buffer.alloc(10))
    writeStagedMeta(
      stagingMetaPathFor(finalPath),
      stagedMeta({
        version: 3,
        expectedSize: 10,
        etag: '"v1"',
        segments: [
          { start: 0, end: 4, done: 5 },
          { start: 5, end: 9, done: 0 }
        ],
        segmentsFromMirror: true
      })
    )
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))

    expect(requests).toHaveLength(1)
    expect(requests[0]!.__url).toBe(URL_MAIN)
    expect(headerCalls(requests[0]!)['Range']).toBeUndefined()
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toBeUndefined()
    handle.cancel()
    await handle.done
  })
})

describe('disk space', () => {
  const tuning: Partial<SegmentTuning> = {
    minBytes: 8,
    maxSegments: 2,
    minSegmentBytes: 4,
    persistEveryBytes: 1_000_000,
    maxAttempts: 3
  }

  function freeBytes(bytes: number): void {
    vi.spyOn(fs, 'statfsSync').mockReturnValue({ bavail: bytes, bsize: 1 } as never)
  }

  const shortfall = 'Free up 0.6 GB of space, then try again'

  it('clears unresumable bytes without a validator and leaves a completed file alone', async () => {
    const { done } = startModelTransfer(baseOpts())
    const response = makeResponse(200)
    requests[0]!.emit('response', response)
    response.emit('data', Buffer.from('012'))
    await vi.waitFor(() => expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(3))
    fs.writeFileSync(finalPath, 'existing model')
    failNextWrite(diskFullError())
    response.emit('data', Buffer.from('345'))

    await expect(done).resolves.toEqual({
      outcome: 'error',
      error: diskFullMessage,
      code: 'disk-space'
    })
    expect(requests[0]!.abort).toHaveBeenCalled()
    expectStagingRemoved()
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('existing model')
  })

  it('honors Cancel when a pending write reports a full drive', async () => {
    const handle = startModelTransfer(baseOpts())
    const response = makeResponse(200, { etag: '"v1"' })
    requests[0]!.emit('response', response)
    failNextWrite(diskFullError())
    response.emit('data', Buffer.from('012'))
    expect(handle.cancel()).toBe(true)

    await expect(handle.done).resolves.toEqual({ outcome: 'cancelled' })
    expectStagingRemoved()
  })

  it('keeps the saved prefix when the last write runs out of space after the response ends', async () => {
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), '01234')
    writeStagedMeta(stagingMetaPathFor(finalPath), stagedMeta())
    const { done } = startModelTransfer(baseOpts())
    expect(headerCalls(requests[0]!).Range).toBe('bytes=5-')
    const response = makeResponse(206, { 'content-range': 'bytes 5-9/10' })
    requests[0]!.emit('response', response)
    failNextWrite(diskFullError())
    response.emit('data', Buffer.from('56789'))
    response.emit('end')

    await expect(done).resolves.toMatchObject({
      outcome: 'paused',
      spacePause: { receivedBytes: 5, totalBytes: 10 }
    })
    const expiresAt = readStagedMeta(stagingMetaPathFor(finalPath))?.spacePauseExpiresAt
    expect(expiresAt).toBeGreaterThan(Date.now() + SPACE_PAUSE_RETENTION_MS - 10_000)
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf8')).toBe('01234')

    const retry = startModelTransfer(baseOpts())
    expect(headerCalls(requests[1]!)).toMatchObject({ Range: 'bytes=5-', 'If-Range': '"v1"' })
    const fresh = makeResponse(206, { 'content-range': 'bytes 5-9/10' })
    requests[1]!.emit('response', fresh)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.spacePauseExpiresAt).toBeUndefined()
    fresh.emit('data', Buffer.from('56789'))
    fresh.emit('end')
    await expect(retry.done).resolves.toMatchObject({ outcome: 'completed' })
    expect(fs.readFileSync(finalPath, 'utf8')).toBe('0123456789')
  })

  it('pauses an unknown-size download before it consumes the disk reserve', async () => {
    vi.spyOn(fs.promises, 'statfs').mockResolvedValue({ bavail: 1, bsize: 1 } as never)
    const requestedWrites = writeOnlyFirstByte()
    const { done } = startModelTransfer(baseOpts())
    const response = makeResponse(200, { etag: '"v1"' })
    requests[0]!.emit('response', response)
    const chunk = Buffer.alloc(64 * 1024 * 1024)
    response.emit('data', chunk)

    await expect(done).resolves.toMatchObject({
      outcome: 'paused',
      spacePause: { receivedBytes: 1, totalBytes: 0 }
    })
    expect(requestedWrites).toEqual([chunk.length])
    expect(requests[0]!.abort).toHaveBeenCalled()
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(1)
  })

  it('stays paused with the same expiry if Resume still needs space', async () => {
    const expiresAt = Date.now() + 10_000
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), '01234')
    writeStagedMeta(stagingMetaPathFor(finalPath), stagedMeta({ spacePauseExpiresAt: expiresAt }))
    freeBytes(1)
    const { done } = startModelTransfer(baseOpts())
    await expect(done).resolves.toEqual({
      outcome: 'paused',
      spacePause: { receivedBytes: 5, totalBytes: 10, expiresAt }
    })
    expect(requests).toHaveLength(0)
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf8')).toBe('01234')
  })

  it('keeps the deadline when only the resumed response reveals that the file will not fit', async () => {
    const expiresAt = Date.now() + 10_000
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), '01234')
    const metaPath = stagingMetaPathFor(finalPath)
    writeStagedMeta(metaPath, stagedMeta({ expectedSize: 0, spacePauseExpiresAt: expiresAt }))
    freeBytes(DISK_SPACE_RESERVE_BYTES)
    const { done } = startModelTransfer(baseOpts())
    const response = makeResponse(206, { 'content-range': 'bytes 5-9/10' })
    requests[0]!.emit('response', response)
    await expect(done).resolves.toEqual({
      outcome: 'paused',
      spacePause: { receivedBytes: 5, totalBytes: 10, expiresAt }
    })
    expect(readStagedMeta(metaPath)).toMatchObject({
      expectedSize: 10,
      spacePauseExpiresAt: expiresAt
    })
    await expect(startModelTransfer(baseOpts()).done).resolves.toMatchObject({ outcome: 'paused' })
    expect(requests).toHaveLength(1)
  })

  it('preserves progress on other write errors', async () => {
    const { done } = startModelTransfer(baseOpts())
    const response = makeResponse(200, { 'content-length': '10', etag: '"v1"' })
    requests[0]!.emit('response', response)
    response.emit('data', Buffer.from('012'))
    await vi.waitFor(() => expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(3))
    failNextWrite(Object.assign(new Error('I/O error'), { code: 'EIO' }))
    response.emit('data', Buffer.from('345'))

    await expect(done).resolves.toEqual({ outcome: 'error', error: 'Write failed: I/O error' })
    expect(fs.readFileSync(stagingPathFor(finalPath), 'utf8')).toBe('012')
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.etag).toBe('"v1"')
  })

  it('stops before writing when the drive cannot hold the file', async () => {
    freeBytes(100)
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    req.emit('response', makeResponse(200, { 'content-length': '10' }))
    expect(await handle.done).toEqual({ outcome: 'error', error: shortfall, code: 'disk-space' })
    expect(req.abort).toHaveBeenCalled()
    expect(fs.existsSync(finalPath)).toBe(false)
  })

  it('stops a parallel download before asking for any range', async () => {
    freeBytes(100)
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    requests[0]!.emit(
      'response',
      makeResponse(200, { 'content-length': '10', 'accept-ranges': 'bytes', etag: '"v1"' })
    )
    expect(await handle.done).toEqual({ outcome: 'error', error: shortfall, code: 'disk-space' })
    expect(requests).toHaveLength(1)
  })

  it('keeps saved ranges and asks for nothing when a resume no longer fits', async () => {
    freeBytes(100)
    fs.mkdirSync(path.dirname(finalPath), { recursive: true })
    fs.writeFileSync(stagingPathFor(finalPath), '')
    fs.truncateSync(stagingPathFor(finalPath), 10)
    const segments = [
      { start: 0, end: 4, done: 0 },
      { start: 5, end: 9, done: 0 }
    ]
    writeStagedMeta(
      stagingMetaPathFor(finalPath),
      stagedMeta({ version: 3, expectedSize: 10, etag: '"v1"', segments })
    )
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning }))
    const outcome = await handle.done
    expect(outcome).toMatchObject({ outcome: 'error' })
    expect((outcome as { error: string }).error).toBe(shortfall)
    expect(requests).toHaveLength(0)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(10)
    expect(readStagedMeta(stagingMetaPathFor(finalPath))?.segments).toEqual(segments)
  })

  it('downloads when the drive has room', async () => {
    freeBytes(DISK_SPACE_RESERVE_BYTES + 10)
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    expect(await handle.done).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
  })

  it('downloads when free space cannot be read', async () => {
    vi.spyOn(fs, 'statfsSync').mockImplementation(() => {
      throw new Error('ENOSYS')
    })
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, { 'content-length': '10' })
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    expect(await handle.done).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
  })

  it('does not check a download whose size the server does not give', async () => {
    const statfs = vi.spyOn(fs, 'statfsSync')
    const handle = startModelTransfer(baseOpts())
    const req = requests[0]!
    const res = makeResponse(200, {})
    req.emit('response', res)
    res.emit('data', Buffer.from('0123456789'))
    res.emit('end')
    await handle.done
    expect(statfs).not.toHaveBeenCalled()
  })
})

describe('sparse staging file', () => {
  const tuning: Partial<SegmentTuning> = {
    minBytes: 8,
    maxSegments: 2,
    minSegmentBytes: 4,
    persistEveryBytes: 1_000_000,
    maxAttempts: 3
  }

  const probeHeaders = {
    'content-length': '10',
    'accept-ranges': 'bytes',
    etag: '"v1"'
  }

  function rangeResponse(from: number, to: number): FakeResponse {
    return makeResponse(206, {
      'content-range': `bytes ${from}-${to}/10`,
      'content-length': String(to - from + 1),
      etag: '"v1"'
    })
  }

  function holdSparseFlag(): (sparse: boolean) => void {
    let release!: (sparse: boolean) => void
    sparseFlag.needed = true
    sparseFlag.mark.mockReturnValue(
      new Promise<boolean>((resolve) => {
        release = resolve
      })
    )
    return (sparse) => release(sparse)
  }

  function startParallel(overrides: Partial<ModelTransferOptions> = {}) {
    const handle = startModelTransfer(baseOpts({ segmentTuning: tuning, ...overrides }))
    requests[0]!.emit('response', makeResponse(200, probeHeaders))
    return handle
  }

  it('marks the staging file sparse before sizing it, then asks for the ranges', async () => {
    const release = holdSparseFlag()
    const onStagingSparse = vi.fn()
    const handle = startParallel({ onStagingSparse })

    expect(sparseFlag.mark).toHaveBeenCalledWith(stagingPathFor(finalPath))
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
    expect(requests).toHaveLength(1)

    release(true)
    await flush()
    expect(onStagingSparse).toHaveBeenCalledWith(true)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(10)
    expect(requests).toHaveLength(3)

    const head = rangeResponse(0, 4)
    requests[1]!.emit('response', head)
    head.emit('data', Buffer.from('01234'))
    head.emit('end')
    const tail = rangeResponse(5, 9)
    requests[2]!.emit('response', tail)
    tail.emit('data', Buffer.from('56789'))
    tail.emit('end')
    expect(await handle.done).toEqual({ outcome: 'completed', savePath: finalPath, finalBytes: 10 })
    expect(fs.readFileSync(finalPath, 'utf-8')).toBe('0123456789')
  })

  it('downloads as before when the sparse flag cannot be set', async () => {
    const release = holdSparseFlag()
    const onStagingSparse = vi.fn()
    const handle = startParallel({ onStagingSparse })

    release(false)
    await flush()
    expect(onStagingSparse).toHaveBeenCalledWith(false)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(10)
    expect(requests).toHaveLength(3)

    expect(handle.cancel()).toBe(true)
    expect(await handle.done).toEqual({ outcome: 'cancelled' })
  })

  it('cancel while the flag is being set waits for it, then deletes the staged files', async () => {
    const release = holdSparseFlag()
    const handle = startParallel()
    let settled = false
    void handle.done.then(() => {
      settled = true
    })

    expect(handle.cancel()).toBe(true)
    await flush()
    expect(settled).toBe(false)

    release(true)
    expect(await handle.done).toEqual({ outcome: 'cancelled' })
    expect(requests).toHaveLength(1)
    expect(fs.existsSync(stagingPathFor(finalPath))).toBe(false)
    expect(fs.existsSync(stagingMetaPathFor(finalPath))).toBe(false)
  })

  it('pause while the flag is being set asks for no range and leaves the file unsized', async () => {
    const release = holdSparseFlag()
    const handle = startParallel()

    expect(handle.pause()).toBe(true)
    release(true)
    expect(await handle.done).toEqual({ outcome: 'paused' })
    expect(requests).toHaveLength(1)
    expect(fs.statSync(stagingPathFor(finalPath)).size).toBe(0)
  })

  it('does not run the sparse step when the system does not need it', async () => {
    const handle = startParallel()
    expect(sparseFlag.mark).not.toHaveBeenCalled()
    expect(requests).toHaveLength(3)
    expect(handle.cancel()).toBe(true)
    expect(await handle.done).toEqual({ outcome: 'cancelled' })
  })
})
