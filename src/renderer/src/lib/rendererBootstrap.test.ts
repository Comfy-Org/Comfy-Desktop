import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { initializeRendererBootstrap } from './rendererBootstrap'

const rum = vi.hoisted(() => ({
  init: vi.fn(),
  setGlobalContextProperty: vi.fn(),
  setTrackingConsent: vi.fn(),
  setUser: vi.fn(),
  addAction: vi.fn(),
  addError: vi.fn()
}))
vi.mock('@datadog/browser-rum', () => ({ datadogRum: rum }))

const captureException = vi.fn()
const registerProperties = vi.fn()
const onSettingChanged = vi.fn()
const onMainError = vi.fn()

beforeAll(async () => {
  vi.stubGlobal('api', {
    getSetting: vi.fn(async (key: string) => (key === 'firstUseCompleted' ? true : false)),
    getLocale: vi.fn().mockResolvedValue('en'),
    getInstallationsSummary: vi.fn().mockResolvedValue({
      localCount: 0,
      hasLaunchedCloud: false,
      hasLegacyDesktop: false
    }),
    getDeviceId: vi.fn().mockResolvedValue('test-device'),
    getSystemInfo: vi.fn().mockResolvedValue({
      gpus: [],
      installations: [],
      platform: 'linux',
      arch: 'x64'
    }),
    registerTelemetryProperties: registerProperties,
    captureTelemetry: vi.fn(),
    captureExceptionTelemetry: captureException,
    onTelemetrySettingChanged: onSettingChanged,
    onTelemetryActionFromMain: vi.fn(),
    onComfyBootLog: vi.fn(),
    onDatadogError: onMainError
  })
  initializeRendererBootstrap('title-bar')
  await vi.waitFor(() => expect(registerProperties).toHaveBeenCalled())
})

beforeEach(() => {
  captureException.mockClear()
  rum.addError.mockClear()
  onSettingChanged.mock.calls[0]?.[0](true)
})

afterAll(() => {
  vi.unstubAllGlobals()
})

describe('forwarded main-process errors', () => {
  it('keeps the agent consent credential rail on the RUM error', () => {
    const forward = onMainError.mock.calls[0]?.[0]
    forward?.({
      message: 'Comfy account authentication is required',
      source: 'captured-exception',
      skipPostHog: true,
      context: {
        error_type: 'agent_consent_setting_load_failure',
        credential_rail: 'workspace_token',
        failure_code: 'session_revoked'
      }
    })
    expect(rum.addError).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'Comfy account authentication is required' }),
      expect.objectContaining({
        origin: 'main-process',
        error_type: 'agent_consent_setting_load_failure',
        credential_rail: 'workspace_token',
        failure_code: 'session_revoked'
      })
    )
    expect(captureException).not.toHaveBeenCalled()
  })
})
