import { beforeEach, describe, expect, it, vi } from 'vitest'

const mockSettings: Record<string, unknown> = {}
const mockSettingsSet = vi.fn((key: string, value: unknown) => {
  mockSettings[key] = value
})

const mockBeta = { resolved: false }
const catalogWorkflows = vi.hoisted(() => ({ enabled: true }))
vi.mock('@comfyorg/desktop-host-contract/src/shared/catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => catalogWorkflows.enabled
}))
const mockConsent: { withheld: boolean } = { withheld: false }

vi.mock('./shared', async () => {
  const { lookupEnMessage } = await import('../localeTestHelper')
  return {
    ipcMain: { handle: vi.fn(), on: vi.fn() },
    nativeTheme: { on: vi.fn() },
    sources: [],
    settings: {
      getAll: () => mockSettings,
      get: (key: string) => mockSettings[key],
      telemetryConsent: () => (mockConsent.withheld ? undefined : mockSettings.telemetryEnabled),
      set: (key: string, value: unknown) => mockSettingsSet(key, value),
      getTrackedSettingsTelemetryProperties: () => ({}),
      resolveBetaFeaturesEnabled: () => mockBeta.resolved,
      peekBetaFeaturesEnabled: () =>
        typeof mockSettings.betaFeaturesEnabled === 'boolean'
          ? mockSettings.betaFeaturesEnabled
          : mockSettings.telemetryEnabled === true
    },
    i18n: {
      t: (key: string) => lookupEnMessage(key),
      getLocale: () => 'en',
      getAvailableLocales: () => [{ value: 'en', label: 'English' }]
    },
    getAppVersion: () => '0.0.0-test',
    resolveTheme: vi.fn(),
    _onLocaleChanged: vi.fn(),
    _onThemeChanged: vi.fn(),
    _broadcastToRenderer: vi.fn()
  }
})
vi.mock('../titleBarOverlay', () => ({ updateTitleBarOverlay: vi.fn() }))
vi.mock('../agentTelemetryConsent', () => ({ recordAgentTelemetryConsent: vi.fn() }))
vi.mock('../telemetry', () => ({
  setConsentState: vi.fn(),
  registerPersonProperties: vi.fn(),
  setFlagEvaluationBetaFeatures: vi.fn()
}))
vi.mock('../firstUseDetection', () => ({ detectFirstUseState: vi.fn() }))
vi.mock('../updater', () => ({ notifyAutoUpdateChanged: vi.fn() }))
vi.mock('../globalSettingsEvents', () => ({
  globalSettingsEvents: { on: vi.fn(), emit: vi.fn() }
}))
vi.mock('../e2eOverrides', () => ({ recordIpcInvocation: vi.fn() }))
vi.mock('../coreBetaCampaignFlags', () => ({ refreshCoreBetaFlags: vi.fn() }))
vi.mock('../../settings', () => ({}))

import { globalSettingsEvents } from '../globalSettingsEvents'
import { setFlagEvaluationBetaFeatures } from '../telemetry'
import { refreshCoreBetaFlags } from '../coreBetaCampaignFlags'
import { recordAgentTelemetryConsent } from '../agentTelemetryConsent'
import { ipcMain } from './shared'
import {
  applySettingSet,
  buildSettingsSections,
  registerSettingsHandlers
} from './registerSettingsHandlers'

function resetMockSettings(): void {
  for (const key of Object.keys(mockSettings)) delete mockSettings[key]
  mockConsent.withheld = false
  mockSettingsSet.mockClear()
}

describe('buildSettingsSections', () => {
  beforeEach(() => {
    resetMockSettings()
    mockBeta.resolved = false
  })

  it('sources the beta-features field from the seeding resolver', () => {
    mockSettings.betaFeaturesEnabled = false
    mockBeta.resolved = true

    const fields = buildSettingsSections().flatMap(
      (s) => (s.fields as { id?: string; value?: unknown; type?: string }[] | undefined) ?? []
    )

    expect(fields).toContainEqual(
      expect.objectContaining({
        id: 'betaFeaturesEnabled',
        label: 'Opt-in to beta features',
        type: 'boolean',
        value: true
      })
    )
  })

  it('reports the beta-features field as off when the resolver says off', () => {
    mockSettings.betaFeaturesEnabled = true
    mockBeta.resolved = false

    const fields = buildSettingsSections().flatMap(
      (s) => (s.fields as { id?: string; value?: unknown }[] | undefined) ?? []
    )

    expect(fields.find((f) => f.id === 'betaFeaturesEnabled')?.value).toBe(false)
  })

  it('does not offer the Manager security level globally (it is per-install)', () => {
    const fields = buildSettingsSections().flatMap(
      (s) => (s.fields as { id?: string }[] | undefined) ?? []
    )
    expect(fields.map((f) => f.id)).not.toContain('managerSecurityLevel')
  })

  it('offers the page Desktop opens on, Home until another page is picked', () => {
    catalogWorkflows.enabled = true
    const field = (): unknown =>
      buildSettingsSections()
        .flatMap((s) => (s.fields as { id?: string }[] | undefined) ?? [])
        .find((f) => f.id === 'startPage')

    expect(field()).toEqual({
      id: 'startPage',
      label: 'Start page',
      type: 'select',
      value: 'home',
      options: [
        { value: 'home', label: 'Home' },
        { value: 'chooser', label: 'Builds' },
        { value: 'workflows', label: 'Templates' },
        { value: 'apps', label: 'Apps' },
        { value: 'assets', label: 'Assets' }
      ],
      tooltip: 'The page a new Desktop window opens on.'
    })

    mockSettings.startPage = 'chooser'
    expect(field()).toMatchObject({ value: 'chooser' })

    mockSettings.startPage = 'library'
    expect(field()).toMatchObject({ value: 'home' })

    mockSettings.startPage = 'workflows'
    expect(field()).toMatchObject({ value: 'workflows' })
  })

  it('leaves Workflows out of the start page while catalog workflows are turned off', () => {
    catalogWorkflows.enabled = false
    type Field = { id?: string; value?: unknown; options?: { value: string }[] }
    const field = (): Field | undefined =>
      buildSettingsSections()
        .flatMap((s) => (s.fields as Field[] | undefined) ?? [])
        .find((f) => f.id === 'startPage')

    expect(field()?.options?.map((o) => o.value)).toEqual(['home', 'chooser', 'apps', 'assets'])

    mockSettings.startPage = 'workflows'
    expect(field()).toMatchObject({ value: 'home' })
  })

  it('offers a default-on preference for the multiple-build warning', () => {
    const fields = buildSettingsSections().flatMap(
      (s) => (s.fields as { id?: string; value?: unknown }[] | undefined) ?? []
    )

    expect(fields).toContainEqual(
      expect.objectContaining({
        id: 'warnBeforeRunningMultipleInstances',
        label: 'Warn before running multiple builds',
        type: 'boolean',
        value: true
      })
    )

    mockSettings.warnBeforeRunningMultipleInstances = false
    const updatedFields = buildSettingsSections().flatMap(
      (s) => (s.fields as { id?: string; value?: unknown }[] | undefined) ?? []
    )
    expect(
      updatedFields.find((field) => field.id === 'warnBeforeRunningMultipleInstances')?.value
    ).toBe(false)
  })

  it('offers a default-on Comfy Agent switch with beta features off', () => {
    const agentField = (): { id?: string; value?: unknown } | undefined =>
      buildSettingsSections()
        .flatMap((s) => (s.fields as { id?: string; value?: unknown }[] | undefined) ?? [])
        .find((field) => field.id === 'agentEnabled')

    mockSettings.betaFeaturesEnabled = false
    expect(agentField()).toMatchObject({ label: 'Comfy Agent', type: 'boolean', value: true })

    mockSettings.agentEnabled = false
    expect(agentField()?.value).toBe(false)
  })

  it('offers hardware acceleration under Advanced with its restart notice in the tooltip only', () => {
    const sections = buildSettingsSections()
    const generalFields =
      (sections.find((section) => section.title === 'General')?.fields as
        { id?: string }[] | undefined) ?? []
    const advancedFields =
      (sections.find((section) => section.title === 'Advanced')?.fields as
        { id?: string; value?: unknown; description?: string; tooltip?: string }[] | undefined) ??
      []

    expect(generalFields.map((field) => field.id)).not.toContain('hardwareAcceleration')
    expect(advancedFields).toContainEqual(
      expect.objectContaining({
        id: 'hardwareAcceleration',
        label: 'Use hardware acceleration',
        type: 'boolean',
        value: true,
        tooltip:
          'Uses the GPU to render Comfy Desktop. Restart Comfy Desktop for changes to take effect.'
      })
    )
    expect(advancedFields.at(-1)?.id).toBe('hardwareAcceleration')
    expect(advancedFields.at(-1)?.description).toBeUndefined()

    mockSettings.hardwareAcceleration = false
    const updatedFields = buildSettingsSections().find((section) => section.title === 'Advanced')
      ?.fields as { id?: string; value?: unknown }[]
    expect(updatedFields.find((field) => field.id === 'hardwareAcceleration')?.value).toBe(false)
  })
})

describe('applySettingSet beta enrolment consent', () => {
  beforeEach(() => {
    resetMockSettings()
    vi.mocked(setFlagEvaluationBetaFeatures).mockClear()
    vi.mocked(refreshCoreBetaFlags).mockClear()
  })

  it.each([true, false])(
    'sends the saved beta setting %s to flag evaluation, then re-evaluates the campaign flags',
    (enabled) => {
      mockSettings.betaFeaturesEnabled = !enabled
      mockSettings.telemetryEnabled = true

      applySettingSet('betaFeaturesEnabled', enabled)

      expect(setFlagEvaluationBetaFeatures).toHaveBeenCalledExactlyOnceWith(enabled)
      expect(refreshCoreBetaFlags).toHaveBeenCalledOnce()
      expect(
        vi.mocked(setFlagEvaluationBetaFeatures).mock.invocationCallOrder[0],
        'the property is set before the refresh reads it'
      ).toBeLessThan(vi.mocked(refreshCoreBetaFlags).mock.invocationCallOrder[0]!)
    }
  )

  it.each([
    ['unset beta follows the new consent', undefined, true, true],
    ['unset beta drops with revoked consent', undefined, false, false],
    ['beta explicitly off stays off', false, true, false]
  ])(
    'sends the effective beta setting when telemetry consent changes: %s',
    (_label, beta, consent, effective) => {
      mockSettings.betaFeaturesEnabled = beta

      applySettingSet('telemetryEnabled', consent)

      expect(setFlagEvaluationBetaFeatures).toHaveBeenCalledExactlyOnceWith(effective)
      expect(refreshCoreBetaFlags).toHaveBeenCalledOnce()
    }
  )

  it.each([
    [true, true],
    [false, false],
    [null, false]
  ])('tells a running agent at once when telemetry consent becomes %s', (consent, allowed) => {
    vi.mocked(recordAgentTelemetryConsent).mockClear()

    applySettingSet('telemetryEnabled', consent)

    expect(recordAgentTelemetryConsent).toHaveBeenCalledExactlyOnceWith(allowed)
  })

  it('keeps a running agent off when a grant could not be saved', () => {
    vi.mocked(recordAgentTelemetryConsent).mockClear()
    mockConsent.withheld = true
    try {
      applySettingSet('telemetryEnabled', true)
    } finally {
      mockConsent.withheld = false
    }

    expect(recordAgentTelemetryConsent).toHaveBeenCalledExactlyOnceWith(false)
  })

  it('leaves flag evaluation alone for an unrelated setting', () => {
    applySettingSet('theme', 'dark')

    expect(setFlagEvaluationBetaFeatures).not.toHaveBeenCalled()
    expect(refreshCoreBetaFlags).not.toHaveBeenCalled()
  })

  it('keeps flag evaluation unchanged when a beta enrolment is refused', () => {
    mockSettings.betaFeaturesEnabled = false
    mockSettings.telemetryEnabled = false

    applySettingSet('betaFeaturesEnabled', true)

    expect(setFlagEvaluationBetaFeatures).not.toHaveBeenCalled()
    expect(refreshCoreBetaFlags).not.toHaveBeenCalled()
  })

  it.each([
    [false, false],
    [undefined, undefined]
  ])(
    'rejects new beta enrolment when telemetry consent is %s without writing',
    (telemetryEnabled, betaFeaturesEnabled) => {
      mockSettings.betaFeaturesEnabled = betaFeaturesEnabled
      mockSettings.telemetryEnabled = telemetryEnabled

      applySettingSet('betaFeaturesEnabled', true)

      expect(mockSettingsSet).not.toHaveBeenCalled()
      expect(mockSettings.betaFeaturesEnabled).toBe(betaFeaturesEnabled)
    }
  )

  it('rejects new beta enrolment when settings serve a consent the accessor withholds', () => {
    mockSettings.betaFeaturesEnabled = false
    mockSettings.telemetryEnabled = true
    mockConsent.withheld = true

    applySettingSet('betaFeaturesEnabled', true)

    expect(mockSettingsSet).not.toHaveBeenCalled()
  })

  it('allows new beta enrolment with explicit telemetry consent', () => {
    mockSettings.betaFeaturesEnabled = false
    mockSettings.telemetryEnabled = true

    applySettingSet('betaFeaturesEnabled', true)

    expect(mockSettingsSet).toHaveBeenCalledWith('betaFeaturesEnabled', true)
    expect(mockSettings.betaFeaturesEnabled).toBe(true)
  })

  it('preserves an existing beta opt-in when telemetry is off', () => {
    mockSettings.betaFeaturesEnabled = true
    mockSettings.telemetryEnabled = false

    applySettingSet('betaFeaturesEnabled', true)

    expect(mockSettingsSet).toHaveBeenCalledWith('betaFeaturesEnabled', true)
    expect(mockSettings.betaFeaturesEnabled).toBe(true)
  })

  it('allows opting out of beta features when telemetry is off', () => {
    mockSettings.betaFeaturesEnabled = true
    mockSettings.telemetryEnabled = false

    applySettingSet('betaFeaturesEnabled', false)

    expect(mockSettingsSet).toHaveBeenCalledWith('betaFeaturesEnabled', false)
    expect(mockSettings.betaFeaturesEnabled).toBe(false)
  })
})

describe('applySettingSet telling the rest of Desktop', () => {
  beforeEach(resetMockSettings)

  it('names the setting that changed, so app pages can follow a new sidebar workspace', () => {
    vi.mocked(globalSettingsEvents.emit).mockClear()

    applySettingSet('dashboardWorkspaceId', 'team-1')

    expect(globalSettingsEvents.emit).toHaveBeenCalledExactlyOnceWith(
      'changed',
      'dashboardWorkspaceId'
    )
  })
})

describe('picking the Auto start build by hand', () => {
  it("ends the wait on a new build's first start, so a later failure keeps the pick", () => {
    resetMockSettings()
    registerSettingsHandlers()
    const setSetting = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === 'set-setting')![1]
    mockSettings['autoStartAwaitingFirstStart'] = 'fresh-install'

    void setSetting({} as Electron.IpcMainInvokeEvent, 'autoLaunchOnStartup', 'fresh-install')

    expect(mockSettings['autoStartAwaitingFirstStart']).toBeUndefined()
    expect(mockSettings['autoLaunchOnStartup']).toBe('fresh-install')
  })
})

describe('get-setting', () => {
  function getSetting(key: string): unknown {
    registerSettingsHandlers()
    const handler = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([channel]) => channel === 'get-setting')![1]
    return handler({} as Electron.IpcMainInvokeEvent, key)
  }

  beforeEach(resetMockSettings)

  it('answers telemetry consent from the accessor, not the raw setting', () => {
    mockSettings.telemetryEnabled = true
    mockConsent.withheld = true

    expect(getSetting('telemetryEnabled')).toBeUndefined()
  })

  it.each([true, false, undefined])('passes through a readable consent of %s', (consent) => {
    mockSettings.telemetryEnabled = consent

    expect(getSetting('telemetryEnabled')).toBe(consent)
  })

  it('reads other keys from settings', () => {
    mockSettings.theme = 'dark'

    expect(getSetting('theme')).toBe('dark')
  })
})
