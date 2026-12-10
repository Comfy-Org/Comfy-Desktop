import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

type ExecFileCallback = (err: Error | null) => void

const execFile =
  vi.fn<(file: string, args: string[], options: object, cb: ExecFileCallback) => void>()

vi.mock('child_process', () => ({
  execFile: (file: string, args: string[], options: object, cb: ExecFileCallback) =>
    execFile(file, args, options, cb)
}))

import { markSparse } from './modelDownloadSparse'

beforeEach(() => {
  execFile.mockReset()
})

afterEach(() => {
  vi.unstubAllEnvs()
})

describe('markSparse', () => {
  it('runs fsutil from System32 with the file path as its own argument', async () => {
    vi.stubEnv('SystemRoot', 'D:\\Win')
    execFile.mockImplementation((_file, _args, _options, cb) => cb(null))
    await expect(markSparse('C:\\models\\a b.safetensors.part')).resolves.toBe(true)
    expect(execFile).toHaveBeenCalledWith(
      path.join('D:\\Win', 'System32', 'fsutil.exe'),
      ['sparse', 'setflag', 'C:\\models\\a b.safetensors.part'],
      expect.objectContaining({ timeout: expect.any(Number), windowsHide: true }),
      expect.any(Function)
    )
  })

  it('reports false when fsutil fails', async () => {
    execFile.mockImplementation((_file, _args, _options, cb) => cb(new Error('exit 1')))
    await expect(markSparse('x.part')).resolves.toBe(false)
  })

  it('reports false when fsutil cannot be started', async () => {
    execFile.mockImplementation(() => {
      throw new Error('ENOENT')
    })
    await expect(markSparse('x.part')).resolves.toBe(false)
  })
})
