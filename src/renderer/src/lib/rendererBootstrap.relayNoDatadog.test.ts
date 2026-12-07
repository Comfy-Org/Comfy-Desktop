import { afterEach, describe, expect, it, vi } from 'vitest'

const rum = vi.hoisted(() => ({
  init: vi.fn(() => {
    throw new Error('rum init failed')
  }),
  setGlobalContextProperty: vi.fn(),
  setUser: vi.fn(),
  addAction: vi.fn(),
  addError: vi.fn(),
  setTrackingConsent: vi.fn()
}))

vi.mock('@datadog/browser-rum', () => ({ datadogRum: rum }))

function stubApi(): Record<string, ReturnType<typeof vi.fn>> {
  const unsubscribe = (): void => {}
  return {
    getSetting: vi.fn(async () => true),
    getLocale: vi.fn(async () => 'en'),
    getInstallationsSummary: vi.fn(async () => null),
    getDeviceId: vi.fn(async () => 'device'),
    getInstallsInventory: vi.fn(async () => null),
    getSystemInfo: vi.fn(() => new Promise(() => {})),
    registerTelemetryProperties: vi.fn(),
    captureTelemetry: vi.fn(),
    captureExceptionTelemetry: vi.fn(),
    telemetryRelayReady: vi.fn(),
    onTelemetrySettingChanged: vi.fn(() => unsubscribe),
    onTelemetryActionFromMain: vi.fn(() => unsubscribe),
    onDatadogError: vi.fn(() => unsubscribe),
    onComfyBootLog: vi.fn(() => unsubscribe)
  }
}

async function bootstrap(role: 'title-bar'): Promise<Record<string, ReturnType<typeof vi.fn>>> {
  const api = stubApi()
  ;(window as unknown as { api: unknown }).api = api
  const { initializeRendererBootstrap } = await import('./rendererBootstrap')
  initializeRendererBootstrap(role)
  await vi.waitFor(() => expect(api['registerTelemetryProperties']).toHaveBeenCalled())
  return api
}

describe('title bar telemetry relay readiness without Datadog', () => {
  afterEach(() => {
    delete (window as unknown as { api?: unknown }).api
  })

  it('does not claim the relay when its Datadog SDK failed to initialise', async () => {
    const api = await bootstrap('title-bar')

    expect(rum.init).toHaveBeenCalled()
    expect(api['telemetryRelayReady']).not.toHaveBeenCalled()
  })
})
