import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseTemplateSearchMode,
  type TemplateSearchConfig
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'

const electronState = vi.hoisted(() => ({ isPackaged: false }))
const experimentMocks = vi.hoisted(() => ({
  recordExposure: vi.fn(),
  flags: new Map<string, string | boolean>(),
  payloads: new Map<string, unknown>()
}))
const opsState = vi.hoisted(() => ({
  liveValue: {
    config: {
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    } as TemplateSearchConfig,
    enrolled: false
  },
  savedValue: undefined as { config: TemplateSearchConfig; enrolled: boolean } | undefined
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged
    }
  }
}))

vi.mock('../lib/experiments', () => ({
  recordExposure: experimentMocks.recordExposure,
  getFlag: (key: string) => experimentMocks.flags.get(key),
  getFlagPayload: (key: string) => experimentMocks.payloads.get(key)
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
        config: {
          enabled: false,
          mode: 'off',
          popoverLayout: 'off',
          promptPrefillEnabled: false,
          badHwFitMode: 'badge',
          showMoreRelated: 'visible'
        },
        enrolled: false
      }
      opsState.savedValue = undefined
    })
  })
}))

import {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED,
  LEGACY_TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_FORCE_ENV,
  TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV,
  TEMPLATE_SEARCH_PROMPT_PREFILL_ENV,
  TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY,
  TEMPLATE_SEARCH_SAVED_MAX_AGE_MS,
  TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV,
  _resetTemplateSearchFlagForTest,
  getTemplateSearchConfig,
  initTemplateSearchFlag,
  isTemplateSearchEnrolled,
  isTemplateSearchFlagEnabled,
  parseTemplateSearchBadHwFitModePayload,
  parseTemplateSearchConfig,
  parseTemplateSearchFlagValue,
  parseTemplateSearchModePayload,
  parseTemplateSearchPopoverLayoutPayload,
  parseTemplateSearchPromptPrefillPayload,
  parseTemplateSearchShowMoreRelatedPayload,
  peekTemplateSearchConfig,
  peekTemplateSearchEnrolled,
  peekTemplateSearchFlagEnabled
} from './templateSearchFlag'

const ENV_KEYS = [
  TEMPLATE_SEARCH_FORCE_ENV,
  TEMPLATE_SEARCH_MODE_ENV,
  LEGACY_TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV,
  TEMPLATE_SEARCH_PROMPT_PREFILL_ENV,
  TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV,
  TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV
] as const

const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

beforeEach(() => {
  electronState.isPackaged = false
  experimentMocks.flags.clear()
  experimentMocks.payloads.clear()
  experimentMocks.recordExposure.mockClear()
  opsState.liveValue = {
    config: {
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    },
    enrolled: false
  }
  opsState.savedValue = undefined
  for (const key of ENV_KEYS) delete process.env[key]
  _resetTemplateSearchFlagForTest()
})

afterEach(() => {
  for (const key of ENV_KEYS) {
    const original = ORIGINAL_ENV[key]
    if (original === undefined) delete process.env[key]
    else process.env[key] = original
  }
})

describe('templateSearchFlag (desktop_template_search_v1)', () => {
  it('uses canonical flag keys and safe defaults when disabled', async () => {
    expect(TEMPLATE_SEARCH_FLAG_KEY).toBe('desktop_template_search_v1')
    expect(TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY).toBe(
      'desktop_template_search_prompt_prefill_v1'
    )
    expect(DEFAULT_TEMPLATE_SEARCH_MODE).toBe('off')
    expect(DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT).toBe('off')
    expect(DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE).toBe('badge')
    expect(DEFAULT_TEMPLATE_SEARCH_SHOW_MORE_RELATED).toBe('visible')
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchEnrolled()).toBe(false)
    expect(await isTemplateSearchEnrolled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(peekTemplateSearchConfig()).toEqual({
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
  })

  it('parses popoverLayout variants, single JSON payload knobs, standalone promptPrefill fallback, and stale TTL', () => {
    expect(parseTemplateSearchFlagValue(true)).toBe(true)
    expect(parseTemplateSearchFlagValue('list_expand')).toBe(true)
    expect(parseTemplateSearchFlagValue('grid_cards')).toBe(true)
    expect(parseTemplateSearchFlagValue('split_preview')).toBe(true)
    expect(parseTemplateSearchFlagValue('semantic')).toBe(true)
    expect(parseTemplateSearchFlagValue(false)).toBe(false)
    expect(parseTemplateSearchFlagValue('off')).toBe(false)
    expect(parseTemplateSearchFlagValue('control')).toBe(false)

    const expiredAt = Date.now() - TEMPLATE_SEARCH_SAVED_MAX_AGE_MS - 1000
    expect(parseTemplateSearchFlagValue(true, expiredAt)).toBeUndefined()
    expect(
      parseTemplateSearchConfig(true, { popover_layout: 'grid_cards' }, expiredAt)
    ).toBeUndefined()

    expect(parseTemplateSearchPopoverLayoutPayload({ popover_layout: 'grid_cards' })).toBe(
      'grid_cards'
    )
    expect(
      parseTemplateSearchPopoverLayoutPayload(JSON.stringify({ popover_layout: 'split_preview' }))
    ).toBe('split_preview')
    expect(parseTemplateSearchPopoverLayoutPayload({ popover_layout: 'bogus' })).toBeNull()

    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: true })).toBe(true)
    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: false })).toBe(false)
    expect(parseTemplateSearchPromptPrefillPayload({})).toBeNull()

    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'hide' })).toBe('hide')
    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'badge' })).toBe('badge')
    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'invalid' })).toBeNull()

    expect(parseTemplateSearchShowMoreRelatedPayload({ show_more_related: 'collapsed' })).toBe(
      'collapsed'
    )
    expect(parseTemplateSearchShowMoreRelatedPayload({ show_more_related: 'bogus' })).toBe(
      'visible'
    )
    expect(parseTemplateSearchMode('LEXICAL')).toBe('lexical')
    expect(parseTemplateSearchModePayload({ mode: 'semantic' })).toBe('semantic')

    expect(parseTemplateSearchConfig('off', undefined)).toEqual({
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig(false, undefined)).toEqual({
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('list_expand', undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('semantic', undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig(true, undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('grid_cards', undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'grid_cards',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('split_preview', undefined)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('lexical', undefined)).toEqual({
      enabled: true,
      mode: 'lexical',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(
      parseTemplateSearchConfig(true, {
        popover_layout: 'split_preview',
        prompt_prefill: true,
        bad_hw_fit_mode: 'hide',
        show_more_related: 'hidden'
      })
    ).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: true,
      badHwFitMode: 'hide',
      showMoreRelated: 'hidden'
    })
    expect(parseTemplateSearchConfig(true, { popover_layout: 'off' })).toEqual({
      enabled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
    expect(parseTemplateSearchConfig('list_expand', {}, undefined, true)).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: true,
      badHwFitMode: 'badge',
      showMoreRelated: 'visible'
    })
  })

  it('honors env overrides in unpackaged dev builds only and falls back to standalone prompt prefill flag', async () => {
    process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV] = 'grid_cards'
    process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV] = 'true'
    process.env[TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV] = 'hide'
    process.env[TEMPLATE_SEARCH_SHOW_MORE_RELATED_ENV] = 'collapsed'

    expect(await isTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchEnrolled()).toBe(true)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'grid_cards',
      promptPrefillEnabled: true,
      badHwFitMode: 'hide',
      showMoreRelated: 'collapsed'
    })

    delete process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV]
    delete process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV]
    process.env[TEMPLATE_SEARCH_MODE_ENV] = 'lexical'
    experimentMocks.flags.set(TEMPLATE_SEARCH_PROMPT_PREFILL_FLAG_KEY, true)
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'lexical',
      popoverLayout: 'list_expand',
      promptPrefillEnabled: true,
      badHwFitMode: 'hide',
      showMoreRelated: 'collapsed'
    })

    electronState.isPackaged = true
    experimentMocks.flags.clear()
    opsState.liveValue = {
      config: {
        enabled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge',
        showMoreRelated: 'hidden'
      },
      enrolled: true
    }
    await initTemplateSearchFlag({ distinctId: 'dev-1' })
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge',
      showMoreRelated: 'hidden'
    })
  })

  it('records desktop_template_search_v1 exposure symmetrically for off, lexical, and popover layout arms', async () => {
    electronState.isPackaged = true
    opsState.liveValue = {
      config: {
        enabled: false,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge',
        showMoreRelated: 'visible'
      },
      enrolled: true
    }
    await initTemplateSearchFlag({ distinctId: 'user-off' })
    expect((await getTemplateSearchConfig()).popoverLayout).toBe('off')
    expect(await isTemplateSearchEnrolled()).toBe(true)
    expect(experimentMocks.recordExposure).toHaveBeenCalledWith(
      TEMPLATE_SEARCH_FLAG_KEY,
      'off',
      'remote'
    )

    experimentMocks.recordExposure.mockClear()
    _resetTemplateSearchFlagForTest()
    opsState.savedValue = {
      config: {
        enabled: true,
        mode: 'lexical',
        popoverLayout: 'list_expand',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge',
        showMoreRelated: 'visible'
      },
      enrolled: true
    }
    expect((await getTemplateSearchConfig()).mode).toBe('lexical')
    expect(experimentMocks.recordExposure).toHaveBeenCalledWith(
      TEMPLATE_SEARCH_FLAG_KEY,
      'lexical',
      'cache'
    )

    experimentMocks.recordExposure.mockClear()
    _resetTemplateSearchFlagForTest()
    opsState.liveValue = {
      config: {
        enabled: true,
        mode: 'semantic',
        popoverLayout: 'grid_cards',
        promptPrefillEnabled: false,
        badHwFitMode: 'hide',
        showMoreRelated: 'visible'
      },
      enrolled: true
    }
    await initTemplateSearchFlag({ distinctId: 'user-grid' })
    expect((await getTemplateSearchConfig()).popoverLayout).toBe('grid_cards')
    expect(experimentMocks.recordExposure).toHaveBeenCalledWith(
      TEMPLATE_SEARCH_FLAG_KEY,
      'grid_cards',
      'remote'
    )
  })
})
