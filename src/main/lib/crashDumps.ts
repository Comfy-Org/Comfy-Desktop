import fs from 'fs'
import path from 'path'

const MAX_CRASH_DUMPS = 3

function collectDumps(dir: string): { file: string; mtimeMs: number }[] {
  const out: { file: string; mtimeMs: number }[] = []
  let entries: fs.Dirent[]
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true })
  } catch {
    return out
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      out.push(...collectDumps(full))
    } else if (entry.isFile() && entry.name.toLowerCase().endsWith('.dmp')) {
      try {
        out.push({ file: full, mtimeMs: fs.statSync(full).mtimeMs })
      } catch {}
    }
  }
  return out
}

export function pruneCrashDumps({
  dir,
  maxFiles = MAX_CRASH_DUMPS
}: {
  dir: string
  maxFiles?: number
}): number {
  if (maxFiles < 0) return 0

  const dumps = collectDumps(dir)
  if (dumps.length <= maxFiles) return 0

  dumps.sort((a, b) => b.mtimeMs - a.mtimeMs)
  let deleted = 0
  for (const { file } of dumps.slice(maxFiles)) {
    try {
      fs.unlinkSync(file)
      deleted++
    } catch {}
  }
  return deleted
}

const MISC_INFO_STREAM = 15
const HAS_PROCESS_ID = 1
const DIRECTORY_ENTRY_SIZE = 12

function dumpProcessId(file: string): number | null {
  const fd = fs.openSync(file, 'r')
  try {
    const header = Buffer.alloc(32)
    if (fs.readSync(fd, header, 0, header.length, 0) !== header.length) return null
    if (header.toString('ascii', 0, 4) !== 'MDMP') return null
    const count = header.readUInt32LE(8)
    const offset = header.readUInt32LE(12)
    if (count > 128) return null
    const directory = Buffer.alloc(count * DIRECTORY_ENTRY_SIZE)
    if (fs.readSync(fd, directory, 0, directory.length, offset) !== directory.length) return null
    for (let i = 0; i < directory.length; i += DIRECTORY_ENTRY_SIZE) {
      if (directory.readUInt32LE(i) !== MISC_INFO_STREAM) continue
      const info = Buffer.alloc(12)
      if (directory.readUInt32LE(i + 4) < info.length) return null
      const infoOffset = directory.readUInt32LE(i + 8)
      if (fs.readSync(fd, info, 0, info.length, infoOffset) !== info.length) return null
      if (!(info.readUInt32LE(4) & HAS_PROCESS_ID)) return null
      return info.readUInt32LE(8)
    }
    return null
  } finally {
    fs.closeSync(fd)
  }
}

export function hasProcessDump(dir: string, pid: number, startedAt: number): boolean {
  return collectDumps(dir).some(({ file, mtimeMs }) => {
    if (mtimeMs < startedAt) return false
    try {
      return dumpProcessId(file) === pid
    } catch {
      return false
    }
  })
}
