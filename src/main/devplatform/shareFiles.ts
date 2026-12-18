import { constants } from 'node:fs'
import type { Stats } from 'node:fs'
import { lstat, open } from 'node:fs/promises'
import type { InstallationRecord } from '../installations'
import { listInstallModels } from '../lib/installModelList'
import type { InstallModelEntry, LaunchPaths } from '../lib/installModelList'

function sameFile(expected: Stats, actual: Stats): boolean {
  return (
    actual.isFile() &&
    expected.dev === actual.dev &&
    expected.ino === actual.ino &&
    expected.size === actual.size &&
    expected.ctimeMs === actual.ctimeMs &&
    expected.mtimeMs === actual.mtimeMs
  )
}

export async function scanShareModels(
  installation: InstallationRecord,
  shared: string[],
  launch: () => LaunchPaths | null
) {
  const files = new WeakMap<InstallModelEntry, { target: string; stats: Stats }>()
  const inventory = await listInstallModels(
    installation,
    shared,
    launch,
    undefined,
    (entry, target, stats) => files.set(entry, { target, stats })
  )
  if (inventory.truncated) throw new Error('Incomplete model list.')
  const indexed = new Map(inventory.models.map((entry, index) => [String(index), files.get(entry)]))

  async function checkedFile(id: string, signal: AbortSignal) {
    signal.throwIfAborted()
    const file = indexed.get(id)
    if (!file) throw new Error('Invalid model selection.')
    const current = await lstat(file.target).catch(() => null)
    signal.throwIfAborted()
    if (!current || !sameFile(file.stats, current))
      throw new Error('The model changed or is unavailable. Review the build again.')
    return file
  }

  async function checkFile(id: string, signal: AbortSignal) {
    await checkedFile(id, signal)
  }

  async function* read(id: string, signal: AbortSignal): AsyncGenerator<Uint8Array> {
    const { target, stats } = await checkedFile(id, signal)
    try {
      const handle = await open(
        target,
        constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
      )
      try {
        if (!sameFile(stats, await handle.stat())) throw new Error()
        const stream = handle.createReadStream({
          autoClose: false,
          highWaterMark: 1024 * 1024,
          signal
        })
        for await (const chunk of stream) {
          signal.throwIfAborted()
          yield chunk
        }
        if (!sameFile(stats, await handle.stat()) || !sameFile(stats, await lstat(target)))
          throw new Error()
      } finally {
        await handle.close()
      }
    } catch {
      signal.throwIfAborted()
      throw new Error('The model changed or is unavailable. Review the build again.')
    }
  }

  return { inventory, read, checkFile }
}
