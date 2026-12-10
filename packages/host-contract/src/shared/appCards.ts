import type { AppCard, AppCover } from '../types/ipc'
import { APP_ID_PATTERN, isAppsListUrl, isInAppsScope } from './appsLocation'
import type { AppsLocation } from './appsLocation'
import { badgesFrom } from './catalogBadges'

const MAX_APPS = 200
const MAX_TEXT_LENGTH = 4096
const MAX_COVERS = 24
const MAX_LISTED_COVERS = 200

export interface AppCardEntry {
  card: AppCard
  pageUrl: string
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

export function appPageUrl(id: string, page: unknown, location: AppsLocation): string | null {
  const url = page === undefined ? resolved(`#/${id}`, location.url) : resolved(page, location.url)
  if (!url || !isInAppsScope(location, url.href) || isAppsListUrl(location, url.href)) return null
  return url.href
}

export function appCardEntry(entry: unknown, location: AppsLocation): AppCardEntry | null {
  const record = asRecord(entry)
  const id = text(record?.id)
  const title = text(record?.title)
  if (!record || !id || !title || !APP_ID_PATTERN.test(id)) return null
  const pageUrl = appPageUrl(id, record.page, location)
  if (!pageUrl) return null
  const badges = badgesFrom(record.badges)
  const coverPlayback = record.cover_playback === 'always' ? 'always' : null
  return {
    pageUrl,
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

export function appsListEntries<T extends { card: AppCard }>(
  list: unknown[],
  read: (entry: unknown) => T | null
): T[] {
  const seen = new Set<string>()
  const apps: T[] = []
  for (const entry of list.slice(0, MAX_APPS)) {
    const app = read(entry)
    if (!app || seen.has(app.card.id)) continue
    seen.add(app.card.id)
    apps.push(app)
  }
  return apps
}

export function appCardEntries(list: unknown, location: AppsLocation): AppCardEntry[] {
  if (!Array.isArray(list)) return []
  return appsListEntries(list, (entry) => appCardEntry(entry, location))
}
