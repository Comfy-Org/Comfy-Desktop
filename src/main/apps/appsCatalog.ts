import { app as electronApp, net, session } from 'electron'
import path from 'path'

import { CATALOG_SURFACES } from '@comfyorg/desktop-host-contract/src/shared/catalogCloud'
import { stillsOf } from '@comfyorg/desktop-host-contract/src/shared/appStills'
import {
  appCardEntry,
  appPageUrl,
  appsListEntries
} from '@comfyorg/desktop-host-contract/src/shared/appCards'
import { parseCatalogHardware } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { AppsLocation } from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import type { AppCard } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { currentCatalogUrl } from '../catalog/catalogConfig'
import { savedInstallationId } from '../lib/deviceId'
import { fetchJSON } from '../lib/fetch'
import { readFileSafeAsync, writeFileSafeAsync } from '../lib/safe-file'
import { currentAppsLocation } from './appsConfig'
import { pageTestGroup, parsePageTest } from './pageTest'
import type { PageTest, PageTestGroup } from './pageTest'
import { inTurns, readStill, stillDataUrl } from './stillPictures'

const LIST_FILE = 'apps.json'
const FETCH_TIMEOUT_MS = 8000
const CACHE_TTL_MS = 5 * 60 * 1000
const EMPTY_LIST_TTL_MS = 30 * 1000
const RETRY_DELAYS_MS = [1000, 3000]
const SAVED_LIST_FILE = 'apps-catalog.json'
const SAVED_STILL_TIMEOUT_MS = 2000
const SAVED_STILLS_BUDGET_MS = 5000
const KEEP_STILL_TIMEOUT_MS = 60_000

interface ListedApp {
  card: AppCard
  pageUrl: string
  pageTest?: PageTest
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

export function appsListUrl(location: AppsLocation): string {
  return new URL(LIST_FILE, location.url).toString()
}

function isListFile(url: string, location: AppsLocation): boolean {
  const { origin, pathname } = new URL(url)
  return `${origin}${pathname}` === appsListUrl(location)
}

function variantPageUrlFor(id: string, page: string, location: AppsLocation): string | null {
  const url = appPageUrl(id, page, location)
  return url && !isListFile(url, location) ? url : null
}

export function toListedApp(entry: unknown, location: AppsLocation): ListedApp | null {
  const listed = appCardEntry(entry, location)
  if (!listed) return null
  const id = listed.card.id
  const pageTest = parsePageTest(asRecord(entry)?.page_test, (page) =>
    variantPageUrlFor(id, page, location)
  )
  return { ...listed, ...(pageTest && { pageTest }) }
}

export function parseAppsList(raw: unknown, location: AppsLocation): ListedApp[] {
  if (!Array.isArray(raw)) throw new Error('The apps list is not a list')
  return appsListEntries(raw, (entry) => toListedApp(entry, location))
}

function fetchList(url: string): Promise<unknown> {
  return Promise.race([
    fetchJSON(url, { refresh: true }),
    new Promise<never>((_resolve, reject) => {
      setTimeout(
        () => reject(new Error('The apps list request timed out')),
        FETCH_TIMEOUT_MS
      ).unref?.()
    })
  ])
}

interface CacheEntry {
  listUrl: string
  expiresAt: number
  apps: ListedApp[]
  offline: boolean
}

interface SavedList {
  listUrl: string
  apps: unknown[]
}

let cache: CacheEntry | null = null
let inFlight: { listUrl: string; request: Promise<ListedApp[]> } | null = null
let savedList: Promise<SavedList | null> | null = null

function savedListPath(): string {
  return path.join(electronApp.getPath('userData'), SAVED_LIST_FILE)
}

async function readSavedListFile(): Promise<SavedList | null> {
  try {
    const outcome = await readFileSafeAsync(savedListPath())
    if (outcome.kind !== 'data') return null
    const saved = asRecord(JSON.parse(outcome.data))
    const listUrl = saved?.listUrl
    const apps = saved?.apps
    if (typeof listUrl !== 'string' || !Array.isArray(apps)) return null
    return { listUrl, apps }
  } catch {
    return null
  }
}

async function savedAppsFor(listUrl: string, location: AppsLocation): Promise<ListedApp[] | null> {
  savedList ??= readSavedListFile()
  const saved = await savedList
  if (saved?.listUrl !== listUrl) return null
  const apps = parseAppsList(saved.apps, location)
  return apps.length > 0 ? apps : null
}

export async function savedListBody(listUrl: string): Promise<string | null> {
  savedList ??= readSavedListFile()
  const saved = await savedList
  return saved?.listUrl === listUrl ? JSON.stringify(saved.apps) : null
}

function firstStillOf(app: ListedApp): string | null {
  return stillsOf(app.card)[0] ?? null
}

async function withDeadline<R>(ms: number, work: (signal: AbortSignal) => Promise<R>): Promise<R> {
  const controller = new AbortController()
  const timer = setTimeout(
    () => controller.abort(new DOMException('The still took too long', 'TimeoutError')),
    ms
  )
  try {
    return await work(controller.signal)
  } finally {
    clearTimeout(timer)
  }
}

function savedStill(url: string, budget: AbortSignal): Promise<string | null> {
  return withDeadline(SAVED_STILL_TIMEOUT_MS, async (signal) =>
    stillDataUrl(
      await session.defaultSession.fetch(url, {
        cache: 'force-cache',
        signal: AbortSignal.any([signal, budget])
      })
    )
  ).catch(() => null)
}

function withSavedStills(apps: ListedApp[]): Promise<ListedApp[]> {
  return withDeadline(SAVED_STILLS_BUDGET_MS, (budget) =>
    inTurns(apps, async (app) => {
      const first = budget.aborted ? null : firstStillOf(app)
      const still = first ? await savedStill(first, budget) : null
      const covers = still ? [{ url: still, stillUrl: still }] : []
      return { ...app, card: { ...app.card, covers } }
    })
  )
}

function keepStills(apps: ListedApp[]): void {
  const urls = apps.flatMap((app) => firstStillOf(app) ?? [])
  void inTurns(urls, (url) =>
    withDeadline(KEEP_STILL_TIMEOUT_MS, async (signal) => {
      await readStill(await session.defaultSession.fetch(url, { signal }))
    }).catch(() => {})
  )
}

async function saveList(listUrl: string, apps: unknown[]): Promise<void> {
  savedList = Promise.resolve({ listUrl, apps })
  try {
    await writeFileSafeAsync(savedListPath(), JSON.stringify({ listUrl, apps }))
  } catch (err) {
    console.warn('[apps] could not save the apps list:', err)
  }
}

async function hasGoodList(listUrl: string, location: AppsLocation): Promise<boolean> {
  if (cache?.listUrl === listUrl && cache.apps.length > 0) return true
  return (await savedAppsFor(listUrl, location)) !== null
}

function wait(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms).unref?.()
  })
}

async function fetchApps(listUrl: string, location: AppsLocation): Promise<ListedApp[]> {
  let failure: unknown
  for (const delay of [0, ...RETRY_DELAYS_MS]) {
    if (delay > 0 && !net.isOnline()) break
    if (delay > 0) await wait(delay)
    try {
      const raw = await fetchList(listUrl)
      const apps = parseAppsList(raw, location)
      if (apps.length > 0) {
        await saveList(listUrl, raw as unknown[])
        keepStills(apps)
        return apps
      }
      if (!(await hasGoodList(listUrl, location))) return apps
      failure = new Error('The apps list came back empty')
    } catch (err) {
      failure = err
    }
  }
  throw failure
}

function loadApps(): Promise<ListedApp[]> {
  const location = currentAppsLocation()
  const listUrl = appsListUrl(location)
  if (cache && cache.listUrl === listUrl && Date.now() < cache.expiresAt) {
    return Promise.resolve(cache.apps)
  }
  if (inFlight?.listUrl === listUrl) return inFlight.request
  const request = fetchApps(listUrl, location)
    .then((apps) => {
      searchableAppsFailed = null
      const ttl = apps.length > 0 ? CACHE_TTL_MS : EMPTY_LIST_TTL_MS
      cache = { listUrl, expiresAt: Date.now() + ttl, apps, offline: false }
      return apps
    })
    .catch(async (err: unknown) => {
      const kept = cache?.listUrl === listUrl ? cache : null
      if (kept?.offline) return kept.apps
      const saved = (await savedAppsFor(listUrl, location)) ?? kept?.apps
      if (!saved) throw err
      const offline = await withSavedStills(saved)
      cache = { listUrl, expiresAt: 0, apps: offline, offline: true }
      return offline
    })
    .finally(() => {
      if (inFlight?.request === request) inFlight = null
    })
  inFlight = { listUrl, request }
  return request
}

export async function listApps(): Promise<AppCard[]> {
  return (await loadApps()).map((app) => app.card)
}

const CATALOG_APPS_PATH = `/api/v1/catalog/items?type=app&surface=${CATALOG_SURFACES.desktop}&limit=100`
const MAX_APP_METADATA_PAGES = 20
const SAVED_APP_EXCLUSIONS_FILE = 'apps-catalog-exclusions.json'
const SAVED_APP_EXCLUSIONS_VERSION = 1
const HUB_APP_PREFIX = '/hub/apps/'
const APP_METADATA_TTL_MS = 5 * 60 * 1000
const SEARCHABLE_APPS_RETRY_COOLDOWN_MS = 30_000

let searchableAppsFailed: { listUrl: string; at: number } | null = null
let appMetadataFailed: { issuer: string; at: number } | null = null

export function resetSearchableAppsCooldown(): void {
  searchableAppsFailed = null
  appMetadataFailed = null
}

interface CatalogAppMetadata {
  resourceUid: string | null
  workflowUid: string | null
  openSource?: boolean
  outputType: string | null
  inputModalities: string[]
  taskCategory: string | null
  aliases: string[]
  sampleSearches: string[]
  requiresHfAuth?: boolean
  hardware: AppCard['hardware']
}

interface CatalogAppsMetadataSnapshot {
  issuer: string
  expiresAt: number
  byId: ReadonlyMap<string, CatalogAppMetadata>
  excludedIds: ReadonlySet<string>
  excludedUids: ReadonlySet<string>
}

interface SavedAppExclusions {
  issuer: string
  excludedIds: ReadonlySet<string>
  excludedUids: ReadonlySet<string>
}

let cachedAppMetadata: CatalogAppsMetadataSnapshot | null = null
let savedAppExclusions: Promise<SavedAppExclusions | null> | null = null
let appExclusionWrites: Promise<void> = Promise.resolve()

function savedAppExclusionsPath(): string {
  return path.join(electronApp.getPath('userData'), SAVED_APP_EXCLUSIONS_FILE)
}

function saveAppExclusionsToDisk(
  issuer: string,
  excludedIds: ReadonlySet<string>,
  excludedUids: ReadonlySet<string>
): void {
  const snapshot: SavedAppExclusions = {
    issuer,
    excludedIds: new Set(excludedIds),
    excludedUids: new Set(excludedUids)
  }
  savedAppExclusions = Promise.resolve(snapshot)
  let target: string
  try {
    target = savedAppExclusionsPath()
  } catch {
    return
  }
  const contents = JSON.stringify({
    version: SAVED_APP_EXCLUSIONS_VERSION,
    issuer,
    excludedIds: [...excludedIds],
    excludedUids: [...excludedUids],
    savedAt: Date.now()
  })
  appExclusionWrites = appExclusionWrites.then(async () => {
    try {
      await writeFileSafeAsync(target, contents)
    } catch {}
  })
}

async function readSavedAppExclusions(issuer: string): Promise<SavedAppExclusions | null> {
  savedAppExclusions ??= (async (): Promise<SavedAppExclusions | null> => {
    try {
      const outcome = await readFileSafeAsync(savedAppExclusionsPath())
      if (outcome.kind !== 'data') return null
      const parsed = asRecord(JSON.parse(outcome.data))
      if (
        parsed?.version !== SAVED_APP_EXCLUSIONS_VERSION ||
        typeof parsed.issuer !== 'string' ||
        !Array.isArray(parsed.excludedIds) ||
        !Array.isArray(parsed.excludedUids)
      ) {
        return null
      }
      return {
        issuer: parsed.issuer,
        excludedIds: new Set(
          parsed.excludedIds.filter(
            (item): item is string => typeof item === 'string' && item.length > 0
          )
        ),
        excludedUids: new Set(
          parsed.excludedUids.filter(
            (item): item is string => typeof item === 'string' && item.length > 0
          )
        )
      }
    } catch {
      return null
    }
  })()
  const restored = await savedAppExclusions
  return restored?.issuer === issuer ? restored : null
}

function emptyAppMetadataSnapshot(
  issuer: string,
  exclusions?: SavedAppExclusions | null
): CatalogAppsMetadataSnapshot {
  return {
    issuer,
    expiresAt: 0,
    byId: new Map(),
    excludedIds: exclusions?.excludedIds ?? new Set(),
    excludedUids: exclusions?.excludedUids ?? new Set()
  }
}

function textOf(value: unknown, max = 256): string | null {
  if (typeof value !== 'string' || value.length > max) return null
  return value.trim() || null
}

function listOf(value: unknown, maxItems: number, maxLen: number): string[] {
  if (!Array.isArray(value)) return []
  const items = value.flatMap((entry) => {
    const item = textOf(entry, maxLen)
    return item ? [item] : []
  })
  return [...new Set(items)].slice(0, maxItems)
}

function appIdFromCatalogItem(record: JsonRecord, data: JsonRecord): string | null {
  const direct = textOf(data.slug, 80)
  if (direct && !direct.includes('/')) return direct
  const recordSlug = textOf(record.slug, 120)
  if (recordSlug?.startsWith(HUB_APP_PREFIX)) {
    const tail = recordSlug.slice(HUB_APP_PREFIX.length)
    return tail && !tail.includes('/') ? tail : null
  }
  return null
}

function catalogAppsPageUrl(issuer: string, cursor?: string): string {
  const url = new URL(CATALOG_APPS_PATH, issuer)
  if (cursor) url.searchParams.set('cursor', cursor)
  return url.toString()
}

async function readCatalogAppsMetadata(options?: {
  force?: boolean
}): Promise<CatalogAppsMetadataSnapshot> {
  const issuer = currentCatalogUrl()
  if (options?.force) appMetadataFailed = null
  if (
    !options?.force &&
    cachedAppMetadata &&
    cachedAppMetadata.issuer === issuer &&
    Date.now() < cachedAppMetadata.expiresAt
  ) {
    return cachedAppMetadata
  }
  const fallbackSnapshot = async (): Promise<CatalogAppsMetadataSnapshot> => {
    if (cachedAppMetadata?.issuer === issuer) return cachedAppMetadata
    return emptyAppMetadataSnapshot(issuer, await readSavedAppExclusions(issuer))
  }
  if (!net.isOnline()) return fallbackSnapshot()
  if (
    !options?.force &&
    appMetadataFailed &&
    appMetadataFailed.issuer === issuer &&
    Date.now() - appMetadataFailed.at < SEARCHABLE_APPS_RETRY_COOLDOWN_MS
  ) {
    return fallbackSnapshot()
  }
  try {
    const byId = new Map<string, CatalogAppMetadata>()
    const excludedIds = new Set<string>()
    const excludedUids = new Set<string>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    for (let pageIndex = 0; pageIndex < MAX_APP_METADATA_PAGES; pageIndex++) {
      const raw = await fetchList(catalogAppsPageUrl(issuer, cursor))
      const page = asRecord(raw)
      const items = page?.items
      for (const entry of Array.isArray(items) ? items : []) {
        const record = asRecord(entry)
        const data = asRecord(record?.data)
        if (!record || !data) continue
        const appId = appIdFromCatalogItem(record, data)
        const uid = textOf(record.uid, 80) ?? textOf(data.uid, 80)
        const isExcluded =
          record.deleted === true || record.enabled === false || data.search_visibility === 'hidden'
        if (isExcluded) {
          if (appId) {
            excludedIds.add(appId)
            byId.delete(appId)
          }
          if (uid) excludedUids.add(uid)
          continue
        }
        if (!appId || excludedIds.has(appId) || (uid && excludedUids.has(uid)) || byId.has(appId)) {
          continue
        }
        byId.set(appId, {
          resourceUid: uid,
          workflowUid: textOf(data.workflow_uid, 80),
          ...(typeof data.open_source === 'boolean' && { openSource: data.open_source }),
          outputType: textOf(data.output_type, 32),
          inputModalities: listOf(data.input_modalities, 12, 32),
          taskCategory: textOf(data.task_category, 80),
          aliases: listOf(data.aliases, 20, 80),
          sampleSearches: listOf(data.sample_searches, 5, 120),
          ...(typeof data.requires_hf_auth === 'boolean' && {
            requiresHfAuth: data.requires_hf_auth
          }),
          hardware: parseCatalogHardware(data.hardware)
        })
      }
      const nextCursor =
        page?.has_more === true ||
        (page?.has_more === undefined && typeof page?.next_cursor === 'string')
          ? textOf(page?.next_cursor, 512)
          : null
      if (!nextCursor || seenCursors.has(nextCursor)) break
      seenCursors.add(nextCursor)
      cursor = nextCursor
    }
    const snapshot: CatalogAppsMetadataSnapshot = {
      issuer,
      expiresAt: Date.now() + APP_METADATA_TTL_MS,
      byId,
      excludedIds,
      excludedUids
    }
    cachedAppMetadata = snapshot
    appMetadataFailed = null
    saveAppExclusionsToDisk(issuer, excludedIds, excludedUids)
    return snapshot
  } catch {
    appMetadataFailed = { issuer, at: Date.now() }
    return fallbackSnapshot()
  }
}

export async function listSearchableApps(options?: { force?: boolean }): Promise<AppCard[]> {
  const location = currentAppsLocation()
  const listUrl = appsListUrl(location)
  if (options?.force) searchableAppsFailed = null
  const freshCache =
    !options?.force &&
    cache &&
    cache.listUrl === listUrl &&
    cache.apps.length > 0 &&
    Date.now() < cache.expiresAt
      ? cache.apps
      : null
  const staleCache = cache && cache.listUrl === listUrl && cache.apps.length > 0 ? cache.apps : null
  let baseCards: AppCard[]
  if (freshCache) {
    baseCards = freshCache.map((item) => item.card)
  } else {
    const saved =
      options?.force || staleCache ? null : await savedAppsFor(listUrl, location).catch(() => null)
    if (saved && saved.length > 0) {
      baseCards = saved.map((item) => item.card)
      if (net.isOnline()) void listApps().catch(() => {})
    } else if (!net.isOnline()) {
      const offlineFallback =
        staleCache ?? (await savedAppsFor(listUrl, location).catch(() => null))
      baseCards = offlineFallback ? offlineFallback.map((item) => item.card) : []
    } else if (
      !options?.force &&
      searchableAppsFailed &&
      searchableAppsFailed.listUrl === listUrl &&
      Date.now() - searchableAppsFailed.at < SEARCHABLE_APPS_RETRY_COOLDOWN_MS
    ) {
      baseCards = staleCache ? staleCache.map((item) => item.card) : []
    } else {
      try {
        const raw = await fetchList(listUrl)
        const apps = parseAppsList(raw, location)
        searchableAppsFailed = null
        if (apps.length > 0) {
          void saveList(listUrl, raw as unknown[])
          keepStills(apps)
        }
        const ttl = apps.length > 0 ? CACHE_TTL_MS : EMPTY_LIST_TTL_MS
        cache = { listUrl, expiresAt: Date.now() + ttl, apps, offline: false }
        baseCards = apps.map((item) => item.card)
      } catch {
        searchableAppsFailed = { listUrl, at: Date.now() }
        const fallbackSaved =
          staleCache ?? (await savedAppsFor(listUrl, location).catch(() => null))
        baseCards = fallbackSaved ? fallbackSaved.map((item) => item.card) : []
      }
    }
  }
  if (baseCards.length === 0) return []
  const metadata = await readCatalogAppsMetadata({ force: options?.force })
  const out: AppCard[] = []
  for (const card of baseCards) {
    if (
      metadata.excludedIds.has(card.id) ||
      (typeof card.resourceUid === 'string' && metadata.excludedUids.has(card.resourceUid))
    ) {
      continue
    }
    const meta = metadata.byId.get(card.id)
    if (!meta) {
      out.push(card)
      continue
    }
    if (meta.resourceUid && metadata.excludedUids.has(meta.resourceUid)) {
      continue
    }
    out.push({
      ...card,
      ...(!card.resourceUid && meta.resourceUid && { resourceUid: meta.resourceUid }),
      ...(!card.workflowUid && meta.workflowUid && { workflowUid: meta.workflowUid }),
      ...(card.openSource === undefined &&
        meta.openSource !== undefined && {
          openSource: meta.openSource
        }),
      ...(!card.outputType && meta.outputType && { outputType: meta.outputType }),
      ...(!card.inputModalities &&
        meta.inputModalities.length > 0 && { inputModalities: meta.inputModalities }),
      ...(!card.taskCategory && meta.taskCategory && { taskCategory: meta.taskCategory }),
      ...(!card.aliases && meta.aliases.length > 0 && { aliases: meta.aliases }),
      ...(!card.sampleSearches &&
        meta.sampleSearches.length > 0 && { sampleSearches: meta.sampleSearches }),
      ...(card.requiresHfAuth === undefined &&
        meta.requiresHfAuth !== undefined && { requiresHfAuth: meta.requiresHfAuth }),
      ...(!card.hardware && meta.hardware && { hardware: meta.hardware })
    })
  }
  return out
}

function listedApp(id: string): ListedApp | null {
  return cache?.apps.find((app) => app.card.id === id) ?? null
}

export function pageUrlForListedApp(id: string): string | null {
  return listedApp(id)?.pageUrl ?? null
}

export function pageTestGroupForListedApp(id: string): PageTestGroup | null {
  const test = listedApp(id)?.pageTest
  if (!test) return null
  const installationId = savedInstallationId()
  return installationId ? pageTestGroup(test, installationId) : null
}

function listedCard(id: string): AppCard | null {
  return listedApp(id)?.card ?? null
}

export function titleForListedApp(id: string): string | null {
  return listedCard(id)?.title ?? null
}

export function pictureForListedApp(id: string): string | null {
  const card = listedCard(id)
  return card ? (stillsOf(card)[0] ?? null) : null
}

export function _resetAppsCatalogForTest(): void {
  cache = null
  inFlight = null
  savedList = null
  cachedAppMetadata = null
  savedAppExclusions = null
  appExclusionWrites = Promise.resolve()
  searchableAppsFailed = null
  appMetadataFailed = null
}
