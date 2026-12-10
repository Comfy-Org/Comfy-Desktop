import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { DISK_SPACE_RESERVE_BYTES, diskSpaceShortfall } from './modelDownloadSpace'
import { markSparse } from './modelDownloadSparse'

const GIB = 1024 * 1024 * 1024

describe('sparse staging file on Windows NTFS', () => {
  let tmpDir: string | undefined

  afterEach(() => {
    vi.restoreAllMocks()
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true })
    tmpDir = undefined
  })

  it.runIf(process.platform === 'win32')(
    'sets the flag without admin rights, so sizing the file and writing far into it allocates only what is written',
    async () => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'model-sparse-test-'))
      const stagingPath = path.join(tmpDir, 'model.safetensors.part')
      const fd = fs.openSync(stagingPath, 'w')
      try {
        expect(await markSparse(stagingPath), 'fsutil sparse setflag failed').toBe(true)
        fs.ftruncateSync(fd, 4 * GIB)
        fs.writeSync(fd, Buffer.alloc(1024 * 1024, 7), 0, 1024 * 1024, 3 * GIB)
      } finally {
        fs.closeSync(fd)
      }

      const stats = fs.statSync(stagingPath)
      expect(stats.size).toBe(4 * GIB)
      expect(stats.blocks * 512).toBeLessThan(64 * 1024 * 1024)

      vi.spyOn(fs, 'statfsSync').mockReturnValue({
        bavail: DISK_SPACE_RESERVE_BYTES,
        bsize: 1
      } as never)
      expect(diskSpaceShortfall(stagingPath, 4 * GIB)).toMatch(
        /^Free up \d+\.\d GB of space, then try again$/
      )
    },
    60_000
  )
})
