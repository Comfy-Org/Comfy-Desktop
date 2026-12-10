import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  _resetGitBackendSetupForTest,
  awaitGitBackendSetup,
  trackGitBackendSetup
} from './gitBackendReady'

afterEach(() => {
  vi.useRealTimers()
  _resetGitBackendSetupForTest()
})

describe('awaitGitBackendSetup', () => {
  it('returns at once when no setup was started', async () => {
    expect(await awaitGitBackendSetup(5_000)).toBe('ready')
  })

  it('waits for a setup that finishes inside the budget', async () => {
    let finish!: () => void
    trackGitBackendSetup(new Promise<void>((resolve) => (finish = resolve)))
    const waiting = awaitGitBackendSetup(5_000)
    finish()
    expect(await waiting).toBe('ready')
  })

  it('treats a failed setup as finished', async () => {
    trackGitBackendSetup(Promise.reject(new Error('no backend')))
    expect(await awaitGitBackendSetup(5_000)).toBe('ready')
  })

  it('stops waiting when the budget runs out', async () => {
    vi.useFakeTimers()
    trackGitBackendSetup(new Promise<void>(() => {}))
    const waiting = awaitGitBackendSetup(3_000)
    await vi.advanceTimersByTimeAsync(3_000)
    expect(await waiting).toBe('timed_out')
  })

  it('returns at once after the setup has settled', async () => {
    trackGitBackendSetup(Promise.resolve())
    await awaitGitBackendSetup(5_000)
    vi.useFakeTimers()
    expect(await awaitGitBackendSetup(5_000)).toBe('ready')
  })
})
