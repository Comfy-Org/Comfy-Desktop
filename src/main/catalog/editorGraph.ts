import crypto from 'crypto'
import fs from 'fs'
import path from 'path'
import { net } from 'electron'
import { isEditorWorkflow, MAX_WORKFLOW_BYTES } from '../apps/openRequest'
import { cacheDir } from '../lib/paths'

const GRAPH_TIMEOUT_MS = 8000
const GRAPH_CACHE_LIMIT = 16
export const DISK_GRAPH_CACHE_LIMIT = 32
const DISK_GRAPH_CACHE_DIR = 'workflow-graphs'

const graphs = new Map<string, Promise<Record<string, unknown>>>()
const writtenDiskPaths = new Set<string>()
const invalidatedDiskUrls = new Set<string>()
const urlGenerations = new Map<string, number>()
const activeTmpPaths = new Set<string>()
const activeWriteTargets = new Set<string>()
let pruneQueue: Promise<void> = Promise.resolve()
let diskCacheDirOverride: string | null | undefined

function resolveDiskCacheDir(): string | null {
  if (diskCacheDirOverride !== undefined) return diskCacheDirOverride
  try {
    const base = cacheDir()
    return base ? path.join(base, DISK_GRAPH_CACHE_DIR) : null
  } catch {
    return null
  }
}

function diskPathFor(dir: string, url: string): string {
  const hash = crypto.createHash('sha256').update(url).digest('hex')
  return path.join(dir, `${hash}.json`)
}

function touchDiskGraph(url: string): void {
  const dir = resolveDiskCacheDir()
  if (!dir) return
  const filePath = diskPathFor(dir, url)
  const now = new Date()
  void fs.promises.utimes(filePath, now, now).catch(() => {})
}

async function readDiskGraph(url: string): Promise<Record<string, unknown> | null> {
  if (invalidatedDiskUrls.has(url)) return null
  const dir = resolveDiskCacheDir()
  if (!dir) return null
  const filePath = diskPathFor(dir, url)
  try {
    const stat = await fs.promises.stat(filePath)
    if (stat.size > MAX_WORKFLOW_BYTES) return null
    const raw = await fs.promises.readFile(filePath, 'utf8')
    if (Buffer.byteLength(raw, 'utf8') > MAX_WORKFLOW_BYTES) return null
    const parsed: unknown = JSON.parse(raw)
    if (!isEditorWorkflow(parsed)) return null
    const now = new Date()
    await fs.promises.utimes(filePath, now, now).catch(() => {})
    return parsed
  } catch {
    return null
  }
}

async function pruneDiskGraphs(dir: string): Promise<void> {
  try {
    const entries = await fs.promises.readdir(dir)
    const orphanTmps = entries
      .filter((name) => name.endsWith('.tmp'))
      .map((name) => path.join(dir, name))
      .filter((fullPath) => !activeTmpPaths.has(fullPath))
    if (orphanTmps.length > 0) {
      await Promise.all(orphanTmps.map((tmpPath) => fs.promises.unlink(tmpPath).catch(() => {})))
    }

    const jsonFiles = entries.filter((name) => name.endsWith('.json'))
    if (jsonFiles.length <= DISK_GRAPH_CACHE_LIMIT) return
    const stats = await Promise.all(
      jsonFiles.map(async (name) => {
        const fullPath = path.join(dir, name)
        try {
          const stat = await fs.promises.stat(fullPath)
          return { fullPath, mtimeMs: stat.mtimeMs }
        } catch {
          return null
        }
      })
    )
    const valid = stats.filter((entry): entry is { fullPath: string; mtimeMs: number } =>
      Boolean(entry)
    )
    if (valid.length <= DISK_GRAPH_CACHE_LIMIT) return
    valid.sort((a, b) => a.mtimeMs - b.mtimeMs)
    let excess = valid.length - DISK_GRAPH_CACHE_LIMIT
    const cutoffMtime = valid[excess]?.mtimeMs ?? 0
    for (const { fullPath, mtimeMs } of valid) {
      if (excess <= 0) break
      if (activeWriteTargets.has(fullPath)) continue
      try {
        const current = await fs.promises.stat(fullPath)
        if (current.mtimeMs > mtimeMs && current.mtimeMs >= cutoffMtime) continue
      } catch (err) {
        writtenDiskPaths.delete(fullPath)
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') excess--
        continue
      }
      try {
        await fs.promises.unlink(fullPath)
        writtenDiskPaths.delete(fullPath)
        excess--
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
          writtenDiskPaths.delete(fullPath)
          excess--
        }
      }
    }
  } catch {}
}

function schedulePruneDiskGraphs(dir: string): Promise<void> {
  const next = pruneQueue.then(() => pruneDiskGraphs(dir))
  pruneQueue = next.catch(() => {})
  return next
}

async function writeDiskGraph(url: string, graph: Record<string, unknown>): Promise<void> {
  const dir = resolveDiskCacheDir()
  if (!dir) return
  const serialized = JSON.stringify(graph)
  if (Buffer.byteLength(serialized, 'utf8') > MAX_WORKFLOW_BYTES) return
  const filePath = diskPathFor(dir, url)
  const tmpPath = `${filePath}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`
  activeTmpPaths.add(tmpPath)
  activeWriteTargets.add(filePath)
  try {
    await fs.promises.mkdir(dir, { recursive: true })
    await fs.promises.writeFile(tmpPath, serialized, 'utf8')
    await fs.promises.rename(tmpPath, filePath)
    writtenDiskPaths.add(filePath)
    invalidatedDiskUrls.delete(url)
  } catch {
    await fs.promises.unlink(tmpPath).catch(() => {})
    return
  } finally {
    activeTmpPaths.delete(tmpPath)
    activeWriteTargets.delete(filePath)
  }
  await schedulePruneDiskGraphs(dir)
}

export class EditorGraphHttpError extends Error {
  readonly status: number

  constructor(status: number, url: string) {
    super(`Workflow download failed (HTTP ${status}) for ${url}`)
    this.name = 'EditorGraphHttpError'
    this.status = status
  }
}

export class EditorGraphEvictedError extends Error {
  constructor(url: string) {
    super(`Workflow graph was evicted for ${url}`)
    this.name = 'EditorGraphEvictedError'
  }
}

export function isAuthoritativeGraphDenial(err: unknown): boolean {
  return (
    err instanceof EditorGraphEvictedError ||
    (err instanceof EditorGraphHttpError && err.status === 410)
  )
}

async function unlinkDiskGraph(url: string): Promise<void> {
  const dir = resolveDiskCacheDir()
  if (!dir) return
  const filePath = diskPathFor(dir, url)
  writtenDiskPaths.delete(filePath)
  try {
    await fs.promises.unlink(filePath)
  } catch {}
}

export async function evictEditorGraph(url: string): Promise<void> {
  urlGenerations.set(url, (urlGenerations.get(url) ?? 0) + 1)
  invalidatedDiskUrls.add(url)
  graphs.delete(url)
  await unlinkDiskGraph(url)
}

async function downloadEditorGraph(url: string): Promise<Record<string, unknown>> {
  const response = await net.fetch(url, {
    credentials: 'omit',
    redirect: 'error',
    signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS)
  })
  if (!response.ok) {
    throw new EditorGraphHttpError(response.status, url)
  }
  if (!response.body) {
    throw new Error(`Workflow download failed (empty body) for ${url}`)
  }
  const reader = response.body.getReader()
  const decoder = new TextDecoder()
  let bytes = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_WORKFLOW_BYTES) throw new Error('Workflow is too large')
      text += decoder.decode(value, { stream: true })
    }
  } finally {
    await reader.cancel().catch(() => {})
  }
  const graph: unknown = JSON.parse(text + decoder.decode())
  if (!isEditorWorkflow(graph)) throw new Error('Invalid editor workflow')
  return graph
}

async function loadEditorGraph(url: string): Promise<Record<string, unknown>> {
  const generationAtStart = urlGenerations.get(url) ?? 0
  const isOffline = typeof net.isOnline === 'function' && !net.isOnline()
  if (isOffline) {
    const cached = await readDiskGraph(url)
    if (cached) return cached
  }
  try {
    const graph = await downloadEditorGraph(url)
    if ((urlGenerations.get(url) ?? 0) !== generationAtStart) {
      throw new EditorGraphEvictedError(url)
    }
    await writeDiskGraph(url, graph)
    if ((urlGenerations.get(url) ?? 0) !== generationAtStart) {
      await unlinkDiskGraph(url)
      throw new EditorGraphEvictedError(url)
    }
    invalidatedDiskUrls.delete(url)
    return graph
  } catch (err) {
    if (isAuthoritativeGraphDenial(err)) {
      if (!(err instanceof EditorGraphEvictedError)) {
        await evictEditorGraph(url)
      }
      throw err
    }
    if ((urlGenerations.get(url) ?? 0) !== generationAtStart || invalidatedDiskUrls.has(url)) {
      throw new EditorGraphEvictedError(url)
    }
    const cached = await readDiskGraph(url)
    if (cached) return cached
    throw err
  }
}

export function fetchEditorGraph(url: string): Promise<Record<string, unknown>> {
  const known = graphs.get(url)
  if (known) {
    graphs.delete(url)
    graphs.set(url, known)
    touchDiskGraph(url)
    return known
  }
  const graph = loadEditorGraph(url)
  graphs.set(url, graph)
  graph.catch(() => {
    if (graphs.get(url) === graph) graphs.delete(url)
  })
  while (graphs.size > GRAPH_CACHE_LIMIT) graphs.delete(graphs.keys().next().value as string)
  return graph
}

export function _setEditorGraphCacheDirForTest(dir: string | null | undefined): void {
  diskCacheDirOverride = dir
}

export function _forgetEditorGraphsForTest(options?: { keepDisk?: boolean }): void {
  graphs.clear()
  if (!options?.keepDisk) {
    invalidatedDiskUrls.clear()
    urlGenerations.clear()
    for (const filePath of writtenDiskPaths) {
      try {
        fs.unlinkSync(filePath)
      } catch {}
    }
    writtenDiskPaths.clear()
  }
}
