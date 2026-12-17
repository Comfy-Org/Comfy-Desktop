import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { reportUnexpectedExit, type CrashWatch } from './crashReport'
import { hasProcessDump } from './crashDumps'
import { isPidAlive } from './processIdentity'

const capture = vi.hoisted(() => vi.fn())
vi.mock('posthog-node', () => ({
  PostHog: class {
    captureImmediate = capture
  }
}))
vi.mock('./processIdentity', () => ({ isPidAlive: vi.fn() }))
vi.mock('./crashDumps', () => ({ hasProcessDump: vi.fn() }))

const logs = {
  enabled: true,
  site: 'us5.datadoghq.com',
  token: 'public-client-token',
  service: 'comfyui-desktop-2',
  version: 'v1.3.1-build',
  env: 'prod-v2'
}

const run: CrashWatch = {
  pid: 1075,
  startedAt: 1000,
  dumpsDir: '/private/crash/path',
  posthog: { apiKey: 'public-ingestion-key', host: 'https://example.org' },
  properties: {
    launch_id: 'one-launch',
    installation_id: 'one-device',
    app_version: '1.3.1',
    is_packaged: true,
    platform: 'win32',
    env: 'prod',
    telemetry_origin: 'desktop_main'
  }
}

describe('crash reports after loss of the main process', () => {
  const send = vi.fn<typeof fetch>()
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(3000)
    vi.stubGlobal('fetch', send)
    vi.mocked(isPidAlive).mockReturnValue(false)
    vi.mocked(hasProcessDump).mockReturnValue(true)
  })
  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
    vi.resetAllMocks()
  })

  it('sends one report to each destination with the release that crashed and no dump data', async () => {
    await reportUnexpectedExit(run, logs)
    expect(hasProcessDump).toHaveBeenCalledExactlyOnceWith('/private/crash/path', 1075, 1000)
    expect(capture).toHaveBeenCalledExactlyOnceWith({
      distinctId: 'one-launch',
      timestamp: new Date(3000),
      event: 'comfy.platform.app.crashed',
      properties: { ...run.properties, uptime_ms: 2000 }
    })
    expect(send).toHaveBeenCalledOnce()
    const [url, options] = send.mock.calls[0]!
    expect(String(url)).toMatch(/^https:\/\/browser-intake-us5-datadoghq\.com\/api\/v2\/logs\?/)
    expect(new URL(String(url)).searchParams.get('dd-api-key')).toBe(logs.token)
    expect(JSON.parse(String(options?.body))).toEqual({
      ...run.properties,
      uptime_ms: 2000,
      env: 'prod-v2',
      service: logs.service,
      version: logs.version,
      usr: { id: 'one-device' },
      message: 'comfy.platform.app.crashed',
      status: 'error'
    })
  })

  it('allows Crashpad to finish writing without moving the time of death', async () => {
    vi.mocked(hasProcessDump).mockReturnValueOnce(false).mockReturnValueOnce(false)
    send.mockRejectedValueOnce(new Error('offline'))
    const report = reportUnexpectedExit(run, logs)
    await vi.runAllTimersAsync()
    await report
    expect(capture).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({
        event: 'comfy.platform.app.crashed',
        timestamp: new Date(3000)
      })
    )
  })

  it('distinguishes an unclean exit without a dump even if PostHog is unavailable', async () => {
    vi.mocked(hasProcessDump).mockReturnValue(false)
    capture.mockRejectedValueOnce(new Error('offline'))
    const report = reportUnexpectedExit(run, logs)
    await vi.runAllTimersAsync()
    await report
    expect(send).toHaveBeenCalledOnce()
    expect(JSON.parse(String(send.mock.calls[0]![1]?.body))).toMatchObject({
      message: 'comfy.platform.app.unclean_exit',
      status: 'warn'
    })
  })

  it('ignores an IPC disconnect while Desktop is still alive', async () => {
    vi.mocked(hasProcessDump).mockReturnValue(false)
    vi.mocked(isPidAlive).mockReturnValue(true)
    const report = reportUnexpectedExit(run, logs)
    await vi.runAllTimersAsync()
    await report
    expect(isPidAlive).toHaveBeenCalledWith(1075)
    expect(send).not.toHaveBeenCalled()
    expect(capture).not.toHaveBeenCalled()
  })

  it.each([
    [false, true, 'prod'],
    [true, false, 'prod'],
    [true, true, 'staging']
  ] as const)(
    'keeps nonproduction and disabled reports off Datadog (enabled %s, packaged %s, env %s)',
    async (enabled, isPackaged, env) => {
      await reportUnexpectedExit(
        { ...run, properties: { ...run.properties, is_packaged: isPackaged, env } },
        { ...logs, enabled }
      )
      expect(send).not.toHaveBeenCalled()
    }
  )
})
