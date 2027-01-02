import { app, net } from 'electron'
import path from 'path'
import { setTimeout as delay } from 'node:timers/promises'
import semver from 'semver'
import { readOpenRequest } from '../apps/openRequest'
import { fetchJSON, forgetCachedResponses } from '../lib/fetch'
import * as telemetry from '../lib/telemetry'
import { getAvailableLocales } from '../lib/i18n'
import { cacheDir } from '../lib/paths'
import { readFileSafeAsync, writeFileSafeAsync } from '../lib/safe-file'
import type {
  CatalogSearchVisibility,
  CatalogTemplateKind,
  CatalogWorkflow,
  CatalogWorkflowCollection,
  CatalogWorkflowHardware,
  CatalogWorkflowInputKind,
  CatalogWorkflowLicense,
  CatalogWorkflowMakes,
  CatalogWorkflowMedia
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { badgesFrom } from '@comfyorg/desktop-host-contract/src/shared/catalogBadges'
import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { parseCatalogHardware } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { runsOnCloud } from '@comfyorg/desktop-host-contract/src/shared/catalogCloud'
import {
  HUB_ORIGIN,
  currentCatalogMediaOrigin,
  currentCatalogUrl,
  isDevCatalogMediaOverrideActive,
  isDevCatalogUrlOverrideActive
} from './catalogConfig'
import { evictEditorGraph } from './editorGraph'

export { HUB_ORIGIN }
export const HOME_ROW_SIZE = 12
export const HOME_WORKFLOW_LIMIT = 48
export const SAVED_CATALOG_VERSION = 4
export const MIN_MIGRATED_LOCAL_TEMPLATES = 500

const HUB_WORKFLOW_PATH_PREFIX = '/hub/workflows/'
const CATALOG_PAGE_SIZE = 100
const MAX_CATALOG_PAGES = 100
const MAX_HOME_CATALOG_PAGES = 3
const TEMPLATE_INDEX_PATH = '/templates/index.json'
const CATALOG_TEMPLATES_FULL_PATH = '/api/v1/catalog/templates?surface=local_templates&view=full'
const CATALOG_CLOUD_TEMPLATES_FULL_PATH =
  '/api/v1/catalog/templates?surface=cloud_templates&view=full'
const WORKFLOW_FILE_KEYS = ['$.workflow_files[0].file', '$.workflow_versions[0].download'] as const
const CATALOG_MEDIA_PATH_PREFIX = '/catalog-media/'
const CATALOG_MEDIA_API_PATH_PREFIX = '/api/v1/catalog/media/'
const CATALOG_ITEMS_PATH = '/api/v1/catalog/items'
const DESKTOP_SURFACE = 'desktop_starters'
const HOME_PLACEMENT = 'desktop.home.workflows'
const FETCH_TIMEOUT_MS = 8000
const OVERLAY_TTL_MS = 60 * 1000
const CACHE_TTL_MS = 10 * 60 * 1000
const SAVED_CATALOG_FILE = 'catalog-workflows.json'
const SAVED_LOCAL_OVERLAY_FILE = 'catalog-local-overlay.json'
const SAVED_CLOUD_OVERLAY_FILE = 'catalog-cloud-overlay.json'
const SAVED_OVERLAY_VERSION = 1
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
  'template_index',
  'template_name',
  'template_kind',
  'is_app',
  'search_visibility',
  'task_category',
  'aliases',
  'sample_searches',
  'requires_hf_auth',
  'reliability_demoted',
  'hardware',
  'include_on_distributions'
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

export interface ResolvedWorkflow {
  card: CatalogWorkflow
  hubUrl: string
  editorGraphUrl: string | null
  cloudPrompt: Record<string, unknown> | null
  templateName: string | null
  templateKind: CatalogTemplateKind | null
  searchVisibility: CatalogSearchVisibility | null
  taskCategory: string | null
  aliases: string[]
  sampleSearches: string[]
  requiresHfAuth: boolean | null
  hardware: CatalogWorkflowHardware | null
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
  cursor?: string
): string {
  const url = new URL(CATALOG_ITEMS_PATH, currentCatalogUrl())
  url.searchParams.set('type', 'workflow')
  if (surface) url.searchParams.set('surface', surface)
  url.searchParams.set('limit', String(limit))
  if (cursor) url.searchParams.set('cursor', cursor)
  return url.toString()
}

function homePlacementUrl(): string {
  const url = new URL(catalogWorkflowsUrl(null))
  url.searchParams.set('placement', HOME_PLACEMENT)
  return url.toString()
}

function templateIndexUrl(): string {
  return new URL(TEMPLATE_INDEX_PATH, currentCatalogUrl()).toString()
}

export function localTemplatesOverlayUrl(): string {
  return new URL(CATALOG_TEMPLATES_FULL_PATH, currentCatalogUrl()).toString()
}

export function cloudTemplatesOverlayUrl(): string {
  return new URL(CATALOG_CLOUD_TEMPLATES_FULL_PATH, currentCatalogUrl()).toString()
}

const DESKTOP_CUSTOM_NODE_PACKAGES: ReadonlySet<string> = new Set([
  'comfy-org/desktop-nodes',
  'desktop-nodes',
  'comfyui-desktop-nodes',
  'comfy_desktop_nodes'
])

function isDesktopAllowedNodeEntry(entry: unknown): boolean {
  if (typeof entry === 'string') {
    const normalized = entry.trim().toLowerCase()
    return DESKTOP_CUSTOM_NODE_PACKAGES.has(normalized) || /^desktop[a-z0-9_]+$/i.test(entry.trim())
  }
  const record = asRecord(entry)
  const pkg = text(record?.package ?? record?.id ?? record?.name)?.toLowerCase()
  return pkg ? DESKTOP_CUSTOM_NODE_PACKAGES.has(pkg) : false
}

function listsCustomNodes(value: unknown): boolean {
  if (value === undefined || value === null || value === false) return false
  if (!Array.isArray(value)) return true
  return value.some((entry) => !isDesktopAllowedNodeEntry(entry))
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
  const categories = Array.isArray(raw) ? raw : asRecord(raw)?.categories
  if (!Array.isArray(categories)) throw new Error('Template index is not a list of categories')
  const index: TemplateIndex = {
    nativeByName: new Map(),
    nativeByTitle: new Map(),
    factsByName: new Map(),
    factsByTitle: new Map()
  }
  for (const entry of categories) {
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
  if (!data || listsCustomNodes(data.requires_custom_nodes)) return false
  return nativeInIndex(data, index) === true
}

function needsNoCustomNodes(item: unknown): boolean {
  const data = asRecord(asRecord(item)?.data)
  return data !== null && !listsCustomNodes(data.requires_custom_nodes)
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
    const url = catalogMediaUrl(mediaPath)
    if (url) return url
  }
  return null
}

function catalogMediaUrl(mediaPath: unknown): string | null {
  if (typeof mediaPath !== 'string' || !mediaPath.startsWith(CATALOG_MEDIA_PATH_PREFIX)) return null
  const mediaOrigin = currentCatalogMediaOrigin()
  const devOverride = isDevCatalogMediaOverrideActive()
  const expectedPrefix = devOverride ? CATALOG_MEDIA_API_PATH_PREFIX : CATALOG_MEDIA_PATH_PREFIX
  const resolvedPath = devOverride
    ? `${CATALOG_MEDIA_API_PATH_PREFIX}${mediaPath.slice(CATALOG_MEDIA_PATH_PREFIX.length)}`
    : mediaPath
  let url: URL
  try {
    url = new URL(resolvedPath, mediaOrigin)
  } catch {
    return null
  }
  if (
    url.origin !== mediaOrigin ||
    !url.pathname.startsWith(expectedPrefix) ||
    url.pathname.length <= expectedPrefix.length
  ) {
    return null
  }
  return url.toString()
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
    if (match) return new URL(`/api/v1/catalog/media/${match[1]}`, currentCatalogUrl()).href
  }
  return null
}

const TEMPLATE_KINDS: ReadonlySet<string> = new Set<CatalogTemplateKind>([
  'workflow',
  'app',
  'tutorial',
  'node_demo'
])

const SEARCH_VISIBILITIES: ReadonlySet<string> = new Set<CatalogSearchVisibility>([
  'generic',
  'name_only',
  'hidden'
])

function templateKindFor(value: unknown): CatalogTemplateKind | null {
  const kind = text(value)
  return kind && TEMPLATE_KINDS.has(kind) ? (kind as CatalogTemplateKind) : null
}

function searchVisibilityFor(value: unknown): CatalogSearchVisibility | null {
  const vis = text(value)
  return vis && SEARCH_VISIBILITIES.has(vis) ? (vis as CatalogSearchVisibility) : null
}

function boundedStrings(value: unknown, maxItems: number, maxLength: number): string[] {
  if (!Array.isArray(value)) return []
  const items = value.flatMap((entry) => {
    const item = text(entry)
    return item && item.length <= maxLength ? [item] : []
  })
  return [...new Set(items)].slice(0, maxItems)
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
  const templateName = text(data.template_name)
  const templateKind = templateKindFor(data.template_kind)
  const isApp = typeof data.is_app === 'boolean' ? data.is_app : undefined
  const searchVisibility = searchVisibilityFor(data.search_visibility)
  const taskCategory = text(data.task_category)
  const aliases = boundedStrings(data.aliases, 20, 80)
  const sampleSearches = boundedStrings(data.sample_searches, 5, 120)
  const requiresHfAuth = typeof data.requires_hf_auth === 'boolean' ? data.requires_hf_auth : null
  const reliabilityDemoted =
    typeof data.reliability_demoted === 'boolean' ? data.reliability_demoted : undefined
  const hardware = parseCatalogHardware(data.hardware)
  if (searchVisibility === 'hidden') return null
  return {
    hubUrl,
    editorGraphUrl,
    cloudPrompt,
    templateName,
    templateKind,
    searchVisibility,
    taskCategory,
    aliases,
    sampleSearches,
    requiresHfAuth,
    hardware,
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
      ...(collection && { collection }),
      ...(templateName !== null && { templateName }),
      ...(templateKind !== null && { templateKind }),
      ...(isApp !== undefined && { isApp }),
      ...(searchVisibility !== null && { searchVisibility }),
      ...(taskCategory !== null && { taskCategory }),
      ...(aliases.length > 0 && { aliases }),
      ...(sampleSearches.length > 0 && { sampleSearches }),
      ...(requiresHfAuth !== null && { requiresHfAuth }),
      ...(reliabilityDemoted !== undefined && { reliabilityDemoted }),
      ...(hardware !== null && { hardware })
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

function fetchPage(url: string): Promise<unknown> {
  if (!catalogPagesForgotten) {
    catalogPagesForgotten = true
    forgetCachedResponses(isCatalogItemsUrl)
  }
  return withinTimeout(async (signal) => {
    const startedAt = performance.now()
    const options = { refresh: true, remember: false, signal }
    try {
      return await fetchJSON(url, options)
    } catch (err) {
      const wait = retryAfterMs(err)
      if (!Number.isFinite(wait) || wait >= FETCH_TIMEOUT_MS - (performance.now() - startedAt)) {
        throw err
      }
      await delay(wait, undefined, { signal })
      return fetchJSON(url, options)
    }
  }, 'Catalog workflows')
}

async function fetchTemplateIndex(): Promise<TemplateIndex> {
  try {
    return parseTemplateIndex(
      await withinTimeout((signal) => fetchJSON(templateIndexUrl(), { signal }), 'Template index')
    )
  } catch (err) {
    if (!isDevCatalogUrlOverrideActive()) throw err
    return parseTemplateIndex(
      await withinTimeout(
        (signal) => fetchJSON(localTemplatesOverlayUrl(), { signal }),
        'Template index'
      )
    )
  }
}

function nativeWorkflowsFrom(
  items: unknown[],
  locale: string,
  templates: TemplateIndex
): ResolvedWorkflow[] {
  const native = items.filter((item) => isNativeTemplate(item, templates))
  return workflowsFrom(
    native.map((item) => withTemplateFacts(item, templates)),
    locale
  )
}

async function homeTemplates(
  surface: string | null,
  locale: string,
  templates: TemplateIndex
): Promise<ResolvedWorkflow[]> {
  const found: ResolvedWorkflow[] = []
  let cursor: string | undefined
  for (let pages = 0; pages < MAX_HOME_CATALOG_PAGES; pages++) {
    const url = catalogWorkflowsUrl(surface, CATALOG_PAGE_SIZE, cursor)
    const page = catalogPage(await fetchPage(url))
    found.push(...nativeWorkflowsFrom(page.items, locale, templates))
    if (page.nextCursor === null || uniqueWorkflows(found).length >= HOME_ROW_SIZE) break
    cursor = page.nextCursor
  }
  return uniqueWorkflows(found).slice(0, HOME_WORKFLOW_LIMIT)
}

type HomePlacementFallback = 'empty' | 'none_native' | 'error'

function reportHomePlacementFallback(reason: HomePlacementFallback, err?: unknown): void {
  const status = asRecord(err)?.status
  telemetry.emit(EVENTS.CATALOG.HOME_PLACEMENT_FALLBACK_USED, {
    reason,
    ...(typeof status === 'number' && { status })
  })
}

async function placedHomeWorkflows(
  locale: string,
  templates: TemplateIndex
): Promise<ResolvedWorkflow[] | null> {
  try {
    const { items } = catalogPage(await fetchPage(homePlacementUrl()))
    const placed = uniqueWorkflows(nativeWorkflowsFrom(items, locale, templates))
    if (placed.length > 0) return placed
    reportHomePlacementFallback(items.length === 0 ? 'empty' : 'none_native')
  } catch (err) {
    console.warn('[catalog] could not read the Home placement list:', err)
    reportHomePlacementFallback('error', err)
  }
  return null
}

async function fetchHomeWorkflows(locale: string): Promise<ResolvedWorkflow[]> {
  const templates = await fetchTemplateIndex()
  const placed = await placedHomeWorkflows(locale, templates)
  if (placed !== null) return placed
  const forDesktop = await homeTemplates(DESKTOP_SURFACE, locale, templates)
  return forDesktop.length > 0 ? forDesktop : homeTemplates(null, locale, templates)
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
  pageArrived: PageArrived
): Promise<unknown[]> {
  const items: unknown[] = []
  const seen = new Set<string>()
  let cursor: string | undefined
  do {
    const page = catalogPage(
      await fetchPage(catalogWorkflowsUrl(surface, CATALOG_PAGE_SIZE, cursor))
    )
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
  loadedAt: number
  items: unknown[]
}

let savedCatalog: Promise<SavedCatalog | null> | null = null

function savedCatalogPath(): string {
  return path.join(cacheDir(), SAVED_CATALOG_FILE)
}

const READABLE_SAVED_CATALOG_VERSIONS: ReadonlySet<unknown> = new Set([3, SAVED_CATALOG_VERSION])

async function readSavedCatalogFile(): Promise<SavedCatalog | null> {
  try {
    const outcome = await readFileSafeAsync(savedCatalogPath())
    if (outcome.kind !== 'data') return null
    const saved = asRecord(JSON.parse(outcome.data))
    if (
      !READABLE_SAVED_CATALOG_VERSIONS.has(saved?.version) ||
      typeof saved?.issuer !== 'string' ||
      !Array.isArray(saved.items)
    ) {
      return null
    }
    return {
      issuer: saved.issuer,
      loadedAt: typeof saved.loadedAt === 'number' ? saved.loadedAt : 0,
      items: saved.items
    }
  } catch {
    return null
  }
}

let catalogWrites: Promise<void> = Promise.resolve()
let catalogSaves = 0

async function writeSavedCatalog(contents: string): Promise<void> {
  try {
    await writeFileSafeAsync(savedCatalogPath(), contents)
  } catch (err) {
    console.warn('[catalog] could not save the workflow list:', err)
  }
}

function saveCatalog(fetched: unknown[], loadedAt = 0): Promise<void> {
  const languages = shownLanguages()
  const items = fetched.flatMap((item) => savedFieldsOf(item, languages) ?? [])
  const saved = { issuer: currentCatalogUrl(), loadedAt, items }
  catalogSaves++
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
  if (saved?.issuer !== currentCatalogUrl()) return null
  if (options?.freshOnly && !cacheIsFresh(saved.loadedAt)) return null
  const workflows = uniqueWorkflows(workflowsFrom(saved.items, locale))
  return workflows.length > 0 ? { locale, loadedAt: saved.loadedAt, workflows } : null
}

async function fetchDesktopCatalogItems(pageArrived: PageArrived): Promise<unknown[]> {
  const forDesktop = await fetchCatalogItems(DESKTOP_SURFACE, pageArrived)
  return forDesktop.length > 0 ? forDesktop : fetchCatalogItems(null, pageArrived)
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
  const readingTemplates = templateIndexIfReadable()
  const fetched = await fetchDesktopCatalogItems(announceArrivingPages(locale, readingTemplates))
  const templates = await readingTemplates
  const items = listedItems(fetched, templates)
  const workflows = uniqueWorkflows(workflowsFrom(items, locale))
  if (workflows.length === 0) return workflows
  if (templates !== null) {
    void saveCatalog(items, Date.now())
    return workflows
  }
  const savesBefore = catalogSaves
  const saved = await savedCatalogFor(locale)
  if (saved === null && catalogSaves === savesBefore) void saveCatalog(items)
  return workflows
}

interface CacheEntry {
  locale: string
  loadedAt: number
  workflows: ResolvedWorkflow[]
}

type ListedSource = 'home' | 'catalog' | 'local_overlay' | 'cloud_overlay'

const listedById = new Map<string, ResolvedWorkflow>()
const listedSources = new Map<string, Set<ListedSource>>()
let localOverlayRequestSeq = 0
let cloudOverlayRequestSeq = 0

function markListedSource(id: string, source: ListedSource): void {
  let sources = listedSources.get(id)
  if (!sources) {
    sources = new Set<ListedSource>()
    listedSources.set(id, sources)
  }
  sources.add(source)
}

function deleteListed(id: string): void {
  const removed = listedById.get(id)
  listedById.delete(id)
  listedSources.delete(id)
  if (removed?.editorGraphUrl) {
    void evictEditorGraph(removed.editorGraphUrl)
  }
}

function reconcileListedSource(source: ListedSource, activeIds: ReadonlySet<string>): void {
  for (const [id, sources] of listedSources.entries()) {
    if (!sources.has(source) || activeIds.has(id)) continue
    sources.delete(source)
    if (sources.size === 0) {
      deleteListed(id)
    }
  }
}

function rememberListed(workflows: ResolvedWorkflow[], source: ListedSource = 'catalog'): void {
  for (const workflow of workflows) {
    listedById.set(workflow.card.id, workflow)
    markListedSource(workflow.card.id, source)
  }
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
  savedWorkflows?: typeof savedCatalogFor,
  options?: { fallbackOnly?: boolean; source?: ListedSource }
) {
  const source: ListedSource = options?.source ?? 'catalog'
  let cache: CacheEntry | null = null
  let inFlight: { locale: string; request: Promise<ResolvedWorkflow[]> } | null = null
  let requestSeq = 0

  async function load(locale: string): Promise<{ entry: CacheEntry; authoritative: boolean }> {
    const saved = options?.fallbackOnly ? null : await savedWorkflows?.(locale, { freshOnly: true })
    if (saved) return { entry: saved, authoritative: false }
    if (Boolean(app) && typeof net?.isOnline === 'function' && !net.isOnline()) {
      const offlineSaved = await savedWorkflows?.(locale)
      if (offlineSaved) return { entry: offlineSaved, authoritative: false }
      throw new Error('offline')
    }
    const workflows = await fetchWorkflows(locale)
    return { entry: { locale, loadedAt: Date.now(), workflows }, authoritative: true }
  }

  return {
    async savedCards(locale: string): Promise<CatalogWorkflow[] | null> {
      if (cache?.locale === locale) return cardsOf(cache.workflows)
      const saved = await savedWorkflows?.(locale)
      if (cache?.locale === locale) return cardsOf(cache.workflows)
      if (!saved) return null
      rememberListed(saved.workflows, source)
      return cardsOf(saved.workflows)
    },
    async cards(locale: string): Promise<CatalogWorkflow[]> {
      if (cache?.locale === locale && cache.workflows.length > 0 && cacheIsFresh(cache.loadedAt)) {
        return cache.workflows.map(({ card }) => card)
      }
      if (inFlight?.locale === locale) {
        return (await inFlight.request).map(({ card }) => card)
      }
      const seq = ++requestSeq
      const request = load(locale)
        .then(({ entry, authoritative }) => {
          rememberListed(entry.workflows, source)
          if (seq === requestSeq) {
            if (authoritative) {
              reconcileListedSource(
                source,
                new Set(entry.workflows.map((workflow) => workflow.card.id))
              )
            }
            cache = entry
          }
          return entry.workflows
        })
        .catch(async (err: unknown) => {
          if (cache?.locale === locale && cache.workflows.length > 0) return cache.workflows
          const saved = await savedWorkflows?.(locale)
          if (!saved) throw err
          rememberListed(saved.workflows, source)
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
      requestSeq++
    }
  }
}

async function savedHomeFor(locale: string): Promise<CacheEntry | null> {
  const saved = await savedCatalogFor(locale)
  if (!saved) return null
  return {
    ...saved,
    workflows: saved.workflows.slice(0, HOME_WORKFLOW_LIMIT)
  }
}

const home = workflowCache(fetchHomeWorkflows, savedHomeFor, { fallbackOnly: true, source: 'home' })
const catalog = workflowCache(fetchCatalogWorkflows, savedCatalogFor, { source: 'catalog' })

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
  const issuer = currentCatalogUrl()
  const overlay = cachedOverlay?.issuer === issuer ? cachedOverlay : null
  const cloudOverlay = cachedCloudOverlay?.issuer === issuer ? cachedCloudOverlay : null
  const hidden = collectHiddenIdentities(overlay, cloudOverlay)
  if (isHiddenIdentity(hidden, id, undefined)) return undefined
  const overlayById = overlay ? (overlay.byUid.get(id) ?? overlay.byName.get(id)) : undefined
  const cloudById = cloudOverlay
    ? (cloudOverlay.byUid.get(id) ?? cloudOverlay.byName.get(id))
    : undefined
  if (
    isHiddenIdentity(hidden, overlayById?.uid, overlayById?.templateName) ||
    isHiddenIdentity(hidden, cloudById?.uid, cloudById?.templateName)
  ) {
    return undefined
  }
  const eligibleLocal = Boolean(overlayById && isEligibleOverlayWorkflow(overlayById))
  const eligibleCloud = Boolean(cloudById && isEligibleCloudOverlayWorkflow(cloudById))
  const direct = listedById.get(id)
  if (direct) {
    if (isHiddenIdentity(hidden, direct.card.id, direct.templateName ?? direct.card.templateName)) {
      return undefined
    }
    const matchingCloud = matchOverlayEntry(
      cloudOverlay,
      direct.card.id,
      direct.templateName ?? direct.card.templateName
    )
    if (
      matchingCloud &&
      !isHiddenIdentity(hidden, matchingCloud.uid, matchingCloud.templateName) &&
      isEligibleCloudOverlayWorkflow(matchingCloud)
    ) {
      const nextGraphUrl = direct.editorGraphUrl ?? overlayEditorGraphUrl(matchingCloud.workflowUrl)
      if (!direct.card.canOpenCloud && (nextGraphUrl !== null || direct.cloudPrompt !== null)) {
        const upgraded: ResolvedWorkflow = {
          ...direct,
          editorGraphUrl: nextGraphUrl,
          card: {
            ...direct.card,
            canOpenCloud: true
          }
        }
        listedById.set(direct.card.id, upgraded)
        return upgraded
      }
    }
    return direct
  }
  if (eligibleLocal && overlayById) {
    const resolved = overlayItemToResolvedWorkflow(overlayById, {
      inLocal: true,
      inCloud: eligibleCloud
    })
    listedById.set(resolved.card.id, resolved)
    return resolved
  }
  if (eligibleCloud && cloudById) {
    const resolved = overlayItemToResolvedWorkflow(cloudById, {
      inLocal: false,
      inCloud: true
    })
    listedById.set(resolved.card.id, resolved)
    return resolved
  }
  return undefined
}

export function hubUrlForListedWorkflow(id: string): string | null {
  return listedWorkflow(id)?.hubUrl ?? null
}

export interface LocalTemplateOverlayItem {
  uid: string | null
  slug: string | null
  templateName: string
  title: string | null
  description: string | null
  thumbnailUrl: string | null
  mediaType: string | null
  makes: CatalogWorkflowMakes | null
  inputKinds: CatalogWorkflow['inputKinds'] | null
  tags: string[]
  models: string[]
  publishedAt: string | null
  curatorRank: number | null
  downloadBytes: number | null
  uses: number | null
  openSource: boolean | null
  tutorialUrl: string | null
  minComfyUIVersion: string | null
  collection: CatalogWorkflowCollection | null
  requiresCustomNodes: boolean
  templateKind: CatalogTemplateKind | null
  isApp: boolean | null
  searchVisibility: CatalogSearchVisibility | null
  taskCategory: string | null
  aliases: string[]
  sampleSearches: string[]
  requiresHfAuth: boolean | null
  reliabilityDemoted: boolean | null
  hardware: CatalogWorkflowHardware | null
  workflowUrl: string | null
  workflowSha256: string | null
  includeOnDistributions: string[] | null
}

export interface LocalTemplatesOverlay {
  issuer: string
  snapshotId: string | null
  etag: string | null
  loadedAt: number
  migrated: boolean
  totalCount: number
  byUid: ReadonlyMap<string, LocalTemplateOverlayItem>
  byName: ReadonlyMap<string, LocalTemplateOverlayItem>
}

export type OverlayFetchFn = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<{
  status: number
  etag: string | null
  snapshotId: string | null
  body: string
}>

let cachedOverlay: LocalTemplatesOverlay | null = null
let inFlightOverlay: { issuer: string; request: Promise<LocalTemplatesOverlay | null> } | null =
  null
let cachedCloudOverlay: LocalTemplatesOverlay | null = null
let inFlightCloudOverlay: {
  issuer: string
  request: Promise<LocalTemplatesOverlay | null>
} | null = null

function defaultOverlayFetch(
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
): Promise<{ status: number; etag: string | null; snapshotId: string | null; body: string }> {
  const fetcher = Boolean(app) && typeof net?.fetch === 'function' ? net.fetch : globalThis.fetch
  return fetcher(url, { headers: init.headers, signal: init.signal }).then(async (response) => ({
    status: response.status,
    etag: response.headers.get('etag'),
    snapshotId: response.headers.get('x-catalog-snapshot'),
    body: response.status === 304 ? '' : await response.text()
  }))
}

function overlayMediaUrl(mediaPath: unknown): string | null {
  if (typeof mediaPath !== 'string') return null
  if (mediaPath.startsWith(CATALOG_MEDIA_PATH_PREFIX)) {
    return catalogMediaUrl(mediaPath)
  }
  if (mediaPath.startsWith(CATALOG_MEDIA_API_PATH_PREFIX)) {
    return catalogMediaUrl(
      `${CATALOG_MEDIA_PATH_PREFIX}${mediaPath.slice(CATALOG_MEDIA_API_PATH_PREFIX.length)}`
    )
  }
  return null
}

function overlayInputKinds(template: JsonRecord): CatalogWorkflow['inputKinds'] | null {
  const fromIo = inputKindsFor(inputKindsOf(template))
  if (fromIo && Object.keys(fromIo).length > 0) return fromIo
  if (!Array.isArray(template.inputModalities)) return null
  const counts: Record<string, number> = {}
  for (const mod of template.inputModalities) {
    const kind = text(mod)?.toLowerCase()
    if (kind && INPUT_KINDS.has(kind)) {
      counts[kind] = (counts[kind] ?? 0) + 1
    }
  }
  return Object.keys(counts).length > 0 ? counts : null
}

export function parseLocalTemplatesOverlay(
  raw: unknown,
  meta: { issuer: string; snapshotId?: string | null; etag?: string | null; loadedAt?: number }
): LocalTemplatesOverlay | null {
  const categories = Array.isArray(raw) ? raw : asRecord(raw)?.categories
  if (!Array.isArray(categories)) return null
  const byUid = new Map<string, LocalTemplateOverlayItem>()
  const byName = new Map<string, LocalTemplateOverlayItem>()
  for (const entry of categories) {
    const category = asRecord(entry)
    const templates = category?.templates
    if (!Array.isArray(templates)) continue
    const categoryCollection = collectionFor(collectionOf(category))
    for (const listed of templates) {
      const template = asRecord(listed)
      const templateName = text(template?.name)
      if (!template || !templateName) continue
      const uid = text(template.uid)
      const distributions = Array.isArray(template.includeOnDistributions)
        ? boundedStrings(template.includeOnDistributions, 8, 32)
        : Array.isArray(template.include_on_distributions)
          ? boundedStrings(template.include_on_distributions, 8, 32)
          : null
      const thumbs = Array.isArray(template.thumbnailUrls) ? template.thumbnailUrls : []
      const mediaType = text(template.outputType ?? template.mediaType)
      const makes =
        makesOf(template, category?.type ?? mediaType) ??
        (mediaType ? (MAKES_BY_MEDIA_TYPE.get(mediaType) ?? null) : null)
      const minVer = text(template.minComfyUIVersion ?? template.min_comfyui_version)
      const openSource =
        typeof template.openSource === 'boolean'
          ? template.openSource
          : typeof template.open_source === 'boolean'
            ? template.open_source
            : null
      const item: LocalTemplateOverlayItem = {
        uid,
        slug: text(template.slug),
        templateName,
        title: text(template.title),
        description: text(template.description),
        thumbnailUrl: overlayMediaUrl(thumbs[0]),
        mediaType,
        makes: makes ?? null,
        inputKinds: overlayInputKinds(template),
        tags: textList(template.tags),
        models: textList(template.models),
        publishedAt: dateFor(template.date),
        curatorRank: rankFor(template.searchRank),
        downloadBytes: bytesFor(template.size),
        uses: countFor(template.usage),
        openSource,
        tutorialUrl: tutorialUrlFor(template.tutorialUrl ?? template.documentation_url),
        minComfyUIVersion: minVer ? semver.valid(minVer) : null,
        collection: categoryCollection,
        requiresCustomNodes: listsCustomNodes(
          template.requiresCustomNodes ?? template.requires_custom_nodes
        ),
        templateKind: templateKindFor(template.templateKind ?? template.template_kind),
        isApp:
          typeof template.isApp === 'boolean'
            ? template.isApp
            : typeof template.is_app === 'boolean'
              ? template.is_app
              : null,
        searchVisibility: searchVisibilityFor(
          template.searchVisibility ?? template.search_visibility
        ),
        taskCategory: text(template.taskCategory ?? template.task_category),
        aliases: boundedStrings(template.aliases, 20, 80),
        sampleSearches: boundedStrings(template.sampleSearches ?? template.sample_searches, 5, 120),
        requiresHfAuth:
          typeof template.requiresHfAuth === 'boolean'
            ? template.requiresHfAuth
            : typeof template.requires_hf_auth === 'boolean'
              ? template.requires_hf_auth
              : null,
        reliabilityDemoted:
          typeof template.reliabilityDemoted === 'boolean'
            ? template.reliabilityDemoted
            : typeof template.reliability_demoted === 'boolean'
              ? template.reliability_demoted
              : null,
        hardware: parseCatalogHardware(template.hardware),
        workflowUrl: text(template.workflowUrl),
        workflowSha256: text(template.workflowSha256),
        includeOnDistributions: distributions && distributions.length > 0 ? distributions : null
      }
      if (!byName.has(templateName)) byName.set(templateName, item)
      if (uid && !byUid.has(uid)) byUid.set(uid, item)
    }
  }
  const totalCount = byName.size
  return {
    issuer: meta.issuer,
    snapshotId: meta.snapshotId ?? null,
    etag: meta.etag ?? null,
    loadedAt: meta.loadedAt ?? Date.now(),
    migrated: totalCount >= MIN_MIGRATED_LOCAL_TEMPLATES,
    totalCount,
    byUid,
    byName
  }
}

let overlayWrites: Promise<void> = Promise.resolve()
const OVERLAY_RETRY_COOLDOWN_MS = 30_000
let localOverlayFailed: { issuer: string; at: number } | null = null
let cloudOverlayFailed: { issuer: string; at: number } | null = null

export function resetCatalogOverlayCooldowns(): void {
  localOverlayFailed = null
  cloudOverlayFailed = null
}

function savedOverlayPath(fileName: string): string {
  return path.join(cacheDir(), fileName)
}

function saveOverlayToDisk(
  fileName: string,
  payload: {
    issuer: string
    snapshotId: string | null
    etag: string | null
    savedAt: number
    body: string
  }
): void {
  let target: string
  try {
    target = savedOverlayPath(fileName)
  } catch {
    return
  }
  const contents = JSON.stringify({ version: SAVED_OVERLAY_VERSION, ...payload })
  overlayWrites = overlayWrites.then(async () => {
    try {
      await writeFileSafeAsync(target, contents)
    } catch {}
  })
}

async function readSavedOverlayFromDisk(
  fileName: string,
  issuer: string,
  loadedAt: number
): Promise<LocalTemplatesOverlay | null> {
  try {
    const outcome = await readFileSafeAsync(savedOverlayPath(fileName))
    if (outcome.kind !== 'data') return null
    const saved = asRecord(JSON.parse(outcome.data))
    if (
      saved?.version !== SAVED_OVERLAY_VERSION ||
      saved.issuer !== issuer ||
      typeof saved.body !== 'string'
    ) {
      return null
    }
    return parseLocalTemplatesOverlay(JSON.parse(saved.body), {
      issuer,
      snapshotId: typeof saved.snapshotId === 'string' ? saved.snapshotId : null,
      etag: typeof saved.etag === 'string' ? saved.etag : null,
      loadedAt: typeof saved.savedAt === 'number' ? saved.savedAt : loadedAt
    })
  } catch {
    return null
  }
}

export async function readLocalTemplatesOverlay(options?: {
  force?: boolean
  fetchOverlay?: OverlayFetchFn
  now?: number
}): Promise<LocalTemplatesOverlay | null> {
  const issuer = currentCatalogUrl()
  const now = options?.now ?? Date.now()
  const previous = cachedOverlay?.issuer === issuer ? cachedOverlay : null
  if (!options?.force && previous && now - previous.loadedAt < OVERLAY_TTL_MS) {
    return previous
  }
  if (!options?.force && inFlightOverlay?.issuer === issuer) {
    return inFlightOverlay.request
  }
  const fallbackFromDisk = async (
    recordFailure: boolean
  ): Promise<LocalTemplatesOverlay | null> => {
    if (recordFailure) {
      localOverlayFailed = { issuer, at: now }
    }
    if (previous) return previous
    const restored = await readSavedOverlayFromDisk(SAVED_LOCAL_OVERLAY_FILE, issuer, now)
    if (restored) {
      cachedOverlay = restored
      rememberOverlayWorkflows(restored)
    }
    return restored
  }
  if (
    !options?.force &&
    localOverlayFailed?.issuer === issuer &&
    now - localOverlayFailed.at < OVERLAY_RETRY_COOLDOWN_MS
  ) {
    return fallbackFromDisk(false)
  }
  if (
    !options?.fetchOverlay &&
    !options?.force &&
    Boolean(app) &&
    typeof net?.isOnline === 'function' &&
    !net.isOnline()
  ) {
    return fallbackFromDisk(false)
  }
  const fetchOverlay = options?.fetchOverlay ?? defaultOverlayFetch
  const url = localTemplatesOverlayUrl()
  const headers: Record<string, string> = {}
  if (previous?.etag) headers['if-none-match'] = previous.etag
  const requestSeq = ++localOverlayRequestSeq
  const request = withinTimeout(async (signal) => {
    const response = await fetchOverlay(url, { headers, signal })
    if (requestSeq !== localOverlayRequestSeq) {
      return cachedOverlay?.issuer === issuer ? cachedOverlay : previous
    }
    if (response.status === 304 && previous) {
      localOverlayFailed = null
      const refreshed: LocalTemplatesOverlay = {
        ...previous,
        snapshotId: response.snapshotId ?? previous.snapshotId,
        etag: response.etag ?? previous.etag,
        loadedAt: now
      }
      cachedOverlay = refreshed
      return refreshed
    }
    if (response.status !== 200) return fallbackFromDisk(true)
    const parsed = parseLocalTemplatesOverlay(JSON.parse(response.body), {
      issuer,
      snapshotId: response.snapshotId,
      etag: response.etag,
      loadedAt: now
    })
    if (parsed) {
      if (requestSeq !== localOverlayRequestSeq) {
        return cachedOverlay?.issuer === issuer ? cachedOverlay : parsed
      }
      localOverlayFailed = null
      cachedOverlay = parsed
      rememberOverlayWorkflows(parsed, undefined, { reconcile: true })
      saveOverlayToDisk(SAVED_LOCAL_OVERLAY_FILE, {
        issuer,
        snapshotId: parsed.snapshotId,
        etag: parsed.etag,
        savedAt: now,
        body: response.body
      })
    }
    return parsed ?? fallbackFromDisk(true)
  }, 'Catalog templates overlay')
    .catch(() => fallbackFromDisk(true))
    .finally(() => {
      if (inFlightOverlay?.request === request) inFlightOverlay = null
    })
  inFlightOverlay = { issuer, request }
  return request
}

export async function readCloudTemplatesOverlay(options?: {
  force?: boolean
  fetchOverlay?: OverlayFetchFn
  now?: number
}): Promise<LocalTemplatesOverlay | null> {
  const issuer = currentCatalogUrl()
  const now = options?.now ?? Date.now()
  const previous = cachedCloudOverlay?.issuer === issuer ? cachedCloudOverlay : null
  if (!options?.force && previous && now - previous.loadedAt < OVERLAY_TTL_MS) {
    return previous
  }
  if (!options?.force && inFlightCloudOverlay?.issuer === issuer) {
    return inFlightCloudOverlay.request
  }
  const fallbackFromDisk = async (
    recordFailure: boolean
  ): Promise<LocalTemplatesOverlay | null> => {
    if (recordFailure) {
      cloudOverlayFailed = { issuer, at: now }
    }
    if (previous) return previous
    const restored = await readSavedOverlayFromDisk(SAVED_CLOUD_OVERLAY_FILE, issuer, now)
    if (restored) {
      cachedCloudOverlay = restored
      rememberCloudOverlayWorkflows(restored)
    }
    return restored
  }
  if (
    !options?.force &&
    cloudOverlayFailed?.issuer === issuer &&
    now - cloudOverlayFailed.at < OVERLAY_RETRY_COOLDOWN_MS
  ) {
    return fallbackFromDisk(false)
  }
  if (
    !options?.fetchOverlay &&
    !options?.force &&
    Boolean(app) &&
    typeof net?.isOnline === 'function' &&
    !net.isOnline()
  ) {
    return fallbackFromDisk(false)
  }
  const fetchOverlay = options?.fetchOverlay ?? defaultOverlayFetch
  const url = cloudTemplatesOverlayUrl()
  const headers: Record<string, string> = {}
  if (previous?.etag) headers['if-none-match'] = previous.etag
  const requestSeq = ++cloudOverlayRequestSeq
  const request = withinTimeout(async (signal) => {
    const response = await fetchOverlay(url, { headers, signal })
    if (requestSeq !== cloudOverlayRequestSeq) {
      return cachedCloudOverlay?.issuer === issuer ? cachedCloudOverlay : previous
    }
    if (response.status === 304 && previous) {
      cloudOverlayFailed = null
      const refreshed: LocalTemplatesOverlay = {
        ...previous,
        snapshotId: response.snapshotId ?? previous.snapshotId,
        etag: response.etag ?? previous.etag,
        loadedAt: now
      }
      cachedCloudOverlay = refreshed
      return refreshed
    }
    if (response.status !== 200) return fallbackFromDisk(true)
    const parsed = parseLocalTemplatesOverlay(JSON.parse(response.body), {
      issuer,
      snapshotId: response.snapshotId,
      etag: response.etag,
      loadedAt: now
    })
    if (parsed) {
      if (requestSeq !== cloudOverlayRequestSeq) {
        return cachedCloudOverlay?.issuer === issuer ? cachedCloudOverlay : parsed
      }
      cloudOverlayFailed = null
      cachedCloudOverlay = parsed
      rememberCloudOverlayWorkflows(parsed, undefined, { reconcile: true })
      saveOverlayToDisk(SAVED_CLOUD_OVERLAY_FILE, {
        issuer,
        snapshotId: parsed.snapshotId,
        etag: parsed.etag,
        savedAt: now,
        body: response.body
      })
    }
    return parsed ?? fallbackFromDisk(true)
  }, 'Catalog cloud templates overlay')
    .catch(() => fallbackFromDisk(true))
    .finally(() => {
      if (inFlightCloudOverlay?.request === request) inFlightCloudOverlay = null
    })
  inFlightCloudOverlay = { issuer, request }
  return request
}

function allowsDesktopDistribution(distributions: readonly string[] | null): boolean {
  if (!distributions || distributions.length === 0) return true
  return distributions.some((dist) => {
    const norm = dist.toLowerCase()
    return norm === 'desktop' || norm === 'local'
  })
}

function allowsCloudDistribution(distributions: readonly string[] | null): boolean {
  if (!distributions || distributions.length === 0) return true
  return distributions.some((dist) => dist.toLowerCase() === 'cloud')
}

interface HiddenWorkflowIdentities {
  uids: Set<string>
  uidlessNames: Set<string>
  allNames: Set<string>
}

function canonicalWorkflowUid(
  uid: string | null | undefined,
  templateName: string | null | undefined
): string | null {
  return uid && uid !== templateName ? uid : null
}

function matchOverlayEntry(
  overlay: LocalTemplatesOverlay | null | undefined,
  uid: string | null | undefined,
  templateName: string | null | undefined
): LocalTemplateOverlayItem | undefined {
  if (!overlay) return undefined
  const targetUid = canonicalWorkflowUid(uid, templateName)
  if (targetUid) {
    const byUid = overlay.byUid.get(targetUid)
    if (byUid) return byUid
  }
  if (!templateName) return undefined
  const byName = overlay.byName.get(templateName)
  if (!byName) return undefined
  const candidateUid = canonicalWorkflowUid(byName.uid, byName.templateName)
  if (targetUid && candidateUid && candidateUid !== targetUid) {
    return undefined
  }
  return byName
}

function collectHiddenIdentities(
  ...overlays: (LocalTemplatesOverlay | null | undefined)[]
): HiddenWorkflowIdentities {
  const uids = new Set<string>()
  const uidlessNames = new Set<string>()
  const allNames = new Set<string>()
  for (const overlay of overlays) {
    if (!overlay) continue
    for (const entry of overlay.byName.values()) {
      if (entry.searchVisibility !== 'hidden') continue
      const canonUid = canonicalWorkflowUid(entry.uid, entry.templateName)
      if (canonUid) uids.add(canonUid)
      else if (entry.templateName) uidlessNames.add(entry.templateName)
      if (entry.templateName) allNames.add(entry.templateName)
    }
    for (const [uid, entry] of overlay.byUid.entries()) {
      if (entry.searchVisibility !== 'hidden') continue
      const canonUid = canonicalWorkflowUid(uid, entry.templateName)
      if (canonUid) uids.add(canonUid)
      else if (entry.templateName) uidlessNames.add(entry.templateName)
      if (entry.templateName) allNames.add(entry.templateName)
    }
  }
  return { uids, uidlessNames, allNames }
}

function isHiddenIdentity(
  hidden: HiddenWorkflowIdentities,
  uid: string | null | undefined,
  templateName: string | null | undefined
): boolean {
  const canonUid = canonicalWorkflowUid(uid, templateName)
  if (canonUid) {
    if (hidden.uids.has(canonUid)) return true
    if (templateName && hidden.uidlessNames.has(templateName)) return true
    return false
  }
  if (uid && (hidden.uids.has(uid) || hidden.allNames.has(uid))) return true
  if (templateName && (hidden.allNames.has(templateName) || hidden.uids.has(templateName))) {
    return true
  }
  return false
}

function purgeHiddenFromListed(hidden: HiddenWorkflowIdentities): void {
  if (hidden.uids.size === 0 && hidden.allNames.size === 0) return
  for (const [key, workflow] of listedById.entries()) {
    if (
      isHiddenIdentity(hidden, key, workflow.templateName) ||
      isHiddenIdentity(hidden, workflow.card.id, workflow.card.templateName)
    ) {
      deleteListed(key)
    }
  }
}

export function applyLocalTemplatesOverlay(
  cards: readonly CatalogWorkflow[],
  overlay: LocalTemplatesOverlay | null,
  cloudOverlay: LocalTemplatesOverlay | null = null
): CatalogWorkflow[] {
  if (!overlay && !cloudOverlay) return [...cards]
  const hidden = collectHiddenIdentities(overlay, cloudOverlay)
  const out: CatalogWorkflow[] = []
  for (const card of cards) {
    const localEntry = matchOverlayEntry(overlay, card.id, card.templateName)
    const cloudEntry = matchOverlayEntry(cloudOverlay, card.id, card.templateName)
    if (
      isHiddenIdentity(hidden, card.id, card.templateName) ||
      isHiddenIdentity(hidden, localEntry?.uid, localEntry?.templateName) ||
      isHiddenIdentity(hidden, cloudEntry?.uid, cloudEntry?.templateName)
    ) {
      continue
    }
    const inCloud = Boolean(cloudEntry && isEligibleCloudOverlayWorkflow(cloudEntry))
    const canOpenCloud =
      card.canOpenCloud ||
      (inCloud && (card.canOpenLocal || overlayEditorGraphUrl(cloudEntry?.workflowUrl) !== null))
    if (!localEntry) {
      if (!overlay || !overlay.migrated || !card.templateName || canOpenCloud) {
        const metaEntry = inCloud ? cloudEntry : undefined
        out.push({
          ...card,
          canOpenCloud,
          ...(metaEntry?.templateName &&
            !card.templateName && { templateName: metaEntry.templateName }),
          ...(metaEntry?.templateKind !== undefined &&
            metaEntry.templateKind !== null && { templateKind: metaEntry.templateKind }),
          ...(metaEntry?.isApp !== undefined &&
            metaEntry.isApp !== null && { isApp: metaEntry.isApp }),
          ...(metaEntry?.searchVisibility !== undefined &&
            metaEntry.searchVisibility !== null && {
              searchVisibility: metaEntry.searchVisibility
            }),
          ...(metaEntry?.taskCategory !== undefined &&
            metaEntry.taskCategory !== null && { taskCategory: metaEntry.taskCategory }),
          ...(metaEntry && metaEntry.aliases.length > 0 && { aliases: metaEntry.aliases }),
          ...(metaEntry &&
            metaEntry.sampleSearches.length > 0 && { sampleSearches: metaEntry.sampleSearches }),
          ...(metaEntry?.requiresHfAuth !== undefined &&
            metaEntry.requiresHfAuth !== null && { requiresHfAuth: metaEntry.requiresHfAuth }),
          ...(metaEntry?.reliabilityDemoted !== undefined &&
            metaEntry.reliabilityDemoted !== null && {
              reliabilityDemoted: metaEntry.reliabilityDemoted
            }),
          ...(metaEntry?.hardware !== undefined &&
            metaEntry.hardware !== null && { hardware: metaEntry.hardware })
        })
      }
      continue
    }
    if (!allowsDesktopDistribution(localEntry.includeOnDistributions) && !canOpenCloud) continue
    out.push({
      ...card,
      canOpenCloud,
      ...(localEntry.templateName &&
        !card.templateName && { templateName: localEntry.templateName }),
      ...(localEntry.templateKind !== null && { templateKind: localEntry.templateKind }),
      ...(localEntry.isApp !== null && { isApp: localEntry.isApp }),
      ...(localEntry.searchVisibility !== null && {
        searchVisibility: localEntry.searchVisibility
      }),
      ...(localEntry.taskCategory !== null && { taskCategory: localEntry.taskCategory }),
      ...(localEntry.aliases.length > 0 && { aliases: localEntry.aliases }),
      ...(localEntry.sampleSearches.length > 0 && { sampleSearches: localEntry.sampleSearches }),
      ...(localEntry.requiresHfAuth !== null && { requiresHfAuth: localEntry.requiresHfAuth }),
      ...(localEntry.reliabilityDemoted !== null && {
        reliabilityDemoted: localEntry.reliabilityDemoted
      }),
      ...(localEntry.hardware !== null && { hardware: localEntry.hardware })
    })
  }
  return out
}

function overlayEditorGraphUrl(workflowUrl: unknown): string | null {
  if (typeof workflowUrl !== 'string') return null
  const apiMatch = /^\/api\/v1\/catalog\/media\/([a-z0-9_-]+\/[a-z0-9_-]+)$/i.exec(workflowUrl)
  if (apiMatch) return new URL(`/api/v1/catalog/media/${apiMatch[1]}`, currentCatalogUrl()).href
  const mediaMatch = /^\/catalog-media\/([a-z0-9_-]+\/[a-z0-9_-]+)$/i.exec(workflowUrl)
  if (mediaMatch) {
    return new URL(`/api/v1/catalog/media/${mediaMatch[1]}`, currentCatalogUrl()).href
  }
  return null
}

function isEligibleOverlayWorkflow(entry: LocalTemplateOverlayItem): boolean {
  return (
    entry.searchVisibility !== 'hidden' &&
    !entry.requiresCustomNodes &&
    allowsDesktopDistribution(entry.includeOnDistributions)
  )
}

function isEligibleCloudOverlayWorkflow(entry: LocalTemplateOverlayItem): boolean {
  return (
    entry.searchVisibility !== 'hidden' && allowsCloudDistribution(entry.includeOnDistributions)
  )
}

function overlaySlugForName(templateName: string): string {
  return templateName
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
}

function overlayItemToResolvedWorkflow(
  entry: LocalTemplateOverlayItem,
  options?: { inLocal?: boolean; inCloud?: boolean }
): ResolvedWorkflow {
  const inLocal = options?.inLocal ?? true
  const inCloud = options?.inCloud ?? false
  const id = entry.uid ?? entry.templateName
  const fallbackSlug = overlaySlugForName(entry.templateName)
  const hubUrl =
    hubUrlFor(entry.slug) ??
    hubUrlFor(
      `${HUB_WORKFLOW_PATH_PREFIX}${fallbackSlug || encodeURIComponent(entry.templateName)}`
    ) ??
    `${HUB_ORIGIN}${HUB_WORKFLOW_PATH_PREFIX}${encodeURIComponent(entry.templateName)}`
  const editorGraphUrl = overlayEditorGraphUrl(entry.workflowUrl)
  const license: CatalogWorkflowLicense | null =
    entry.openSource === true
      ? 'open-source'
      : entry.openSource === false || entry.tags.includes('API')
        ? 'partner'
        : null
  const canOpenLocal = inLocal && editorGraphUrl !== null
  const canOpenCloud = (inCloud || license === 'partner') && editorGraphUrl !== null
  const card: CatalogWorkflow = {
    id,
    templateName: entry.templateName,
    title: entry.title ?? entry.templateName,
    description: entry.description ?? '',
    thumbnailUrl: entry.thumbnailUrl,
    minComfyUIVersion: entry.minComfyUIVersion,
    hubUrl,
    longDescription: null,
    author: null,
    generationType: entry.mediaType,
    useCases: entry.tags,
    models: entry.models,
    uses: entry.uses,
    license,
    publishedAt: entry.publishedAt,
    media: [],
    tutorialUrl: entry.tutorialUrl,
    canOpenLocal,
    canOpenCloud,
    ...(entry.makes !== null && { makes: entry.makes }),
    ...(entry.inputKinds !== null && { inputKinds: entry.inputKinds }),
    ...(entry.downloadBytes !== null && { downloadBytes: entry.downloadBytes }),
    ...(entry.curatorRank !== null && { curatorRank: entry.curatorRank }),
    ...(entry.collection !== null && { collection: entry.collection }),
    ...(entry.templateKind !== null && { templateKind: entry.templateKind }),
    ...(entry.isApp !== null && { isApp: entry.isApp }),
    ...(entry.searchVisibility !== null && { searchVisibility: entry.searchVisibility }),
    ...(entry.taskCategory !== null && { taskCategory: entry.taskCategory }),
    ...(entry.aliases.length > 0 && { aliases: entry.aliases }),
    ...(entry.sampleSearches.length > 0 && { sampleSearches: entry.sampleSearches }),
    ...(entry.requiresHfAuth !== null && { requiresHfAuth: entry.requiresHfAuth }),
    ...(entry.reliabilityDemoted !== null && { reliabilityDemoted: entry.reliabilityDemoted }),
    ...(entry.hardware !== null && { hardware: entry.hardware })
  }
  return {
    card,
    hubUrl,
    editorGraphUrl,
    cloudPrompt: null,
    templateName: entry.templateName,
    templateKind: entry.templateKind,
    searchVisibility: entry.searchVisibility,
    taskCategory: entry.taskCategory,
    aliases: entry.aliases,
    sampleSearches: entry.sampleSearches,
    requiresHfAuth: entry.requiresHfAuth,
    hardware: entry.hardware
  }
}

function rememberOverlayWorkflows(
  overlay: LocalTemplatesOverlay,
  peerCloudOverlay?: LocalTemplatesOverlay | null,
  options?: { reconcile?: boolean }
): void {
  const cloudOverlay =
    peerCloudOverlay !== undefined
      ? peerCloudOverlay
      : cachedCloudOverlay?.issuer === overlay.issuer
        ? cachedCloudOverlay
        : null
  const hidden = collectHiddenIdentities(overlay, cloudOverlay)
  purgeHiddenFromListed(hidden)
  const activeIds = new Set<string>()
  for (const entry of overlay.byName.values()) {
    if (isHiddenIdentity(hidden, entry.uid, entry.templateName)) {
      if (entry.uid) deleteListed(entry.uid)
      deleteListed(entry.templateName)
      continue
    }
    if (!isEligibleOverlayWorkflow(entry)) continue
    const cloudMatch = matchOverlayEntry(cloudOverlay, entry.uid, entry.templateName)
    const inCloud = Boolean(
      cloudMatch &&
      !isHiddenIdentity(hidden, cloudMatch.uid, cloudMatch.templateName) &&
      isEligibleCloudOverlayWorkflow(cloudMatch)
    )
    const resolved = overlayItemToResolvedWorkflow(entry, { inLocal: true, inCloud })
    activeIds.add(resolved.card.id)
    markListedSource(resolved.card.id, 'local_overlay')
    const existing = listedById.get(resolved.card.id)
    if (!existing) {
      listedById.set(resolved.card.id, resolved)
      continue
    }
    const nextGraphUrl = existing.editorGraphUrl ?? resolved.editorGraphUrl
    const nextCanOpenLocal = existing.card.canOpenLocal || nextGraphUrl !== null
    const nextCanOpenCloud = existing.card.canOpenCloud || resolved.card.canOpenCloud
    if (
      !existing.templateName ||
      (!existing.editorGraphUrl && resolved.editorGraphUrl) ||
      nextCanOpenLocal !== existing.card.canOpenLocal ||
      nextCanOpenCloud !== existing.card.canOpenCloud
    ) {
      listedById.set(resolved.card.id, {
        ...existing,
        templateName: existing.templateName ?? resolved.templateName,
        editorGraphUrl: nextGraphUrl,
        card: {
          ...existing.card,
          ...(resolved.templateName &&
            !existing.card.templateName && { templateName: resolved.templateName }),
          canOpenLocal: nextCanOpenLocal,
          canOpenCloud: nextCanOpenCloud
        }
      })
    }
  }
  if (options?.reconcile) {
    reconcileListedSource('local_overlay', activeIds)
  }
}

function rememberCloudOverlayWorkflows(
  cloudOverlay: LocalTemplatesOverlay,
  peerLocalOverlay?: LocalTemplatesOverlay | null,
  options?: { reconcile?: boolean }
): void {
  const localOverlay =
    peerLocalOverlay !== undefined
      ? peerLocalOverlay
      : cachedOverlay?.issuer === cloudOverlay.issuer
        ? cachedOverlay
        : null
  const hidden = collectHiddenIdentities(localOverlay, cloudOverlay)
  purgeHiddenFromListed(hidden)
  const activeIds = new Set<string>()
  for (const entry of cloudOverlay.byName.values()) {
    if (isHiddenIdentity(hidden, entry.uid, entry.templateName)) {
      if (entry.uid) deleteListed(entry.uid)
      deleteListed(entry.templateName)
      continue
    }
    if (!isEligibleCloudOverlayWorkflow(entry)) continue
    const localMatch = matchOverlayEntry(localOverlay, entry.uid, entry.templateName)
    const inLocal = Boolean(
      localMatch &&
      !isHiddenIdentity(hidden, localMatch.uid, localMatch.templateName) &&
      isEligibleOverlayWorkflow(localMatch)
    )
    const resolved = overlayItemToResolvedWorkflow(entry, { inLocal, inCloud: true })
    activeIds.add(resolved.card.id)
    markListedSource(resolved.card.id, 'cloud_overlay')
    const existing = listedById.get(resolved.card.id)
    if (!existing) {
      listedById.set(resolved.card.id, resolved)
      continue
    }
    const nextGraphUrl = existing.editorGraphUrl ?? resolved.editorGraphUrl
    const nextCanOpenCloud =
      existing.card.canOpenCloud || nextGraphUrl !== null || existing.cloudPrompt !== null
    if (
      !existing.templateName ||
      (!existing.editorGraphUrl && resolved.editorGraphUrl) ||
      nextCanOpenCloud !== existing.card.canOpenCloud
    ) {
      listedById.set(resolved.card.id, {
        ...existing,
        templateName: existing.templateName ?? resolved.templateName,
        editorGraphUrl: nextGraphUrl,
        card: {
          ...existing.card,
          ...(resolved.templateName &&
            !existing.card.templateName && { templateName: resolved.templateName }),
          canOpenCloud: nextCanOpenCloud
        }
      })
    }
  }
  if (options?.reconcile) {
    reconcileListedSource('cloud_overlay', activeIds)
  }
}

export function mergeSearchableCatalogWorkflows(
  cards: readonly CatalogWorkflow[],
  overlay: LocalTemplatesOverlay | null,
  cloudOverlay: LocalTemplatesOverlay | null = null
): CatalogWorkflow[] {
  const merged = applyLocalTemplatesOverlay(cards, overlay, cloudOverlay)
  if (!overlay && !cloudOverlay) return merged
  const hidden = collectHiddenIdentities(overlay, cloudOverlay)
  if (overlay) rememberOverlayWorkflows(overlay, cloudOverlay)
  if (cloudOverlay) rememberCloudOverlayWorkflows(cloudOverlay, overlay)
  purgeHiddenFromListed(hidden)
  const seenIds = new Set(merged.map((card) => card.id))
  const seenNames = new Set(
    merged.flatMap((card) => (card.templateName ? [card.templateName] : []))
  )
  const seenUidlessNames = new Set(
    merged.flatMap((card) =>
      card.templateName && !canonicalWorkflowUid(card.id, card.templateName)
        ? [card.templateName]
        : []
    )
  )
  if (overlay) {
    for (const entry of overlay.byName.values()) {
      if (isHiddenIdentity(hidden, entry.uid, entry.templateName)) continue
      if (!isEligibleOverlayWorkflow(entry)) continue
      const entryCanonUid = canonicalWorkflowUid(entry.uid, entry.templateName)
      if (entryCanonUid) {
        if (seenIds.has(entryCanonUid) || seenUidlessNames.has(entry.templateName)) continue
      } else if (seenIds.has(entry.templateName) || seenNames.has(entry.templateName)) {
        continue
      }
      const cloudMatch = matchOverlayEntry(cloudOverlay, entry.uid, entry.templateName)
      const inCloud = Boolean(
        cloudMatch &&
        !isHiddenIdentity(hidden, cloudMatch.uid, cloudMatch.templateName) &&
        isEligibleCloudOverlayWorkflow(cloudMatch)
      )
      const resolved = overlayItemToResolvedWorkflow(entry, { inLocal: true, inCloud })
      listedById.set(resolved.card.id, resolved)
      markListedSource(resolved.card.id, 'local_overlay')
      seenIds.add(resolved.card.id)
      seenNames.add(entry.templateName)
      if (!entryCanonUid) seenUidlessNames.add(entry.templateName)
      merged.push(resolved.card)
    }
  }
  if (cloudOverlay) {
    for (const entry of cloudOverlay.byName.values()) {
      if (isHiddenIdentity(hidden, entry.uid, entry.templateName)) continue
      if (!isEligibleCloudOverlayWorkflow(entry)) continue
      const entryCanonUid = canonicalWorkflowUid(entry.uid, entry.templateName)
      if (entryCanonUid) {
        if (seenIds.has(entryCanonUid) || seenUidlessNames.has(entry.templateName)) continue
      } else if (seenIds.has(entry.templateName) || seenNames.has(entry.templateName)) {
        continue
      }
      const localMatch = matchOverlayEntry(overlay, entry.uid, entry.templateName)
      const inLocal = Boolean(
        localMatch &&
        !isHiddenIdentity(hidden, localMatch.uid, localMatch.templateName) &&
        isEligibleOverlayWorkflow(localMatch)
      )
      const resolved = overlayItemToResolvedWorkflow(entry, { inLocal, inCloud: true })
      listedById.set(resolved.card.id, resolved)
      markListedSource(resolved.card.id, 'cloud_overlay')
      seenIds.add(resolved.card.id)
      seenNames.add(entry.templateName)
      if (!entryCanonUid) seenUidlessNames.add(entry.templateName)
      merged.push(resolved.card)
    }
  }
  return merged
}

export function currentCatalogSnapshotId(): string | null {
  const issuer = currentCatalogUrl()
  if (cachedOverlay?.issuer === issuer && cachedOverlay.snapshotId) return cachedOverlay.snapshotId
  if (cachedCloudOverlay?.issuer === issuer && cachedCloudOverlay.snapshotId) {
    return cachedCloudOverlay.snapshotId
  }
  return null
}

export function _resetCatalogWorkflowsForTest(): void {
  home.reset()
  catalog.reset()
  listedById.clear()
  listedSources.clear()
  localOverlayRequestSeq = 0
  cloudOverlayRequestSeq = 0
  savedCatalog = null
  catalogWrites = Promise.resolve()
  overlayWrites = Promise.resolve()
  catalogPagesForgotten = false
  catalogWarmed = false
  arrivingListeners.clear()
  cachedOverlay = null
  inFlightOverlay = null
  cachedCloudOverlay = null
  inFlightCloudOverlay = null
  localOverlayFailed = null
  cloudOverlayFailed = null
}
