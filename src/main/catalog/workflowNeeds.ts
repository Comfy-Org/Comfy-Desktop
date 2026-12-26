import { net } from 'electron'
import type {
  CatalogWorkflowInput,
  CatalogWorkflowModel,
  CatalogWorkflowNeeds,
  ModelsFolder
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { usableLocalBuilds } from '../apps/localBuild'
import {
  gatedRepoUrl,
  huggingFaceFileListing,
  isTrustedHuggingFaceUrl
} from '../lib/huggingFaceGate'
import { huggingFaceSession } from '../lib/huggingFaceSession'
import { missingModelFiles, modelsFolderOf } from '../lib/modelDownloadPaths'
import { missingInputFiles } from '../sources/standalone/templateInputAssets'
import {
  catalogWorkflow3dInputs,
  catalogWorkflowInputs,
  catalogWorkflowModels,
  type TemplateInputAsset,
  type TemplateModelDownload
} from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import { fetchEditorGraph } from './editorGraph'
import { listedWorkflow } from './workflows'

const SIZE_TIMEOUT_MS = 5000
const MAX_SIZE_LOOKUPS = 24
const MAX_SIZE_HOPS = 3
const LINKED_SIZE = 'x-linked-size'
const FAILED_SIZE_RETRY_MS = 5 * 60_000

interface FileLookup {
  sizeBytes: number | null
  gatedRepoUrl: string | null
}

const lookups = new Map<string, Promise<FileLookup>>()
const settledLookups = new WeakSet<Promise<FileLookup>>()
const gatedUrls = new Set<string>()

function byteCount(value: string | undefined): number | null {
  if (value === undefined || !/^\d{1,15}$/.test(value)) return null
  const count = Number(value)
  return count > 0 ? count : null
}

function header(headers: Record<string, string | string[]>, wanted: string): string | undefined {
  const name = Object.keys(headers).find((key) => key.toLowerCase() === wanted)
  const value = name === undefined ? undefined : headers[name]
  return Array.isArray(value) ? value[0] : value
}

function staysOnHost(from: string, to: string): boolean {
  try {
    return new URL(to).origin === new URL(from).origin
  } catch {
    return false
  }
}

function lookUpCredentials(
  url: string
): { session: Electron.Session; useSessionCookies: true } | { credentials: 'omit' } {
  return isTrustedHuggingFaceUrl(url)
    ? { session: huggingFaceSession(), useSessionCookies: true }
    : { credentials: 'omit' }
}

function askAboutFile(url: string): Promise<FileLookup> {
  return new Promise((resolve) => {
    let request: Electron.ClientRequest | null = null
    let hopsLeft = MAX_SIZE_HOPS
    let answeringUrl = url
    const answer = (sizeBytes: number | null, gated: string | null = null): void => {
      clearTimeout(timer)
      resolve({ sizeBytes, gatedRepoUrl: gated })
      request?.abort()
    }
    const timer = setTimeout(() => answer(null), SIZE_TIMEOUT_MS)
    try {
      request = net.request({ url, method: 'HEAD', redirect: 'manual', ...lookUpCredentials(url) })
      const asked = request
      asked.on('redirect', (_status, _method, redirectUrl, headers) => {
        const linked = byteCount(header(headers, LINKED_SIZE))
        hopsLeft -= 1
        if (linked !== null || hopsLeft < 0 || !staysOnHost(url, redirectUrl)) {
          answer(linked)
          return
        }
        answeringUrl = redirectUrl
        asked.followRedirect()
      })
      asked.on('response', (response) => {
        const ok = response.statusCode >= 200 && response.statusCode < 300
        answer(
          byteCount(header(response.headers, LINKED_SIZE)) ??
            (ok ? byteCount(header(response.headers, 'content-length')) : null),
          gatedRepoUrl(answeringUrl, response.statusCode, header(response.headers, 'x-error-code'))
        )
      })
      asked.on('error', () => answer(null))
      asked.end()
    } catch {
      answer(null)
    }
  })
}

const MAX_LISTING_PAGES = 10

function listedSize(entry: unknown): number | null {
  const size = isRecord(entry) ? entry.size : undefined
  return typeof size === 'number' && Number.isSafeInteger(size) && size > 0 ? size : null
}

function nextListingPage(link: string | null, page: string): string | null {
  const next = link?.split(',').find((part) => /;\s*rel="?next"?/.test(part))
  const target = next?.match(/<([^>]+)>/)?.[1]
  if (target === undefined) return null
  try {
    const url = new URL(target, page).href
    return isTrustedHuggingFaceUrl(url) ? url : null
  } catch {
    return null
  }
}

async function gatedFileSize(url: string): Promise<number | null> {
  const listing = huggingFaceFileListing(url)
  if (!listing) return null
  const signal = AbortSignal.timeout(SIZE_TIMEOUT_MS)
  let page: string | null = listing.url
  try {
    for (let asked = 0; page !== null && asked < MAX_LISTING_PAGES; asked += 1) {
      const response = await net.fetch(page, { credentials: 'omit', signal })
      if (!response.ok) return null
      const entries: unknown = await response.json()
      if (!Array.isArray(entries)) return null
      const entry: unknown = entries.find((item) => isRecord(item) && item.path === listing.path)
      if (entry !== undefined) return listedSize(entry)
      page = nextListingPage(response.headers.get('link'), page)
    }
  } catch {
    return null
  }
  return null
}

async function lookUpFile(url: string): Promise<FileLookup> {
  const found = await askAboutFile(url)
  if (found.gatedRepoUrl === null || found.sizeBytes !== null) return found
  return { ...found, sizeBytes: await gatedFileSize(url) }
}

function lookUp(url: string): Promise<FileLookup> {
  const known = lookups.get(url)
  if (known) return known
  const lookup = lookUpFile(url)
  lookups.set(url, lookup)
  void lookup.then(({ sizeBytes, gatedRepoUrl: gated }) => {
    settledLookups.add(lookup)
    if (lookups.get(url) !== lookup) return
    if (gated !== null) gatedUrls.add(url)
    if (sizeBytes !== null && gated === null) return
    const forget = setTimeout(() => {
      if (lookups.get(url) !== lookup) return
      lookups.delete(url)
      gatedUrls.delete(url)
    }, FAILED_SIZE_RETRY_MS)
    forget.unref?.()
  })
  return lookup
}

async function sizeOf(url: string): Promise<number | null> {
  return (await lookUp(url)).sizeBytes
}

function forgetPendingHuggingFaceLookups(): void {
  for (const [url, lookup] of lookups) {
    if (isTrustedHuggingFaceUrl(url) && !settledLookups.has(lookup)) lookups.delete(url)
  }
}

export function forgetGatedLookups(urls?: readonly string[]): void {
  if (urls === undefined) forgetPendingHuggingFaceLookups()
  for (const url of urls ?? [...gatedUrls]) {
    if (!gatedUrls.delete(url)) continue
    lookups.delete(url)
  }
}

export async function gatedModels<T extends { url: string }>(models: readonly T[]): Promise<T[]> {
  for (const { url } of models) {
    if (!isTrustedHuggingFaceUrl(url)) continue
    lookups.delete(url)
    gatedUrls.delete(url)
  }
  const answers = await Promise.all(models.map(({ url }) => lookUp(url)))
  return models.filter((_, index) => Boolean(answers[index]?.gatedRepoUrl))
}

type JsonRecord = Record<string, unknown>

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function knownDownloadBytes(files: readonly { url: string }[]): Promise<number> {
  const known = await Promise.all(files.slice(0, MAX_SIZE_LOOKUPS).map(({ url }) => sizeOf(url)))
  return known.reduce<number>((total, bytes) => total + (bytes ?? 0), 0)
}

export function modelKey({ directory, filename }: { directory: string; filename: string }): string {
  return `${directory}/${filename}`
}

function looksUpModel(url: string, index: number): boolean {
  return index < MAX_SIZE_LOOKUPS || isTrustedHuggingFaceUrl(url)
}

async function describeModel(
  { filename, directory, url }: TemplateModelDownload,
  index: number
): Promise<CatalogWorkflowModel> {
  if (!looksUpModel(url, index)) return { filename, directory, sizeBytes: null }
  const { sizeBytes, gatedRepoUrl: gated } = await lookUp(url)
  return { filename, directory, sizeBytes, ...(gated === null ? {} : { gatedRepoUrl: gated }) }
}

async function describeModels(models: TemplateModelDownload[]): Promise<CatalogWorkflowModel[]> {
  return Promise.all(models.map(describeModel))
}

async function describeInputs(inputs: TemplateInputAsset[]): Promise<CatalogWorkflowInput[]> {
  return Promise.all(
    inputs.map(async ({ filename, mediaType, url, previewUrl }, index) => ({
      filename,
      mediaType,
      sizeBytes: index < MAX_SIZE_LOOKUPS ? await sizeOf(url) : null,
      previewUrl
    }))
  )
}

interface MissingByBuild {
  models: Record<string, string[]>
  folders: Record<string, ModelsFolder>
  inputs: Record<string, string[]>
}

async function missingByBuild(
  models: TemplateModelDownload[],
  inputs: TemplateInputAsset[]
): Promise<MissingByBuild> {
  const builds = await usableLocalBuilds()
  const entries = await Promise.all(
    builds.map(async (build) => {
      const [lackedModels, lackedInputs, folder] = await Promise.all([
        missingModelFiles(build.id, models),
        missingInputFiles(build.id, inputs),
        modelsFolderOf(build.id)
      ])
      return {
        id: build.id,
        models: lackedModels.map(modelKey),
        inputs: lackedInputs?.map(({ filename }) => filename),
        folder
      }
    })
  )
  return {
    models: Object.fromEntries(entries.map(({ id, models }) => [id, models])),
    folders: Object.fromEntries(
      entries.flatMap(({ id, folder }) => (folder ? [[id, folder] as const] : []))
    ),
    inputs: Object.fromEntries(
      entries.flatMap(({ id, inputs }) => (inputs ? [[id, inputs] as const] : []))
    )
  }
}

export async function catalogWorkflowNeeds(id: unknown): Promise<CatalogWorkflowNeeds | null> {
  const workflow = typeof id === 'string' ? listedWorkflow(id) : undefined
  if (!workflow) return null
  if (!workflow.editorGraphUrl) {
    return {
      graph: null,
      models: [],
      inputs: [],
      inputs3d: 0,
      missingByBuild: {},
      missingInputsByBuild: {}
    }
  }
  const graph = await fetchEditorGraph(workflow.editorGraphUrl)
  const models = catalogWorkflowModels(graph)
  const inputs = catalogWorkflowInputs(graph)
  const [describedModels, describedInputs, missing] = await Promise.all([
    describeModels(models),
    describeInputs(inputs),
    missingByBuild(models, inputs)
  ])
  return {
    graph,
    models: describedModels,
    inputs: describedInputs,
    inputs3d: catalogWorkflow3dInputs(graph),
    missingByBuild: missing.models,
    missingInputsByBuild: missing.inputs,
    modelsFolderByBuild: missing.folders
  }
}

export function _forgetModelSizesForTest(): void {
  lookups.clear()
  gatedUrls.clear()
}
