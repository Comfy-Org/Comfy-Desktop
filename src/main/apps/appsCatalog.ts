import { app as electronApp, net, session } from 'electron'
import path from 'path'

import { stillsOf } from '@comfyorg/desktop-host-contract/src/shared/appStills'
import {
  APP_ID_PATTERN,
  isAppsListUrl,
  isInAppsScope
} from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import type { AppsLocation } from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import type {
  AppBadge,
  AppBadgeStyle,
  AppBadgeWords,
  AppCard,
  AppCover
} from '@comfyorg/desktop-host-contract/src/types/ipc'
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
const MAX_APPS = 200
const MAX_TEXT_LENGTH = 4096
const BADGE_STYLES: readonly AppBadgeStyle[] = ['crown', 'chip', 'label']
const MAX_BADGES = 4
const MAX_BADGE_TEXT_LENGTH = 24
const MAX_BADGE_DESCRIPTION_LENGTH = 160
const MAX_COVERS = 24
const MAX_LISTED_COVERS = 200

interface ListedApp {
  card: AppCard
  pageUrl: string
  pageTest?: PageTest
}

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH) return null
  return value.trim() || null
}

function resolved(value: unknown, base: string): URL | null {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH) return null
  try {
    return new URL(value, base)
  } catch {
    return null
  }
}

export function appsListUrl(location: AppsLocation): string {
  return new URL(LIST_FILE, location.url).toString()
}

function coverUrlFor(cover: unknown, location: AppsLocation): string | null {
  if (typeof cover !== 'string' || !cover.trim()) return null
  const url = resolved(cover, location.url)
  return url && url.origin === location.origin ? url.href : null
}

function coverFor(entry: unknown, location: AppsLocation): AppCover | null {
  const record = asRecord(entry)
  const url = coverUrlFor(record?.cover, location)
  return url ? { url, stillUrl: coverUrlFor(record?.still, location) } : null
}

function coversFor(record: JsonRecord, location: AppsLocation): AppCover[] {
  const listed = Array.isArray(record.covers) ? record.covers.slice(0, MAX_LISTED_COVERS) : []
  const covers: AppCover[] = []
  for (const entry of listed) {
    if (covers.length >= MAX_COVERS) break
    const cover = coverFor(entry, location)
    if (cover && !covers.some((kept) => kept.url === cover.url)) covers.push(cover)
  }
  if (covers.length > 0) return covers
  const own = coverFor(record, location)
  return own ? [own] : []
}

function pageUrlFor(id: string, page: unknown, location: AppsLocation): string | null {
  const url = page === undefined ? resolved(`#/${id}`, location.url) : resolved(page, location.url)
  if (!url || !isInAppsScope(location, url.href) || isAppsListUrl(location, url.href)) return null
  return url.href
}

function isListFile(url: string, location: AppsLocation): boolean {
  const { origin, pathname } = new URL(url)
  return `${origin}${pathname}` === appsListUrl(location)
}

function variantPageUrlFor(id: string, page: string, location: AppsLocation): string | null {
  const url = pageUrlFor(id, page, location)
  return url && !isListFile(url, location) ? url : null
}

function textWithin(value: unknown, maxLength: number): string | null {
  const words = text(value)
  return words && words.length <= maxLength ? words : null
}

function badgeWords(value: unknown, maxLength: number): AppBadgeWords | null {
  const record = asRecord(value)
  const en = textWithin(record?.en, maxLength)
  if (!en) return null
  const zh = textWithin(record?.['zh-CN'], maxLength)
  return zh ? { en, 'zh-CN': zh } : { en }
}

function isBadgeStyle(value: unknown): value is AppBadgeStyle {
  return BADGE_STYLES.some((style) => style === value)
}

function toBadge(entry: unknown): AppBadge | null {
  const record = asRecord(entry)
  const id = text(record?.id)
  const style = record?.style
  const words = badgeWords(record?.text, MAX_BADGE_TEXT_LENGTH)
  if (!id || !APP_ID_PATTERN.test(id) || !isBadgeStyle(style) || !words) return null
  const description = badgeWords(record?.description, MAX_BADGE_DESCRIPTION_LENGTH)
  return description ? { id, style, text: words, description } : { id, style, text: words }
}

function badgesFrom(value: unknown): AppBadge[] | null {
  if (!Array.isArray(value)) return null
  const seen = new Set<string>()
  const badges: AppBadge[] = []
  for (const entry of value) {
    const badge = toBadge(entry)
    if (!badge || seen.has(badge.id)) continue
    seen.add(badge.id)
    badges.push(badge)
    if (badges.length === MAX_BADGES) break
  }
  return badges
}

export function toListedApp(entry: unknown, location: AppsLocation): ListedApp | null {
  const record = asRecord(entry)
  const id = text(record?.id)
  const title = text(record?.title)
  if (!record || !id || !title || !APP_ID_PATTERN.test(id)) return null
  const pageUrl = pageUrlFor(id, record.page, location)
  if (!pageUrl) return null
  const badges = badgesFrom(record.badges)
  const coverPlayback = record.cover_playback === 'always' ? 'always' : null
  const pageTest = parsePageTest(record.page_test, (page) => variantPageUrlFor(id, page, location))
  return {
    pageUrl,
    ...(pageTest && { pageTest }),
    card: {
      id,
      title,
      description: text(record.blurb) ?? '',
      covers: coversFor(record, location),
      ...(badges && { badges }),
      ...(coverPlayback && { coverPlayback })
    }
  }
}

export function parseAppsList(raw: unknown, location: AppsLocation): ListedApp[] {
  if (!Array.isArray(raw)) throw new Error('The apps list is not a list')
  const seen = new Set<string>()
  const apps: ListedApp[] = []
  for (const entry of raw.slice(0, MAX_APPS)) {
    const app = toListedApp(entry, location)
    if (!app || seen.has(app.card.id)) continue
    seen.add(app.card.id)
    apps.push(app)
  }
  return apps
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
}
