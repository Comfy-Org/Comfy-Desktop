import fs from 'fs'
import path from 'path'

export const DISK_SPACE_RESERVE_BYTES = 512 * 1024 * 1024
const SPACE_CHECK_INTERVAL_BYTES = 64 * 1024 * 1024
const CHECKPOINT_RESERVE_BYTES = 64 * 1024
export const SPACE_PAUSE_RETENTION_MS = 7 * 24 * 60 * 60 * 1000

export function isDiskFull(error: unknown): boolean {
  return (error as NodeJS.ErrnoException | null)?.code === 'ENOSPC'
}

export function reserveCheckpointSpace(stagingPath: string): (() => void) | undefined {
  const reserve = stagingPath + '.reserve'
  let fd: number | undefined
  let linked = false
  const release = (): void => {
    if (fd === undefined) return
    try {
      fs.closeSync(fd)
    } catch {}
    fd = undefined
  }
  try {
    fd = fs.openSync(reserve, 'wx')
    linked = true
    fs.unlinkSync(reserve)
    linked = false
    fs.writeFileSync(fd, Buffer.alloc(CHECKPOINT_RESERVE_BYTES))
    return release
  } catch {
    release()
    if (linked) {
      try {
        fs.unlinkSync(reserve)
      } catch {}
    }
    return undefined
  }
}

export function monitorDiskSpace(stagingPath: string, onLowSpace: () => void) {
  let nextCheck = SPACE_CHECK_INTERVAL_BYTES
  let checking = false
  let receivedAll = false
  return (receivedBytes: number, totalBytes: number): void => {
    receivedAll = totalBytes > 0 && receivedBytes >= totalBytes
    if (receivedAll || checking || receivedBytes < nextCheck) return
    nextCheck = receivedBytes + SPACE_CHECK_INTERVAL_BYTES
    checking = true
    void fs.promises.statfs(path.dirname(stagingPath)).then(
      (stats) => {
        checking = false
        if (!receivedAll && stats.bavail * stats.bsize < DISK_SPACE_RESERVE_BYTES) onLowSpace()
      },
      () => {
        checking = false
      }
    )
  }
}

function freeBytesAt(dir: string): number | null {
  try {
    const stats = fs.statfsSync(dir)
    return stats.bavail * stats.bsize
  } catch {
    return null
  }
}

function stagedBytesOnDisk(stagingPath: string): number {
  try {
    const stats = fs.statSync(stagingPath)
    return Math.min(stats.size, stats.blocks * 512)
  } catch {
    return 0
  }
}

function gigabytesRoundedUp(bytes: number): string {
  return (Math.ceil(bytes / 1e8) / 10).toFixed(1)
}

export function diskSpaceShortfall(stagingPath: string, totalBytes: number): string | null {
  if (totalBytes <= 0) return null
  const remaining = totalBytes - stagedBytesOnDisk(stagingPath)
  if (remaining <= 0) return null
  const free = freeBytesAt(path.dirname(stagingPath))
  if (free === null) return null
  const needed = remaining + DISK_SPACE_RESERVE_BYTES
  if (needed <= free) return null
  return `Free up ${gigabytesRoundedUp(needed - free)} GB of space, then try again`
}

export function hasSpaceToResume(stagingPath: string, totalBytes: number): boolean {
  const free = freeBytesAt(path.dirname(stagingPath))
  if (free === null) return true
  return free >= DISK_SPACE_RESERVE_BYTES + Math.max(0, totalBytes - stagedBytesOnDisk(stagingPath))
}
