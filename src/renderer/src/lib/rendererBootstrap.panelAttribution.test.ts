import { beforeAll, describe, expect, it, vi } from 'vitest'

const rum = vi.hoisted(() => ({
  init: vi.fn(),
  setGlobalContextProperty: vi.fn(),
  setUser: vi.fn(),
  addAction: vi.fn(),
  addError: vi.fn(),
  setTrackingConsent: vi.fn()
}))

vi.mock('@datadog/browser-rum', () => ({ datadogRum: rum }))

type Api = Record<string, ReturnType<typeof vi.fn>>

function stubApi(): Api {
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

describe('panel Datadog attribution', () => {
  let api: Api

  beforeAll(async () => {
    api = stubApi()
    ;(window as unknown as { api: unknown }).api = api
    const { initializeRendererBootstrap } = await import('./rendererBootstrap')
    initializeRendererBootstrap('panel')
    await vi.waitFor(() => expect(api['registerTelemetryProperties']).toHaveBeenCalled())
  })

  it('sends a panel action to main with the panel role', async () => {
    const { emitTelemetryAction } = await import('./telemetry')

    emitTelemetryAction('comfy.desktop.install.not_started', { reason: 'dismissed' })

    expect(api['captureTelemetry']).toHaveBeenCalledWith('comfy.desktop.install.not_started', {
      reason: 'dismissed',
      origin_role: 'panel'
    })
  })

  it('reports an uncaught panel error to main with the panel role', () => {
    window.dispatchEvent(new ErrorEvent('error', { message: 'boom', error: new Error('boom') }))

    const report = api['captureExceptionTelemetry']!.mock.calls[0]![0] as {
      properties: Record<string, unknown>
    }
    expect(report.properties['origin_role']).toBe('panel')
  })

  it('gives the Datadog SDK a beforeSend that attributes errors to the panel', () => {
    const { beforeSend } = rum.init.mock.calls[0]![0] as {
      beforeSend: (event: unknown, context: unknown) => boolean
    }
    const event: { type: string; error: object; context?: Record<string, unknown> } = {
      type: 'error',
      error: { message: 'Uncaught TypeError', source: 'source' }
    }

    expect(beforeSend(event, {})).toBe(true)
    expect(event.context).toEqual({ telemetry_origin: 'desktop_renderer', origin_role: 'panel' })
  })
})
