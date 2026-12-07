import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'

const rum = vi.hoisted(() => ({
  init: vi.fn(),
  setGlobalContextProperty: vi.fn(),
  setUser: vi.fn(),
  addAction: vi.fn(),
  addError: vi.fn(),
  setTrackingConsent: vi.fn()
}))

vi.mock('@datadog/browser-rum', () => ({ datadogRum: rum }))

type ForwardedError = (data: Record<string, unknown>) => void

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
    onTelemetrySettingChanged: vi.fn(() => unsubscribe),
    onTelemetryActionFromMain: vi.fn(() => unsubscribe),
    onDatadogError: vi.fn(() => unsubscribe),
    onComfyBootLog: vi.fn(() => unsubscribe)
  }
}

function addErrorAttributes(): Record<string, unknown> {
  return rum.addError.mock.calls[0]![1] as Record<string, unknown>
}

describe('title bar Datadog attribution of relayed errors', () => {
  let forwardError: ForwardedError

  beforeAll(async () => {
    const api = stubApi()
    ;(window as unknown as { api: unknown }).api = api
    const { initializeRendererBootstrap } = await import('./rendererBootstrap')
    initializeRendererBootstrap('title-bar')
    await vi.waitFor(() => expect(api['registerTelemetryProperties']).toHaveBeenCalled())
    forwardError = api['onDatadogError']!.mock.calls[0]![0] as ForwardedError
  })

  beforeEach(() => {
    rum.addError.mockClear()
  })

  it('sends a hosted frontend error without the title bar role', () => {
    forwardError({
      source: 'captured-exception',
      message: 'graph broke',
      context: { telemetry_origin: 'hosted_frontend' },
      skipPostHog: true
    })

    expect(addErrorAttributes()['telemetry_origin']).toBe('hosted_frontend')
    expect(addErrorAttributes()['origin_role']).toBeUndefined()
  })

  it('sends a Desktop window error with the role of the window that raised it', () => {
    forwardError({
      source: 'renderer-window-error',
      message: 'panel broke',
      context: { telemetry_origin: 'desktop_renderer', origin_role: 'panel' },
      skipPostHog: true
    })

    expect(addErrorAttributes()).toMatchObject({
      telemetry_origin: 'desktop_renderer',
      origin_role: 'panel'
    })
  })

  it('sends a main process error as desktop_main', () => {
    forwardError({
      source: 'main-uncaught-exception',
      message: 'main broke',
      context: { origin: 'main-process', telemetry_origin: 'desktop_main' },
      skipPostHog: true
    })

    expect(addErrorAttributes()['telemetry_origin']).toBe('desktop_main')
    expect(addErrorAttributes()['origin_role']).toBeUndefined()
  })
})
