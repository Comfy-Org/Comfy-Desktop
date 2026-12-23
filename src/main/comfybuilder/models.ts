import fs from 'fs'
import path from 'path'

import type { ModelJobHandle, ModelJobOptions, ModelJobOutcome } from '../lib/comfyDownloadManager'
import { isSecureDownloadUrl, isValidSha256, normalizeSha256 } from './integrity'
import { isSecurePublicDownloadUrl } from '../lib/downloadUrlPolicy'
import type { ModelDescriptor, StageProgress } from './types'

export type StageModelsErrorKind = 'invalid-model' | 'model-checksum-mismatch' | 'model-conflict'

export class StageModelsError extends Error {
  override name = 'StageModelsError'
  readonly kind: StageModelsErrorKind
  constructor(kind: StageModelsErrorKind, message: string) {
    super(message)
    this.kind = kind
  }
}

export interface ModelJobSurface {
  start: (opts: ModelJobOptions) => Promise<ModelJobHandle>
  cancel: (id: string) => boolean
}

export interface StageModelsOptions {
  models: readonly ModelDescriptor[]
  installPath: string
  installationId?: string | null
  jobs: ModelJobSurface
  onProgress?: (p: StageProgress) => void
  signal?: AbortSignal
}

const MODEL_DOWNLOAD_RETRIES = 2

const PROGRESS_REPORT_MS = 500

function isSafeFilename(seg: unknown): seg is string {
  if (typeof seg !== 'string' || !seg || /^[. ]+$/.test(seg)) return false
  if (seg.includes('/') || seg.includes('\\') || seg.includes('\0')) return false
  if (path.isAbsolute(seg) || /[:*?"<>|]| $/.test(seg)) return false
  return true
}

const MAX_MODEL_TYPE_LENGTH = 255

function modelFolders(type: unknown): string[] | null {
  if (typeof type !== 'string' || type.length > MAX_MODEL_TYPE_LENGTH) return null
  const folders = type.split('/')
  const valid = folders.every((name) => /^[a-zA-Z0-9]([a-zA-Z0-9_. -]*[a-zA-Z0-9_-])?$/.test(name))
  return valid ? folders : null
}

function isContained(root: string, dir: string): boolean {
  try {
    const realRoot = fs.realpathSync(root)
    const realDir = fs.realpathSync(dir)
    return realDir === realRoot || realDir.startsWith(realRoot + path.sep)
  } catch {
    return false
  }
}

function makeContainedDir(root: string, target: string): boolean {
  let dir = root
  for (const segment of path.relative(root, target).split(path.sep)) {
    dir = path.join(dir, segment)
    fs.mkdirSync(dir, { recursive: true })
    if (!isContained(root, dir)) return false
  }
  return true
}

export function installModelsRoot(installPath: string): string {
  return path.join(installPath, 'ComfyUI', 'models')
}

async function runModelJob(
  jobs: ModelJobSurface,
  opts: ModelJobOptions,
  model: ModelDescriptor
): Promise<ModelJobOutcome> {
  const signal = opts.cancelledBy
  const handle = await jobs.start(opts)
  const onAbort = (): void => {
    jobs.cancel(handle.id)
  }
  if (signal?.aborted) onAbort()
  else signal?.addEventListener('abort', onAbort, { once: true })
  try {
    const outcome = await handle.completion
    if (outcome.status === 'error') {
      if (outcome.code === 'checksum-mismatch') {
        throw new StageModelsError(
          'model-checksum-mismatch',
          `Model ${model.type}/${model.filename} checksum mismatch: ${outcome.error}`
        )
      }
      if (outcome.code === 'existing-file-mismatch') {
        throw new StageModelsError(
          'model-conflict',
          `Model ${model.type}/${model.filename} conflicts with a different existing file.`
        )
      }
    }
    return outcome
  } finally {
    signal?.removeEventListener('abort', onAbort)
    handle.release()
  }
}

export async function stageModels(opts: StageModelsOptions): Promise<void> {
  const { models, installPath, installationId, jobs, onProgress, signal } = opts
  const total = models.length
  const modelsRoot = installModelsRoot(installPath)

  for (let i = 0; i < total; i++) {
    if (signal?.aborted) throw new Error('Cancelled')
    const model = models[i]!
    const index = i + 1

    const folders = modelFolders(model.type)
    if (!folders || !isSafeFilename(model.filename)) {
      throw new StageModelsError(
        'invalid-model',
        `Model ${model.type}/${model.filename} has an unsafe path.`
      )
    }
    if (!isSecureDownloadUrl(model.downloadUrl)) {
      throw new StageModelsError(
        'invalid-model',
        `Model ${model.type}/${model.filename} download URL must be https.`
      )
    }
    const rawSha256 = model.sha256?.trim()
    if (rawSha256 && !isValidSha256(rawSha256)) {
      throw new StageModelsError(
        'invalid-model',
        `Model ${model.type}/${model.filename} has an invalid SHA-256 integrity value.`
      )
    }
    const sha256 = normalizeSha256(rawSha256)

    const destDir = path.join(modelsRoot, ...folders)
    if (!makeContainedDir(installPath, modelsRoot) || !makeContainedDir(modelsRoot, destDir)) {
      throw new StageModelsError(
        'invalid-model',
        `Model directory ${model.type} escapes the models folder.`
      )
    }

    const dest = path.join(destDir, model.filename)
    await fs.promises.rm(`${dest}.partial`, { force: true }).catch(() => {})

    onProgress?.({ index, total, filename: model.filename, percent: 0 })
    let lastReport = 0
    let lastReportBytes = 0
    const jobOptions: ModelJobOptions = {
      url: model.downloadUrl,
      validateUrl: isSecurePublicDownloadUrl,
      filename: model.filename,
      directory: model.type,
      installationId,
      ...(sha256 ? { sha256 } : {}),
      destinationBaseDir: modelsRoot,
      bypassRootLockFor: modelsRoot,
      cancelledBy: signal,
      onProgress: (receivedBytes, totalBytes) => {
        const now = Date.now()
        if (now - lastReport < PROGRESS_REPORT_MS) return
        const windowSecs = lastReport > 0 ? (now - lastReport) / 1000 : 0
        const windowBytes = receivedBytes - lastReportBytes
        const speed = windowSecs > 0 && windowBytes > 0 ? windowBytes / windowSecs : undefined
        lastReport = now
        lastReportBytes = receivedBytes
        onProgress?.({
          index,
          total,
          filename: model.filename,
          percent: totalBytes > 0 ? Math.min(100, (receivedBytes / totalBytes) * 100) : 0,
          receivedBytes,
          ...(totalBytes > 0 ? { totalBytes } : {}),
          ...(speed !== undefined ? { speedBytesPerSec: speed } : {}),
          ...(speed !== undefined && totalBytes > 0
            ? { etaSecs: Math.max(0, totalBytes - receivedBytes) / speed }
            : {})
        })
      }
    }

    let outcome: ModelJobOutcome | undefined
    for (let attempt = 0; ; attempt++) {
      if (signal?.aborted) throw new Error('Cancelled')
      outcome = await runModelJob(jobs, jobOptions, model)
      if (outcome.status !== 'error' || attempt >= MODEL_DOWNLOAD_RETRIES) break
    }
    if (signal?.aborted || outcome.status === 'cancelled') throw new Error('Cancelled')
    if (outcome.status === 'error') {
      throw new Error(`Model ${model.type}/${model.filename} download failed: ${outcome.error}`)
    }
    onProgress?.({ index, total, filename: model.filename, percent: 100 })
  }
}
