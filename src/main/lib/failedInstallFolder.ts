import fs from 'fs'
import path from 'path'
import type { InstallationRecord } from '../installations'
import { INSTALL_MARKER_FILE } from './installMarker'
import { isSameOrInside, realPathOf } from './pathComparison'
import { isTransientFsError } from './safe-file'

const RENAME_ATTEMPTS = 6
const RENAME_DELAY_MS = 250
const RM_RETRIES = 5
const RM_RETRY_DELAY_MS = 200
const SET_ASIDE_TAG = 'failed'
const foldersBeingDiscarded = new Set<string>()

export class FolderNotOwnedError extends Error {
  constructor(readonly installPath: string) {
    super(`${installPath} was not created by this build`)
    this.name = 'FolderNotOwnedError'
  }
}

export function ownsInstallFolder(installPath: unknown, installationId: string): boolean {
  if (typeof installPath !== 'string' || !installPath) return false
  try {
    if (!fs.lstatSync(installPath).isDirectory()) return false
    const marker = path.join(installPath, INSTALL_MARKER_FILE)
    return (
      fs.lstatSync(marker).isFile() && fs.readFileSync(marker, 'utf-8').trim() === installationId
    )
  } catch {
    return false
  }
}

function isEmptyFolder(folder: string): boolean {
  try {
    return fs.lstatSync(folder).isDirectory() && fs.readdirSync(folder).length === 0
  } catch {
    return false
  }
}

export function setAsidePathFor(installPath: string, now: number): string {
  const resolved = path.resolve(installPath)
  return path.join(path.dirname(resolved), `${path.basename(resolved)}.${SET_ASIDE_TAG}-${now}`)
}

export async function findSetAsideFailedInstalls(
  installPath: unknown,
  installationId: string
): Promise<string[]> {
  if (typeof installPath !== 'string' || !installPath) return []
  const resolved = path.resolve(installPath)
  const parent = path.dirname(resolved)
  const prefix = `${path.basename(resolved)}.${SET_ASIDE_TAG}-`
  let names: string[]
  try {
    names = await fs.promises.readdir(parent)
  } catch {
    return []
  }
  return names
    .filter((name) => name.startsWith(prefix) && /^\d+$/.test(name.slice(prefix.length)))
    .map((name) => path.join(parent, name))
    .filter((folder) => ownsInstallFolder(folder, installationId))
}

async function renameWithRetries(from: string, to: string): Promise<void> {
  for (let attempt = 1; ; attempt++) {
    try {
      await fs.promises.rename(from, to)
      return
    } catch (err) {
      if (!isTransientFsError(err) || attempt >= RENAME_ATTEMPTS) throw err
      await new Promise((resolve) => setTimeout(resolve, RENAME_DELAY_MS * attempt))
    }
  }
}

export async function setAsideFailedInstall(
  installPath: string,
  installationId: string,
  now: () => number = Date.now
): Promise<string | null> {
  if (!fs.existsSync(installPath) || isEmptyFolder(installPath)) return null
  if (!ownsInstallFolder(installPath, installationId)) throw new FolderNotOwnedError(installPath)
  let timestamp = now()
  let setAside = setAsidePathFor(installPath, timestamp)
  while (fs.existsSync(setAside)) {
    timestamp += 1
    setAside = setAsidePathFor(installPath, timestamp)
  }
  await renameWithRetries(installPath, setAside)
  return setAside
}

export async function discardFailedInstall(folder: string): Promise<void> {
  const options = {
    recursive: true,
    force: true,
    maxRetries: RM_RETRIES,
    retryDelay: RM_RETRY_DELAY_MS
  }
  let entries: string[]
  try {
    if (!(await fs.promises.lstat(folder)).isDirectory()) return
    entries = await fs.promises.readdir(folder)
  } catch {
    return
  }
  const failures: unknown[] = []
  for (const entry of entries) {
    if (entry === INSTALL_MARKER_FILE) continue
    try {
      await fs.promises.rm(path.join(folder, entry), options)
    } catch (err) {
      failures.push(err)
    }
  }
  if (failures.length > 0) {
    throw new AggregateError(failures, `could not remove everything in ${folder}`)
  }
  await fs.promises.rm(folder, options)
}

export function containsRegisteredBuild(
  folder: string,
  all: InstallationRecord[],
  exceptId?: string
): boolean {
  try {
    const parent = realPathOf(folder)
    return all.some((other) => {
      if (other.id === exceptId || !other.installPath) return false
      return (
        isSameOrInside(other.installPath, folder) ||
        isSameOrInside(realPathOf(other.installPath), parent)
      )
    })
  } catch {
    return true
  }
}

export function isBeingDiscarded(installPath: unknown): boolean {
  if (!foldersBeingDiscarded.size || typeof installPath !== 'string' || !installPath) return false
  try {
    const resolved = realPathOf(installPath)
    for (const folder of foldersBeingDiscarded) {
      if (isSameOrInside(resolved, folder)) return true
    }
    return false
  } catch {
    return true
  }
}

export async function discardSetAsideInstalls(
  inst: InstallationRecord,
  readRegistered: () => Promise<InstallationRecord[]>
): Promise<void> {
  for (const folder of await findSetAsideFailedInstalls(inst.installPath, inst.id)) {
    try {
      const resolved = realPathOf(folder)
      if (foldersBeingDiscarded.has(resolved)) continue
      foldersBeingDiscarded.add(resolved)
      try {
        const registered = await readRegistered()
        if (containsRegisteredBuild(folder, [inst, ...registered])) continue
        if (!ownsInstallFolder(folder, inst.id)) continue
        await discardFailedInstall(folder)
      } finally {
        foldersBeingDiscarded.delete(resolved)
      }
    } catch (err) {
      console.warn('[install] could not remove a failed install folder', folder, err)
    }
  }
}
