import type { ComfyDesktopHostBuild } from '../../types/comfyDesktopHost'

export const HOSTED_HOME_URL_ENV = 'COMFY_PRE_COMFYUI_URL'
export const HOSTED_HOME_PARTITION = 'persist:pre-comfyui'
export const HOSTED_HOME_READY_DEADLINE_MS = 3_000

export const HOSTED_HOME_EVENTS = {
  shown: 'comfy.desktop.pre_comfyui.shown',
  fallbackShown: 'comfy.desktop.pre_comfyui.fallback_shown',
  bridgeRefused: 'comfy.desktop.pre_comfyui.bridge_refused'
} as const

const PLATFORM_HOSTS: ReadonlySet<string> = new Set([
  'app.comfy.org',
  'platform.comfy.org',
  'stagingplatform.comfy.org',
  'testplatform.comfy.org'
])
const PLATFORM_PREVIEW_HOST = /^platform-[a-z0-9-]+-comfyui\.vercel\.app$/
const LOOPBACK_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', 'localhost', '[::1]'])

export function originOf(url: string): string | null {
  try {
    return new URL(url).origin
  } catch {
    return null
  }
}

export function isAllowedHostedUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol === 'https:') {
    return PLATFORM_HOSTS.has(parsed.hostname) || PLATFORM_PREVIEW_HOST.test(parsed.hostname)
  }
  return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname)
}

export function hostedHomeUrl(env: Record<string, string | undefined>): string | null {
  const url = env[HOSTED_HOME_URL_ENV]?.trim()
  return url && isAllowedHostedUrl(url) ? url : null
}

export type HostedHomeRefusal = 'unknown-sender' | 'subframe' | 'origin'

export function refusalFor(sender: {
  isHostedView: boolean
  isMainFrame: boolean
  frameUrl: string | undefined
  allowedOrigin: string
}): HostedHomeRefusal | null {
  if (!sender.isHostedView) return 'unknown-sender'
  if (!sender.isMainFrame) return 'subframe'
  return sender.frameUrl !== undefined && originOf(sender.frameUrl) === sender.allowedOrigin
    ? null
    : 'origin'
}

export const HOSTED_HOME_OPENABLE_PAGES = ['workflows', 'apps', 'assets', 'chooser'] as const
export type HostedHomeOpenablePage = (typeof HOSTED_HOME_OPENABLE_PAGES)[number]

export function isOpenablePage(page: unknown): page is HostedHomeOpenablePage {
  return (HOSTED_HOME_OPENABLE_PAGES as readonly unknown[]).includes(page)
}

export function shouldShowHostedHome(state: {
  bodyMode: string
  dashboardPage: string | null
  ready: boolean
  failed: boolean
}): boolean {
  return (
    state.ready && !state.failed && state.bodyMode === 'chooser' && state.dashboardPage === 'home'
  )
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value !== '' ? value : undefined
}

function time(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

export function toHostBuild(installation: Record<string, unknown>): ComfyDesktopHostBuild {
  const statusTag = record(installation.statusTag)
  const tagLabel = text(statusTag.label)
  const build: ComfyDesktopHostBuild = {
    id: String(installation.id),
    name: String(installation.name),
    sourceCategory: text(installation.sourceCategory) ?? 'local',
    sourceLabel: text(installation.sourceLabel) ?? '',
    version: text(installation.version),
    listPreview: text(installation.listPreview),
    statusTag: tagLabel ? { label: tagLabel, style: text(statusTag.style) ?? '' } : undefined,
    lastLaunchedAt: time(installation.lastLaunchedAt),
    lastStoppedAt: time(installation.lastStoppedAt)
  }
  return Object.fromEntries(
    Object.entries(build).filter(([, value]) => value !== undefined)
  ) as ComfyDesktopHostBuild
}
