import { execFile } from 'child_process'
import path from 'path'

const FSUTIL_TIMEOUT_MS = 5_000

export function stagingNeedsSparseFlag(): boolean {
  return process.platform === 'win32'
}

export function markSparse(filePath: string): Promise<boolean> {
  const fsutil = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'fsutil.exe')
  return new Promise((resolve) => {
    try {
      execFile(
        fsutil,
        ['sparse', 'setflag', filePath],
        { timeout: FSUTIL_TIMEOUT_MS, windowsHide: true },
        (err) => resolve(!err)
      )
    } catch {
      resolve(false)
    }
  })
}
