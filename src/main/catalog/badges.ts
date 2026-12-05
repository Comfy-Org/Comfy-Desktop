import { APP_ID_PATTERN } from '@comfyorg/desktop-host-contract/src/shared/appsLocation'
import type {
  AppBadge,
  AppBadgeStyle,
  AppBadgeWords
} from '@comfyorg/desktop-host-contract/src/types/ipc'

const MAX_TEXT_LENGTH = 4096
const BADGE_STYLES: readonly AppBadgeStyle[] = ['crown', 'chip', 'label']
const MAX_BADGES = 4
const MAX_BADGE_TEXT_LENGTH = 24
const MAX_BADGE_DESCRIPTION_LENGTH = 160

type JsonRecord = Record<string, unknown>

function asRecord(value: unknown): JsonRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as JsonRecord) : null
}

function text(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > MAX_TEXT_LENGTH) return null
  return value.trim() || null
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

export function badgesFrom(value: unknown): AppBadge[] | null {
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
