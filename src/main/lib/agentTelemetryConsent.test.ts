import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const userData = vi.hoisted(() => ({ dir: '' }))
vi.mock('electron', () => ({ app: { getPath: () => userData.dir } }))

import {
  AGENT_TELEMETRY_CONSENT_FILENAME,
  agentTelemetryConsentPath,
  recordAgentTelemetryConsent,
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

  it('records a withdrawal in place when the agent holds the file open', () => {
    const file = path.join(userData.dir, AGENT_TELEMETRY_CONSENT_FILENAME)
    writeAgentTelemetryConsent(true)
    const rename = vi.spyOn(fs, 'renameSync').mockImplementationOnce(() => {
      throw new Error('EPERM')
    })
    try {
      expect(writeAgentTelemetryConsent(false)).toBe(true)
    } finally {
      rename.mockRestore()
    }
    expect(fs.readFileSync(file, 'utf8').trim()).toBe('off')
    expect(fs.readdirSync(userData.dir)).toEqual([AGENT_TELEMETRY_CONSENT_FILENAME])
  })

  it('retries a withdrawal that could not be written until it lands', () => {
    vi.useFakeTimers()
    const file = path.join(userData.dir, AGENT_TELEMETRY_CONSENT_FILENAME)
    writeAgentTelemetryConsent(true)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementation(() => {
      throw new Error('EBUSY')
    })
    const remove = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw new Error('EBUSY')
    })
    try {
      recordAgentTelemetryConsent(false)
      expect(fs.readFileSync(file, 'utf8').trim()).toBe('on')
      expect(warn).toHaveBeenCalledOnce()
      write.mockRestore()
      remove.mockRestore()
      vi.advanceTimersByTime(1000)
      expect(fs.readFileSync(file, 'utf8').trim()).toBe('off')
    } finally {
      write.mockRestore()
      remove.mockRestore()
      warn.mockRestore()
      vi.useRealTimers()
    }
  })

  it('drops a pending withdrawal retry once consent changes again', () => {
    vi.useFakeTimers()
    const file = path.join(userData.dir, AGENT_TELEMETRY_CONSENT_FILENAME)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const write = vi.spyOn(fs, 'writeFileSync').mockImplementationOnce(() => {
      throw new Error('EBUSY')
    })
    const remove = vi.spyOn(fs, 'rmSync').mockImplementation(() => {
      throw new Error('EBUSY')
    })
    try {
      write.mockImplementationOnce(() => {
        throw new Error('EBUSY')
      })
      recordAgentTelemetryConsent(false)
      write.mockRestore()
      remove.mockRestore()
      recordAgentTelemetryConsent(true)
      vi.advanceTimersByTime(5000)
      expect(fs.readFileSync(file, 'utf8').trim()).toBe('on')
    } finally {
      write.mockRestore()
      remove.mockRestore()
      warn.mockRestore()
      vi.useRealTimers()
    }
  })

  it('reports a failed write without throwing', () => {
    userData.dir = path.join(userData.dir, 'missing', 'dir')
    expect(writeAgentTelemetryConsent(true)).toBe(false)
    expect(writeAgentTelemetryConsent(false)).toBe(false)
  })
})
