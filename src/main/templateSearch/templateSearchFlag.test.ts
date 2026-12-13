import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const electronState = vi.hoisted(() => ({ isPackaged: false }))
const opsState = vi.hoisted(() => ({
  liveValue: false,
  savedValue: undefined as boolean | undefined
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
      opsState.liveValue = false
      opsState.savedValue = undefined
    })
  })
}))

import {
  TEMPLATE_SEARCH_FLAG_KEY,
  TEMPLATE_SEARCH_FORCE_ENV,
  TEMPLATE_SEARCH_SAVED_MAX_AGE_MS,
  _resetTemplateSearchFlagForTest,
  initTemplateSearchFlag,
  isTemplateSearchFlagEnabled,
  parseTemplateSearchFlagValue,
  peekTemplateSearchFlagEnabled
} from './templateSearchFlag'

const ORIGINAL_FORCE = process.env[TEMPLATE_SEARCH_FORCE_ENV]

beforeEach(() => {
  electronState.isPackaged = false
  opsState.liveValue = false
  opsState.savedValue = undefined
  delete process.env[TEMPLATE_SEARCH_FORCE_ENV]
  _resetTemplateSearchFlagForTest()
})

afterEach(() => {
  if (ORIGINAL_FORCE === undefined) delete process.env[TEMPLATE_SEARCH_FORCE_ENV]
  else process.env[TEMPLATE_SEARCH_FORCE_ENV] = ORIGINAL_FORCE
})

describe('templateSearchFlag (desktop_template_search_v1)', () => {
  it('uses the canonical desktop_template_search_v1 PostHog key and defaults to false', async () => {
    expect(TEMPLATE_SEARCH_FLAG_KEY).toBe('desktop_template_search_v1')
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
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
  })

  it('honors COMFY_DESKTOP_TEMPLATE_SEARCH_FORCE in unpackaged dev builds only', async () => {
    process.env[TEMPLATE_SEARCH_FORCE_ENV] = '1'
    expect(await isTemplateSearchFlagEnabled()).toBe(true)
    expect(peekTemplateSearchFlagEnabled()).toBe(true)

    electronState.isPackaged = true
    opsState.liveValue = false
    await initTemplateSearchFlag({ distinctId: 'dev-1' })
    expect(await isTemplateSearchFlagEnabled()).toBe(false)
    expect(peekTemplateSearchFlagEnabled()).toBe(false)
  })
})
