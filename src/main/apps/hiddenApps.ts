import { stillsOf } from '@comfyorg/desktop-host-contract/src/shared/appStills'
import { noAppTags, parseAppTags } from '@comfyorg/desktop-host-contract/src/shared/appTags'
import type { AppTags } from '@comfyorg/desktop-host-contract/src/shared/appTags'
import {
  APP_ID_PATTERN,
  isInAppsScope
} from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import type { AppsLocation } from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import { badgesFrom } from '@comfyorg/desktop-host-contract/src/shared/catalogBadges'
import type {
  AppBadge,
  HiddenAppCard,
  HiddenAppOpening,
  HiddenAppPage,
  HiddenAppReason,
  HiddenAppStage,
  HiddenAppsList
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { CLOUD_CONFIG } from '../cloud/config'
import { getCloudSession } from '../devplatform/session'
import { listApps } from './appsCatalog'
import { currentAppsLocation } from './appsConfig'
import { isStaffAccount, parseStaffDraftPage } from './draftApps'
import type { DraftLink, SignedInAccount } from './draftApps'
import { cloudIdentity, signedInAccount } from './draftLinks'
import { inTurns, readCapped, stillDataUrl } from './stillPictures'

export const NO_HIDDEN_APPS: HiddenAppsList = Object.freeze({ apps: [] })

const CATALOG_BASE = `${CLOUD_CONFIG.apiBase}/v1/catalog`
const PAGE_LIMIT = 100
const MAX_PAGES = 10
const MAX_HIDDEN_APPS = 200
const MAX_TEXT_LENGTH = 1000
const CACHE_TTL_MS = 2 * 60 * 1000
const REFUSED_TTL_MS = 30 * 1000
const RETRY_TTL_MS = 30 * 1000
const REQUEST_TIMEOUT_MS = 8_000
const REFUSED_STATUSES: ReadonlySet<number> = new Set([401, 403])
const NO_ROUTE_STATUS = 404
const MISSING_PAGE_STATUSES: ReadonlySet<number> = new Set([404, 410])
const PICTURE_PATH = /^\/staff-apps\/[0-9a-f-]{36}\/picture\/[0-9a-f-]{36}$/i
// eslint-disable-next-line desktop/product-link-utm
const HUB_ORIGIN = 'https://comfy.org'
const HUB_PAGE_PATH = /^\/hub(?:\/[A-Za-z0-9_-][A-Za-z0-9._-]*)+\/?$/
const MAX_HUB_PAGE_LENGTH = 300
const MAX_APP_JSON_BYTES = 16 * 1024

export interface HiddenAppsDeps {
  signedInAccount: () => Promise<SignedInAccount | null>
  accessToken: () => Promise<string | null>
  cloudIdentity: () => string | null
  publishedAppIds: () => Promise<readonly string[]>
  fetch: (url: string, init: RequestInit) => Promise<Response>
  now: () => number
}

interface HiddenApp {
  card: HiddenAppCard
  pageUrl: string | null
  draft: DraftLink | null
  hubPageUrl: string | null
}

interface CatalogRow {
  slug: string
  title: string
  description: string
  badges: AppBadge[] | null
  reasons: HiddenAppReason[]
  picturePath: string | null
  draft: DraftLink | null
  hubPageUrl: string | null
  onAppsTab: boolean
}

interface CheckedApp {
  app: HiddenApp
  checked: boolean
}

type Loaded =
  | { kind: 'listed'; apps: HiddenApp[]; checked: boolean }
  | { kind: 'refused' }
  | { kind: 'no_route' }
  | { kind: 'unavailable' }

interface CacheEntry {
  owner: string
  expiresAt: number
  apps: HiddenApp[]
  stale: boolean
}

const defaultDeps: HiddenAppsDeps = {
  signedInAccount,
  accessToken: () => getCloudSession().getGrantAccessToken(),
  cloudIdentity,
  publishedAppIds: async () => (await listApps()).map((app) => app.id),
  fetch: (url, init) => fetch(url, init),
  now: () => Date.now()
}

let cache: CacheEntry | null = null
let inFlight: {
  owner: string
  generation: number
  request: Promise<CacheEntry | null>
} | null = null
let generation = 0

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function text(value: unknown): string {
  return typeof value === 'string' && value.length <= MAX_TEXT_LENGTH ? value.trim() : ''
}

function reasonsOf(row: JsonRecord): HiddenAppReason[] {
  const reasons: HiddenAppReason[] = []
  if (row.enabled === false) reasons.push('off')
  if (row.status === 'not_live') reasons.push('draft')
  if (row.on_desktop === false) reasons.push('hub_only')
  if (row.status === 'unpublished') reasons.push('unpublished')
  return reasons
}

function pictureOf(row: JsonRecord): string | null {
  return typeof row.picture === 'string' && PICTURE_PATH.test(row.picture) ? row.picture : null
}

export function hubPageUrlOf(path: unknown): string | null {
  if (typeof path !== 'string' || path.length > MAX_HUB_PAGE_LENGTH || !HUB_PAGE_PATH.test(path)) {
    return null
  }
  const url = new URL(path, HUB_ORIGIN)
  return url.origin === HUB_ORIGIN && url.pathname === path ? url.href : null
}

function toCatalogRow(entry: unknown, onAppsTab: ReadonlySet<string>): CatalogRow | null {
  const row = asRecord(entry)
  if (!row) return null
  const slug = text(row.slug)
  if (!APP_ID_PATTERN.test(slug)) return null
  const reasons = reasonsOf(row)
  const uid = text(row.uid)
  return {
    slug,
    title: text(row.title) || slug,
    description: text(row.description),
    badges: badgesFrom(row.badges),
    reasons,
    picturePath: pictureOf(row),
    draft: parseStaffDraftPage(row.draft_page, slug),
    hubPageUrl: reasons.includes('hub_only') ? hubPageUrlOf(row.hub_page) : null,
    onAppsTab: onAppsTab.has(slug) || (uid !== '' && onAppsTab.has(uid))
  }
}

function openingOf(row: CatalogRow, page: HiddenAppPage): HiddenAppOpening | null {
  if (page !== 'missing') return null
  if (row.draft) return 'draft'
  return row.hubPageUrl ? 'hub' : null
}

function stageOf(row: CatalogRow, page: HiddenAppPage): HiddenAppStage {
  if (row.onAppsTab) return 'production'
  if (page === 'missing' && row.draft) return 'test'
  if (page === 'live') return 'staging'
  return 'off'
}

function catalogRows(entries: readonly unknown[], published: readonly string[]): CatalogRow[] {
  const onAppsTab = new Set(published)
  const seen = new Set<string>()
  const rows: CatalogRow[] = []
  for (const entry of entries) {
    const row = toCatalogRow(entry, onAppsTab)
    if (!row || seen.has(row.slug)) continue
    seen.add(row.slug)
    rows.push(row)
    if (rows.length === MAX_HIDDEN_APPS) break
  }
  return rows
}

export function hiddenPageUrlOf(slug: string, location: AppsLocation): string | null {
  const url = new URL(`/apps/${slug}/desktop.html`, location.origin).href
  return isInAppsScope(location, url) ? url : null
}

function appJsonAt(origin: string, slug: string): string | null {
  const url = new URL(`/apps/${slug}/app.json`, origin)
  return url.protocol === 'https:' ? url.href : null
}

function appJsonUrlOf(
  row: CatalogRow,
  stage: HiddenAppStage,
  location: AppsLocation
): string | null {
  if (stage === 'test') return row.draft ? appJsonAt(row.draft.origin, row.slug) : null
  if (stage === 'off') return null
  const url = appJsonAt(location.origin, row.slug)
  return url && isInAppsScope(location, url) ? url : null
}

function staffAppsUrl(cursor: string | null): string {
  const url = new URL(`${CATALOG_BASE}/staff-apps`)
  url.searchParams.set('limit', String(PAGE_LIMIT))
  if (cursor) url.searchParams.set('cursor', cursor)
  return url.href
}

function authorized(token: string): RequestInit {
  return {
    headers: { Authorization: `Bearer ${token}` },
    redirect: 'error',
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
  }
}

async function readCatalogRows(
  token: string,
  deps: HiddenAppsDeps
): Promise<unknown[] | 'refused' | 'no_route' | 'unavailable'> {
  const rows: unknown[] = []
  let cursor: string | null = null
  for (let page = 0; page < MAX_PAGES; page++) {
    const response = await deps.fetch(staffAppsUrl(cursor), authorized(token))
    if (REFUSED_STATUSES.has(response.status)) return 'refused'
    if (response.status === NO_ROUTE_STATUS) return 'no_route'
    if (!response.ok) return 'unavailable'
    const body = asRecord(await response.json().catch(() => null))
    if (!body || !Array.isArray(body.items)) return 'unavailable'
    rows.push(...(body.items as unknown[]))
    cursor =
      body.has_more === true && typeof body.next_cursor === 'string' ? body.next_cursor : null
    if (!cursor) return rows
  }
  return rows
}

function isRedirect(response: Response): boolean {
  return response.type === 'opaqueredirect' || (response.status >= 300 && response.status < 400)
}

async function checkPage(pageUrl: string, deps: HiddenAppsDeps): Promise<HiddenAppPage> {
  try {
    const response = await deps.fetch(pageUrl, {
      method: 'HEAD',
      redirect: 'manual',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    if (response.status === 200) return 'live'
    if (MISSING_PAGE_STATUSES.has(response.status) || isRedirect(response)) return 'missing'
    return 'unchecked'
  } catch {
    return 'unchecked'
  }
}

function pageKnownBefore(address: string, previous: HiddenApp | undefined): HiddenAppPage {
  if (previous?.card.page === 'live') return previous.pageUrl === address ? 'live' : 'unchecked'
  return previous?.card.page ?? 'unchecked'
}

async function tagsOf(address: string | null, deps: HiddenAppsDeps): Promise<AppTags> {
  if (!address) return noAppTags()
  try {
    const response = await deps.fetch(address, {
      redirect: 'error',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS)
    })
    const declared = Number(response.headers.get('content-length') ?? 0)
    if (!response.ok || declared > MAX_APP_JSON_BYTES) {
      void response.body?.cancel().catch(() => {})
      return noAppTags()
    }
    const bytes = await readCapped(response, MAX_APP_JSON_BYTES)
    return bytes ? parseAppTags(JSON.parse(new TextDecoder().decode(bytes))) : noAppTags()
  } catch {
    return noAppTags()
  }
}

async function stillOf(src: string, token: string, deps: HiddenAppsDeps): Promise<string | null> {
  try {
    return await stillDataUrl(await deps.fetch(`${CATALOG_BASE}${src}`, authorized(token)))
  } catch {
    return null
  }
}

async function hiddenAppOf(
  row: CatalogRow,
  token: string,
  location: AppsLocation,
  previous: HiddenApp | undefined,
  deps: HiddenAppsDeps
): Promise<CheckedApp> {
  const address = hiddenPageUrlOf(row.slug, location)
  const [checkedPage, still] = await Promise.all([
    address ? checkPage(address, deps) : Promise.resolve<HiddenAppPage>('missing'),
    row.picturePath ? stillOf(row.picturePath, token, deps) : Promise.resolve(null)
  ])
  const checked = checkedPage !== 'unchecked'
  const page = checked || !address ? checkedPage : pageKnownBefore(address, previous)
  const opens = openingOf(row, page)
  const stage = stageOf(row, page)
  const tags = await tagsOf(appJsonUrlOf(row, stage, location), deps)
  return {
    checked,
    app: {
      pageUrl: page === 'live' ? address : null,
      draft: opens === 'draft' ? row.draft : null,
      hubPageUrl: opens === 'hub' ? row.hubPageUrl : null,
      card: {
        id: row.slug,
        title: row.title,
        description: row.description,
        covers: still ? [{ url: still, stillUrl: still }] : [],
        ...(row.badges && { badges: row.badges }),
        reasons: row.reasons,
        page,
        stage,
        tags,
        ...(opens ? { opens } : {})
      }
    }
  }
}

function previousAppsOf(owner: string): Map<string, HiddenApp> {
  const apps = cache?.owner === owner ? cache.apps : []
  return new Map(apps.map((app) => [app.card.id, app]))
}

async function loadFor(owner: string, deps: HiddenAppsDeps): Promise<Loaded | null> {
  if (!isStaffAccount(await deps.signedInAccount())) return null
  const token = await deps.accessToken()
  if (!token || deps.cloudIdentity() !== owner) return null
  try {
    const entries = await readCatalogRows(token, deps)
    if (typeof entries === 'string') return { kind: entries }
    const rows = catalogRows(entries, await deps.publishedAppIds())
    const location = currentAppsLocation()
    const previous = previousAppsOf(owner)
    const checkedApps = await inTurns(rows, (row) =>
      hiddenAppOf(row, token, location, previous.get(row.slug), deps)
    )
    return {
      kind: 'listed',
      apps: checkedApps.map(({ app }) => app),
      checked: checkedApps.every(({ checked }) => checked)
    }
  } catch {
    return { kind: 'unavailable' }
  }
}

function cacheAfter(owner: string, loaded: Loaded, now: number): CacheEntry {
  switch (loaded.kind) {
    case 'listed':
      return {
        owner,
        expiresAt: now + (loaded.checked ? CACHE_TTL_MS : RETRY_TTL_MS),
        apps: loaded.apps,
        stale: !loaded.checked
      }
    case 'refused':
      return { owner, expiresAt: now + REFUSED_TTL_MS, apps: [], stale: false }
    case 'no_route':
      return { owner, expiresAt: Number.POSITIVE_INFINITY, apps: [], stale: false }
    case 'unavailable':
      return {
        owner,
        expiresAt: now + RETRY_TTL_MS,
        apps: cache?.owner === owner ? cache.apps : [],
        stale: true
      }
  }
}

function startLoading(owner: string, deps: HiddenAppsDeps): Promise<CacheEntry | null> {
  const startedIn = generation
  const request = loadFor(owner, deps)
    .then((loaded) => {
      const current = startedIn === generation && deps.cloudIdentity() === owner
      if (!loaded || !current) return null
      cache = cacheAfter(owner, loaded, deps.now())
      return cache
    })
    .finally(() => {
      if (inFlight?.request === request) inFlight = null
    })
  inFlight = { owner, generation: startedIn, request }
  return request
}

function listOf(entry: CacheEntry | null): HiddenAppsList {
  if (!entry || (entry.apps.length === 0 && !entry.stale)) return NO_HIDDEN_APPS
  const apps = entry.apps.map((app) => app.card)
  return entry.stale ? { apps, stale: true } : { apps }
}

export async function listHiddenApps(deps: HiddenAppsDeps = defaultDeps): Promise<HiddenAppsList> {
  const owner = deps.cloudIdentity()
  if (owner === null) {
    forgetHiddenApps()
    return NO_HIDDEN_APPS
  }
  if (cache && cache.owner !== owner) forgetHiddenApps()
  if (cache && deps.now() < cache.expiresAt) return listOf(cache)
  const askedIn = generation
  const pending =
    inFlight?.owner === owner && inFlight.generation === askedIn
      ? inFlight.request
      : startLoading(owner, deps)
  const entry = await pending
  const current = askedIn === generation && deps.cloudIdentity() === owner
  return current ? listOf(entry) : NO_HIDDEN_APPS
}

function currentHiddenApp(id: string, deps: HiddenAppsDeps): HiddenApp | null {
  if (!cache || cache.owner !== deps.cloudIdentity()) return null
  return cache.apps.find((app) => app.card.id === id) ?? null
}

export function pageUrlForHiddenApp(id: string, deps: HiddenAppsDeps = defaultDeps): string | null {
  const pageUrl = currentHiddenApp(id, deps)?.pageUrl ?? null
  return pageUrl && isInAppsScope(currentAppsLocation(), pageUrl) ? pageUrl : null
}

export function draftForHiddenApp(
  id: unknown,
  deps: HiddenAppsDeps = defaultDeps
): DraftLink | null {
  return typeof id === 'string' ? (currentHiddenApp(id, deps)?.draft ?? null) : null
}

export async function hubPageForHiddenApp(
  id: unknown,
  deps: HiddenAppsDeps = defaultDeps
): Promise<string | null> {
  if (typeof id !== 'string') return null
  const owner = deps.cloudIdentity()
  const app = currentHiddenApp(id, deps)
  if (owner === null || !app?.hubPageUrl) return null
  if (!isStaffAccount(await deps.signedInAccount())) return null
  return deps.cloudIdentity() === owner && currentHiddenApp(id, deps) === app
    ? app.hubPageUrl
    : null
}

export function titleForHiddenApp(id: string, deps: HiddenAppsDeps = defaultDeps): string | null {
  return currentHiddenApp(id, deps)?.card.title ?? null
}

export function pictureForHiddenApp(id: string, deps: HiddenAppsDeps = defaultDeps): string | null {
  const app = currentHiddenApp(id, deps)
  return app ? (stillsOf(app.card)[0] ?? null) : null
}

export function forgetHiddenApps(): void {
  generation += 1
  cache = null
  inFlight = null
}
