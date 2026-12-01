import { beforeEach, describe, expect, it, vi } from 'vitest'
import { stopThenRun } from './relaunchAfterAction'

describe('stopThenRun', () => {
  beforeEach(() => {
    ;(window as unknown as { api: unknown }).api = { stopComfyUI: vi.fn(async () => {}) }
  })

  it('skips the action when the task was cancelled while the build stopped', async () => {
    const run = vi.fn(async () => ({ ok: true }))

    await expect(
      stopThenRun(
        'studio',
        () => false,
        () => true,
        run,
        'did not stop'
      )
    ).resolves.toEqual({ ok: false, cancelled: true })
    expect(run).not.toHaveBeenCalled()
  })

  it('runs the action once the build has stopped', async () => {
    const run = vi.fn(async () => ({ ok: true }))

    await expect(
      stopThenRun(
        'studio',
        () => false,
        () => false,
        run,
        'did not stop'
      )
    ).resolves.toEqual({ ok: true })
    expect(run).toHaveBeenCalledOnce()
  })

  it('skips the action and says so when the build is still running after the stop', async () => {
    vi.useFakeTimers()
    try {
      const run = vi.fn(async () => ({ ok: true }))
      const result = stopThenRun(
        'studio',
        () => true,
        () => false,
        run,
        'did not stop'
      )
      await vi.advanceTimersByTimeAsync(10_100)

      await expect(result).resolves.toEqual({
        ok: false,
        running: true,
        message: 'did not stop'
      })
      expect(run).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })
})
