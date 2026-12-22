import { createHash } from 'node:crypto'
import type { Hash } from 'node:crypto'
import { Readable } from 'node:stream'
import { ComfyBuilderApiError } from '../comfybuilder/errors'
import type { LookupJobs } from '../comfybuilder/localModels'
import type { ByteRange, deployModels, UploadPiece } from './deployModels'
import { connectionLost, serverBusy } from './shareConnection'
import type { ShareConnection } from './shareConnection'

const STALLED_MS = 60_000

type Jobs = Parameters<typeof deployModels>[2]
type Upload = Jobs['upload']
type Model = Parameters<Upload>[0]

class StoreRefusal extends Error {}

function stagingTarget(
  workspaceId: string,
  file: Model,
  blobId: string,
  { uploadUrl, partNumber, offsetBytes, sizeBytes }: UploadPiece
) {
  const url = new URL(uploadUrl)
  const segments = url.pathname.split('/').map(decodeURIComponent)
  const bucket = typeof __STAGING_SHARE_BUCKET__ === 'undefined' ? null : __STAGING_SHARE_BUCKET__
  const expected = ['', bucket, workspaceId, 'blobs', blobId, 'parts', String(partNumber)]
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
    segments.some((value, i) => value !== expected[i] || /[\\/]/.test(value)) ||
    !Number.isSafeInteger(partNumber) ||
    !Number.isSafeInteger(offsetBytes) ||
    !Number.isSafeInteger(sizeBytes) ||
    offsetBytes < 0 ||
    sizeBytes <= 0 ||
    offsetBytes + sizeBytes > file.size
  )
    throw new Error('Invalid model upload destination.')
  return url
}

export function stagingModelUpload(
  workspaceId: string,
  read: Jobs['read'],
  { missingPieces, joinPieces }: Pick<LookupJobs, 'missingPieces' | 'joinPieces'>,
  untilAnswered: ShareConnection['untilAnswered']
): Upload {
  return async (file, { blobId, parts }, signal, progress) => {
    signal.throwIfAborted()

    async function* hashed(range: ByteRange, hash: Hash) {
      let done = range.start
      for await (const chunk of read(file.id, signal, range)) {
        signal.throwIfAborted()
        if (!chunk.length) continue
        done += chunk.length
        if (done > range.end) throw new Error('Model size changed.')
        hash.update(chunk)
        yield chunk
        if (done < file.size) progress(done)
      }
      if (done !== range.end) throw new Error('Model size changed.')
    }

    async function* checkedBeforeLastChunk(range: ByteRange, hash: Hash) {
      let held: Uint8Array | undefined
      for await (const chunk of hashed(range, hash)) {
        if (held) yield held
        held = chunk
      }
      if (held) yield held
    }

    async function send(url: URL, range: ByteRange, hash: Hash) {
      const stalled = new AbortController()
      const timer = setTimeout(() => stalled.abort(), STALLED_MS)
      let unreadable: unknown
      async function* body() {
        try {
          for await (const chunk of checkedBeforeLastChunk(range, hash)) {
            yield chunk
            timer.refresh()
          }
        } catch (error) {
          unreadable = error
          throw error
        }
      }
      const source = Readable.from(body(), { objectMode: false, signal })
      try {
        const init = {
          method: 'PUT',
          headers: {
            'content-length': String(range.end - range.start),
            'x-goog-if-generation-match': '0'
          },
          body: Readable.toWeb(source) as ReadableStream<Uint8Array>,
          duplex: 'half' as const,
          redirect: 'error' as const,
          credentials: 'omit' as const,
          signal: AbortSignal.any([signal, stalled.signal])
        }
        const response = await fetch(url, init)
        await response.body?.cancel()
        if (!response.ok || !source.readableEnded) throw new StoreRefusal()
      } catch (error) {
        signal.throwIfAborted()
        if (unreadable) throw unreadable
        if (error instanceof StoreRefusal) throw error
        throw new ComfyBuilderApiError('network', 'The upload was cut off.')
      } finally {
        clearTimeout(timer)
        source.destroy()
      }
    }

    let hash = createHash('sha256')
    let offset = 0
    let missing = parts

    async function readStored(end: number) {
      if (end === offset) return
      const next = hash.copy()
      for await (const chunk of hashed({ start: offset, end }, next)) void chunk
      hash = next
      offset = end
    }

    async function sendNextPiece(): Promise<boolean> {
      const piece = missing
        .filter(({ offsetBytes }) => offsetBytes >= offset)
        .sort((a, b) => a.offsetBytes - b.offsetBytes)[0]
      const url = piece && stagingTarget(workspaceId, file, blobId, piece)
      await readStored(piece?.offsetBytes ?? file.size)
      if (!piece || !url) return false
      const end = piece.offsetBytes + piece.sizeBytes
      const next = hash.copy()
      await send(url, { start: offset, end }, next)
      hash = next
      offset = end
      return offset < file.size
    }

    const retried = (error: unknown) => error instanceof StoreRefusal || serverBusy(error)
    try {
      let more = true
      while (more) {
        let interrupted = false
        more = await untilAnswered(
          async () => {
            if (interrupted) missing = await missingPieces(blobId)
            interrupted = true
            return sendNextPiece()
          },
          connectionLost,
          retried
        )
      }
      if (hash.digest('hex') !== file.sha256)
        throw new Error('The model changed. Review the build again.')
      await untilAnswered(() => joinPieces(blobId))
    } catch (error) {
      signal.throwIfAborted()
      throw new Error('Could not upload the selected model.', { cause: error })
    }
  }
}
