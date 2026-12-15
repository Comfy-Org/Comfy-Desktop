import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseTemplateSearchMode,
  type TemplateSearchConfig
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'

const electronState = vi.hoisted(() => ({ isPackaged: false }))
const opsState = vi.hoisted(() => ({
  liveValue: {
    enabled: false,
    mode: 'off',
    templateOpenMode: 'direct_no_download',
    showMoreRelated: 'collapsed'
  } as TemplateSearchConfig,
  savedValue: undefined as TemplateSearchConfig | undefined
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged
    }
  }
}))

vi.mock('../lib/opsFlag', () => ({
  makeOpsFlag: () => ({
    init: vi.fn(async () => {}),
    get: vi.fn(async () => opsState.liveValue),
    getLive: vi.fn(async () => opsState.liveValue),
    saved: vi.fn(() => opsState.savedValue),
    refresh: vi.fn(async () => {}),
    _resetForTest: vi.fn(() => {
      opsState.liveValue = {
        enabled: false,
        mode: 'off',
        templateOpenMode: 'direct_no_download',
        showMoreRelated: 'collapsed'
      }
      opsState.savedValue = undefined
    })
  })
}))

import {
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_OPEN_MODE,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_FORCE_ENV,
  TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_OPEN_MODE_ENV,
  TEMPLATE_SEARCH_SAVED_MAX_AGE_MS,
  TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV,
  _resetTemplateSearchFlagForTest,
  getTemplateSearchConfig,
  initTemplateSearchFlag,
  isTemplateSearchFlagEnabled,
  parseTemplateSearchConfig,
  parseTemplateSearchFlagPayload,
  parseTemplateSearchFlagValue,
  parseTemplateSearchModePayload,
  parseTemplateSearchShowMoreRelatedPayload,
  peekTemplateSearchConfig,
  peekTemplateSearchFlagEnabled
} from './templateSearchFlag'

const ORIGINAL_FORCE = process.env[TEMPLATE_SEARCH_FORCE_ENV]
const ORIGINAL_SEARCH_MODE = process.env[TEMPLATE_SEARCH_MODE_ENV]
const ORIGINAL_MODE = process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV]
const ORIGINAL_SHOW_MORE = process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV]

beforeEach(() => {
  electronState.isPackaged = false
  opsState.liveValue = {
    enabled: false,
    mode: 'off',
    templateOpenMode: 'direct_no_download',
    showMoreRelated: 'collapsed'
  }
  opsState.savedValue = undefined
  delete process.env[TEMPLATE_SEARCH_FORCE_ENV]
  delete process.env[TEMPLATE_SEARCH_MODE_ENV]
  delete process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV]
  delete process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV]
  _resetTemplateSearchFlagForTest()
})

afterEach(() => {
  if (ORIGINAL_FORCE === undefined) delete process.env[TEMPLATE_SEARCH_FORCE_ENV]
  else process.env[TEMPLATE_SEARCH_FORCE_ENV] = ORIGINAL_FORCE
  if (ORIGINAL_SEARCH_MODE === undefined) delete process.env[TEMPLATE_SEARCH_MODE_ENV]
  else process.env[TEMPLATE_SEARCH_MODE_ENV] = ORIGINAL_SEARCH_MODE
  if (ORIGINAL_MODE === undefined) delete process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV]
  else process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV] = ORIGINAL_MODE
  if (ORIGINAL_SHOW_MORE === undefined) delete process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV]
  else process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV] = ORIGINAL_SHOW_MORE
})

describe('templateSearchFlag (desktop_template_search_v1)', () => {
  it('uses the canonical desktop_template_search_v1 PostHog key and defaults to disabled direct_no_download + collapsed', async () => {
    expect(TEMPLATE_SEARCH_FLAG_KEY).toBe('desktop_template_search_v1')
    expect(DEFAULT_TEMPLATE_SEARCH_MODE).toBe('off')
    expect(DEFAULT_TEMPLATE_SEARCH_OPEN_MODE).toBe('direct_no_download')
    expect(DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED).toBe('collapsed')
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: false,
      mode: 'off',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
    expect(peekTemplateSearchConfig()).toEqual({
      enabled: false,
      mode: 'off',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
  })

  it('parses boolean and multivariate treatment/control variants and expires stale saved flags', () => {
    expect(parseTemplateSearchFlagValue(true)).toBe(true)
    expect(parseTemplateSearchFlagValue('on')).toBe(true)
    expect(parseTemplateSearchFlagValue('treatment')).toBe(true)
    expect(parseTemplateSearchFlagValue('semantic_v1')).toBe(true)
    expect(parseTemplateSearchFlagValue(false)).toBe(false)
    expect(parseTemplateSearchFlagValue('off')).toBe(false)
    expect(parseTemplateSearchFlagValue('control')).toBe(false)
    expect(parseTemplateSearchFlagValue('legacy_client')).toBe(false)

    const expiredAt = Date.now() - TEMPLATE_SEARCH_SAVED_MAX_AGE_MS - 1000
    expect(parseTemplateSearchFlagValue(true, expiredAt)).toBeUndefined()
    expect(
      parseTemplateSearchConfig(true, { template_open_mode: 'options_sidebar' }, expiredAt)
    ).toBeUndefined()
  })

  it('parses PostHog JSON payloads for template_open_mode and show_more_related with safe defaults', () => {
    expect(parseTemplateSearchFlagPayload(undefined)).toBe('direct_no_download')
    expect(parseTemplateSearchFlagPayload(null)).toBe('direct_no_download')
    expect(parseTemplateSearchFlagPayload({})).toBe('direct_no_download')
    expect(parseTemplateSearchFlagPayload({ template_open_mode: 'confirm_download_size' })).toBe(
      'confirm_download_size'
    )
    expect(parseTemplateSearchFlagPayload({ open_mode: 'options_sidebar' })).toBe('options_sidebar')
    expect(
      parseTemplateSearchFlagPayload(JSON.stringify({ template_open_mode: 'options_sidebar' }))
    ).toBe('options_sidebar')
    expect(parseTemplateSearchFlagPayload({ template_open_mode: 'invalid_mode' })).toBe(
      'direct_no_download'
    )
    expect(parseTemplateSearchFlagPayload('{not-json')).toBe('direct_no_download')

    expect(parseTemplateSearchShowMoreRelatedPayload(undefined)).toBe('collapsed')
    expect(parseTemplateSearchShowMoreRelatedPayload({ show_more_related: 'visible' })).toBe(
      'visible'
    )
    expect(parseTemplateSearchShowMoreRelatedPayload({ show_more_related: 'hidden' })).toBe(
      'hidden'
    )
    expect(
      parseTemplateSearchShowMoreRelatedPayload(JSON.stringify({ show_more_related: 'visible' }))
    ).toBe('visible')
    expect(parseTemplateSearchShowMoreRelatedPayload({ show_more_related: 'bogus' })).toBe(
      'collapsed'
    )

    expect(parseTemplateSearchConfig(true, undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
    expect(parseTemplateSearchConfig(false, undefined)).toEqual({
      enabled: false,
      mode: 'off',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
    expect(parseTemplateSearchConfig(false, { mode: 'lexical' })).toEqual({
      enabled: true,
      mode: 'lexical',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
    expect(parseTemplateSearchConfig(true, { search_mode: 'lexical' })).toEqual({
      enabled: true,
      mode: 'lexical',
      templateOpenMode: 'direct_no_download',
      showMoreRelated: 'collapsed'
    })
    expect(parseTemplateSearchMode('LEXICAL')).toBe('lexical')
    expect(parseTemplateSearchMode('bogus')).toBeNull()
    expect(parseTemplateSearchModePayload({ mode: 'semantic' })).toBe('semantic')
    expect(
      parseTemplateSearchConfig('treatment', {
        template_open_mode: 'confirm_download_size',
        show_more_related: 'hidden'
      })
    ).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'confirm_download_size',
      showMoreRelated: 'hidden'
    })
  })

  it('honors COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE, COMFY_DESKTOP_TEMPLATE_SEARCH_MODE, COMFY_DESKTOP_TEMPLATE_OPEN_MODE, and COMFY_DESKTOP_TEMPLATE_SEARCH_SHOW_MORE_RELATED in unpackaged dev builds only', async () => {
    process.env[TEMPLATE_SEARCH_FORCE_ENV] = '1'
    process.env[TEMPLATE_SEARCH_OPEN_MODE_ENV] = 'confirm_download_size'
    process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV] = 'visible'
    expect(await isTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchFlagEnabled()).toBe(true)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'confirm_download_size',
      showMoreRelated: 'visible'
    })
    expect(peekTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'confirm_download_size',
      showMoreRelated: 'visible'
    })

    process.env[TEMPLATE_SEARCH_MODE_ENV] = 'lexical'
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'lexical',
      templateOpenMode: 'confirm_download_size',
      showMoreRelated: 'visible'
    })

    electronState.isPackaged = true
    opsState.liveValue = {
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'options_sidebar',
      showMoreRelated: 'hidden'
    }
    await initTemplateSearchFlag({ distinctId: 'dev-1' })
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'semantic',
      templateOpenMode: 'options_sidebar',
      showMoreRelated: 'hidden'
    })
  })
})
