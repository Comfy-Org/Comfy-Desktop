import { createHash } from 'node:crypto'
import { afterEach, expect, it, vi } from 'vitest'
import { stagingModelUpload } from './shareUpload'

const bytes = Buffer.from('first')
const file = {
  id: '1',
  folder: 'loras',
  name: 'a b.pt',
  size: bytes.length,
  sha256: createHash('sha256').update(bytes).digest('hex')
}
const bucket = 'comfy-builder-fixture-stg'
const destination = {
  blobId: 'blob',
  uploadUrl: `https://storage.googleapis.com/${bucket}/ws/blobs/blob/a%20b.pt?X-Goog-Signature=synthetic`
}

afterEach(() => vi.unstubAllGlobals())

function setup(status = 200) {
  vi.stubGlobal('__STAGING_SHARE_BUCKET__', bucket)
  const received: number[] = []
  const send = vi.fn(async (_url: URL, init: RequestInit) => {
    const reader = (init.body as ReadableStream<Uint8Array>).getReader()
    while (true) {
      const { value, done } = await reader.read()
      if (done) break
      received.push(...value)
    }
    return new Response(null, { status })
  })
  vi.stubGlobal('fetch', send)
  const stop = new AbortController()
  const read = vi.fn(async function* () {
    yield bytes.subarray(0, 2)
    yield bytes.subarray(2)
  })
  const upload = stagingModelUpload('ws', read)
  const progress = vi.fn()
  const run = (url = destination.uploadUrl, model = file) =>
    upload(model, { ...destination, uploadUrl: url }, stop.signal, progress)
  return { run, send, read, received, stop, progress }
}

it('streams a create-only upload at the signed length without forwarding credentials', async () => {
  const { run, send, received, progress } = setup()
  await run()
  expect(Buffer.from(received)).toEqual(bytes)
  expect(progress).toHaveBeenCalledWith(2)
  expect(send).toHaveBeenCalledWith(
    new URL(destination.uploadUrl),
    expect.objectContaining({
      method: 'PUT',
      headers: { 'content-length': '5', 'x-goog-if-generation-match': '0' },
      redirect: 'error',
      credentials: 'omit'
    })
  )
})

it.each([
  ['storage.googleapis.com', 'example.invalid'],
  ['-stg', '-prod'],
  ['-stg', '-test'],
  [bucket, 'comfy-builder-another-stg'],
  ['/ws/', '/other/'],
  ['/blob/', '/other/'],
  ['a%20b.pt', 'other.pt'],
  ['X-Goog-Signature', 'unsigned']
])('refuses a change to %s before reading the file', async (from, to) => {
  const { run, read, send } = setup()
  await expect(run(destination.uploadUrl.replace(from, to))).rejects.toThrow('destination')
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('refuses an upload without a bucket pinned in the build', async () => {
  const { run, read, send } = setup()
  vi.stubGlobal('__STAGING_SHARE_BUCKET__', null)
  await expect(run()).rejects.toThrow('destination')
  expect(read).not.toHaveBeenCalled()
  expect(send).not.toHaveBeenCalled()
})

it('withholds the last chunk if the reviewed fingerprint no longer matches', async () => {
  const { run, received } = setup()
  await expect(run(undefined, { ...file, sha256: '0'.repeat(64) })).rejects.toThrow('upload')
  expect(received.length).toBeLessThan(file.size)
})

it('stops when the store refuses an overwrite', async () => {
  const { run } = setup(412)
  await expect(run()).rejects.toThrow('upload')
})

it('stops reading on cancellation', async () => {
  const { run, stop, progress, received } = setup()
  progress.mockImplementationOnce(() => stop.abort(new Error('Cancelled share')))
  await expect(run()).rejects.toThrow('Cancelled share')
  expect(received.length).toBeLessThan(file.size)
})
