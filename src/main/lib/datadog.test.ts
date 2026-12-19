import type { InitConfiguration, RumEvent } from '@datadog/electron-sdk'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const sdk = vi.hoisted(() => ({
  init: vi.fn<(config: InitConfiguration) => Promise<boolean>>(),
  setTrackingConsent: vi.fn(),
  setUserInfo: vi.fn(),
  clearUserInfo: vi.fn(),
  setGlobalContext: vi.fn()
}))
vi.mock('@datadog/electron-sdk', () => sdk)

const build = {
  applicationId: 'desktop',
  clientToken: 'public-client-token',
  service: 'comfyui-desktop-2-main',
  site: 'us5.datadoghq.com',
  env: 'prod-v2',
  version: 'v1.4.0-hash'
}
const desktop = {
  isPackaged: true,
  production: true,
  telemetryEnabled: false,
  appVersion: '1.4.0'
}

describe('Datadog Electron crash reporting', () => {
  beforeEach(() => {
    vi.resetModules()
    vi.stubEnv('E2E', undefined)
    vi.stubGlobal('__DESKTOP_DATADOG__', build)
    sdk.init.mockResolvedValue(true)
  })

  afterEach(() => {
    vi.resetAllMocks()
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
  })

  it('bridges local pages and uses the same installation ID only after consent', async () => {
    const { initDatadog, setDatadogConsent } = await import('./datadog')
    await initDatadog(desktop)
    expect(sdk.init).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        ...build,
        allowedRendererHosts: ['file://'],
        trackingConsent: 'not-granted',
        traceSampleRate: 0,
        logsSampleRate: 0
      })
    )
    expect(sdk.setUserInfo).not.toHaveBeenCalled()
    setDatadogConsent(true, 'device')
    expect(sdk.setTrackingConsent).toHaveBeenLastCalledWith('granted')
    expect(sdk.setUserInfo).toHaveBeenCalledExactlyOnceWith({ id: 'device' })
    setDatadogConsent(false, 'device')
    expect(sdk.setTrackingConsent).toHaveBeenLastCalledWith('not-granted')
    expect(sdk.clearUserInfo).toHaveBeenCalledTimes(2)
  })

  it('binds the device once it becomes available after SDK startup', async () => {
    const { initDatadog, setDatadogConsent, setDatadogUser } = await import('./datadog')
    await initDatadog({ ...desktop, telemetryEnabled: true })
    expect(sdk.init.mock.calls[0]![0].trackingConsent).toBe('granted')
    expect(sdk.setUserInfo).not.toHaveBeenCalled()
    setDatadogUser('device')
    expect(sdk.setUserInfo).toHaveBeenCalledExactlyOnceWith({ id: 'device' })
    setDatadogConsent(false, 'device')
    setDatadogUser('other')
    expect(sdk.setUserInfo).toHaveBeenCalledTimes(1)
  })

  it('applies a withdrawal during initialization before attaching a device', async () => {
    const { initDatadog, setDatadogConsent } = await import('./datadog')
    sdk.init.mockImplementationOnce(async () => {
      setDatadogConsent(false, 'device')
      return true
    })
    await initDatadog({ ...desktop, telemetryEnabled: true })
    expect(sdk.init.mock.calls[0]![0].trackingConsent).toBe('granted')
    expect(sdk.setTrackingConsent).toHaveBeenLastCalledWith('not-granted')
    expect(sdk.setUserInfo).not.toHaveBeenCalled()
  })

  it('reports the crashed release after an upgrade and strips page names and URLs', async () => {
    const { initDatadog } = await import('./datadog')
    await initDatadog(desktop)
    expect(sdk.setGlobalContext).toHaveBeenCalledWith({
      product_version: '1.4.0',
      desktop_release: build.version
    })
    const filter = sdk.init.mock.calls[0]![0].beforeSendRum!
    const crash = {
      type: 'error',
      error: { is_crash: true },
      version: build.version,
      context: { desktop_release: 'v1.3.0-hash' },
      execution_context: { type: 'renderer-process', name: '/secret?token=secret' },
      view: { url: 'file:///secret', name: 'secret', referrer: 'secret' }
    }
    expect(filter(crash as unknown as RumEvent, { source: 'main' })).toBe(true)
    expect(crash.context).toMatchObject({ telemetry_origin: 'desktop_main' })
    expect(crash.version).toBe('v1.3.0-hash')
    expect(JSON.stringify(crash)).not.toContain('secret')
    expect(
      filter({ type: 'error', error: { is_crash: false } } as RumEvent, { source: 'main' })
    ).toBe(false)
    expect(filter({ type: 'resource' } as RumEvent, { source: 'main' })).toBe(false)
  })

  it('keeps browser reports and uses automatic clicks only for session activity', async () => {
    const { initDatadog } = await import('./datadog')
    await initDatadog({ ...desktop, telemetryEnabled: true })
    const filter = sdk.init.mock.calls[0]![0].beforeSendRum!
    const fromRenderer = (event: unknown) => filter(event as RumEvent, { source: 'renderer' })

    expect(fromRenderer({ type: 'action', action: { type: 'click' } })).toBe(false)
    expect(fromRenderer({ type: 'action', action: { type: 'custom' } })).toBe(true)
    expect(fromRenderer({ type: 'vital' })).toBe(true)
    expect(fromRenderer({ type: 'resource' })).toBe(false)
    const report = {
      type: 'error',
      context: { telemetry_origin: 'hosted_frontend' },
      error: { message: 'failure token=secret', handling: 'handled', source_type: 'browser' },
      view: { url: 'file:///secret', name: 'secret', referrer: 'secret' }
    }
    expect(fromRenderer(report)).toBe(true)
    expect(report.context.telemetry_origin).toBe('hosted_frontend')
    expect(JSON.stringify(report)).not.toContain('secret')
  })

  it('redacts unhandled Node errors and drops handled errors already sent by the app', async () => {
    const { initDatadog } = await import('./datadog')
    await initDatadog(desktop)
    const filter = sdk.init.mock.calls[0]![0].beforeSendRum!
    const error = {
      handling: 'unhandled',
      source_type: 'nodejs',
      message: 'failed access_token=example',
      stack: 'at /Users/example/app.js'
    }
    const event = { type: 'error', error } as RumEvent
    expect(filter(event, { source: 'main' })).toBe(true)
    expect(error.message).toBe('failed access_token=[REDACTED]')
    expect(error.stack).toBe('at /Users/[REDACTED]/app.js')
    error.handling = 'handled'
    expect(filter(event, { source: 'main' })).toBe(false)
  })

  it('sends nothing from development, staging, disabled builds or packaged E2E runs', async () => {
    const { initDatadog } = await import('./datadog')
    await initDatadog({ ...desktop, isPackaged: false })
    await initDatadog({ ...desktop, production: false })
    vi.stubEnv('E2E', '1')
    vi.stubEnv('E2E_DATADOG_PORT', '8281')
    await initDatadog(desktop)
    vi.stubEnv('E2E', undefined)
    vi.stubGlobal('__DESKTOP_DATADOG__', null)
    await initDatadog(desktop)
    expect(sdk.init).not.toHaveBeenCalled()
  })

  it('keeps Desktop usable if initialization fails', async () => {
    const { initDatadog, setDatadogConsent } = await import('./datadog')
    sdk.init.mockRejectedValueOnce(new Error('unavailable'))
    await expect(initDatadog(desktop)).resolves.toBeUndefined()
    setDatadogConsent(true, 'device')
    expect(sdk.setTrackingConsent).not.toHaveBeenCalled()
  })
})
