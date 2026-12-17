import { afterEach, beforeEach, describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import os from 'os'

import { hasProcessDump, pruneCrashDumps } from './crashDumps'

describe('pruneCrashDumps', () => {
  let tmpDir: string

  afterEach(() => {
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
  })

  function makeDump(dir: string, name: string, ageMs: number): string {
    const file = path.join(dir, name)
    fs.writeFileSync(file, 'dump')
    const t = Date.now() - ageMs
    fs.utimesSync(file, t / 1000, t / 1000)
    return file
  }

  it('keeps the newest maxFiles and deletes the rest', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crashdumps-'))
    const newest = makeDump(tmpDir, 'a.dmp', 0)
    const mid = makeDump(tmpDir, 'b.dmp', 10_000)
    const oldest = makeDump(tmpDir, 'c.dmp', 20_000)

    const deleted = pruneCrashDumps({ dir: tmpDir, maxFiles: 2 })

    expect(deleted).toBe(1)
    expect(fs.existsSync(newest)).toBe(true)
    expect(fs.existsSync(mid)).toBe(true)
    expect(fs.existsSync(oldest)).toBe(false)
  })

  it('recurses into Crashpad subdirectories', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crashdumps-'))
    const reports = path.join(tmpDir, 'reports')
    fs.mkdirSync(reports)
    const newest = makeDump(reports, 'a.dmp', 0)
    const oldest = makeDump(reports, 'b.dmp', 10_000)

    const deleted = pruneCrashDumps({ dir: tmpDir, maxFiles: 1 })

    expect(deleted).toBe(1)
    expect(fs.existsSync(newest)).toBe(true)
    expect(fs.existsSync(oldest)).toBe(false)
  })

  it('only touches .dmp files', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crashdumps-'))
    fs.writeFileSync(path.join(tmpDir, 'settings.dat'), 'keep')
    makeDump(tmpDir, 'a.dmp', 0)
    makeDump(tmpDir, 'b.dmp', 10_000)

    pruneCrashDumps({ dir: tmpDir, maxFiles: 1 })

    expect(fs.existsSync(path.join(tmpDir, 'settings.dat'))).toBe(true)
  })

  it('is a no-op when under the cap or the dir is missing', () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crashdumps-'))
    makeDump(tmpDir, 'a.dmp', 0)
    expect(pruneCrashDumps({ dir: tmpDir, maxFiles: 10 })).toBe(0)
    expect(pruneCrashDumps({ dir: path.join(tmpDir, 'nope'), maxFiles: 1 })).toBe(0)
  })
})

describe('identifying the process that crashed', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'crash-id-'))
  const reports = path.join(dir, 'reports')
  const file = path.join(reports, 'crash.dmp')

  beforeEach(() => {
    fs.mkdirSync(reports, { recursive: true })
  })
  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

  function makeDump() {
    const dump = Buffer.alloc(68)
    dump.write('MDMP')
    dump.writeUInt32LE(2, 8)
    dump.writeUInt32LE(32, 12)
    dump.writeUInt32LE(15, 44)
    dump.writeUInt32LE(12, 48)
    dump.writeUInt32LE(56, 52)
    dump.writeUInt32LE(12, 56)
    dump.writeUInt32LE(1, 60)
    dump.writeUInt32LE(1288, 64)
    return dump
  }

  it('matches the main process and ignores a renderer or a previous run with the same pid', () => {
    fs.writeFileSync(file, makeDump())
    expect(hasProcessDump(dir, 1288, 0)).toBe(true)
    expect(hasProcessDump(dir, 12, 0)).toBe(false)
    expect(hasProcessDump(dir, 1288, Date.now() + 1000)).toBe(false)
  })

  it('ignores a partial dump and an unset process id flag', () => {
    const dump = makeDump()
    fs.writeFileSync(file, dump.subarray(0, 62))
    expect(hasProcessDump(dir, 1288, 0)).toBe(false)
    dump.writeUInt32LE(0, 60)
    fs.writeFileSync(file, dump)
    expect(hasProcessDump(dir, 1288, 0)).toBe(false)
  })

  it('bounds reads for unexpected headers and treats a missing directory as no evidence', () => {
    const dump = makeDump()
    dump.writeUInt32LE(0xffffffff, 8)
    fs.writeFileSync(file, dump)
    expect(hasProcessDump(dir, 1288, 0)).toBe(false)
    expect(hasProcessDump(path.join(dir, 'absent'), 1288, 0)).toBe(false)
  })
})
