import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import { lstat, open, realpath } from 'node:fs/promises'
import type { InstallationRecord } from '../installations'
import type { ByteRange } from './deployModels'
import { listInstallModels } from '../lib/installModelList'
import type { InstallModelEntry, LaunchPaths } from '../lib/installModelList'

const RECHECK_MS = 2000
const MODEL_CHANGED = 'The model changed or is unavailable. Review the build again.'

function sameIdentity(expected: Stats, actual: Stats): boolean {
  return (
    expected.mode === actual.mode &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.ctimeMs === actual.ctimeMs &&
    expected.mtimeMs === actual.mtimeMs
  )
}

async function inspectFile(source: string, stats: Stats) {
  try {
    const [entry, target] = await Promise.all([lstat(source), realpath(source)])
    if (!entry.isSymbolicLink() && !sameIdentity(stats, entry)) throw new Error()
    if (!sameIdentity(stats, await lstat(target))) throw new Error()
    return { source, entry, target, stats }
  } catch {
    throw new Error(MODEL_CHANGED)
  }
}

export async function scanShareModels(
  installation: InstallationRecord,
  shared: string[],
  launch: () => LaunchPaths | null
) {
  const files = new WeakMap<InstallModelEntry, Awaited<ReturnType<typeof inspectFile>>>()
  const inventory = await listInstallModels(
    installation,
    shared,
    launch,
    undefined,
    async (entry, source, stats) => {
      files.set(entry, await inspectFile(source, stats))
    }
  )
  if (inventory.truncated) throw new Error('Incomplete model list.')
  const indexed = new Map(inventory.models.map((entry, index) => [String(index), files.get(entry)]))

  async function checkedFile(id: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const file = indexed.get(id)
    if (!file) throw new Error('Invalid model selection.')
    const current = await inspectFile(file.source, file.stats)
    signal.throwIfAborted()
    if (current.target !== file.target || !sameIdentity(file.entry, current.entry))
      throw new Error(MODEL_CHANGED)
    return file
  }

  async function checkFile(id: string, signal: AbortSignal) {
    await checkedFile(id, signal)
  }

  async function* read(
    id: string,
    signal: AbortSignal,
    range?: ByteRange
  ): AsyncGenerator<Uint8Array> {
    const { target, stats } = await checkedFile(id, signal)
    let checkedAt = Date.now()
    try {
      const handle = await open(
        target,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      )
      try {
        if (!sameIdentity(stats, await handle.stat())) throw new Error()
        const stream = handle.createReadStream({
          autoClose: false,
          highWaterMark: 1024 * 1024,
          signal,
          ...(range && { start: range.start, end: range.end - 1 })
        })
        for await (const chunk of stream) {
          signal.throwIfAborted()
          if (Date.now() - checkedAt >= RECHECK_MS) {
            await checkFile(id, signal)
            checkedAt = Date.now()
          }
          yield chunk
        }
        if (!sameIdentity(stats, await handle.stat())) throw new Error()
        await checkFile(id, signal)
      } finally {
        await handle.close()
      }
    } catch {
      signal.throwIfAborted()
      throw new Error(MODEL_CHANGED)
    }
  }

  return { inventory, read, checkFile }
}
