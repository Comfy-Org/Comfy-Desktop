import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronState = vi.hoisted(() => ({ isPackaged: false }))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged
    }
  }
}))

import { CLOUD_CONFIG } from '../cloud/config'
import {
  HUB_ORIGIN,
  currentCatalogMediaOrigin,
  currentCatalogUrl,
  isDevCatalogMediaOverrideActive,
  isDevCatalogUrlOverrideActive,
  resolveCatalogOrigin
} from './catalogConfig'

const ORIGINAL_CATALOG_URL = process.env['COMFY_CATALOG_URL']
const ORIGINAL_MEDIA_ORIGIN = process.env['COMFY_CATALOG_MEDIA_ORIGIN']

function restoreEnv(
  name: 'COMFY_CATALOG_URL' | 'COMFY_CATALOG_MEDIA_ORIGIN',
  value?: string
): void {
  if (value === undefined) delete process.env[name]
  else process.env[name] = value
}

beforeEach(() => {
  electronState.isPackaged = false
  delete process.env['COMFY_CATALOG_URL']
  delete process.env['COMFY_CATALOG_MEDIA_ORIGIN']
})

afterEach(() => {
  restoreEnv('COMFY_CATALOG_URL', ORIGINAL_CATALOG_URL)
  restoreEnv('COMFY_CATALOG_MEDIA_ORIGIN', ORIGINAL_MEDIA_ORIGIN)
})

describe('resolveCatalogOrigin', () => {
  it('normalizes valid http and https overrides to their origin', () => {
    expect(
      resolveCatalogOrigin(
        '  http://dev-catalog.example.test:18495/some/path?x=1  ',
        CLOUD_CONFIG.issuer
      )
    ).toBe('http://dev-catalog.example.test:18495')
    expect(resolveCatalogOrigin('https://staging.example.com/', HUB_ORIGIN)).toBe(
      'https://staging.example.com'
    )
  })

  it.each([
    undefined,
    '',
    '   ',
    'not a url',
    'file:///etc/passwd',
    'javascript:alert(1)',
    'ftp://example.com',
    'https://user:pass@example.com'
  ])('falls back to the default for unusable override %j', (override) => {
    expect(resolveCatalogOrigin(override, CLOUD_CONFIG.issuer)).toBe(CLOUD_CONFIG.issuer)
  })
})

describe('currentCatalogUrl', () => {
  it('defaults to CLOUD_CONFIG.issuer when COMFY_CATALOG_URL is unset', () => {
    expect(currentCatalogUrl()).toBe(CLOUD_CONFIG.issuer)
  })

  it('uses COMFY_CATALOG_URL in unpackaged dev builds without altering CLOUD_CONFIG', () => {
    process.env['COMFY_CATALOG_URL'] = 'http://dev-catalog.example.test:18495/'
    expect(currentCatalogUrl()).toBe('http://dev-catalog.example.test:18495')
    expect(CLOUD_CONFIG.issuer).toBe('https://cloud.comfy.org')
  })

  it('ignores COMFY_CATALOG_URL in packaged production builds', () => {
    electronState.isPackaged = true
    process.env['COMFY_CATALOG_URL'] = 'http://dev-catalog.example.test:18495/'
    expect(currentCatalogUrl()).toBe(CLOUD_CONFIG.issuer)
  })
})

describe('currentCatalogMediaOrigin', () => {
  it('defaults to HUB_ORIGIN when COMFY_CATALOG_MEDIA_ORIGIN is unset', () => {
    expect(currentCatalogMediaOrigin()).toBe(HUB_ORIGIN)
  })

  it('uses COMFY_CATALOG_MEDIA_ORIGIN in unpackaged dev builds', () => {
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = 'http://dev-catalog.example.test:18495/'
    expect(currentCatalogMediaOrigin()).toBe('http://dev-catalog.example.test:18495')
  })

  it('ignores COMFY_CATALOG_MEDIA_ORIGIN in packaged production builds', () => {
    electronState.isPackaged = true
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = 'http://dev-catalog.example.test:18495/'
    expect(currentCatalogMediaOrigin()).toBe(HUB_ORIGIN)
  })
})

describe('dev override active helpers', () => {
  it('returns false when overrides are unset or unusable', () => {
    expect(isDevCatalogUrlOverrideActive()).toBe(false)
    expect(isDevCatalogMediaOverrideActive()).toBe(false)
    process.env['COMFY_CATALOG_URL'] = 'not-a-url'
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = 'file:///etc/passwd'
    expect(isDevCatalogUrlOverrideActive()).toBe(false)
    expect(isDevCatalogMediaOverrideActive()).toBe(false)
  })

  it('returns true in unpackaged dev builds when valid overrides are set', () => {
    process.env['COMFY_CATALOG_URL'] = 'http://dev-catalog.example.test:18495'
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = 'http://dev-catalog.example.test:18495'
    expect(isDevCatalogUrlOverrideActive()).toBe(true)
    expect(isDevCatalogMediaOverrideActive()).toBe(true)
  })

  it('returns false in packaged production builds even when overrides are set', () => {
    electronState.isPackaged = true
    process.env['COMFY_CATALOG_URL'] = 'http://dev-catalog.example.test:18495'
    process.env['COMFY_CATALOG_MEDIA_ORIGIN'] = 'http://dev-catalog.example.test:18495'
    expect(isDevCatalogUrlOverrideActive()).toBe(false)
    expect(isDevCatalogMediaOverrideActive()).toBe(false)
  })
})
