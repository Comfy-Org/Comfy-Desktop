import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const userData = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }))

import {
  AGENT_TELEMETRY_CONSENT_FILENAME,
  agentTelemetryConsentPath,
  writeAgentTelemetryConsent
} from './agentTelemetryConsent'

describe('writeAgentTelemetryConsent', () => {
  beforeEach(() => {
    userData.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-consent-'))
  })
  afterEach(() => {
    fs.rmSync(userData.dir, { recursive: true, force: true })
  })

  it('writes on, then off, to the file the agent re-reads per batch', () => {
    const file = path.join(userData.dir, AGENT_TELEMETRY_CONSENT_FILENAME)
    expect(agentTelemetryConsentPath()).toBe(file)
    expect(writeAgentTelemetryConsent(true)).toBe(true)
    expect(fs.readFileSync(file, 'utf8').trim()).toBe('on')
    expect(writeAgentTelemetryConsent(false)).toBe(true)
    expect(fs.readFileSync(file, 'utf8').trim()).toBe('off')
    expect(fs.readdirSync(userData.dir)).toEqual([AGENT_TELEMETRY_CONSENT_FILENAME])
  })

  it('reports a failed write without throwing', () => {
    userData.dir = path.join(userData.dir, 'missing', 'dir')
    expect(writeAgentTelemetryConsent(true)).toBe(false)
    expect(writeAgentTelemetryConsent(false)).toBe(false)
  })
})
