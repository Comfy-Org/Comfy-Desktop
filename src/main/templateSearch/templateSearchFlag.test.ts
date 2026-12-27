import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  parseTemplateSearchMode,
  type TemplateSearchConfig
} from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import type { ExperimentExposureSource } from '../lib/experiments'
import type { OpsFlagOrigin } from '../lib/opsFlag'
import type { FeatureFlagValue } from '../lib/telemetry'

interface MockResolvedFlag {
  config: TemplateSearchConfig
  enrolled: boolean
  source: ExperimentExposureSource
}

const electronState = vi.hoisted(() => ({ isPackaged: false }))
const experimentMocks = vi.hoisted(() => ({
  recordExposure: vi.fn()
}))
const opsState = vi.hoisted(() => ({
  liveValue: {
    config: {
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    } as TemplateSearchConfig,
    enrolled: false,
    source: 'fallback' as ExperimentExposureSource
  } as MockResolvedFlag,
  savedValue: undefined as MockResolvedFlag | undefined,
  capturedParse: undefined as
    | ((
        value: FeatureFlagValue | undefined,
        payload: unknown,
        fetchedAt?: number,
        origin?: OpsFlagOrigin
      ) => MockResolvedFlag | undefined)
    | undefined
}))

vi.mock('electron', () => ({
  app: {
    get isPackaged() {
      return electronState.isPackaged
    }
  }
}))

vi.mock('../lib/experiments', () => ({
  recordExposure: experimentMocks.recordExposure
}))

vi.mock('../lib/opsFlag', () => ({
  makeOpsFlag: (opts: {
    parse: (
      value: FeatureFlagValue | undefined,
      payload: unknown,
      fetchedAt?: number,
      origin?: OpsFlagOrigin
    ) => MockResolvedFlag | undefined
  }) => {
    opsState.capturedParse = opts.parse
    return {
      init: vi.fn(async () => {}),
      get: vi.fn(async () => opsState.liveValue),
      getLive: vi.fn(async () => opsState.liveValue),
      saved: vi.fn(() => opsState.savedValue),
      refresh: vi.fn(async () => {}),
      _resetForTest: vi.fn(() => {
        opsState.liveValue = {
          config: {
            enabled: false,
            enrolled: false,
            mode: 'off',
            popoverLayout: 'off',
            promptPrefillEnabled: false,
            badHwFitMode: 'badge'
          },
          enrolled: false,
          source: 'fallback'
        }
        opsState.savedValue = undefined
      })
    }
  }
}))

import {
  DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE,
  DEFAULT_TEMPLATE_SEARCH_MODE,
  DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT,
  LEGACY_TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV,
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_FORCE_ENV,
  TEMPLATE_SEARCH_MODE_ENV,
  TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV,
  TEMPLATE_SEARCH_PROMPT_PREFILL_ENV,
  TEMPLATE_SEARCH_SAVED_MAX_AGE_MS,
  _resetTemplateSearchFlagForTest,
  getTemplateSearchConfig,
  hasTemplateSearchDecisionPending,
  initTemplateSearchFlag,
  isTemplateSearchEnrolled,
  isTemplateSearchFlagEnabled,
  parseTemplateSearchBadHwFitModePayload,
  parseTemplateSearchConfig,
  parseTemplateSearchFlagValue,
  parseTemplateSearchModePayload,
  parseTemplateSearchPopoverLayoutPayload,
  parseTemplateSearchPromptPrefillPayload,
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
  TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV
] as const

const ORIGINAL_ENV = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

beforeEach(() => {
  electronState.isPackaged = false
  experimentMocks.recordExposure.mockClear()
  opsState.liveValue = {
    config: {
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    },
    enrolled: false,
    source: 'fallback'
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
  it('uses canonical flag key and safe defaults when disabled without recording unenrolled exposure', async () => {
    expect(TEMPLATE_SEARCH_FLAG_KEY).toBe('desktop_template_search_v1')
    expect(DEFAULT_TEMPLATE_SEARCH_MODE).toBe('off')
    expect(DEFAULT_TEMPLATE_SEARCH_POPOVER_LAYOUT).toBe('off')
    expect(DEFAULT_TEMPLATE_SEARCH_BAD_HW_FIT_MODE).toBe('badge')
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchEnrolled()).toBe(false)
    expect(await isTemplateSearchEnrolled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(peekTemplateSearchConfig()).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(experimentMocks.recordExposure).not.toHaveBeenCalled()
  })

  it('parses split_preview layout, lexical/semantic modes, emergency mode:off, and stale TTL (D04, D05)', () => {
    expect(parseTemplateSearchFlagValue(true)).toBe(true)
    expect(parseTemplateSearchFlagValue('split_preview')).toBe(true)
    expect(parseTemplateSearchFlagValue('list_expand')).toBe(true)
    expect(parseTemplateSearchFlagValue('grid_cards')).toBe(true)
    expect(parseTemplateSearchFlagValue('semantic')).toBe(true)
    expect(parseTemplateSearchFlagValue('lexical')).toBe(true)
    expect(parseTemplateSearchFlagValue(false)).toBe(false)
    expect(parseTemplateSearchFlagValue('off')).toBe(false)
    expect(parseTemplateSearchFlagValue('control')).toBe(false)
    expect(parseTemplateSearchFlagValue('bogus_arm')).toBeUndefined()

    const expiredAt = Date.now() - TEMPLATE_SEARCH_SAVED_MAX_AGE_MS - 1000
    expect(parseTemplateSearchFlagValue(true, expiredAt)).toBeUndefined()
    expect(
      parseTemplateSearchConfig(true, { popover_layout: 'split_preview' }, expiredAt)
    ).toBeUndefined()

    expect(parseTemplateSearchPopoverLayoutPayload({ popover_layout: 'split_preview' })).toBe(
      'split_preview'
    )
    expect(
      parseTemplateSearchPopoverLayoutPayload(JSON.stringify({ popover_layout: 'split_preview' }))
    ).toBe('split_preview')
    expect(parseTemplateSearchPopoverLayoutPayload({ popover_layout: 'bogus' })).toBeNull()

    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: true })).toBe(true)
    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: false })).toBe(false)
    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: 'on' })).toBeNull()
    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: '1' })).toBeNull()
    expect(parseTemplateSearchPromptPrefillPayload({ prompt_prefill: 'true' })).toBeNull()
    expect(parseTemplateSearchPromptPrefillPayload({})).toBeNull()

    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'hide' })).toBe('hide')
    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'badge' })).toBe('badge')
    expect(parseTemplateSearchBadHwFitModePayload({ bad_hw_fit_mode: 'invalid' })).toBeNull()

    expect(parseTemplateSearchMode('LEXICAL')).toBe('lexical')
    expect(parseTemplateSearchModePayload({ mode: 'semantic' })).toBe('semantic')

    expect(parseTemplateSearchConfig('bogus_arm', undefined)).toBeUndefined()
    expect(parseTemplateSearchConfig('bogus_arm', { unrelated: true })).toBeUndefined()
    expect(parseTemplateSearchConfig('control_lexical', { mode: 'lexical' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('lexical_v1', { mode: 'lexical' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('custom_semantic', { mode: 'semantic' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('custom_layout', { popover_layout: 'split_preview' })).toEqual(
      {
        enabled: true,
        enrolled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      }
    )
    expect(parseTemplateSearchConfig('list_expand', undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('grid_cards', undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })

    expect(parseTemplateSearchConfig('off', undefined)).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('control', undefined)).toEqual({
      enabled: false,
      enrolled: true,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('control', { mode: 'lexical' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(false, undefined)).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(false, { popover_layout: 'split_preview' })).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(
      parseTemplateSearchConfig(true, {
        mode: 'off',
        popover_layout: 'split_preview',
        prompt_prefill: true
      })
    ).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(
      parseTemplateSearchConfig('split_preview', {
        mode: 'off',
        popover_layout: 'split_preview',
        bad_hw_fit_mode: 'hide'
      })
    ).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'hide'
    })
    expect(parseTemplateSearchConfig('semantic', undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(true, undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('split_preview', undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('lexical', undefined)).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(undefined, { mode: 'lexical' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(undefined, { mode: 'semantic' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig(undefined, { mode: 'off' })).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(
      parseTemplateSearchConfig(true, {
        popover_layout: 'split_preview',
        prompt_prefill: true,
        bad_hw_fit_mode: 'hide'
      })
    ).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: true,
      badHwFitMode: 'hide'
    })
    expect(parseTemplateSearchConfig(true, { popover_layout: 'off' })).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
    expect(parseTemplateSearchConfig('split_preview', { prompt_prefill: 'on' })).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
  })

  it('freezes one immutable session result and reports true provenance (P1-2)', async () => {
    electronState.isPackaged = true

    const parsedFalse = opsState.capturedParse?.(false, null, Date.now(), 'remote')
    expect(parsedFalse).toEqual({
      config: {
        enabled: false,
        enrolled: false,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: false,
      source: 'remote'
    })

    const parsedControl = opsState.capturedParse?.('control', null, Date.now(), 'remote')
    expect(parsedControl).toEqual({
      config: {
        enabled: false,
        enrolled: true,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'remote'
    })

    const parsedUnknown = opsState.capturedParse?.(
      'unknown_variant',
      { unrelated: true },
      Date.now(),
      'remote'
    )
    expect(parsedUnknown).toEqual({
      config: {
        enabled: false,
        enrolled: false,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: false,
      source: 'fallback'
    })

    opsState.liveValue = {
      config: {
        enabled: true,
        enrolled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'cache'
    }
    await initTemplateSearchFlag({ distinctId: 'user-timeout-cache' })
    expect(hasTemplateSearchDecisionPending()).toBe(true)
    const first = await getTemplateSearchConfig()
    expect(hasTemplateSearchDecisionPending()).toBe(false)
    expect(first.popoverLayout).toBe('split_preview')
    expect(experimentMocks.recordExposure).toHaveBeenCalledWith(
      TEMPLATE_SEARCH_FLAG_KEY,
      'split_preview',
      'cache'
    )

    opsState.liveValue = {
      config: {
        enabled: true,
        enrolled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: true,
        badHwFitMode: 'hide'
      },
      enrolled: true,
      source: 'remote'
    }
    expect(await getTemplateSearchConfig()).toEqual(first)
    expect(peekTemplateSearchConfig()).toEqual(first)

    experimentMocks.recordExposure.mockClear()
    _resetTemplateSearchFlagForTest()
    opsState.liveValue = {
      config: {
        enabled: false,
        enrolled: false,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: false,
      source: 'fallback'
    }
    await initTemplateSearchFlag({ distinctId: 'user-unreachable' })
    const unenrolled = await getTemplateSearchConfig()
    expect(unenrolled.enrolled).toBe(false)
    expect(experimentMocks.recordExposure).not.toHaveBeenCalled()
  })

  it('honors env overrides in unpackaged dev builds only', async () => {
    process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV] = 'split_preview'
    process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV] = 'true'
    process.env[TEMPLATE_SEARCH_BAD_HW_FIT_MODE_ENV] = 'hide'

    expect(await isTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchEnrolled()).toBe(true)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: true,
      badHwFitMode: 'hide'
    })

    delete process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV]
    delete process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV]
    process.env[TEMPLATE_SEARCH_MODE_ENV] = 'lexical'
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'hide'
    })

    delete process.env[TEMPLATE_SEARCH_MODE_ENV]
    opsState.liveValue = {
      config: {
        enabled: true,
        enrolled: true,
        mode: 'lexical',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'remote'
    }
    process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV] = 'split_preview'
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'lexical',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'hide'
    })

    process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV] = 'off'
    process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV] = '1'
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: false,
      enrolled: false,
      mode: 'off',
      popoverLayout: 'off',
      promptPrefillEnabled: false,
      badHwFitMode: 'hide'
    })
    expect(peekTemplateSearchEnrolled()).toBe(false)
    expect(await isTemplateSearchEnrolled()).toBe(false)
    delete process.env[TEMPLATE_SEARCH_POPOVER_LAYOUT_ENV]
    delete process.env[TEMPLATE_SEARCH_PROMPT_PREFILL_ENV]

    electronState.isPackaged = true
    opsState.liveValue = {
      config: {
        enabled: true,
        enrolled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'remote'
    }
    await initTemplateSearchFlag({ distinctId: 'dev-1' })
    expect(await getTemplateSearchConfig()).toEqual({
      enabled: true,
      enrolled: true,
      mode: 'semantic',
      popoverLayout: 'split_preview',
      promptPrefillEnabled: false,
      badHwFitMode: 'badge'
    })
  })

  it('records desktop_template_search_v1 exposure symmetrically for off, lexical, and popover layout arms', async () => {
    electronState.isPackaged = true
    opsState.liveValue = {
      config: {
        enabled: false,
        enrolled: true,
        mode: 'off',
        popoverLayout: 'off',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'remote'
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
        enrolled: true,
        mode: 'lexical',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'badge'
      },
      enrolled: true,
      source: 'cache'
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
        enrolled: true,
        mode: 'semantic',
        popoverLayout: 'split_preview',
        promptPrefillEnabled: false,
        badHwFitMode: 'hide'
      },
      enrolled: true,
      source: 'remote'
    }
    await initTemplateSearchFlag({ distinctId: 'user-split' })
    expect((await getTemplateSearchConfig()).popoverLayout).toBe('split_preview')
    expect(experimentMocks.recordExposure).toHaveBeenCalledWith(
      TEMPLATE_SEARCH_FLAG_KEY,
      'split_preview',
      'remote'
    )
  })
})
