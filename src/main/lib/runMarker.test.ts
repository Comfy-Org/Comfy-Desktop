import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('electron', () => ({
  app: { getPath: () => os.tmpdir() }
}))

const isPidAlive = vi.fn<(pid: number) => boolean>(() => false)
vi.mock('./processIdentity', () => ({
  isPidAlive: (pid: number) => isPidAlive(pid)
}))

import {
  RUN_MARKER_FILE,
  _resetRunMarkerForTest,
  beginRun,
  endRunCleanly,
  previousRunEvents,
  resumeRun
} from './runMarker'

describe('runMarker', () => {
  let dir: string
  let dumpsDir: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-marker-'))
    dumpsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'run-marker-dumps-'))
    isPidAlive.mockReset()
    isPidAlive.mockReturnValue(false)
    _resetRunMarkerForTest()
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    fs.rmSync(dumpsDir, { recursive: true, force: true })
  })

  function writePrevious(marker: Record<string, unknown>): void {
    fs.writeFileSync(path.join(dir, RUN_MARKER_FILE), JSON.stringify(marker))
  }

  function readMarker(): Record<string, unknown> {
    return JSON.parse(fs.readFileSync(path.join(dir, RUN_MARKER_FILE), 'utf-8'))
  }

  function makeDump(name: string, mtimeMs: number): void {
    const file = path.join(dumpsDir, name)
    fs.writeFileSync(file, 'dump')
    fs.utimesSync(file, mtimeMs / 1000, mtimeMs / 1000)
  }

  it('reports nothing on the first run and writes a marker for this run', () => {
    const health = beginRun({ appVersion: '1.2.4', now: 1_000_000, dir, crashDumpsDir: dumpsDir })

    expect(health).toEqual({ uncleanExit: null, crashDumpCount: 0 })
    expect(readMarker()).toEqual({
      pid: process.pid,
      appVersion: '1.2.4',
      startedAt: 1_000_000,
      cleanExit: false
    })
  })

  it('reports an unclean exit when the previous run never marked a clean exit', () => {
    writePrevious({ pid: 999_999, appVersion: '1.2.3', startedAt: 1_000_000, cleanExit: false })

    const health = beginRun({ appVersion: '1.2.4', now: 1_090_400, dir, crashDumpsDir: dumpsDir })

    expect(health.uncleanExit).toEqual({ previousAppVersion: '1.2.3', previousRunAgeS: 90 })
  })

  it('does not report an unclean exit after a clean exit', () => {
    writePrevious({ pid: 999_999, appVersion: '1.2.3', startedAt: 1_000_000, cleanExit: true })

    const health = beginRun({ appVersion: '1.2.4', now: 2_000_000, dir, crashDumpsDir: dumpsDir })

    expect(health.uncleanExit).toBeNull()
  })

  it('does not report an unclean exit while the previous process is still alive', () => {
    writePrevious({ pid: 999_999, appVersion: '1.2.3', startedAt: 1_000_000, cleanExit: false })
    isPidAlive.mockReturnValue(true)

    const health = beginRun({ appVersion: '1.2.4', now: 2_000_000, dir, crashDumpsDir: dumpsDir })

    expect(health.uncleanExit).toBeNull()
  })

  it('leaves the run age empty when the previous start time is in the future', () => {
    writePrevious({ pid: 999_999, appVersion: '1.2.3', startedAt: 5_000_000, cleanExit: false })

    const health = beginRun({ appVersion: '1.2.4', now: 1_000_000, dir, crashDumpsDir: dumpsDir })

    expect(health.uncleanExit).toEqual({ previousAppVersion: '1.2.3', previousRunAgeS: null })
  })

  it('ignores an unreadable marker', () => {
    fs.writeFileSync(path.join(dir, RUN_MARKER_FILE), '{not json')

    const health = beginRun({ appVersion: '1.2.4', now: 1_000_000, dir, crashDumpsDir: dumpsDir })

    expect(health).toEqual({ uncleanExit: null, crashDumpCount: 0 })
    expect(readMarker()).toMatchObject({ appVersion: '1.2.4', cleanExit: false })
  })

  it('counts only crash dumps written since the previous run started', () => {
    const previousStart = Date.now() - 60_000
    writePrevious({ pid: 999_999, appVersion: '1.2.3', startedAt: previousStart, cleanExit: true })
    makeDump('before.dmp', previousStart - 10_000)
    makeDump('during-1.dmp', previousStart + 10_000)
    makeDump('during-2.dmp', previousStart + 20_000)
    makeDump('notes.txt', previousStart + 20_000)

    const health = beginRun({ appVersion: '1.2.4', dir, crashDumpsDir: dumpsDir })

    expect(health).toEqual({ uncleanExit: null, crashDumpCount: 2 })
  })

  it('endRunCleanly marks the marker clean and resumeRun marks it dirty again', () => {
    beginRun({ appVersion: '1.2.4', now: 1_000_000, dir, crashDumpsDir: dumpsDir })

    endRunCleanly()
    expect(readMarker()).toMatchObject({ cleanExit: true })

    resumeRun()
    expect(readMarker()).toMatchObject({ cleanExit: false })
  })

  it('endRunCleanly and resumeRun do nothing before a run has begun', () => {
    endRunCleanly()
    resumeRun()

    expect(fs.existsSync(path.join(dir, RUN_MARKER_FILE))).toBe(false)
  })
})

describe('previousRunEvents', () => {
  it('returns nothing for a healthy previous run', () => {
    expect(previousRunEvents({ uncleanExit: null, crashDumpCount: 0 }, false)).toEqual([])
  })

  it('reports an unclean exit with the version, age and whether ComfyUI was left running', () => {
    expect(
      previousRunEvents(
        { uncleanExit: { previousAppVersion: '1.2.3', previousRunAgeS: 90 }, crashDumpCount: 0 },
        true
      )
    ).toEqual([
      {
        event: 'comfy.desktop.app.unclean_exit',
        properties: {
          previous_app_version: '1.2.3',
          previous_run_age_s: 90,
          prior_comfyui_running: true
        }
      }
    ])
  })

  it('reports crash dumps with a count and whether the run also ended uncleanly', () => {
    const events = previousRunEvents(
      { uncleanExit: { previousAppVersion: null, previousRunAgeS: null }, crashDumpCount: 3 },
      false
    )

    expect(events.map((e) => e.event)).toEqual([
      'comfy.desktop.app.unclean_exit',
      'comfy.desktop.app.crash_dumps_found'
    ])
    expect(events[1]!.properties).toEqual({ crash_dump_count: 3, unclean_exit: true })
  })
})
