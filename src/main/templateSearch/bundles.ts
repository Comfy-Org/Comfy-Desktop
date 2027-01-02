import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import type { TemplateSearchAvailability } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { asRecord, readJson, writeJsonAtomic } from './json'
import type { BundleSource, LocalBundle } from './service'

export const SEARCH_BUNDLE_PATH = '/api/v1/catalog/search-bundle'

const BUNDLES_DIR = 'bundles'
const BLOBS_DIR = 'blobs'
const LOCAL_MANIFEST = 'manifest.json'
const STATE_FILE = 'state.json'
const PROGRESS_EVERY_MS = 200
const FAST_FAIL_SETTLE_MS = 100
const UPDATE_CHECK_MS = 60 * 60_000
const SHA256_RE = /^[0-9a-f]{64}$/i
const SNAPSHOT_RE = /^\S{1,128}$/
const MODEL_VERSION_RE = /^[A-Za-z0-9._-]{1,64}$/
const MAX_BUNDLE_FILES = 32

const UPDATE_DESKTOP: TemplateSearchAvailability = { kind: 'unavailable', reason: 'update_desktop' }
const OFFLINE: TemplateSearchAvailability = { kind: 'unavailable', reason: 'offline' }
const DOWNLOAD_FAILED: TemplateSearchAvailability = {
  kind: 'unavailable',
  reason: 'download_failed'
}
const BUNDLE_CORRUPT: TemplateSearchAvailability = {
  kind: 'unavailable',
  reason: 'bundle_corrupt'
}
const HTTP_STATUS_FAILURE_RE = /\b(?:HTTP|answered)\s+[45]\d\d\b/i
const OFFLINE_ERROR_RE =
  /\b(?:ERR_CONNECTION_REFUSED|ERR_INTERNET_DISCONNECTED|ERR_NAME_NOT_RESOLVED|ERR_ADDRESS_UNREACHABLE|ERR_NETWORK_CHANGED|ERR_CONNECTION_TIMED_OUT|ERR_CONNECTION_RESET|ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|EAI_AGAIN|ECONNRESET)\b/i

export function isOfflineBundleError(err: unknown, online = true): boolean {
  if (!online) return true
  if (err instanceof Unreachable) return true
  const parts: string[] = []
  if (err instanceof Error) {
    if (err.message) parts.push(err.message)
    const code = (err as NodeJS.ErrnoException).code
    if (typeof code === 'string' && code) parts.push(code)
    const cause = (err as { cause?: unknown }).cause
    if (cause instanceof Error) {
      if (cause.message) parts.push(cause.message)
      const causeCode = (cause as NodeJS.ErrnoException).code
      if (typeof causeCode === 'string' && causeCode) parts.push(causeCode)
    } else if (typeof cause === 'string' && cause) {
      parts.push(cause)
    }
  } else if (err !== null && err !== undefined) {
    parts.push(String(err))
  }
  const combined = parts.join(' ')
  if (!combined) return false
  if (HTTP_STATUS_FAILURE_RE.test(combined)) return false
  return OFFLINE_ERROR_RE.test(combined)
}

export interface Supported {
  sidecar: string
  major: number
  minMinor: number
}

export interface BundleManifestFile {
  path: string
  url: string
  mirrorUrl: string | null
  sha256: string
  bytes: number
}

export interface ParsedSearchBundle {
  snapshotId: string
  modelVersion: string
  files: BundleManifestFile[]
  totalBytes: number
}

export type ManifestFetchOutcome =
  | { kind: 'not_modified'; etag: string | null; snapshotId: string | null }
  | { kind: 'disabled' }
  | { kind: 'ok'; body: string; etag: string | null; snapshotId: string | null }

export type TransferResult = { ok: true } | { ok: false; error: string }

export type BundleCheckOutcome = 'ok' | 'incompatible' | 'invalid' | 'deferred'

export class Unreachable extends Error {}

class BundleIncompatibleError extends Error {}

class BundleCorruptError extends Error {}

export type DownloadTrigger = 'launch' | 'build_ready' | 'bar' | 'retry' | 'update_check'
export type BackgroundTrigger = Extract<DownloadTrigger, 'launch' | 'build_ready'>

export interface BundleDownload {
  result: 'completed' | 'up_to_date' | 'no_readable_version' | 'failed'
  bytes: number
  durationMs: number
  trigger: DownloadTrigger
  version: string | null
  snapshotId: string | null
  usedMirror: boolean
  hasCachedBundle?: boolean
  failureReason?: string | null
}

export interface BundleStoreDeps {
  root: string
  base: () => string | null
  allowHttp?: () => boolean
  useChineseMirrors?: () => boolean
  fetchManifest: (url: string, ifNoneMatch: string | null) => Promise<ManifestFetchOutcome>
  transfer: (file: {
    url: string
    tempPath: string
    bytes: number
    sha256: string
    onProgress: (received: number) => void
  }) => Promise<TransferResult>
  supports?: () => Promise<Supported | null>
  check: (bundleDir: string) => Promise<BundleCheckOutcome | boolean>
  activeBundleVersion?: () => string | null
  onDownloadStart?: () => void
  onBundlePromoted?: (version: string) => void
  onAvailability: (availability: TemplateSearchAvailability) => void
  onDownloaded?: (download: BundleDownload) => void
  isOnline?: () => boolean
  now?: () => number
}

interface SavedBundleState {
  bundleKey: string
  previousBundleKey?: string | null
  snapshotId: string
  modelVersion: string
  etag: string | null
  updatedAt: number
}

export function isBundlePath(value: unknown): value is string {
  if (typeof value !== 'string' || !value || value.length > 256) return false
  if (value.includes('\\') || path.isAbsolute(value) || value.startsWith('/')) return false
  if (value.endsWith('/')) return false
  return value.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
}

function validAssetUrl(raw: unknown, allowHttp: boolean): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim()
  if (!trimmed) return null
  try {
    const parsed = new URL(trimmed)
    if (parsed.username !== '' || parsed.password !== '' || !parsed.hostname) return null
    if (parsed.protocol === 'https:') return parsed.toString()
    if (allowHttp && parsed.protocol === 'http:') return parsed.toString()
    return null
  } catch {
    return null
  }
}

export function searchBundleUrl(baseOrigin: string): string | null {
  const trimmed = baseOrigin.trim()
  if (!trimmed) return null
  try {
    const base = new URL(trimmed)
    if (base.protocol !== 'https:' && base.protocol !== 'http:') return null
    return new URL(SEARCH_BUNDLE_PATH, base.origin).toString()
  } catch {
    return null
  }
}

export function orderedFileUrls(
  file: Pick<BundleManifestFile, 'url' | 'mirrorUrl'>,
  preferMirror: boolean
): string[] {
  if (!file.mirrorUrl || file.mirrorUrl === file.url) return [file.url]
  return preferMirror ? [file.mirrorUrl, file.url] : [file.url, file.mirrorUrl]
}

function hasRequiredCoreFiles(files: readonly BundleManifestFile[]): boolean {
  const hasWeights = files.some((file) => file.path === 'weights.bin' || file.path.endsWith('.bin'))
  const hasTokenizer = files.some(
    (file) => file.path === 'tokenizer.model' || file.path.endsWith('/tokenizer.model')
  )
  const hasMonolithicBank = files.some(
    (file) => file.path === 'search_bank.npz' || file.path.endsWith('/search_bank.npz')
  )
  const hasSplitVecs = files.some(
    (file) => file.path === 'vecs.npz' || file.path.endsWith('/vecs.npz')
  )
  const hasCatalog = files.some(
    (file) => file.path === 'catalog.json' || file.path.endsWith('/catalog.json')
  )
  const hasOtherNpz = !hasSplitVecs && files.some((file) => file.path.endsWith('.npz'))
  const hasBank = hasMonolithicBank || (hasSplitVecs && hasCatalog) || hasOtherNpz
  return hasWeights && hasTokenizer && hasBank
}

export function parseSearchBundleManifest(
  raw: unknown,
  options?: { allowHttp?: boolean }
): ParsedSearchBundle | null {
  const doc = asRecord(raw)
  if (!doc) return null
  const snapshotId = typeof doc.snapshot_id === 'string' ? doc.snapshot_id.trim() : ''
  const modelVersion = typeof doc.model_version === 'string' ? doc.model_version.trim() : ''
  if (!SNAPSHOT_RE.test(snapshotId) || !MODEL_VERSION_RE.test(modelVersion)) return null
  const rawFiles = doc.files
  if (!Array.isArray(rawFiles) || rawFiles.length === 0 || rawFiles.length > MAX_BUNDLE_FILES) {
    return null
  }
  const allowHttp = options?.allowHttp === true
  const seenPaths = new Set<string>()
  const files: BundleManifestFile[] = []
  let totalBytes = 0
  for (const entry of rawFiles) {
    const rec = asRecord(entry)
    if (!rec || !isBundlePath(rec.path) || seenPaths.has(rec.path)) return null
    const url = validAssetUrl(rec.url, allowHttp)
    if (!url) return null
    let mirrorUrl: string | null = null
    if (rec.mirror_url !== undefined && rec.mirror_url !== null && rec.mirror_url !== '') {
      mirrorUrl = validAssetUrl(rec.mirror_url, allowHttp)
      if (!mirrorUrl) return null
    }
    const sha256 = typeof rec.sha256 === 'string' ? rec.sha256.trim().toLowerCase() : ''
    const bytes = rec.bytes
    if (!SHA256_RE.test(sha256)) return null
    if (typeof bytes !== 'number' || !Number.isSafeInteger(bytes) || bytes < 1) return null
    seenPaths.add(rec.path)
    totalBytes += bytes
    files.push({
      path: rec.path,
      url,
      mirrorUrl,
      sha256,
      bytes
    })
  }
  if (!hasRequiredCoreFiles(files)) return null
  return { snapshotId, modelVersion, files, totalBytes }
}

export function manifestFilesDigest(
  files: readonly Pick<BundleManifestFile, 'path' | 'sha256' | 'bytes'>[]
): string {
  const canonical = [...files]
    .map((file) => `${file.path}\0${file.sha256.toLowerCase()}\0${file.bytes}`)
    .sort()
    .join('\n')
  return crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 8)
}

export function bundleKeyFor(
  modelVersion: string,
  snapshotId: string,
  files?: readonly Pick<BundleManifestFile, 'path' | 'sha256' | 'bytes'>[]
): string {
  const safeSnap = snapshotId.replace(/[^A-Za-z0-9._-]/g, '_')
  if (!files || files.length === 0) return `${modelVersion}-${safeSnap}`
  return `${modelVersion}-${safeSnap}-${manifestFilesDigest(files)}`
}

export async function sha256OfFile(filePath: string): Promise<string | null> {
  return new Promise((resolve) => {
    const hash = crypto.createHash('sha256')
    const stream = fs.createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('error', () => resolve(null))
    stream.on('end', () => resolve(hash.digest('hex')))
  })
}

async function verifiedBlobExists(
  blobPath: string,
  expectedBytes: number,
  expectedSha256: string
): Promise<boolean> {
  try {
    const stat = await fs.promises.stat(blobPath)
    if (!stat.isFile() || stat.size !== expectedBytes) return false
    return (await sha256OfFile(blobPath)) === expectedSha256
  } catch {
    return false
  }
}

async function placeFile(sourcePath: string, targetPath: string): Promise<void> {
  await fs.promises.mkdir(path.dirname(targetPath), { recursive: true })
  try {
    await fs.promises.link(sourcePath, targetPath)
  } catch {
    await fs.promises.copyFile(sourcePath, targetPath)
  }
}

function normalizeCheckOutcome(value: BundleCheckOutcome | boolean): BundleCheckOutcome {
  if (value === true) return 'ok'
  if (value === false) return 'invalid'
  return value
}

function parseSavedState(raw: unknown): SavedBundleState | null {
  const doc = asRecord(raw)
  if (!doc) return null
  const { bundleKey, previousBundleKey, snapshotId, modelVersion, etag, updatedAt } = doc
  if (
    typeof bundleKey !== 'string' ||
    !bundleKey ||
    typeof snapshotId !== 'string' ||
    !snapshotId ||
    typeof modelVersion !== 'string' ||
    !modelVersion
  ) {
    return null
  }
  const prev =
    typeof previousBundleKey === 'string' && previousBundleKey && previousBundleKey !== bundleKey
      ? previousBundleKey
      : null
  return {
    bundleKey,
    previousBundleKey: prev,
    snapshotId,
    modelVersion,
    etag: typeof etag === 'string' && etag ? etag : null,
    updatedAt: typeof updatedAt === 'number' && Number.isFinite(updatedAt) ? updatedAt : 0
  }
}

interface LocalManifestDoc {
  version: string
  modelVersion: string
  snapshotId: string
  files: { path: string; sha256: string; bytes: number }[]
}

function parseLocalManifest(raw: unknown): LocalManifestDoc | null {
  const doc = asRecord(raw)
  if (!doc || !Array.isArray(doc.files)) return null
  const fmt = typeof doc.format === 'string' ? doc.format : ''
  if (fmt && fmt !== 'comfy-search-bundle/1') return null
  const modelVersion =
    typeof doc.model_version === 'string' && doc.model_version ? doc.model_version : 'v1'
  const snapshotId =
    typeof doc.ccc_snapshot_id === 'string' && doc.ccc_snapshot_id
      ? doc.ccc_snapshot_id
      : typeof doc.snapshot_id === 'string' && doc.snapshot_id
        ? doc.snapshot_id
        : ''
  if (!snapshotId) return null
  const files: { path: string; sha256: string; bytes: number }[] = []
  for (const item of doc.files) {
    const rec = asRecord(item)
    if (!rec || !isBundlePath(rec.path)) return null
    const sha256 = typeof rec.sha256 === 'string' ? rec.sha256.toLowerCase() : ''
    const bytes = rec.bytes
    if (!SHA256_RE.test(sha256) || typeof bytes !== 'number' || !Number.isSafeInteger(bytes)) {
      return null
    }
    files.push({ path: rec.path, sha256, bytes })
  }
  return {
    version: typeof doc.version === 'string' ? doc.version : '0.1.0',
    modelVersion,
    snapshotId,
    files
  }
}

async function isBundleDirectoryIntact(bundleDir: string): Promise<LocalManifestDoc | null> {
  const manifest = parseLocalManifest(await readJson(path.join(bundleDir, LOCAL_MANIFEST)))
  if (!manifest) return null
  for (const file of manifest.files) {
    try {
      const stat = await fs.promises.stat(path.join(bundleDir, file.path))
      if (!stat.isFile() || stat.size !== file.bytes) return null
    } catch {
      return null
    }
  }
  return manifest
}

type Fetched =
  | { kind: 'current'; version: string; snapshotId: string }
  | { kind: 'none_readable' }
  | { kind: 'deferred' }
  | {
      kind: 'fetched'
      version: string
      snapshotId: string
      bytes: number
      usedMirror: boolean
    }

export function createBundleStore(deps: BundleStoreDeps): BundleSource & {
  hasBase(): boolean
  download(options?: { quietly?: boolean; trigger?: DownloadTrigger }): Promise<void>
  prune(): Promise<void>
} {
  const now = deps.now ?? Date.now
  const bundlesDir = path.join(deps.root, BUNDLES_DIR)
  const blobsDir = path.join(deps.root, BLOBS_DIR)
  const statePath = path.join(deps.root, STATE_FILE)

  let downloading: Promise<void> | null = null
  let quiet = false
  let waitingForRetry = false
  let lastFailure: TemplateSearchAvailability = DOWNLOAD_FAILED
  let progress = { received: 0, total: 0 }
  let lastProgressAt = 0
  let lastUpdateCheck = 0
  let attemptCounter = 0

  function manifestEndpoint(): string | null {
    const base = deps.base()
    return base ? searchBundleUrl(base) : null
  }

  function report(availability: TemplateSearchAvailability): void {
    if (!quiet) deps.onAvailability(availability)
  }

  function reportProgress(force = false): void {
    const currentNow = now()
    if (!force && currentNow - lastProgressAt < PROGRESS_EVERY_MS) return
    lastProgressAt = currentNow
    report({ kind: 'downloading', ...progress })
  }

  async function readState(): Promise<SavedBundleState | null> {
    return parseSavedState(await readJson(statePath))
  }

  async function localBundles(): Promise<LocalBundle[]> {
    const state = await readState()
    const entries = await fs.promises
      .readdir(bundlesDir, { withFileTypes: true })
      .catch(() => [] as fs.Dirent[])
    const found: LocalBundle[] = []
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith('.')) continue
      const dir = path.join(bundlesDir, entry.name)
      const manifest = await isBundleDirectoryIntact(dir)
      if (!manifest) continue
      found.push({
        dir,
        version: entry.name,
        snapshotId: manifest.snapshotId,
        modelVersion: manifest.modelVersion
      })
    }
    if (state) {
      const ordered: LocalBundle[] = []
      const seen = new Set<string>()
      for (const key of [state.bundleKey, state.previousBundleKey]) {
        if (!key || seen.has(key)) continue
        const match = found.find((b) => b.version === key)
        if (match) {
          ordered.push(match)
          seen.add(key)
        }
      }
      for (const bundle of found) {
        if (!seen.has(bundle.version)) ordered.push(bundle)
      }
      return ordered
    }
    return found
  }

  async function newest(): Promise<LocalBundle | null> {
    const all = await localBundles()
    return all[0] ?? null
  }

  async function discard(version: string): Promise<void> {
    if (!version || version.includes('/') || version.includes('\\') || version.startsWith('.')) {
      return
    }
    if (deps.activeBundleVersion?.() === version) return
    await fs.promises.rm(path.join(bundlesDir, version), { recursive: true, force: true })
    const state = await readState()
    if (!state) return
    if (state.bundleKey === version) {
      if (state.previousBundleKey) {
        const rollbackManifest = await isBundleDirectoryIntact(
          path.join(bundlesDir, state.previousBundleKey)
        )
        if (rollbackManifest) {
          await writeJsonAtomic(statePath, {
            bundleKey: state.previousBundleKey,
            previousBundleKey: null,
            snapshotId: rollbackManifest.snapshotId,
            modelVersion: rollbackManifest.modelVersion,
            etag: null,
            updatedAt: now()
          } satisfies SavedBundleState).catch(() => {})
          return
        }
      }
      await fs.promises.rm(statePath, { force: true }).catch(() => {})
    } else if (state.previousBundleKey === version) {
      await writeJsonAtomic(statePath, {
        ...state,
        previousBundleKey: null
      } satisfies SavedBundleState).catch(() => {})
    }
  }

  async function clearTempArtifacts(): Promise<void> {
    for (const name of await fs.promises.readdir(bundlesDir).catch(() => [] as string[])) {
      if (name.startsWith('.') && name.endsWith('.partial')) {
        await fs.promises.rm(path.join(bundlesDir, name), { recursive: true, force: true })
      }
    }
    for (const name of await fs.promises.readdir(blobsDir).catch(() => [] as string[])) {
      if (name.startsWith('.') && name.endsWith('.part')) {
        await fs.promises.rm(path.join(blobsDir, name), { force: true }).catch(() => {})
      }
    }
  }

  async function pruneOldArtifacts(
    primaryKeepKey?: string,
    extraKeepShas?: ReadonlySet<string>
  ): Promise<void> {
    const state = await readState()
    const activeKey = deps.activeBundleVersion?.() ?? null
    const keepKeys = new Set<string>()
    if (primaryKeepKey) keepKeys.add(primaryKeepKey)
    if (state?.bundleKey) keepKeys.add(state.bundleKey)
    if (state?.previousBundleKey) keepKeys.add(state.previousBundleKey)
    if (activeKey) keepKeys.add(activeKey)
    if (keepKeys.size === 0) return

    const keepShas = new Set<string>(extraKeepShas ?? [])
    for (const key of keepKeys) {
      const manifest = parseLocalManifest(
        await readJson(path.join(bundlesDir, key, LOCAL_MANIFEST))
      )
      if (manifest) {
        for (const file of manifest.files) keepShas.add(file.sha256)
      }
    }

    for (const entry of await fs.promises
      .readdir(bundlesDir, { withFileTypes: true })
      .catch(() => [] as fs.Dirent[])) {
      if (entry.name.startsWith('.')) continue
      if (!keepKeys.has(entry.name)) {
        await fs.promises
          .rm(path.join(bundlesDir, entry.name), { recursive: true, force: true })
          .catch(() => {})
      }
    }

    if (keepShas.size === 0) return
    for (const name of await fs.promises.readdir(blobsDir).catch(() => [] as string[])) {
      if (name.startsWith('.')) continue
      if (!keepShas.has(name)) {
        await fs.promises.rm(path.join(blobsDir, name), { force: true }).catch(() => {})
      }
    }
  }

  async function downloadMissingBlobs(
    files: readonly BundleManifestFile[]
  ): Promise<{ downloadedBytes: number; usedMirror: boolean }> {
    await fs.promises.mkdir(blobsDir, { recursive: true })
    const missing: BundleManifestFile[] = []
    for (const file of files) {
      const blobPath = path.join(blobsDir, file.sha256)
      if (await verifiedBlobExists(blobPath, file.bytes, file.sha256)) continue
      await fs.promises.rm(blobPath, { force: true }).catch(() => {})
      missing.push(file)
    }
    progress = {
      received: 0,
      total: missing.reduce((sum, file) => sum + file.bytes, 0)
    }
    if (missing.length > 0) reportProgress(true)

    let completedBytes = 0
    let usedMirror = false
    const preferMirror = deps.useChineseMirrors?.() === true

    for (const file of missing) {
      const blobPath = path.join(blobsDir, file.sha256)
      if (await verifiedBlobExists(blobPath, file.bytes, file.sha256)) {
        completedBytes += file.bytes
        progress.received = completedBytes
        reportProgress(true)
        continue
      }
      const candidates = orderedFileUrls(file, preferMirror)
      let succeeded = false
      let lastError = 'transfer failed'

      for (const candidateUrl of candidates) {
        const nonce = `${process.pid}.${++attemptCounter}`
        const tempPath = path.join(blobsDir, `.${file.sha256}.${nonce}.part`)
        await fs.promises.rm(tempPath, { force: true }).catch(() => {})
        try {
          const outcome = await deps.transfer({
            url: candidateUrl,
            tempPath,
            bytes: file.bytes,
            sha256: file.sha256,
            onProgress: (received) => {
              progress.received = Math.min(progress.total, completedBytes + Math.max(0, received))
              reportProgress()
            }
          })
          if (!outcome.ok) {
            lastError = outcome.error
            await fs.promises.rm(tempPath, { force: true }).catch(() => {})
            continue
          }
          if (!(await verifiedBlobExists(tempPath, file.bytes, file.sha256))) {
            lastError = `checksum mismatch for ${file.path}`
            await fs.promises.rm(tempPath, { force: true }).catch(() => {})
            continue
          }
          await fs.promises.rename(tempPath, blobPath)
          if (file.mirrorUrl && candidateUrl === file.mirrorUrl) usedMirror = true
          succeeded = true
          break
        } catch (err) {
          lastError = (err as Error).message
          await fs.promises.rm(tempPath, { force: true }).catch(() => {})
        }
      }

      if (!succeeded) {
        throw new Error(`Failed to download ${file.path}: ${lastError}`)
      }
      completedBytes += file.bytes
      progress.received = completedBytes
      reportProgress(true)
    }

    return { downloadedBytes: completedBytes, usedMirror }
  }

  async function assembleBundle(
    bundleKey: string,
    parsed: ParsedSearchBundle
  ): Promise<'assembled' | 'deferred'> {
    const partialDir = path.join(bundlesDir, `.${bundleKey}.partial`)
    const targetDir = path.join(bundlesDir, bundleKey)
    const existingTarget = await isBundleDirectoryIntact(targetDir)
    if (existingTarget && manifestFilesMatch(existingTarget, parsed.files)) {
      return 'assembled'
    }
    if (deps.activeBundleVersion?.() === bundleKey) {
      return 'assembled'
    }
    await fs.promises.rm(partialDir, { recursive: true, force: true })
    try {
      await fs.promises.mkdir(partialDir, { recursive: true })
      for (const file of parsed.files) {
        await placeFile(path.join(blobsDir, file.sha256), path.join(partialDir, file.path))
      }
      const localManifest = {
        format: 'comfy-search-bundle/1',
        version: '0.1.0',
        model_version: parsed.modelVersion,
        ccc_snapshot_id: parsed.snapshotId,
        files: parsed.files.map((file) => ({
          path: file.path,
          sha256: file.sha256,
          bytes: file.bytes
        }))
      }
      await writeJsonAtomic(path.join(partialDir, LOCAL_MANIFEST), localManifest)
      const checkOutcome = normalizeCheckOutcome(await deps.check(partialDir))
      if (checkOutcome === 'deferred') {
        await fs.promises.rm(partialDir, { recursive: true, force: true }).catch(() => {})
        return 'deferred'
      }
      if (checkOutcome === 'incompatible') {
        throw new BundleIncompatibleError(`bundle ${bundleKey} requires newer desktop runtime`)
      }
      if (checkOutcome !== 'ok') {
        throw new BundleCorruptError(`bundle ${bundleKey} failed integrity check`)
      }
      if (deps.activeBundleVersion?.() === bundleKey) {
        await fs.promises.rm(partialDir, { recursive: true, force: true }).catch(() => {})
        return 'assembled'
      }
      await fs.promises.rm(targetDir, { recursive: true, force: true })
      await fs.promises.rename(partialDir, targetDir)
      return 'assembled'
    } catch (err) {
      await fs.promises.rm(partialDir, { recursive: true, force: true }).catch(() => {})
      throw err
    }
  }

  function manifestFilesMatch(
    existing: LocalManifestDoc,
    wantedFiles: readonly BundleManifestFile[]
  ): boolean {
    return (
      existing.files.length === wantedFiles.length &&
      wantedFiles.every((wanted) =>
        existing.files.some(
          (have) =>
            have.path === wanted.path &&
            have.sha256 === wanted.sha256 &&
            have.bytes === wanted.bytes
        )
      )
    )
  }

  async function nextPreviousBundleKey(
    state: SavedBundleState | null,
    nextKey: string
  ): Promise<string | null> {
    if (state?.bundleKey && state.bundleKey !== nextKey) {
      const intact = await isBundleDirectoryIntact(path.join(bundlesDir, state.bundleKey))
      if (intact) return state.bundleKey
    }
    if (state?.previousBundleKey && state.previousBundleKey !== nextKey) {
      const intact = await isBundleDirectoryIntact(path.join(bundlesDir, state.previousBundleKey))
      if (intact) return state.previousBundleKey
    }
    return null
  }

  async function syncNewest(endpoint: string): Promise<Fetched> {
    progress = { received: 0, total: 0 }
    await clearTempArtifacts()
    const supported = await deps.supports?.()
    if (supported !== undefined && supported !== null && supported.major < 2) {
      return { kind: 'none_readable' }
    }

    const state = await readState()
    const currentLocal = await newest()
    const ifNoneMatch =
      state && currentLocal && currentLocal.version === state.bundleKey ? state.etag : null

    const fetched = await deps.fetchManifest(endpoint, ifNoneMatch)
    if (fetched.kind === 'disabled') {
      throw new Error('search bundle endpoint is disabled')
    }
    if (fetched.kind === 'not_modified' && currentLocal && state) {
      await writeJsonAtomic(statePath, {
        ...state,
        etag: fetched.etag ?? state.etag,
        updatedAt: now()
      })
      return {
        kind: 'current',
        version: currentLocal.version,
        snapshotId: currentLocal.snapshotId ?? state.snapshotId
      }
    }
    if (fetched.kind !== 'ok') {
      throw new Error('unexpected manifest response')
    }

    let rawJson: unknown
    try {
      rawJson = JSON.parse(fetched.body)
    } catch {
      throw new BundleCorruptError('search bundle manifest is not valid JSON')
    }
    const parsed = parseSearchBundleManifest(rawJson, {
      allowHttp: deps.allowHttp?.() === true
    })
    if (!parsed) {
      throw new BundleCorruptError('search bundle manifest failed schema validation')
    }

    const bundleKey = bundleKeyFor(parsed.modelVersion, parsed.snapshotId, parsed.files)
    const targetDir = path.join(bundlesDir, bundleKey)
    const existing = await isBundleDirectoryIntact(targetDir)
    const sameFiles = existing !== null && manifestFilesMatch(existing, parsed.files)

    if (sameFiles) {
      const previousBundleKey = await nextPreviousBundleKey(state, bundleKey)
      await writeJsonAtomic(statePath, {
        bundleKey,
        previousBundleKey,
        snapshotId: parsed.snapshotId,
        modelVersion: parsed.modelVersion,
        etag: fetched.etag,
        updatedAt: now()
      } satisfies SavedBundleState)
      return { kind: 'current', version: bundleKey, snapshotId: parsed.snapshotId }
    }

    const { downloadedBytes, usedMirror } = await downloadMissingBlobs(parsed.files)
    if (!deps.activeBundleVersion?.()) {
      report({ kind: 'starting' })
    }
    const assembled = await assembleBundle(bundleKey, parsed)
    if (assembled === 'deferred') {
      return { kind: 'deferred' }
    }
    const previousBundleKey = await nextPreviousBundleKey(state, bundleKey)
    await writeJsonAtomic(statePath, {
      bundleKey,
      previousBundleKey,
      snapshotId: parsed.snapshotId,
      modelVersion: parsed.modelVersion,
      etag: fetched.etag,
      updatedAt: now()
    } satisfies SavedBundleState)
    await pruneOldArtifacts(bundleKey, new Set(parsed.files.map((file) => file.sha256)))

    return {
      kind: 'fetched',
      version: bundleKey,
      snapshotId: parsed.snapshotId,
      bytes: downloadedBytes,
      usedMirror
    }
  }

  function failureAvailability(err: unknown): TemplateSearchAvailability {
    if (err instanceof BundleIncompatibleError) return UPDATE_DESKTOP
    if (err instanceof BundleCorruptError) return BUNDLE_CORRUPT
    if (isOfflineBundleError(err, deps.isOnline?.() !== false)) return OFFLINE
    return DOWNLOAD_FAILED
  }

  function download({
    quietly = false,
    trigger = 'retry'
  }: { quietly?: boolean; trigger?: DownloadTrigger } = {}): Promise<void> {
    const endpoint = manifestEndpoint()
    if (!endpoint || (quietly && waitingForRetry)) return Promise.resolve()
    if (downloading) {
      if (!quietly && quiet) {
        quiet = false
        reportProgress(true)
      }
      return downloading
    }
    if (deps.isOnline?.() === false) {
      return newest().then((fallbackLocal) => {
        if (fallbackLocal) return
        waitingForRetry = true
        lastFailure = OFFLINE
        deps.onAvailability(OFFLINE)
      })
    }
    quiet = quietly
    const startedAt = now()
    deps.onDownloadStart?.()
    const reportDownload = (
      payload: Pick<
        BundleDownload,
        | 'result'
        | 'bytes'
        | 'version'
        | 'snapshotId'
        | 'usedMirror'
        | 'hasCachedBundle'
        | 'failureReason'
      >
    ): void => deps.onDownloaded?.({ ...payload, durationMs: now() - startedAt, trigger })

    downloading = syncNewest(endpoint)
      .then(async (outcome) => {
        if (outcome.kind === 'fetched') {
          reportDownload({
            result: 'completed',
            bytes: outcome.bytes,
            version: outcome.version,
            snapshotId: outcome.snapshotId,
            usedMirror: outcome.usedMirror,
            hasCachedBundle: false,
            failureReason: null
          })
          waitingForRetry = false
          lastFailure = DOWNLOAD_FAILED
          lastUpdateCheck = now()
          deps.onBundlePromoted?.(outcome.version)
          if (!deps.activeBundleVersion?.()) {
            deps.onAvailability({ kind: 'idle' })
          }
          return
        }
        if (outcome.kind === 'current') {
          reportDownload({
            result: 'up_to_date',
            bytes: 0,
            version: outcome.version,
            snapshotId: outcome.snapshotId,
            usedMirror: false,
            hasCachedBundle: true,
            failureReason: null
          })
          waitingForRetry = false
          lastFailure = DOWNLOAD_FAILED
          lastUpdateCheck = now()
          if (!deps.activeBundleVersion?.()) {
            deps.onAvailability({ kind: 'idle' })
          }
          return
        }
        if (outcome.kind === 'deferred') {
          waitingForRetry = false
          lastFailure = DOWNLOAD_FAILED
          const fallbackLocal = await newest()
          if (!fallbackLocal) report({ kind: 'waiting_for_build' })
          return
        }
        const fallbackLocal = await newest()
        reportDownload({
          result: 'no_readable_version',
          bytes: 0,
          version: null,
          snapshotId: null,
          usedMirror: false,
          hasCachedBundle: Boolean(fallbackLocal),
          failureReason: 'update_desktop'
        })
        if (!fallbackLocal) report(UPDATE_DESKTOP)
      })
      .catch(async (err: unknown) => {
        const fallbackLocal = await newest()
        const availability = failureAvailability(err)
        const failureReason =
          availability.kind === 'unavailable' ? availability.reason : 'download_failed'
        if (fallbackLocal) {
          console.warn(
            '[template-search] bundle refresh skipped (keeping cached bundle):',
            err instanceof Error ? err.message : String(err)
          )
          if (failureReason !== 'offline') {
            reportDownload({
              result: 'failed',
              bytes: progress.received,
              version: null,
              snapshotId: null,
              usedMirror: false,
              hasCachedBundle: true,
              failureReason
            })
          }
          return
        }
        console.warn(
          '[template-search] bundle download failed:',
          err instanceof Error ? err.message : String(err)
        )
        reportDownload({
          result: 'failed',
          bytes: progress.received,
          version: null,
          snapshotId: null,
          usedMirror: false,
          hasCachedBundle: false,
          failureReason
        })
        waitingForRetry = true
        lastFailure = availability
        deps.onAvailability(availability)
      })
      .finally(() => {
        downloading = null
        quiet = false
      })
    return downloading
  }

  async function prepare(): Promise<TemplateSearchAvailability> {
    const local = await newest()
    const endpoint = manifestEndpoint()
    if (local) {
      if (endpoint && deps.isOnline?.() !== false && now() - lastUpdateCheck > UPDATE_CHECK_MS) {
        lastUpdateCheck = now()
        void download({ quietly: true, trigger: 'update_check' })
      }
      return {
        kind: 'ready',
        snapshotId: local.snapshotId ?? null,
        modelVersion: local.modelVersion ?? null
      }
    }
    if (!endpoint) return { kind: 'off' }
    if (deps.isOnline?.() === false) {
      waitingForRetry = true
      lastFailure = OFFLINE
      deps.onAvailability(OFFLINE)
      return OFFLINE
    }
    if (downloading) {
      quiet = false
      return { kind: 'downloading', ...progress }
    }
    if (waitingForRetry) return lastFailure
    const supported = await deps.supports?.()
    if (supported !== undefined && supported !== null && supported.major < 2) return UPDATE_DESKTOP
    const started = download({ trigger: 'bar' })
    let timer: ReturnType<typeof setTimeout> | undefined
    await Promise.race([
      started,
      new Promise<void>((resolve) => {
        timer = setTimeout(resolve, FAST_FAIL_SETTLE_MS)
        timer.unref?.()
      })
    ]).finally(() => {
      if (timer !== undefined) clearTimeout(timer)
    })
    if (downloading) return { kind: 'downloading', ...progress }
    const readyNow = await newest()
    if (readyNow) {
      return {
        kind: 'ready',
        snapshotId: readyNow.snapshotId ?? null,
        modelVersion: readyNow.modelVersion ?? null
      }
    }
    if (waitingForRetry) return lastFailure
    return { kind: 'downloading', ...progress }
  }

  return {
    hasBase: () => manifestEndpoint() !== null,
    newest,
    discard,
    prepare,
    download,
    prune: () => pruneOldArtifacts()
  }
}
