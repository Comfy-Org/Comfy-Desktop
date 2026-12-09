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
  initRecentWorkflowsFlag,
  isRecentWorkflowsEnabled,
  RECENT_WORKFLOWS_FLAG_KEY
} from './recentWorkflowsFlag'

function bootAnswering(result: unknown): Promise<void> {
  getOpsFlagResult.mockResolvedValueOnce(result)
  return initRecentWorkflowsFlag({ distinctId: 'install-1' })
}

beforeEach(() => {
  configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'recent-workflows-flag-'))
  getOpsFlagResult.mockReset()
  _resetForTest()
})

afterEach(() => {
  _resetForTest()
  fs.rmSync(configDirectory, { recursive: true, force: true })
})

describe('recent workflows flag', () => {
  it('is off before any fetch', async () => {
    await expect(isRecentWorkflowsEnabled()).resolves.toBe(false)
  })

  it('stays off when PostHog is unreachable', async () => {
    await bootAnswering({ kind: 'unreachable' })

    await expect(isRecentWorkflowsEnabled()).resolves.toBe(false)
    expect(getOpsFlagResult.mock.calls[0]?.[0]).toBe('desktop_recent_workflows')
    expect(RECENT_WORKFLOWS_FLAG_KEY).toBe('desktop_recent_workflows')
  })

  it('turns on when the flag serves true', async () => {
    await bootAnswering({ kind: 'value', value: true })

    await expect(isRecentWorkflowsEnabled()).resolves.toBe(true)
  })

  it('turns on when the flag serves on', async () => {
    await bootAnswering({ kind: 'value', value: 'on' })

    await expect(isRecentWorkflowsEnabled()).resolves.toBe(true)
  })

  it('stays off for any other value', async () => {
    await bootAnswering({ kind: 'value', value: 'control' })

    await expect(isRecentWorkflowsEnabled()).resolves.toBe(false)
  })
})
