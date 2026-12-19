import path from 'path'
import { setTimeout as delay } from 'node:timers/promises'
import semver from 'semver'
import { readOpenRequest } from '../apps/openRequest'
import { CLOUD_CONFIG } from '../cloud/config'
import { fetchJSON, forgetCachedResponses } from '../lib/fetch'
import { getAvailableLocales } from '../lib/i18n'
import { cacheDir } from '../lib/paths'
import { readFileSafeAsync, writeFileSafeAsync } from '../lib/safe-file'
import type {
  CatalogWorkflow,
  CatalogWorkflowCollection,
  CatalogWorkflowInputKind,
  CatalogWorkflowLicense,
  CatalogWorkflowMakes,
  CatalogWorkflowMedia
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { badgesFrom } from '@comfyorg/desktop-host-contract/src/shared/catalogBadges'
import {
  listsCustomNodes,
  needsCustomNodes,
  runsOnCloud
} from '@comfyorg/desktop-host-contract/src/shared/catalogCloud'

// eslint-disable-next-line desktop/product-link-utm
export const HUB_ORIGIN = 'https://comfy.org'
export const HOME_ROW_SIZE = 12
export const HOME_WORKFLOW_LIMIT = 48

const HUB_WORKFLOW_PATH_PREFIX = '/hub/workflows/'
const CATALOG_PAGE_SIZE = 100
const MAX_CATALOG_PAGES = 100
const MAX_HOME_CATALOG_PAGES = 3
const TEMPLATE_INDEX_PATH = '/templates/index.json'
const WORKFLOW_FILE_KEYS = ['$.workflow_files[0].file', '$.workflow_versions[0].download'] as const
const CATALOG_MEDIA_PATH_PREFIX = '/catalog-media/'
const CATALOG_ITEMS_PATH = '/api/v1/catalog/items'
const DESKTOP_SURFACE = 'desktop_starters'
const FETCH_TIMEOUT_MS = 8000
const CACHE_TTL_MS = 10 * 60 * 1000
const SAVED_CATALOG_FILE = 'catalog-workflows.json'
const SAVED_CATALOG_VERSION = 3
const SAVED_ITEM_FIELDS = ['uid', 'slug', 'deleted', 'enabled'] as const
const SAVED_DATA_FIELDS = [
  'title',
  'description',
  'long_description',
  'min_comfyui_version',
  'generation_type',
  'usage',
  'open_source',
  'tags',
  'model_labels',
  'date',
  'documentation_url',
  'website_author',
  'website_media',
  'website_media_types',
  'website_media_sizes',
  'works_on_cloud',
  'available_surfaces',
  'size',
  'template_index'
] as const
const SAVED_TRANSLATION_FIELDS = ['title', 'description', 'long_description'] as const
const MAX_TEXT_LENGTH = 4096
const THUMBNAIL_KEYS = ['$.static_thumb', '$.thumbnail', '$.hero'] as const
const IMAGE_TYPE_PREFIX = 'image/'
const VIDEO_TYPE_PREFIX = 'video/'
const MAX_MEDIA = 6
const MAX_LIST_ITEMS = 24
const MAX_COLLECTION_TITLE_LENGTH = 80
const TUTORIAL_HOSTS = new Set(['docs.comfy.org', 'comfy.org', 'www.comfy.org'])
const MAKES_BY_MEDIA_TYPE = new Map<string, CatalogWorkflowMakes>([
  ['image', 'picture'],
  ['video', 'video'],
  ['audio', 'sound'],
  ['3d', '3d'],
  ['llm', 'text']
])
const RICHEST_MAKES_FIRST: readonly CatalogWorkflowMakes[] = [
  '3d',
  'video',
  'sound',
  'picture',
  'text'
]
const TEMPLATE_FACT_KEYS = ['usage', 'date', 'size', 'openSource', 'searchRank', 'models'] as const

interface ResolvedWorkflow {
  card: CatalogWorkflow
  hubUrl: string
  editorGraphUrl: string | null
  cloudPrompt: Record<string, unknown> | null
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH) return null
  return value.trim() || null
}

export function catalogWorkflowsUrl(
  surface: string | null,
  limit = HOME_WORKFLOW_LIMIT,
  cursor?: string,
  locale?: string
): string {
  const url = new URL(CATALOG_ITEMS_PATH, CLOUD_CONFIG.issuer)
  url.searchParams.set('type', 'workflow')
  if (surface) url.searchParams.set('surface', surface)
  url.searchParams.set('limit', String(limit))
  if (locale) url.searchParams.set('locale', locale)
  if (cursor) url.searchParams.set('cursor', cursor)
  return url.toString()
}

function templateIndexUrl(): string {
  return new URL(TEMPLATE_INDEX_PATH, CLOUD_CONFIG.issuer).toString()
}

interface TemplateIndex {
  nativeByName: Map<string, boolean>
  nativeByTitle: Map<string, boolean>
  factsByName: Map<string, JsonRecord>
  factsByTitle: Map<string, JsonRecord>
}

function titleKey(title: string): string {
  return title.toLowerCase()
}

function noteTemplate(byKey: Map<string, boolean>, key: string, native: boolean): void {
  byKey.set(key, (byKey.get(key) ?? true) && native)
}

function outputMediaTypes(template: JsonRecord): unknown[] {
  const outputs = asRecord(template.io)?.outputs
  return Array.isArray(outputs) ? outputs.map((output) => asRecord(output)?.mediaType) : []
}

function makesOf(template: JsonRecord, categoryType: unknown): CatalogWorkflowMakes | undefined {
  const kinds = new Set(
    [categoryType, ...outputMediaTypes(template)].flatMap(
      (mediaType) => MAKES_BY_MEDIA_TYPE.get(text(mediaType) ?? '') ?? []
    )
  )
  return RICHEST_MAKES_FIRST.find((makes) => kinds.has(makes))
}

const INPUT_KINDS: ReadonlySet<string> = new Set<CatalogWorkflowInputKind>([
  'image',
  'video',
  'audio',
  '3d'
])

function inputKindsOf(template: JsonRecord): JsonRecord | undefined {
  const io = asRecord(template.io)
  if (!io) return undefined
  const files = new Set<string>()
  const kinds: Record<string, number> = {}
  for (const listed of Array.isArray(io.inputs) ? io.inputs : []) {
    const input = asRecord(listed)
    const kind = text(input?.mediaType)
    if (!kind || !INPUT_KINDS.has(kind)) continue
    const key = `${kind}\u0000${text(input?.file) ?? files.size}`
    if (files.has(key)) continue
    files.add(key)
    kinds[kind] = (kinds[kind] ?? 0) + 1
  }
  return kinds
}

function collectionOf(category: JsonRecord | null): CatalogWorkflowCollection | undefined {
  const title = text(category?.title)
  return title ? { title, useCase: category?.isEssential === true } : undefined
}

function factsOf(template: JsonRecord, category: JsonRecord | null): JsonRecord {
  const makes = makesOf(template, category?.type)
  const collection = collectionOf(category)
  const inputKinds = inputKindsOf(template)
  return {
    ...picked(template, TEMPLATE_FACT_KEYS),
    ...(makes && { makes }),
    ...(inputKinds && { inputKinds }),
    ...(collection && { collection })
  }
}

function noteFacts(byKey: Map<string, JsonRecord>, key: string, facts: JsonRecord): void {
  if (!byKey.has(key)) byKey.set(key, facts)
}

function parseTemplateIndex(raw: unknown): TemplateIndex {
  if (!Array.isArray(raw)) throw new Error('Template index is not a list of categories')
  const index: TemplateIndex = {
    nativeByName: new Map(),
    nativeByTitle: new Map(),
    factsByName: new Map(),
    factsByTitle: new Map()
  }
  for (const entry of raw) {
    const category = asRecord(entry)
    const templates = category?.templates
    if (!Array.isArray(templates)) continue
    for (const listed of templates) {
      const template = asRecord(listed)
      if (!template) continue
      const native = !listsCustomNodes(template.requiresCustomNodes)
      const facts = factsOf(template, category)
      const name = text(template.name)
      const title = text(template.title)
      if (name) {
        noteTemplate(index.nativeByName, name, native)
        noteFacts(index.factsByName, name, facts)
      }
      if (title) {
        noteTemplate(index.nativeByTitle, titleKey(title), native)
        noteFacts(index.factsByTitle, titleKey(title), facts)
      }
    }
  }
  return index
}

function nativeInIndex(data: JsonRecord, index: TemplateIndex): boolean | undefined {
  const name = text(data.template_name)
  if (name) return index.nativeByName.get(name)
  const title = text(data.title)
  return title === null ? undefined : index.nativeByTitle.get(titleKey(title))
}

function isNativeTemplate(item: unknown, index: TemplateIndex): boolean {
  const data = asRecord(asRecord(item)?.data)
  if (!data || needsCustomNodes(data)) return false
  return nativeInIndex(data, index) === true
}

function needsNoCustomNodes(item: unknown): boolean {
  const data = asRecord(asRecord(item)?.data)
  return data !== null && !needsCustomNodes(data)
}

function withTemplateFacts(item: unknown, index: TemplateIndex | null): unknown {
  const record = asRecord(item)
  const data = asRecord(record?.data)
  if (!record || !data || !index) return item
  const name = text(data.template_name)
  const title = text(data.title)
  const facts =
    (name ? index.factsByName.get(name) : undefined) ??
    (title ? index.factsByTitle.get(titleKey(title)) : undefined)
  return facts ? { ...record, data: { ...data, template_index: facts } } : item
}

function translationFor(data: JsonRecord, locale: string): JsonRecord | null {
  const translations = asRecord(data.translations)
  if (!translations) return null
  const exact = asRecord(translations[locale])
  if (exact) return exact
  const language = locale.split('-')[0]
  const sameLanguage = Object.keys(translations).find((key) => key.split('-')[0] === language)
  return sameLanguage ? asRecord(translations[sameLanguage]) : null
}

function hubUrlFor(slug: unknown): string | null {
  if (typeof slug !== 'string') return null
  let url: URL
  try {
    url = new URL(slug, HUB_ORIGIN)
  } catch {
    return null
  }
  if (url.origin !== HUB_ORIGIN) return null
  if (!url.pathname.startsWith(HUB_WORKFLOW_PATH_PREFIX)) return null
  if (url.pathname.length === HUB_WORKFLOW_PATH_PREFIX.length) return null
  return `${HUB_ORIGIN}${url.pathname}`
}

function thumbnailUrlFor(data: JsonRecord): string | null {
  const media = asRecord(data.website_media)
  const mediaTypes = asRecord(data.website_media_types)
  if (!media) return null
  for (const key of THUMBNAIL_KEYS) {
    const mediaPath = media[key]
    if (typeof mediaPath !== 'string' || !mediaPath.startsWith(CATALOG_MEDIA_PATH_PREFIX)) continue
    const mediaType = mediaTypes?.[key]
    if (typeof mediaType !== 'string' || !mediaType.startsWith(IMAGE_TYPE_PREFIX)) continue
    const url = new URL(mediaPath, HUB_ORIGIN)
    if (url.origin === HUB_ORIGIN) return url.toString()
  }
  return null
}

function catalogMediaUrl(mediaPath: unknown): string | null {
  if (typeof mediaPath !== 'string' || !mediaPath.startsWith(CATALOG_MEDIA_PATH_PREFIX)) return null
  const url = new URL(mediaPath, HUB_ORIGIN)
  return url.origin === HUB_ORIGIN ? url.toString() : null
}

function mediaSize(value: unknown): [number | null, number | null] {
  if (!Array.isArray(value) || value.length !== 2) return [null, null]
  const [width, height] = value
  return typeof width === 'number' && typeof height === 'number' && width > 0 && height > 0
    ? [width, height]
    : [null, null]
}

function mediaFor(data: JsonRecord): CatalogWorkflowMedia[] {
  const media = asRecord(data.website_media)
  const mediaTypes = asRecord(data.website_media_types)
  const sizes = asRecord(data.website_media_sizes)
  if (!media) return []
  const exampleKeys = Object.keys(media)
    .filter((key) => /^\$\.examples\[\d+\]\.media$/.test(key))
    .sort((a, b) => Number(/\d+/.exec(a)?.[0]) - Number(/\d+/.exec(b)?.[0]))
  const found: CatalogWorkflowMedia[] = []
  for (const key of [...exampleKeys, '$.hero']) {
    if (key === '$.hero' && found.length > 0) break
    const url = catalogMediaUrl(media[key])
    const type = mediaTypes?.[key]
    if (!url || typeof type !== 'string') continue
    const kind = type.startsWith(IMAGE_TYPE_PREFIX)
      ? 'image'
      : type.startsWith(VIDEO_TYPE_PREFIX)
        ? 'video'
        : null
    if (!kind || found.some((item) => item.url === url)) continue
    const [width, height] = mediaSize(sizes?.[key])
    found.push({ url, kind, width, height })
    if (found.length >= MAX_MEDIA) break
  }
  return found
}

function textList(value: unknown): string[] {
  if (!Array.isArray(value)) return []
  const items = value.flatMap((entry) => {
    const item = text(entry)
    return item && item.length <= 80 ? [item] : []
  })
  return [...new Set(items)].slice(0, MAX_LIST_ITEMS)
}

function modelsFor(
  data: JsonRecord,
  website: JsonRecord | null,
  facts: JsonRecord | null
): string[] {
  const named = textList(website?.models)
  if (named.length > 0) return named
  const labels = Array.isArray(data.model_labels) ? data.model_labels : []
  const labelled = textList(labels.map((label) => asRecord(label)?.display_name)).slice(0, 1)
  return labelled.length > 0 ? labelled : textList(facts?.models).slice(0, 1)
}

function licenseFor(data: JsonRecord, facts: JsonRecord | null): CatalogWorkflowLicense | null {
  const openSource = typeof data.open_source === 'boolean' ? data.open_source : facts?.openSource
  if (openSource === true) return 'open-source'
  if (openSource === false) return 'partner'
  return textList(data.tags).includes('API') ? 'partner' : null
}

function countFor(value: unknown): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 ? value : null
}

function bytesFor(value: unknown): number | null {
  const bytes = countFor(value)
  return bytes !== null && bytes > 0 ? bytes : null
}

function rankFor(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) && value !== 0 ? value : null
}

function makesFor(value: unknown): CatalogWorkflowMakes | null {
  const makes = text(value)
  return [...MAKES_BY_MEDIA_TYPE.values()].find((known) => known === makes) ?? null
}

function inputKindsFor(value: unknown): CatalogWorkflow['inputKinds'] | null {
  const record = asRecord(value)
  if (!record) return null
  return Object.fromEntries(
    Object.entries(record).filter(
      ([kind, count]) =>
        INPUT_KINDS.has(kind) && typeof count === 'number' && Number.isInteger(count) && count > 0
    )
  )
}

function collectionFor(value: unknown): CatalogWorkflowCollection | null {
  const collection = asRecord(value)
  const title = text(collection?.title)
  if (!title || title.length > MAX_COLLECTION_TITLE_LENGTH) return null
  return { title, useCase: collection?.useCase === true }
}

function dateFor(value: unknown): string | null {
  const date = text(value)
  return date && /^\d{4}-\d{2}-\d{2}/.test(date) && !Number.isNaN(Date.parse(date))
    ? date.slice(0, 10)
    : null
}

function tutorialUrlFor(value: unknown): string | null {
  const href = text(value)
  if (!href) return null
  try {
    const url = new URL(href)
    return url.protocol === 'https:' && TUTORIAL_HOSTS.has(url.hostname) ? url.toString() : null
  } catch {
    return null
  }
}

function authorFor(data: JsonRecord, website: JsonRecord | null): string | null {
  const author = text(asRecord(data.website_author)?.name) ?? text(website?.author)
  return author && author.length <= 80 ? author : null
}

function editorGraphUrlFor(data: JsonRecord): string | null {
  const media = asRecord(data.website_media)
  const mediaTypes = asRecord(data.website_media_types)
  for (const key of WORKFLOW_FILE_KEYS) {
    const mediaPath = media?.[key]
    if (typeof mediaPath !== 'string' || mediaTypes?.[key] !== 'application/json') continue
    const match = /^\/catalog-media\/([a-z0-9_-]+\/[a-z0-9_-]+)$/i.exec(mediaPath)
    if (match) return new URL(`/api/v1/catalog/media/${match[1]}`, CLOUD_CONFIG.issuer).href
  }
  return null
}

export function toCatalogWorkflow(item: unknown, locale: string): ResolvedWorkflow | null {
  const record = asRecord(item)
  const data = asRecord(record?.data)
  if (!record || !data || record.deleted === true || record.enabled === false) return null
  const id = text(record.uid)
  const hubUrl = hubUrlFor(record.slug)
  const translation = locale.startsWith('en') ? null : translationFor(data, locale)
  const title = text(translation?.title) ?? text(data.title)
  if (!id || !hubUrl || !title) return null
  const website = asRecord(asRecord(data.compatibility)?.website)
  const cloud = asRecord(asRecord(website?.workflow)?.cloud)
  const minimum = text(data.min_comfyui_version)
  const editorGraphUrl = editorGraphUrlFor(data)
  const openRequest = readOpenRequest({ prompt: cloud?.workflow, where: 'cloud', name: title })
  const cloudPrompt = typeof openRequest === 'string' ? null : openRequest.prompt
  const badges = badgesFrom(asRecord(data.configuration)?.badges)
  const facts = asRecord(data.template_index)
  const makes = makesFor(facts?.makes)
  const inputKinds = inputKindsFor(facts?.inputKinds)
  const downloadBytes = bytesFor(facts?.size) ?? bytesFor(data.size)
  const curatorRank = rankFor(facts?.searchRank)
  const collection = collectionFor(facts?.collection)
  return {
    hubUrl,
    editorGraphUrl,
    cloudPrompt,
    card: {
      id,
      title,
      description: text(translation?.description) ?? text(data.description) ?? '',
      thumbnailUrl: thumbnailUrlFor(data),
      minComfyUIVersion: minimum ? semver.valid(minimum) : null,
      hubUrl,
      longDescription: text(translation?.long_description) ?? text(data.long_description),
      author: authorFor(data, website),
      generationType: text(data.generation_type) ?? text(website?.modality),
      useCases: textList(website?.categories),
      models: modelsFor(data, website, facts),
      uses: countFor(facts?.usage) ?? countFor(data.usage),
      license: licenseFor(data, facts),
      publishedAt: dateFor(facts?.date) ?? dateFor(data.date),
      media: mediaFor(data),
      tutorialUrl: tutorialUrlFor(data.documentation_url),
      canOpenLocal: editorGraphUrl !== null,
      canOpenCloud: (cloudPrompt !== null || editorGraphUrl !== null) && runsOnCloud(data),
      ...(badges && { badges }),
      ...(makes && { makes }),
      ...(inputKinds && { inputKinds }),
      ...(downloadBytes !== null && { downloadBytes }),
      ...(curatorRank !== null && { curatorRank }),
      ...(collection && { collection })
    }
  }
}

function picked(record: JsonRecord, fields: readonly string[]): JsonRecord {
  return Object.fromEntries(
    fields.filter((field) => field in record).map((field) => [field, record[field]])
  )
}

function languageOf(locale: string): string {
  return locale.split('-')[0]!
}

function shownLanguages(): Set<string> {
  return new Set(getAvailableLocales().map(({ value }) => languageOf(value)))
}

function savedTranslations(value: unknown, languages: Set<string>): JsonRecord | null {
  const translations = asRecord(value)
  if (!translations) return null
  return Object.fromEntries(
    Object.entries(translations)
      .filter(([locale]) => languages.has(languageOf(locale)))
      .map(([locale, translation]) => {
        const record = asRecord(translation)
        return [locale, record ? picked(record, SAVED_TRANSLATION_FIELDS) : null]
      })
  )
}

function savedFieldsOf(item: unknown, languages: Set<string>): JsonRecord | null {
  const record = asRecord(item)
  const data = asRecord(record?.data)
  if (!record || !data) return null
  const translations = savedTranslations(data.translations, languages)
  const website = asRecord(asRecord(data.compatibility)?.website)
  const badges = badgesFrom(asRecord(data.configuration)?.badges)
  return {
    ...picked(record, SAVED_ITEM_FIELDS),
    data: {
      ...picked(data, SAVED_DATA_FIELDS),
      ...(translations && { translations }),
      ...(website && { compatibility: { website } }),
      ...(badges && { configuration: { badges } })
    }
  }
}

function catalogPage(raw: unknown): { items: unknown[]; nextCursor: string | null } {
  const page = asRecord(raw)
  if (!page || !Array.isArray(page.items)) throw new Error('Catalog response has no items list')
  const nextCursor = page.has_more === true ? text(page.next_cursor) : null
  if (page.has_more === true && nextCursor === null) {
    throw new Error('Catalog response is missing the next cursor')
  }
  return { items: page.items, nextCursor }
}

function workflowsFrom(
  items: unknown[],
  locale: string,
  keep: (item: unknown) => boolean = () => true
): ResolvedWorkflow[] {
  return items.flatMap((item) => {
    if (!keep(item)) return []
    const workflow = toCatalogWorkflow(item, locale)
    return workflow === null ? [] : [workflow]
  })
}

function uniqueWorkflows(workflows: ResolvedWorkflow[]): ResolvedWorkflow[] {
  const seen = new Set<string>()
  return workflows.filter(({ card }) => {
    if (seen.has(card.id)) return false
    seen.add(card.id)
    return true
  })
}

async function withinTimeout<T>(
  request: (signal: AbortSignal) => Promise<T>,
  what: string
): Promise<T> {
  const controller = new AbortController()
  let timer: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => {
          reject(new Error(`${what} request timed out`))
          controller.abort()
        }, FETCH_TIMEOUT_MS)
        timer.unref?.()
      }),
      request(controller.signal)
    ])
  } finally {
    clearTimeout(timer)
  }
}

function retryAfterMs(error: unknown): number {
  if (
    !(error instanceof Error) ||
    !('status' in error) ||
    error.status !== 503 ||
    !('retryAfter' in error) ||
    typeof error.retryAfter !== 'string'
  ) {
    return Number.NaN
  }
  const value = error.retryAfter.trim()
  if (/^\d+$/.test(value)) return Number(value) * 1000
  const date = new Date(value)
  return date.toUTCString() === value ? Math.max(0, date.getTime() - Date.now()) : Number.NaN
}

let catalogPagesForgotten = false

function isCatalogItemsUrl(url: string): boolean {
  return URL.canParse(url) && new URL(url).pathname === CATALOG_ITEMS_PATH
}

function fetchPage(read: (signal: AbortSignal) => Promise<unknown>): Promise<unknown> {
  if (!catalogPagesForgotten) {
    catalogPagesForgotten = true
    forgetCachedResponses(isCatalogItemsUrl)
  }
  return withinTimeout(async (signal) => {
    const startedAt = performance.now()
    try {
      return await read(signal)
    } catch (err) {
      const wait = retryAfterMs(err)
      if (!Number.isFinite(wait) || wait >= FETCH_TIMEOUT_MS - (performance.now() - startedAt)) {
        throw err
      }
      await delay(wait, undefined, { signal })
      return read(signal)
    }
  }, 'Catalog workflows')
}

function catalogLocale(locale: string): string {
  return locale === 'zh' ? 'zh-CN' : locale
}

function rejectedCatalogQuery(response: unknown): boolean {
  const body = asRecord(response)
  return body?.code === 'INVALID_REQUEST' && body.message === 'invalid catalog query'
}

function catalogPageReader(locale: string) {
  let requestedLocale: string | undefined = catalogLocale(locale)
  return (surface: string | null, cursor?: string) =>
    fetchPage(async (signal) => {
      const request = () =>
        fetchJSON(catalogWorkflowsUrl(surface, CATALOG_PAGE_SIZE, cursor, requestedLocale), {
          refresh: true,
          remember: false,
          matchBadRequest: requestedLocale && !cursor ? rejectedCatalogQuery : undefined,
          signal
        })
      try {
        return await request()
      } catch (error) {
        if (asRecord(error)?.matchedBadRequest !== true) throw error
        requestedLocale = undefined
        return request()
      }
    }).then(catalogPage)
}

async function fetchTemplateIndex(): Promise<TemplateIndex> {
  return parseTemplateIndex(
    await withinTimeout((signal) => fetchJSON(templateIndexUrl(), { signal }), 'Template index')
  )
}

async function homeTemplates(
  surface: string | null,
  locale: string,
  templates: TemplateIndex,
  readPage: ReturnType<typeof catalogPageReader>
): Promise<ResolvedWorkflow[]> {
  const found: ResolvedWorkflow[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MAX_HOME_CATALOG_PAGES; pages++) {
    const page = await readPage(surface, cursor)
    const native = page.items.filter((item) => isNativeTemplate(item, templates))
    found.push(
      ...workflowsFrom(
        native.map((item) => withTemplateFacts(item, templates)),
        locale
      )
    )
    if (page.nextCursor === null || uniqueWorkflows(found).length >= HOME_ROW_SIZE) break
    cursor = page.nextCursor
  }
  return uniqueWorkflows(found).slice(0, HOME_WORKFLOW_LIMIT)
}

async function fetchHomeWorkflows(locale: string): Promise<ResolvedWorkflow[]> {
  const templates = await fetchTemplateIndex()
  const readPage = catalogPageReader(locale)
  const forDesktop = await homeTemplates(DESKTOP_SURFACE, locale, templates, readPage)
  return forDesktop.length > 0 ? forDesktop : homeTemplates(null, locale, templates, readPage)
}

async function templateIndexIfReadable(): Promise<TemplateIndex | null> {
  try {
    return await fetchTemplateIndex()
  } catch (err) {
    console.warn('[catalog] could not read the template list:', err)
    return null
  }
}

type PageArrived = (itemsSoFar: unknown[]) => void

async function fetchCatalogItems(
  surface: string | null,
  readPage: ReturnType<typeof catalogPageReader>,
  pageArrived: PageArrived
): Promise<unknown[]> {
  const items: unknown[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = await readPage(surface, cursor)
    items.push(...page.items)
    if (page.items.length > 0) pageArrived([...items])
    cursor = page.nextCursor ?? undefined
    if (cursor) {
      if (seen.size >= MAX_CATALOG_PAGES || seen.has(cursor)) {
        throw new Error('Catalog workflow pagination did not finish')
      }
      seen.add(cursor)
    }
  } while (cursor)
  return items
}

interface SavedCatalog {
  issuer: string
  locale?: string
  loadedAt: number
  items: unknown[]
}

let savedCatalog: Promise<SavedCatalog | null> | null = null

function savedCatalogPath(): string {
  return path.join(cacheDir(), SAVED_CATALOG_FILE)
}

async function readSavedCatalogFile(): Promise<SavedCatalog | null> {
  try {
    const outcome = await readFileSafeAsync(savedCatalogPath())
    if (outcome.kind !== 'data') return null
    const saved = asRecord(JSON.parse(outcome.data))
    if (
      saved?.version !== SAVED_CATALOG_VERSION ||
      typeof saved.issuer !== 'string' ||
      !Array.isArray(saved.items)
    ) {
      return null
    }
    return {
      issuer: saved.issuer,
      locale: typeof saved.locale === 'string' ? saved.locale : undefined,
      loadedAt: typeof saved.loadedAt === 'number' ? saved.loadedAt : 0,
      items: saved.items
    }
  } catch {
    return null
  }
}

let catalogWrites: Promise<void> = Promise.resolve()
let catalogRequestId = 0
let lastSavedRequestId = 0

async function writeSavedCatalog(contents: string): Promise<void> {
  try {
    await writeFileSafeAsync(savedCatalogPath(), contents)
  } catch (err) {
    console.warn('[catalog] could not save the workflow list:', err)
  }
}

function saveCatalog(
  fetched: unknown[],
  locale: string,
  requestId: number,
  loadedAt = 0
): Promise<void> {
  if (requestId < lastSavedRequestId) return catalogWrites
  const languages = shownLanguages()
  const items = fetched.flatMap((item) => savedFieldsOf(item, languages) ?? [])
  const saved = { issuer: CLOUD_CONFIG.issuer, locale: catalogLocale(locale), loadedAt, items }
  lastSavedRequestId = requestId
  savedCatalog = Promise.resolve(saved)
  const contents = JSON.stringify({ version: SAVED_CATALOG_VERSION, ...saved })
  catalogWrites = catalogWrites.then(() => writeSavedCatalog(contents))
  return catalogWrites
}

async function savedCatalogFor(
  locale: string,
  options?: { freshOnly: boolean }
): Promise<CacheEntry | null> {
  savedCatalog ??= readSavedCatalogFile()
  const saved = await savedCatalog
  if (saved?.issuer !== CLOUD_CONFIG.issuer) return null
  if (options?.freshOnly) {
    if (!cacheIsFresh(saved.loadedAt)) return null
    if (saved.locale && saved.locale !== catalogLocale(locale) && locale !== 'en') return null
  }
  const workflows = uniqueWorkflows(workflowsFrom(saved.items, locale))
  return workflows.length > 0 ? { locale, loadedAt: saved.loadedAt, workflows } : null
}

async function fetchDesktopCatalogItems(
  locale: string,
  pageArrived: PageArrived
): Promise<unknown[]> {
  const readPage = catalogPageReader(locale)
  const forDesktop = await fetchCatalogItems(DESKTOP_SURFACE, readPage, pageArrived)
  return forDesktop.length > 0 ? forDesktop : fetchCatalogItems(null, readPage, pageArrived)
}

function listedItems(fetched: unknown[], templates: TemplateIndex | null): unknown[] {
  return fetched.filter(needsNoCustomNodes).map((item) => withTemplateFacts(item, templates))
}

type ArrivingListener = (locale: string, cards: CatalogWorkflow[]) => void

const arrivingListeners = new Set<ArrivingListener>()

export function onCatalogWorkflowsArriving(listener: ArrivingListener): () => void {
  arrivingListeners.add(listener)
  return () => arrivingListeners.delete(listener)
}

function announceArrivingPages(
  locale: string,
  readingTemplates: Promise<TemplateIndex | null>
): PageArrived {
  let nothingSaved: Promise<boolean> | null = null
  let announced = Promise.resolve()
  return (itemsSoFar) => {
    announced = announced
      .then(async () => {
        if (arrivingListeners.size === 0) return
        nothingSaved ??= savedCatalogFor(locale).then((saved) => saved === null)
        if (!(await nothingSaved)) return
        const items = listedItems(itemsSoFar, await readingTemplates)
        const workflows = uniqueWorkflows(workflowsFrom(items, locale))
        if (workflows.length === 0) return
        rememberListed(workflows)
        const cards = cardsOf(workflows)
        for (const listener of arrivingListeners) listener(locale, cards)
      })
      .catch((err: unknown) => {
        console.warn('[catalog] could not show the workflows loaded so far:', err)
      })
  }
}

async function fetchCatalogWorkflows(locale: string): Promise<ResolvedWorkflow[]> {
  const requestId = ++catalogRequestId
  const readingTemplates = templateIndexIfReadable()
  const fetched = await fetchDesktopCatalogItems(
    locale,
    announceArrivingPages(locale, readingTemplates)
  )
  const templates = await readingTemplates
  const items = listedItems(fetched, templates)
  const workflows = uniqueWorkflows(workflowsFrom(items, locale))
  if (workflows.length === 0) return workflows
  if (templates !== null) {
    void saveCatalog(items, locale, requestId, Date.now())
    return workflows
  }
  const savedBefore = lastSavedRequestId
  const saved = await savedCatalogFor(locale)
  if (saved === null && savedBefore === lastSavedRequestId)
    void saveCatalog(items, locale, requestId)
  return workflows
}

interface CacheEntry {
  locale: string
  loadedAt: number
  workflows: ResolvedWorkflow[]
}

const listedById = new Map<string, ResolvedWorkflow>()

function rememberListed(workflows: ResolvedWorkflow[]): void {
  for (const workflow of workflows) listedById.set(workflow.card.id, workflow)
}

function cardsOf(workflows: ResolvedWorkflow[]): CatalogWorkflow[] {
  return workflows.map(({ card }) => card)
}

function cacheIsFresh(loadedAt: number): boolean {
  const age = Date.now() - loadedAt
  return loadedAt > 0 && age >= 0 && age < CACHE_TTL_MS
}

function workflowCache(
  fetchWorkflows: (locale: string) => Promise<ResolvedWorkflow[]>,
  savedWorkflows?: typeof savedCatalogFor
) {
  let cache: CacheEntry | null = null
  let inFlight: { locale: string; request: Promise<ResolvedWorkflow[]> } | null = null

  async function load(locale: string): Promise<CacheEntry> {
    const saved = await savedWorkflows?.(locale, { freshOnly: true })
    if (saved) return saved
    const workflows = await fetchWorkflows(locale)
    return { locale, loadedAt: Date.now(), workflows }
  }

  return {
    async savedCards(locale: string): Promise<CatalogWorkflow[] | null> {
      if (cache?.locale === locale) return cardsOf(cache.workflows)
      const saved = await savedWorkflows?.(locale)
      if (cache?.locale === locale) return cardsOf(cache.workflows)
      if (!saved) return null
      rememberListed(saved.workflows)
      return cardsOf(saved.workflows)
    },
    async cards(locale: string): Promise<CatalogWorkflow[]> {
      if (cache?.locale === locale && cache.workflows.length > 0 && cacheIsFresh(cache.loadedAt)) {
        return cache.workflows.map(({ card }) => card)
      }
      if (inFlight?.locale === locale) {
        return (await inFlight.request).map(({ card }) => card)
      }
      const request = load(locale)
        .then((entry) => {
          rememberListed(entry.workflows)
          if (inFlight?.request === request) cache = entry
          return entry.workflows
        })
        .catch(async (err: unknown) => {
          if (cache?.locale === locale && cache.workflows.length > 0) return cache.workflows
          const saved = await savedWorkflows?.(locale)
          if (!saved) throw err
          rememberListed(saved.workflows)
          return saved.workflows
        })
        .finally(() => {
          if (inFlight?.request === request) inFlight = null
        })
      inFlight = { locale, request }
      return (await request).map(({ card }) => card)
    },
    reset(): void {
      cache = null
      inFlight = null
    }
  }
}

const home = workflowCache(fetchHomeWorkflows)
const catalog = workflowCache(fetchCatalogWorkflows, savedCatalogFor)

let catalogWarmed = false

export function warmCatalogWorkflows(locale: string): void {
  if (catalogWarmed) return
  catalogWarmed = true
  catalog.cards(locale).catch((err: unknown) => {
    console.warn('[catalog] could not load the workflow list ahead of time:', err)
  })
}

export function listHomeWorkflows(locale: string): Promise<CatalogWorkflow[]> {
  return home.cards(locale)
}

export function listCatalogWorkflows(locale: string): Promise<CatalogWorkflow[]> {
  return catalog.cards(locale)
}

export function savedCatalogWorkflows(locale: string): Promise<CatalogWorkflow[] | null> {
  return catalog.savedCards(locale)
}

export function listedWorkflow(id: string): ResolvedWorkflow | undefined {
  return listedById.get(id)
}

export function hubUrlForListedWorkflow(id: string): string | null {
  return listedWorkflow(id)?.hubUrl ?? null
}

export function _resetCatalogWorkflowsForTest(): void {
  home.reset()
  catalog.reset()
  listedById.clear()
  savedCatalog = null
  catalogWrites = Promise.resolve()
  catalogPagesForgotten = false
  catalogWarmed = false
  arrivingListeners.clear()
}
