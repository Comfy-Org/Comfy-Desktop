import { EventEmitter } from 'node:events'
import path from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const fork = vi.hoisted(() => vi.fn())
vi.mock('node:child_process', () => ({ fork }))
vi.mock('electron', () => ({ app: { getAppPath: () => 'app.asar' } }))

function createWatcher() {
  return Object.assign(new EventEmitter(), {
    send: vi.fn(),
    unref: vi.fn(),
    channel: { unref: vi.fn() },
    kill: vi.fn()
  })
}

const config = {
  pid: 42,
  startedAt: 1000,
  dumpsDir: 'dumps',
  posthog: { apiKey: 'test', host: 'https://example.org' },
  properties: { launch_id: 'launch' }
}

describe('watching Desktop for unexpected termination', () => {
  beforeEach(() => {
    vi.resetModules()
    fork.mockReset().mockImplementation(createWatcher)
  })

  it('waits for consent, updates the same reporter, and stops it on opt-out', async () => {
    const watcher = await import('./crashWatcher')
    watcher.configureCrashWatcher(structuredClone(config))
    watcher.setCrashReportingConsent(false)
    expect(fork).not.toHaveBeenCalled()
    watcher.setCrashReportingConsent(true)
    watcher.setCrashInstallationId('device')
    expect(fork).toHaveBeenCalledExactlyOnceWith(
      path.join('app.asar', 'out', 'main', 'crashReporter.js'),
      [],
      {
        env: { ELECTRON_RUN_AS_NODE: '1' },
        detached: true,
        execArgv: [],
        stdio: ['ignore', 'ignore', 'ignore', 'ipc']
      }
    )
    const child = fork.mock.results[0]!.value
    expect(child.send).toHaveBeenLastCalledWith(
      expect.objectContaining({
        properties: { launch_id: 'launch', installation_id: 'device' }
      })
    )
    expect(child.unref).toHaveBeenCalledOnce()
    expect(child.channel.unref).toHaveBeenCalledOnce()
    watcher.setCrashReportingConsent(false)
    expect(child.kill).toHaveBeenCalledOnce()
    watcher.resumeRun()
    expect(fork).toHaveBeenCalledOnce()
  })

  it('stops on an intentional exit, then resumes if an update failed', async () => {
    const watcher = await import('./crashWatcher')
    watcher.configureCrashWatcher(structuredClone(config))
    watcher.setCrashReportingConsent(true)
    const first = fork.mock.results[0]!.value
    watcher.endRunCleanly()
    watcher.endRunCleanly()
    expect(first.kill).toHaveBeenCalledOnce()
    watcher.resumeRun()
    expect(fork).toHaveBeenCalledTimes(2)
    first.emit('close')
    watcher.endRunCleanly()
    expect(fork.mock.results[1]!.value.kill).toHaveBeenCalledOnce()
  })

  it('restarts a lost reporter once and avoids a crash loop', async () => {
    const watcher = await import('./crashWatcher')
    watcher.configureCrashWatcher(structuredClone(config))
    watcher.setCrashReportingConsent(true)
    fork.mock.results[0]!.value.emit('close')
    expect(fork).toHaveBeenCalledTimes(2)
    expect(fork.mock.results[1]!.value.send).toHaveBeenCalledWith(config)
    fork.mock.results[1]!.value.emit('close')
    expect(fork).toHaveBeenCalledTimes(2)
  })

  it('does not prevent startup when the reporter cannot be launched', async () => {
    const watcher = await import('./crashWatcher')
    fork.mockImplementationOnce(() => {
      throw new Error('cannot fork')
    })
    watcher.configureCrashWatcher(structuredClone(config))
    expect(() => watcher.setCrashReportingConsent(true)).not.toThrow()
    watcher.setCrashInstallationId('device')
    expect(fork).toHaveBeenCalledTimes(2)
  })
})
