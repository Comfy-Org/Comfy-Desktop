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
  AGENT_AUTO_OPEN_FLAG_KEY,
  initAgentAutoOpen,
  shouldAutoOpenAgent
} from './agentAutoOpen'

const BOOT = { distinctId: 'install-1' }
const PAGE = 7

async function launch(flag: unknown): Promise<void> {
  _resetForTest()
  getOpsFlagResult.mockResolvedValueOnce(flag)
  await initAgentAutoOpen(BOOT)
}

const ON = { kind: 'value', value: true }
const OFF = { kind: 'value', value: false }

beforeEach(() => {
  configDirectory = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-auto-open-'))
  getOpsFlagResult.mockReset()
  _resetForTest()
})

afterEach(() => {
  _resetForTest()
  fs.rmSync(configDirectory, { recursive: true, force: true })
})

describe('agent auto-open', () => {
  it('never opens on the first launch', async () => {
    await launch(ON)

    expect(shouldAutoOpenAgent(PAGE)).toBe(false)
    expect(getOpsFlagResult.mock.calls[0]?.[0]).toBe(AGENT_AUTO_OPEN_FLAG_KEY)
  })

  it('opens once on the second launch, for one page only', async () => {
    await launch(ON)
    await launch(ON)

    expect(shouldAutoOpenAgent(PAGE)).toBe(true)
    expect(shouldAutoOpenAgent(PAGE), 'a reload of the same page keeps its answer').toBe(true)
    expect(shouldAutoOpenAgent(PAGE + 1), 'a second build in the same launch').toBe(false)
  })

  it('does not open again on later launches', async () => {
    await launch(ON)
    await launch(ON)
    expect(shouldAutoOpenAgent(PAGE)).toBe(true)

    await launch(ON)
    expect(shouldAutoOpenAgent(PAGE)).toBe(false)
  })

  it('stays closed while the flag is off or unreachable', async () => {
    await launch(OFF)
    await launch(OFF)
    expect(shouldAutoOpenAgent(PAGE)).toBe(false)

    await launch({ kind: 'unreachable' })
    expect(shouldAutoOpenAgent(PAGE)).toBe(false)
  })

  it('opens on the first launch after the flag turns on, once past the first launch', async () => {
    await launch(OFF)
    await launch(OFF)
    await launch(ON)

    expect(shouldAutoOpenAgent(PAGE)).toBe(true)
  })
})
