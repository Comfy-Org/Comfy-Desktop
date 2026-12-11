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
  MANAGED_BUILDS_FLAG_KEY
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

  it('a fetched off replaces a saved on', async () => {
    await bootAnswering({ kind: 'value', value: true })
    _resetForTest()

    await bootAnswering({ kind: 'value', value: false })
    await vi.waitFor(() => expect(getOpsFlagResult).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setImmediate(resolve))

    await expect(isManagedBuildsEnabled()).resolves.toBe(false)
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
