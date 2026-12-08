import fs from 'fs'
import path from 'path'
import * as installations from '../../installations'
import * as settings from '../../settings'
import { download, downloadMetaPath, isDownloadComplete } from '../../lib/download'
import { isSecurePublicDownloadUrl } from '../../lib/downloadUrlPolicy'
import { stripQueryParams } from '../../lib/downloadFilename'
import { installInputDir } from '../../lib/models'
import { effectiveFolder } from '../../lib/outputFolders'
import { startupArgOrSharedFolder, usesStartupArgFolders } from '../../lib/startupArgFolders'
import { loadTemplateJson } from './templateModels'
import { TEMPLATE_INPUT_BASE } from './curatedTemplates'
import type { InstallationRecord } from '../../installations'

export interface TemplateInputAsset {
  assetId: string
  filename: string
  mediaType: 'image' | 'video' | 'audio'
  previewUrl: string
  url: string
}

const LOAD_NODE_TYPES = new Set([
  'LoadImage',
  'LoadImageMask',
  'LoadAudio',
  'LoadVideo',
  'VHS_LoadVideo'
])

type TemplateInputMediaType = TemplateInputAsset['mediaType']

const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, TemplateInputMediaType>> = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.bmp': 'image',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio'
}

function mediaTypeForFilename(filename: string): TemplateInputMediaType | undefined {
  return MEDIA_TYPE_BY_EXTENSION[path.extname(filename).toLowerCase()]
}

function isSafeInputAsset(name: string): boolean {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return false
  return mediaTypeForFilename(name) !== undefined
}

export const INACTIVE_NODE_MODES: ReadonlySet<unknown> = new Set([2, 4])

function walkLoadNodes(nodes: unknown, out: string[]): void {
  if (!Array.isArray(nodes)) return
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as { type?: unknown; mode?: unknown; widgets_values?: unknown; nodes?: unknown }
    if (INACTIVE_NODE_MODES.has(n.mode)) continue
    if (
      typeof n.type === 'string' &&
      LOAD_NODE_TYPES.has(n.type) &&
      Array.isArray(n.widgets_values)
    ) {
      const first = n.widgets_values[0]
      if (typeof first === 'string') out.push(first)
    }
    if (Array.isArray(n.nodes)) walkLoadNodes(n.nodes, out)
  }
}

const SNAPSHOT_TTL_MS = 30_000
const snapshotCache = new Map<
  string,
  { expiresAt: number; snapshot: Promise<TemplateInputAsset[] | null> }
>()

export async function resolveTemplateInputAssetSnapshot(
  installation: InstallationRecord,
  templateId: string
): Promise<TemplateInputAsset[] | null> {
  const key = `${installation.id}\u0000${templateId}`
  const now = Date.now()
  const cached = snapshotCache.get(key)
  if (cached && cached.expiresAt > now) return cached.snapshot

  const snapshot = (async () => {
    const json = await loadTemplateJson(installation, templateId)
    return json && typeof json === 'object' ? resolveTemplateInputAssetsFromJson(json) : null
  })()
  const entry = { expiresAt: now + SNAPSHOT_TTL_MS, snapshot }
  snapshotCache.set(key, entry)
  void snapshot.then((value) => {
    if (value === null && snapshotCache.get(key) === entry) snapshotCache.delete(key)
  })
  return snapshot
}

export function resolveTemplateInputAssetsFromJson(json: unknown): TemplateInputAsset[] {
  if (!json || typeof json !== 'object') return []

  const doc = json as { nodes?: unknown; definitions?: { subgraphs?: unknown } }
  const names: string[] = []
  walkLoadNodes(doc.nodes, names)
  const subgraphs = doc.definitions?.subgraphs
  if (Array.isArray(subgraphs)) {
    for (const sg of subgraphs) {
      if (sg && typeof sg === 'object') walkLoadNodes((sg as { nodes?: unknown }).nodes, names)
    }
  }

  const seen = new Set<string>()
  const result: TemplateInputAsset[] = []
  for (const raw of names) {
    const filename = stripQueryParams(raw)
    const mediaType = mediaTypeForFilename(filename)
    if (!isSafeInputAsset(filename) || !mediaType || seen.has(filename)) continue
    seen.add(filename)
    const url = `${TEMPLATE_INPUT_BASE}/${encodeURIComponent(filename)}`
    result.push({ assetId: filename, filename, mediaType, previewUrl: url, url })
  }
  return result
}

export function resolveInputDir(installation: InstallationRecord): string {
  const effective = effectiveFolder(installation, 'input')
  if (effective) return effective.path
  if (usesStartupArgFolders(installation)) {
    return startupArgOrSharedFolder(installation, 'input').path
  }
  if (installation.useSharedInput !== false) {
    return settings.get('inputDir') || settings.defaults.inputDir
  }
  return installation.inputDir || installInputDir(installation.installPath)
}

export interface TemplateInputAssetAvailability {
  filename: string
  status: 'present' | 'missing' | 'unknown'
}

interface TemplateInputAssetAvailabilityDependencies {
  access: (filePath: string) => Promise<void>
}

export async function resolveTemplateInputAssetAvailability(
  installation: InstallationRecord,
  filenames: readonly string[],
  { access = fs.promises.access }: Partial<TemplateInputAssetAvailabilityDependencies> = {}
): Promise<TemplateInputAssetAvailability[]> {
  const inputDir = resolveInputDir(installation)
  const seen = new Set<string>()
  const candidates: string[] = []

  for (const filename of filenames) {
    if (!isSafeInputAsset(filename) || seen.has(filename)) continue
    seen.add(filename)
    candidates.push(filename)
  }

  return Promise.all(
    candidates.map(async (filename) => {
      const filePath = path.join(inputDir, filename)
      try {
        await access(filePath)
      } catch (error) {
        return {
          filename,
          status:
            (error as NodeJS.ErrnoException | undefined)?.code === 'ENOENT'
              ? ('missing' as const)
              : ('unknown' as const)
        }
      }
      const finished = await access(downloadMetaPath(filePath)).then(
        () => false,
        () => true
      )
      return { filename, status: finished ? ('present' as const) : ('missing' as const) }
    })
  )
}

export async function missingInputFiles<T extends { filename: string }>(
  buildId: string,
  files: readonly T[]
): Promise<T[] | null> {
  if (files.length === 0) return []
  const installation = await installations.get(buildId)
  if (!installation) return [...files]
  const availability = await resolveTemplateInputAssetAvailability(
    installation,
    files.map(({ filename }) => filename)
  )
  if (availability.some(({ status }) => status === 'unknown')) return null
  const missing = new Set(
    availability.filter(({ status }) => status === 'missing').map(({ filename }) => filename)
  )
  return files.filter(({ filename }) => missing.has(filename))
}

export interface PlacedInputAsset {
  filename: string
  result: 'present' | 'downloaded' | 'not-found' | 'failed'
}

function isNotFound(error: unknown): boolean {
  return /HTTP 404$/.test((error as Error | undefined)?.message ?? '')
}

type InputFetch =
  | { result: 'present' }
  | { result: 'downloaded' }
  | { result: 'not-found' | 'failed'; error: Error }
  | { result: 'cancelled' }

const inputTransfers = new Map<string, Promise<InputFetch>>()

function raceTransferWithAbort(
  transfer: Promise<InputFetch>,
  signal?: AbortSignal
): Promise<InputFetch> {
  if (!signal) return transfer
  if (signal.aborted) return Promise.resolve<InputFetch>({ result: 'cancelled' })
  return new Promise((resolve) => {
    const onAbort = (): void => resolve({ result: 'cancelled' })
    signal.addEventListener('abort', onAbort, { once: true })
    void transfer.then((outcome) => {
      signal.removeEventListener('abort', onAbort)
      resolve(outcome)
    })
  })
}

function fetchInputAsset(url: string, destPath: string, signal?: AbortSignal): Promise<InputFetch> {
  const active = inputTransfers.get(destPath)
  if (active) return raceTransferWithAbort(active, signal)
  if (isDownloadComplete(destPath)) return Promise.resolve<InputFetch>({ result: 'present' })
  const transfer = download(url, destPath, null, { signal, validateUrl: isSecurePublicDownloadUrl })
    .then(
      (): InputFetch => ({ result: 'downloaded' }),
      (err: Error): InputFetch => {
        if (signal?.aborted || err?.message === 'Download cancelled') return { result: 'cancelled' }
        return { result: isNotFound(err) ? 'not-found' : 'failed', error: err }
      }
    )
    .finally(() => {
      if (inputTransfers.get(destPath) === transfer) inputTransfers.delete(destPath)
    })
  inputTransfers.set(destPath, transfer)
  return transfer
}

async function placeInputAsset(
  url: string,
  destPath: string,
  signal?: AbortSignal
): Promise<InputFetch> {
  for (;;) {
    const fetched = await fetchInputAsset(url, destPath, signal)
    if (fetched.result !== 'cancelled' || signal?.aborted) return fetched
  }
}

export async function downloadInputAssets(
  installation: InstallationRecord,
  assets: readonly TemplateInputAsset[],
  log: (text: string) => void,
  signal?: AbortSignal
): Promise<PlacedInputAsset[]> {
  if (assets.length === 0) return []

  let destDir: string
  try {
    destDir = path.resolve(resolveInputDir(installation))
    await fs.promises.mkdir(destDir, { recursive: true })
  } catch (err) {
    log(`[templates] Could not prepare the input dir: ${(err as Error).message}\n`)
    return assets.map(({ filename }) => ({ filename, result: 'failed' }))
  }

  const results: PlacedInputAsset[] = []
  for (const asset of assets) {
    if (signal?.aborted) break
    const placed = await placeInputAsset(asset.url, path.join(destDir, asset.filename), signal)
    if (placed.result === 'cancelled') break
    results.push({ filename: asset.filename, result: placed.result })
    if (placed.result === 'present') {
      log(`[templates] Input asset ${asset.filename} already present, skipping.\n`)
    } else if (placed.result === 'downloaded') {
      log(`[templates] Downloaded input asset ${asset.filename}.\n`)
    } else {
      log(`[templates] Could not fetch input asset ${asset.filename}: ${placed.error.message}\n`)
    }
  }
  return results
}

export function downloadTemplateInputAssets(
  installation: InstallationRecord,
  workflowJson: unknown,
  log: (text: string) => void,
  signal?: AbortSignal
): Promise<PlacedInputAsset[]> {
  return downloadInputAssets(
    installation,
    resolveTemplateInputAssetsFromJson(workflowJson),
    log,
    signal
  )
}
