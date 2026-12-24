import { createHash } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { ByteRange, UploadPiece } from './deployModels'
import { shareConnection } from './shareConnection'
import { stagingModelUpload } from './shareUpload'

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }))

const bytes = Buffer.from('first model')
const file = {
  id: '1',
  folder: 'loras',
  name: 'a b.pt',
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex')
}
const bucket = 'comfy-builder-fixture-stg'

function piece(partNumber: number, offsetBytes: number, sizeBytes: number): UploadPiece {
  const uploadUrl = `https://storage.googleapis.com/${bucket}/ws/blobs/blob/parts/${partNumber}?X-Goog-Signature=synthetic`
  return { partNumber, offsetBytes, sizeBytes, uploadUrl }
}
const pieces = [piece(1, 0, 5), piece(2, 5, 6)]

beforeEach(() => vi.stubGlobal('__STAGING_SHARE_BUCKET__', bucket))
afterEach(() => vi.unstubAllGlobals())

type Reply = number | 'dropped' | 'landed, then dropped'

function setup(replies: Reply[] = []) {
  const stored = new Map<number, string>()
  const send = vi.fn(async (url: URL, init: RequestInit) => {
    const reply = replies.shift() ?? 200
    const reader = (init.body as ReadableStream<Uint8Array>).getReader()
    const received: Uint8Array[] = []
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      received.push(value)
      if (reply === 'dropped') throw new TypeError('fetch failed')
    }
    if (typeof reply === 'number' && reply !== 200) return new Response(null, { status: reply })
    stored.set(Number(url.pathname.split('/').at(-1)), Buffer.concat(received).toString())
    if (reply === 'landed, then dropped') throw new TypeError('fetch failed')
    return new Response(null)
  })
  vi.stubGlobal('fetch', send)
  const stop = new AbortController()
  const read = vi.fn(async function* (_id: string, _signal: AbortSignal, range?: ByteRange) {
    const { start, end } = range!
    yield bytes.subarray(start, start + 2)
    yield bytes.subarray(start + 2, end)
  })
  const missingPieces = vi.fn(async () => pieces.filter((p) => !stored.has(p.partNumber)))
  const joinPieces = vi.fn(async () => {})
  const waiting = vi.fn()
  const { untilAnswered } = shareConnection(stop.signal, () => true, waiting)
  const upload = stagingModelUpload('ws', read, { missingPieces, joinPieces }, untilAnswered)
  const progress = vi.fn()
  const run = (parts = pieces, model = file) =>
    upload(model, { blobId: 'blob', parts }, stop.signal, progress)
  return { run, send, read, stored, stop, progress, missingPieces, joinPieces, waiting }
}

it('streams create-only pieces at their signed length without forwarding credentials', async () => {
  const { run, send, stored, progress, joinPieces, missingPieces } = setup()
  await run()
  expect([...stored.values()]).toEqual(['first', ' model'])
  expect(progress.mock.calls.flat()).toEqual([2, 5, 7])
  expect(send).toHaveBeenNthCalledWith(
    1,
    new URL(pieces[0]!.uploadUrl),
    expect.objectContaining({
      method: 'PUT',
      headers: { 'content-length': '5', 'x-goog-if-generation-match': '0' },
      redirect: 'error',
      credentials: 'omit'
    })
  )
  expect(missingPieces).not.toHaveBeenCalled()
  expect(joinPieces).toHaveBeenCalledExactlyOnceWith('blob')
})

it('carries on from the piece that was cut off', async () => {
  const { run, send, stored, waiting, joinPieces } = setup([200, 'dropped', 'dropped'])
  await run()
  expect(send.mock.calls.map(([url]) => url.pathname.at(-1))).toEqual(['1', '2', '2', '2'])
  expect([...stored.values()]).toEqual(['first', ' model'])
  expect(waiting).toHaveBeenCalledWith(true)
  expect(waiting.mock.calls.at(-1)).toEqual([false])
  expect(joinPieces).toHaveBeenCalledOnce()
})

it('does not send a piece again when only its answer was lost', async () => {
  const { run, send, joinPieces } = setup(['landed, then dropped'])
  await run()
  expect(send).toHaveBeenCalledTimes(2)
  expect(joinPieces).toHaveBeenCalledOnce()
})

it('sends only what an earlier share left unfinished', async () => {
  const { run, stored } = setup()
  await run([pieces[1]!])
  expect([...stored]).toEqual([[2, ' model']])
})

it('gets a fresh link when one has expired', async () => {
  const { run, send, missingPieces, waiting, joinPieces } = setup([400])
  const uploadUrl = pieces[0]!.uploadUrl.replace('synthetic', 'fresh')
  missingPieces.mockResolvedValueOnce([{ ...pieces[0]!, uploadUrl }, pieces[1]!])
  await run()
  expect(send.mock.calls[1]?.[0]).toEqual(new URL(uploadUrl))
  expect(waiting).not.toHaveBeenCalledWith(true)
  expect(joinPieces).toHaveBeenCalledOnce()
})

it('stops when the store keeps refusing', async () => {
  const { run, joinPieces } = setup([403, 403, 403, 403])
  await expect(run()).rejects.toThrow('upload')
  expect(joinPieces).not.toHaveBeenCalled()
})

it.each([
  ['storage.googleapis.com', 'example.invalid'],
  ['-stg', '-prod'],
  ['-stg', '-test'],
  [bucket, 'comfy-builder-another-stg'],
  ['/ws/', '/other/'],
  ['/blob/', '/other/'],
  ['/parts/1', '/parts/2'],
  ['/parts/1', '/a%20b.pt'],
  ['X-Goog-Signature', 'unsigned']
])('refuses a change to %s before reading the file', async (from, to) => {
  const { run, read, send } = setup()
  const changed = { ...pieces[0]!, uploadUrl: pieces[0]!.uploadUrl.replace(from, to) }
  await expect(run([changed])).rejects.toMatchObject({
    cause: new Error('Invalid model upload destination.')
  })
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('refuses a piece that runs past the end of the file', async () => {
  const { run, send } = setup()
  await expect(run([piece(1, 0, file.size + 1)])).rejects.toThrow('upload')
  expect(send).not.toHaveBeenCalled()
})

it('refuses an upload without a bucket pinned in the build', async () => {
  const { run, read, send } = setup()
  vi.stubGlobal('__STAGING_SHARE_BUCKET__', null)
  await expect(run()).rejects.toThrow('upload')
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('never completes an upload that no longer matches the reviewed fingerprint', async () => {
  const { run, joinPieces } = setup()
  await expect(run(pieces, { ...file, sha256: '0'.repeat(64) })).rejects.toThrow('upload')
  expect(joinPieces).not.toHaveBeenCalled()
})

it('fails at once, without storing the piece, when the file moves', async () => {
  const { run, read, send, stored, waiting } = setup()
  read.mockImplementationOnce(async function* () {
    yield bytes.subarray(0, 2)
    yield bytes.subarray(2, 5)
    throw new Error('The model changed or is unavailable.')
  })
  await expect(run()).rejects.toThrow('upload')
  expect(send).toHaveBeenCalledOnce()
  expect(stored.size).toBe(0)
  expect(waiting).not.toHaveBeenCalledWith(true)
})

it('stops reading on cancellation', async () => {
  const { run, stop, progress, stored } = setup()
  progress.mockImplementationOnce(() => stop.abort(new Error('Cancelled share')))
  await expect(run()).rejects.toThrow('Cancelled share')
  expect(stored.size).toBe(0)
})
