import fs from 'fs'
import os from 'os'
import path from 'path'

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const getOpsFlagResult = vi.fn()
vi.mock('./telemetry', () => ({
  getOpsFlagResult: (...args: unknown[]) => getOpsFlagResult(...args)
}))

let configDirectory = ''
vi.mock('./paths', () => ({ configDir: () => configDirectory }))

import {
  _resetForTest,
  initManagedBuildsFlag,
  isManagedBuildsEnabled,
  MANAGED_BUILDS_FLAG_KEY,
  MANAGED_BUILDS_SAVED_MAX_AGE_MS
} from './managedBuildsFlag'

const BOOT = { distinctId: 'install-1' }

function bootAnswering(result: unknown): Promise<void> {
  getOpsFlagResult.mockResolvedValueOnce(result)
  return initManagedBuildsFlag(BOOT)
}

beforeEach(() => {
  configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'managed-builds-flag-'))
  getOpsFlagResult.mockReset()
  _resetForTest()
})

afterEach(() => {
  _resetForTest()
  fs.rmSync(configDirectory, { recursive: true, force: true })
})

describe('managed builds flag', () => {
  it('is off when PostHog is unreachable with nothing saved', async () => {
    await bootAnswering({ kind: 'unreachable' })

    await expect(isManagedBuildsEnabled()).resolves.toBe(false)
    expect(getOpsFlagResult.mock.calls[0]?.[0]).toBe(MANAGED_BUILDS_FLAG_KEY)
  })

  it('stays on for an offline launch after an earlier launch fetched it on', async () => {
    await bootAnswering({ kind: 'value', value: true })
    _resetForTest()

    await bootAnswering({ kind: 'unreachable' })

    await expect(isManagedBuildsEnabled()).resolves.toBe(true)
  })

  it('stays off for an offline launch after an earlier launch fetched it off', async () => {
    await bootAnswering({ kind: 'value', value: false })
    _resetForTest()

    await bootAnswering({ kind: 'unreachable' })

    await expect(isManagedBuildsEnabled()).resolves.toBe(false)
  })

  it("answers with this launch's fetched off, not a saved on, right after boot", async () => {
    await bootAnswering({ kind: 'value', value: true })
    _resetForTest()

    let answer: (result: unknown) => void = () => {}
    getOpsFlagResult.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await initManagedBuildsFlag(BOOT)
    const enabled = isManagedBuildsEnabled()
    answer({ kind: 'value', value: false })

    await expect(enabled).resolves.toBe(false)
  })

  it('keeps one answer for the whole launch when a late reply turns it off, and uses the late reply next launch', async () => {
    await bootAnswering({ kind: 'value', value: true })
    _resetForTest()

    let lateReply: (result: unknown) => void = () => {}
    getOpsFlagResult.mockImplementationOnce(
      async (_key: unknown, _id: unknown, _timeout: unknown, onLate: (r: unknown) => void) => {
        lateReply = onLate
        return { kind: 'unreachable' }
      }
    )
    await initManagedBuildsFlag(BOOT)
    await expect(isManagedBuildsEnabled()).resolves.toBe(true)

    lateReply({ kind: 'value', value: false })

    await expect(isManagedBuildsEnabled()).resolves.toBe(true)

    _resetForTest()
    await bootAnswering({ kind: 'unreachable' })
    await expect(isManagedBuildsEnabled()).resolves.toBe(false)
  })

  it('stops trusting a saved on after a week offline', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      await bootAnswering({ kind: 'value', value: true })
      _resetForTest()
      vi.setSystemTime(Date.now() + MANAGED_BUILDS_SAVED_MAX_AGE_MS + 1)

      await bootAnswering({ kind: 'unreachable' })

      await expect(isManagedBuildsEnabled()).resolves.toBe(false)
    } finally {
      vi.useRealTimers()
    }
  })

  it('an on that arrives after the deadline applies and is saved', async () => {
    await bootAnswering({ kind: 'unreachable' })
    const late = getOpsFlagResult.mock.calls[0]?.[3] as (result: unknown) => void

    late({ kind: 'value', value: 'on' })

    await expect(isManagedBuildsEnabled()).resolves.toBe(true)
    _resetForTest()
    await bootAnswering({ kind: 'unreachable' })
    await expect(isManagedBuildsEnabled()).resolves.toBe(true)
  })
})
