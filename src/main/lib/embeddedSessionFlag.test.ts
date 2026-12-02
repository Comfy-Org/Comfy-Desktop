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
  EMBEDDED_SESSION_FLAG_KEY,
  initEmbeddedSessionFlag,
  isEmbeddedSessionEnabled
} from './embeddedSessionFlag'

const BOOT = { distinctId: 'install-1' }

function bootAnswering(result: unknown): Promise<void> {
  getOpsFlagResult.mockResolvedValueOnce(result)
  return initEmbeddedSessionFlag(BOOT)
}

function lateAnswerCallback(call: number): (result: unknown) => void {
  const late = getOpsFlagResult.mock.calls[call]?.[3]
  expect(late, 'the flag must accept an answer that arrives after its deadline').toBeTypeOf(
    'function'
  )
  return late as (result: unknown) => void
}

beforeEach(() => {
  configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'embedded-session-flag-'))
  getOpsFlagResult.mockReset()
  _resetForTest()
})

afterEach(() => {
  _resetForTest()
  fs.rmSync(configDirectory, { recursive: true, force: true })
})

describe('embedded session flag', () => {
  it('is off before any fetch', async () => {
    await expect(isEmbeddedSessionEnabled()).resolves.toBe(false)
  })

  it('stays off when PostHog is unreachable with nothing saved', async () => {
    await bootAnswering({ kind: 'unreachable' })

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(false)
    expect(getOpsFlagResult.mock.calls[0]?.[0]).toBe(EMBEDDED_SESSION_FLAG_KEY)
  })

  it('turns on when the flag serves true in time', async () => {
    await bootAnswering({ kind: 'value', value: true })

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(true)
  })

  it('turns on when the answer arrives after the deadline', async () => {
    await bootAnswering({ kind: 'unreachable' })

    lateAnswerCallback(0)({ kind: 'value', value: true })

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(true)
  })

  it('a late answer is on from the start of the next launch', async () => {
    await bootAnswering({ kind: 'unreachable' })
    lateAnswerCallback(0)({ kind: 'value', value: true })
    _resetForTest()

    getOpsFlagResult.mockReturnValueOnce(new Promise(() => {}))
    await initEmbeddedSessionFlag(BOOT)

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(true)
  })

  it('a fetched off turns a saved on off', async () => {
    await bootAnswering({ kind: 'value', value: true })
    _resetForTest()

    await bootAnswering({ kind: 'value', value: false })
    await vi.waitFor(() => expect(getOpsFlagResult).toHaveBeenCalledTimes(2))
    await new Promise((resolve) => setImmediate(resolve))

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(false)
  })

  it('accepts the "on" string value', async () => {
    await bootAnswering({ kind: 'value', value: 'on' })

    await expect(isEmbeddedSessionEnabled()).resolves.toBe(true)
  })
})
