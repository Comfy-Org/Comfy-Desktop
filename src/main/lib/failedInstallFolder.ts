import fs from 'fs'
import path from 'path'
import { INSTALL_MARKER_FILE } from './installMarker'
import { isTransientFsError } from './safe-file'

const RENAME_ATTEMPTS = 6
const RENAME_DELAY_MS = 250
const RM_RETRIES = 5
const RM_RETRY_DELAY_MS = 200
const SET_ASIDE_TAG = 'failed'

export class FolderNotOwnedError extends Error {
  constructor(readonly installPath: string) {
    super(`${installPath} was not created by this build`)
    this.name = 'FolderNotOwnedError'
  }
}

export function ownsInstallFolder(installPath: unknown, installationId: string): boolean {
  if (typeof installPath !== 'string' || !installPath) return false
  try {
    return (
      fs.readFileSync(path.join(installPath, INSTALL_MARKER_FILE), 'utf-8').trim() ===
      installationId
    )
  } catch {
    return false
  }
}

function isEmptyFolder(folder: string): boolean {
  try {
    return fs.readdirSync(folder).length === 0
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
  if (!fs.existsSync(installPath)) return null
  if (!ownsInstallFolder(installPath, installationId) && !isEmptyFolder(installPath)) {
    throw new FolderNotOwnedError(installPath)
  }
  const setAside = setAsidePathFor(installPath, now())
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
    entries = await fs.promises.readdir(folder)
  } catch {
    return
  }
  for (const entry of entries) {
    if (entry === INSTALL_MARKER_FILE) continue
    await fs.promises.rm(path.join(folder, entry), options)
  }
  await fs.promises.rm(folder, options)
}
