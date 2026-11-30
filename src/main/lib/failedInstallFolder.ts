import fs from 'fs'
import path from 'path'
import { INSTALL_MARKER_FILE } from './installMarker'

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

export function setAsidePathFor(installPath: string, now: number): string {
  const resolved = path.resolve(installPath)
  return path.join(path.dirname(resolved), `${path.basename(resolved)}.failed-${now}`)
}

export async function setAsideFailedInstall(
  installPath: string,
  installationId: string,
  now: () => number = Date.now
): Promise<string | null> {
  if (!fs.existsSync(installPath)) return null
  if (!ownsInstallFolder(installPath, installationId)) throw new FolderNotOwnedError(installPath)
  const setAside = setAsidePathFor(installPath, now())
  await fs.promises.rename(installPath, setAside)
  return setAside
}

export async function restoreFailedInstall(installPath: string, setAside: string): Promise<void> {
  await fs.promises.rm(installPath, { recursive: true, force: true })
  await fs.promises.rename(setAside, installPath)
}

export async function discardFailedInstall(setAside: string): Promise<void> {
  await fs.promises.rm(setAside, { recursive: true, force: true })
}
