import fs from 'fs'
import path from 'path'
import type { InstallationRecord } from '../installations'
import { INSTALL_MARKER_FILE } from './installMarker'
import { isSameOrInside, realPathOf, samePath } from './pathComparison'
import { isTransientFsError } from './safe-file'

const RENAME_ATTEMPTS = 6
const RENAME_DELAY_MS = 250
const RM_RETRIES = 5
const RM_RETRY_DELAY_MS = 200
const SET_ASIDE_SUFFIX = /\.failed-\d+$/
const foldersBeingDiscarded = new Set<string>()

export class FolderNotOwnedError extends Error {
  constructor(readonly installPath: string) {
    super(`${installPath} was not created by this build`)
    this.name = 'FolderNotOwnedError'
  }
}

function installFolderOwner(folder: string): string | undefined {
  const marker = path.join(folder, INSTALL_MARKER_FILE)
  if (!fs.lstatSync(marker, { throwIfNoEntry: false })?.isFile()) return
  return fs.readFileSync(marker, 'utf-8').trim()
}

export function ownsInstallFolder(installPath: unknown, installationId: string): boolean {
  if (typeof installPath !== 'string' || !installPath || !installationId) return false
  try {
    return (
      fs.lstatSync(installPath).isDirectory() && installFolderOwner(installPath) === installationId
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
  return path.join(path.dirname(resolved), `${path.basename(resolved)}.failed-${now}`)
}

export function releaseEnclosingAttempts(
  installPath: string,
  remaining: InstallationRecord[]
): void {
  if (!installPath || !fs.existsSync(installPath)) return
  for (
    let folder = realPathOf(installPath);
    folder !== path.dirname(folder);
    folder = path.dirname(folder)
  ) {
    const original = folder.replace(SET_ASIDE_SUFFIX, '')
    if (original === folder) continue
    const candidates = remaining.filter(
      (build) =>
        build.installPath &&
        path.basename(build.installPath) === path.basename(original) &&
        samePath(realPathOf(path.dirname(build.installPath)), path.dirname(original))
    )
    if (!candidates.length) continue
    const ownerId = installFolderOwner(folder)
    if (!ownerId || !candidates.some((build) => build.id === ownerId)) continue
    fs.unlinkSync(path.join(folder, INSTALL_MARKER_FILE))
  }
}

export async function findSetAsideFailedInstalls(
  installPath: unknown,
  installationId: string
): Promise<string[]> {
  if (typeof installPath !== 'string' || !installPath) return []
  const resolved = path.resolve(installPath)
  const parent = path.dirname(resolved)
  const base = path.basename(resolved)
  let names: string[]
  try {
    names = await fs.promises.readdir(parent)
  } catch {
    return []
  }
  return names
    .filter((name) => name !== base && name.replace(SET_ASIDE_SUFFIX, '') === base)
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
