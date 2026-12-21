import { setTimeout as sleep } from 'node:timers/promises'
import type { deployModels } from '../devplatform/deployModels'

export type LookupJobs = Pick<
  Parameters<typeof deployModels>[2],
  'matchNames' | 'matchHashes' | 'search' | 'createBlob'
> & { searchAvailable: () => boolean; maxModels: number }
export type LocalModelRoute =
  | '/v1/blobs'
  | '/v1/models/local'
  | '/v1/models/by-hash'
  | '/v1/workflows/searches'
  | '/v1/workflows/searches/cancel'
type Send = <T>(route: LocalModelRoute, payload: unknown, signal: AbortSignal) => Promise<T>

interface ModelMatch {
  origin?: string
  sourceUri?: string
  sizeBytes?: number
  sha256?: string
}

interface SearchName {
  kind: 'model'
  name: string
}

interface LookupResponse {
  results: ModelMatch[]
  searchAvailable: boolean
  searches?: SearchName[]
  searchesEnded?: { state: string }[]
  searchId?: string
  trackFollowers?: boolean
}

function plainName(name: string): string {
  if (!name || /[\\/]/.test(name)) throw new Error('Expected a model filename.')
  return name
}

function tableMatches(files: { id: string }[], response: LookupResponse) {
  if (!Array.isArray(response.results) || response.results.length !== files.length) {
    throw new Error('Unexpected model lookup response.')
  }
  return response.results.flatMap(({ sourceUri, origin, sizeBytes, sha256 }, i) => {
    if (!sourceUri) return []
    const url = new URL(sourceUri)
    if (
      origin !== 'table' ||
      url.protocol !== 'https:' ||
      url.username ||
      url.password ||
      url.hash ||
      typeof sizeBytes !== 'number' ||
      !Number.isSafeInteger(sizeBytes) ||
      sizeBytes <= 0 ||
      typeof sha256 !== 'string' ||
      !/^[a-f0-9]{64}$/i.test(sha256)
    )
      throw new Error('Invalid model source.')
    return [{ id: files[i]!.id, sourceUri, sizeBytes, sha256: sha256.toLowerCase() }]
  })
}

export function localModelLookups(
  send: Send,
  signal: AbortSignal,
  options: { searchAvailable: boolean; maxModels: number }
): LookupJobs {
  let available = options.searchAvailable === true
  return {
    maxModels: options.maxModels,
    searchAvailable: () => available,
    async createBlob({ filename, sizeBytes, sha256 }) {
      return send<Awaited<ReturnType<LookupJobs['createBlob']>>>(
        '/v1/blobs',
        { kind: 'model', filename: plainName(filename), sizeBytes, sha256, reuse: true },
        signal
      )
    },
    async matchNames(files) {
      const filenames = files.map((file) => plainName(file.name))
      const response = await send<LookupResponse>('/v1/models/local', { filenames }, signal)
      available = available && response.searchAvailable === true
      return tableMatches(files, response)
    },
    async matchHashes(files) {
      const models = files.map(({ folder, name, size, sha256 }) => ({
        folder,
        filename: plainName(name),
        sizeBytes: size,
        sha256
      }))
      const response = await send<LookupResponse>('/v1/models/by-hash', { models }, signal)
      available = available && response.searchAvailable === true
      const local = new Map(files.map((file) => [file.id, file]))
      return tableMatches(files, response).flatMap(({ id, sourceUri, sizeBytes, sha256 }) => {
        const file = local.get(id)
        return file && file.size === sizeBytes && file.sha256.toLowerCase() === sha256
          ? [{ id, sourceUri }]
          : []
      })
    },
    async search(names, stop) {
      if (!available) throw new Error('Online search is unavailable.')
      const filenames = [...new Set(names.map(plainName))]
      if (!filenames.length || filenames.length > 12) throw new Error('Invalid model search count.')
      const active = AbortSignal.any([signal, stop, AbortSignal.timeout(130_000)])
      const result = await send<LookupResponse>(
        '/v1/models/local',
        { filenames, searchOnline: true, trackFollowers: true },
        active
      )
      if (result.searchAvailable !== true) {
        available = false
        throw new Error('Online search is unavailable.')
      }
      const running = result.searches ?? []
      if (
        running.length > filenames.length ||
        running.some((item) => item.kind !== 'model' || !filenames.includes(item.name))
      ) {
        throw new Error('Unexpected model search names.')
      }
      const pending = running.map(({ name }) => ({ kind: 'model', name }))
      const searchId = result.trackFollowers === true ? result.searchId : undefined
      try {
        while (pending.length) {
          active.throwIfAborted()
          const { names: states } = await send<{ names: (SearchName & { state: string })[] }>(
            '/v1/workflows/searches',
            searchId ? { names: pending, searchId } : { names: pending },
            active
          )
          if (
            states.length !== pending.length ||
            states.some((row, i) => row.kind !== 'model' || row.name !== pending[i]?.name)
          ) {
            throw new Error('Unexpected model search status.')
          }
          if (!states.some((row) => row.state === 'searching')) {
            if (states.every((row) => row.state === 'failed'))
              throw new Error('Model search failed.')
            return
          }
          await sleep(1000, undefined, { signal: active })
        }
        if (
          result.searchesEnded?.length === filenames.length &&
          result.searchesEnded.every((row) => row.state === 'failed')
        ) {
          throw new Error('Model search failed.')
        }
      } finally {
        if (active.aborted && searchId) {
          await send(
            '/v1/workflows/searches/cancel',
            { kind: 'model', searchId },
            AbortSignal.timeout(5000)
          ).catch(() => undefined)
        }
      }
    }
  }
}
