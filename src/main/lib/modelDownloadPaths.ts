import fs from 'fs'
import path from 'path'
import * as installations from '../installations'
import * as settings from '../settings'
import type { ModelsFolder } from '@comfyorg/desktop-host-contract/src/types/ipc'
import {
  isSamePath,
  mapLegacyFolderType,
  resolveInstallModelSearchPaths,
  type InstallModelSearch
} from './models'

export function getModelsBaseDir(): string {
  const modelsDirs = settings.get('modelsDirs') as string[] | undefined
  return modelsDirs?.[0] || settings.defaults.modelsDirs[0]!
}

export function getSharedModelsDirs(): string[] {
  const modelsDirs = settings.get('modelsDirs') as string[] | undefined
  return modelsDirs && modelsDirs.length > 0 ? modelsDirs : settings.defaults.modelsDirs
}

export function resolveDownloadContext(inst: installations.InstallationRecord): InstallModelSearch {
  return resolveInstallModelSearchPaths(inst, getSharedModelsDirs())
}

export async function collectModelScanRoots(): Promise<string[]> {
  const roots = new Set<string>()
  const shared = getSharedModelsDirs()
  for (const dir of shared) roots.add(dir)
  for (const inst of await installations.list()) {
    if (!inst.installPath) continue
    const search = resolveDownloadContext(inst)
    for (const root of search.modelRoots) roots.add(root)
    for (const extra of search.extraPaths) roots.add(extra.dir)
  }
  return [...roots]
}

interface ModelDownloadContext extends InstallModelSearch {
  hasSuccessfulRun: boolean
}

export async function resolveDownloadContextById(
  installationId: string | null
): Promise<ModelDownloadContext | null> {
  if (!installationId) return null
  try {
    const inst = await installations.get(installationId)
    if (!inst || !inst.installPath) return null
    return {
      ...resolveDownloadContext(inst),
      hasSuccessfulRun: Boolean(inst.firstRunAt)
    }
  } catch {
    return null
  }
}

export async function modelsFolderOf(installationId: string): Promise<ModelsFolder | null> {
  const context = await resolveDownloadContextById(installationId)
  if (!context) return null
  const { downloadBaseDir } = context
  return {
    path: downloadBaseDir,
    shared: getSharedModelsDirs().some((dir) => isSamePath(dir, downloadBaseDir))
  }
}

const ROOT_FOLDER_ALTERNATES: Readonly<Record<string, string[]>> = {
  text_encoders: ['text_encoders', 'clip'],
  diffusion_models: ['diffusion_models', 'unet'],
  controlnet: ['controlnet', 't2i_adapter']
}

function rootRelDirsForDirectory(directory: string): string[] {
  const segments = directory.split(/[\\/]+/).filter(Boolean)
  if (segments.length === 0) return [directory]
  const rawType = segments[0]!
  const remainder = segments.slice(1)
  const heads = ROOT_FOLDER_ALTERNATES[mapLegacyFolderType(rawType)] ?? [rawType]
  return heads.map((head) => path.join(head, ...remainder))
}

export function buildExistenceCandidates(
  ctx: InstallModelSearch | null,
  baseDir: string,
  directory: string,
  filename: string
): string[] {
  const out = new Set<string>()
  out.add(path.join(baseDir, directory, filename))
  if (ctx) {
    const relDirs = rootRelDirsForDirectory(directory)
    for (const root of ctx.modelRoots) {
      for (const rel of relDirs) {
        out.add(path.join(root, rel, filename))
      }
    }
    const segments = directory.split(/[\\/]+/).filter(Boolean)
    if (segments.length > 0) {
      const type = mapLegacyFolderType(segments[0]!)
      const remainder = segments.slice(1)
      for (const extra of ctx.extraPaths) {
        if (extra.type === type) {
          out.add(path.join(extra.dir, ...remainder, filename))
        }
      }
    }
  }
  return [...out]
}

export async function regularFileExists(filePath: string): Promise<boolean> {
  try {
    return (await fs.promises.stat(filePath)).isFile()
  } catch {
    return false
  }
}

export async function modelOnDisk(
  ctx: InstallModelSearch | null,
  baseDir: string,
  directory: string,
  filename: string
): Promise<boolean> {
  for (const candidate of buildExistenceCandidates(ctx, baseDir, directory, filename)) {
    if (await regularFileExists(candidate)) return true
  }
  return false
}

export async function missingModelFiles<T extends { directory: string; filename: string }>(
  installationId: string | null,
  models: ReadonlyArray<T>
): Promise<T[]> {
  const ctx = await resolveDownloadContextById(installationId)
  const baseDir = ctx ? ctx.downloadBaseDir : getModelsBaseDir()
  const checks = await Promise.all(
    models.map(async (model) => {
      for (const candidate of buildExistenceCandidates(
        ctx,
        baseDir,
        model.directory,
        model.filename
      )) {
        if (await regularFileExists(candidate)) return null
      }
      return model
    })
  )
  return checks.filter((model): model is Awaited<T> => model !== null)
}

export async function areModelsPresent(
  installationId: string | null,
  models: ReadonlyArray<{ directory: string; filename: string }>
): Promise<boolean> {
  if (models.length === 0) return false
  return (await missingModelFiles(installationId, models)).length === 0
}

export async function resolveModelsPresence(
  ids: readonly string[],
  installationId: string | null,
  resolveModels: (id: string) => Promise<ReadonlyArray<{ directory: string; filename: string }>>,
  budgetMs: number
): Promise<{ presence: Map<string, boolean>; timedOut: boolean }> {
  let budgeted = false
  const presence = new Map<string, boolean>()
  const presencePass = Promise.all(
    ids.map(async (id) => {
      let present = false
      try {
        present = await areModelsPresent(installationId, await resolveModels(id))
      } catch {}
      if (!budgeted) presence.set(id, present)
    })
  )
  let budgetTimer: NodeJS.Timeout | undefined
  const timedOut = await Promise.race([
    presencePass.then(() => false),
    new Promise<boolean>((resolve) => {
      budgetTimer = setTimeout(() => resolve(true), budgetMs)
    })
  ]).finally(() => clearTimeout(budgetTimer))
  budgeted = timedOut
  return { presence, timedOut }
}
