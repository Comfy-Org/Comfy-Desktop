import { app } from 'electron'

import { CLOUD_CONFIG } from '../cloud/config'

// eslint-disable-next-line desktop/product-link-utm
export const HUB_ORIGIN = 'https://comfy.org'

function isPackagedApp(): boolean {
  return Boolean(app?.isPackaged)
}

function parseOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username !== '' || url.password !== '') return null
    return url.origin
  } catch {
    return null
  }
}

export function resolveCatalogOrigin(override: string | undefined, fallback: string): string {
  return parseOrigin(override) ?? fallback
}

function devEnvOrigin(name: string, fallback: string): string {
  if (isPackagedApp()) return fallback
  return resolveCatalogOrigin(process.env[name], fallback)
}

export function currentCatalogUrl(): string {
  return devEnvOrigin('COMFY_CATALOG_URL', CLOUD_CONFIG.issuer)
}

export function currentCatalogMediaOrigin(): string {
  return devEnvOrigin('COMFY_CATALOG_MEDIA_ORIGIN', HUB_ORIGIN)
}

export function isDevCatalogUrlOverrideActive(): boolean {
  return !isPackagedApp() && parseOrigin(process.env['COMFY_CATALOG_URL']) !== null
}

export function isDevCatalogMediaOverrideActive(): boolean {
  return !isPackagedApp() && parseOrigin(process.env['COMFY_CATALOG_MEDIA_ORIGIN']) !== null
}
