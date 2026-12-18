import { createHash } from 'node:crypto'
import { Readable } from 'node:stream'
import type { deployModels } from './deployModels'

type Jobs = Parameters<typeof deployModels>[2]
type Upload = Jobs['upload']
type Model = Parameters<Upload>[0]
type Destination = Parameters<Upload>[1]

function stagingTarget(workspaceId: string, file: Model, { blobId, uploadUrl }: Destination) {
  const url = new URL(uploadUrl)
  const segments = url.pathname.split('/').map(decodeURIComponent)
  const bucket = typeof __STAGING_SHARE_BUCKET__ === 'undefined' ? null : __STAGING_SHARE_BUCKET__
  const expected = ['', bucket, workspaceId, 'blobs', blobId, file.name]
  if (
    url.origin !== 'https://storage.googleapis.com' ||
    url.username ||
    url.password ||
    url.hash ||
    !bucket ||
    !workspaceId ||
    !blobId ||
    !url.searchParams.get('X-Goog-Signature') ||
    segments.length !== expected.length ||
    segments.some((value, i) => value !== expected[i] || /[\\/]/.test(value))
  )
    throw new Error('Invalid model upload destination.')
  return url
}

async function* verifiedBytes(
  read: Jobs['read'],
  file: Model,
  signal: AbortSignal,
  progress: (done: number) => void
) {
  const hash = createHash('sha256')
  let total = 0
  let last: Uint8Array | undefined
  for await (const chunk of read(file.id, signal)) {
    signal.throwIfAborted()
    if (!chunk.length) continue
    total += chunk.length
    if (total > file.size) throw new Error('Model size changed.')
    hash.update(chunk)
    if (total === file.size) last = chunk
    else {
      yield chunk
      progress(total)
    }
  }
  signal.throwIfAborted()
  if (!last || hash.digest('hex') !== file.sha256)
    throw new Error('The model changed. Review the build again.')
  yield last
}

export function stagingModelUpload(workspaceId: string, read: Jobs['read']): Upload {
  return async (file, destination, signal, progress) => {
    signal.throwIfAborted()
    const url = stagingTarget(workspaceId, file, destination)
    const source = Readable.from(verifiedBytes(read, file, signal, progress), {
      objectMode: false,
      signal
    })
    try {
      const init = {
        method: 'PUT',
        headers: { 'content-length': String(file.size), 'x-goog-if-generation-match': '0' },
        body: Readable.toWeb(source) as ReadableStream<Uint8Array>,
        duplex: 'half' as const,
        redirect: 'error' as const,
        credentials: 'omit' as const,
        signal
      }
      const response = await fetch(url, init)
      await response.body?.cancel()
      if (!response.ok || !source.readableEnded) throw new Error()
    } catch {
      signal.throwIfAborted()
      throw new Error('Could not upload the selected model.')
    } finally {
      source.destroy()
    }
  }
}
