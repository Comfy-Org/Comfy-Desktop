import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('./appLog', () => ({ getAppLogDir: () => os.tmpdir() }))

import {
  INSTALL_FAILURE_LOG_TAIL_CHARS,
  clearInstallFailure,
  hasInstallFailure,
  readInstallFailureOutcome,
  readInstallFailure,
  saveInstallFailure,
  trackInstallFailure
} from './installFailureRecord'

const STEPS = [
  { phase: 'download', label: 'Download' },
  { phase: 'extract', label: 'Extract' },
  { phase: 'setup', label: 'Set up environment' }
]

describe('trackInstallFailure', () => {
  it('passes progress and output through and remembers the step that was running', () => {
    const sendProgress = vi.fn()
    const sendOutput = vi.fn()
    const tracker = trackInstallFailure(sendProgress, sendOutput, () => 42)

    tracker.sendProgress('steps', { steps: STEPS })
    tracker.sendProgress('download', { percent: 100 })
    tracker.sendProgress('setup', { percent: 10 })
    tracker.sendOutput('[setup] Creating Python 3.12 environment\n')
    tracker.sendOutput('ERROR: ConnectionResetError\n')

    expect(sendProgress).toHaveBeenCalledTimes(3)
    expect(sendOutput).toHaveBeenCalledTimes(2)
    expect(tracker.failure('pip exited with code 2')).toEqual({
      message: 'pip exited with code 2',
      steps: STEPS,
      failedPhase: 'setup',
      log: '[setup] Creating Python 3.12 environment\nERROR: ConnectionResetError\n',
      at: 42
    })
  })

  it('ignores progress phases that are not install steps', () => {
    const tracker = trackInstallFailure(vi.fn(), vi.fn())
    tracker.sendProgress('steps', { steps: STEPS })
    tracker.sendProgress('extract', {})
    tracker.sendProgress('delete', {})

    expect(tracker.failure('x').failedPhase).toBe('extract')
  })

  it('keeps only the end of a very long log', () => {
    const tracker = trackInstallFailure(vi.fn(), vi.fn())
    tracker.sendOutput('a'.repeat(INSTALL_FAILURE_LOG_TAIL_CHARS * 3))
    tracker.sendOutput('the last line')

    const { log } = tracker.failure('x')
    expect(log).toHaveLength(INSTALL_FAILURE_LOG_TAIL_CHARS)
    expect(log.endsWith('the last line')).toBe(true)
  })
})

describe('saved install failures', () => {
  let dir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'install-failure-'))
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('remembers that Desktop closed during the install', () => {
    const failure = { message: 'closed', steps: [], failedPhase: null, log: '', at: 1 }
    saveInstallFailure('build-1', { ...failure, interrupted: true }, dir)
    saveInstallFailure('build-2', failure, dir)
    expect(readInstallFailure('build-1', dir)).toEqual({ ...failure, interrupted: true })
    expect(readInstallFailure('build-2', dir)).toEqual(failure)
  })

  it('reads back what was saved, and nothing once cleared', () => {
    const failure = {
      message: 'pip exited with code 2',
      steps: STEPS,
      failedPhase: 'setup',
      log: 'ERROR: ConnectionResetError\n',
      at: 1
    }
    saveInstallFailure('build-1', failure, dir)
    expect(readInstallFailure('build-1', dir)).toEqual(failure)
    expect(hasInstallFailure('build-1', dir)).toBe(true)

    clearInstallFailure('build-1', dir)
    expect(readInstallFailure('build-1', dir)).toBeNull()
    expect(hasInstallFailure('build-1', dir)).toBe(false)
  })

  it('has nothing for a build that never failed', () => {
    expect(readInstallFailure('never-failed', dir)).toBeNull()
  })

  it('treats a damaged file as no saved failure', () => {
    fs.mkdirSync(path.join(dir, 'install-failures'), { recursive: true })
    fs.writeFileSync(path.join(dir, 'install-failures', 'broken.json'), '{not json')
    expect(readInstallFailure('broken', dir)).toBeNull()
    expect(hasInstallFailure('broken', dir)).toBe(false)
    expect(readInstallFailureOutcome('broken', dir).kind).toBe('absent')
  })

  it('distinguishes an unreadable failure from an absent one after all read retries', () => {
    const read = vi.spyOn(fs, 'readFileSync').mockImplementation(() => {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    })
    try {
      expect(readInstallFailureOutcome('locked', dir).kind).toBe('unreadable')
      expect(read.mock.calls.length).toBeGreaterThan(1)
    } finally {
      read.mockRestore()
    }
    expect(readInstallFailureOutcome('missing', dir).kind).toBe('absent')
  })

  it('still offers a retry when the failure file is briefly locked at startup', () => {
    saveInstallFailure(
      'locked',
      { message: 'failed', steps: [], failedPhase: null, log: '', at: 1 },
      dir
    )
    const read = vi.spyOn(fs, 'readFileSync').mockImplementationOnce(() => {
      throw Object.assign(new Error('busy'), { code: 'EBUSY' })
    })
    try {
      expect(hasInstallFailure('locked', dir)).toBe(true)
    } finally {
      read.mockRestore()
    }
  })

  it('cannot be pointed outside its folder by the build id', () => {
    saveInstallFailure(
      '../escape',
      { message: 'm', steps: [], failedPhase: null, log: '', at: 0 },
      dir
    )
    expect(fs.existsSync(path.join(dir, 'escape.json'))).toBe(false)
    expect(fs.existsSync(path.join(dir, 'install-failures', 'escape.json'))).toBe(true)
  })
})
