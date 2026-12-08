import { EventEmitter } from 'events'
import type * as ChildProcessModule from 'child_process'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const childProcess = vi.hoisted(() => ({
  execFile: vi.fn(),
  spawn: vi.fn(),
  execFileSync: vi.fn()
}))

vi.mock('child_process', async (importOriginal) => ({
  ...(await importOriginal<typeof ChildProcessModule>()),
  ...childProcess
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: { openPath: vi.fn().mockResolvedValue('') },
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

import { openPath } from './shared'

const originalPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!
const originalE2E = process.env['E2E']

describe('openPath on linux when no file manager is reachable', () => {
  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'linux' })
    delete process.env['E2E']
    childProcess.execFile.mockImplementation((_cmd, _args, callback) => {
      callback(new Error('dbus-send failed'))
    })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', originalPlatform)
    if (originalE2E === undefined) delete process.env['E2E']
    else process.env['E2E'] = originalE2E
    childProcess.execFile.mockReset()
    childProcess.spawn.mockReset()
  })

  it('does not crash when xdg-open is missing and reports ENOENT as an error event', async () => {
    const child = Object.assign(new EventEmitter(), { unref: vi.fn() })
    childProcess.spawn.mockReturnValue(child)

    await expect(openPath('/home/user/ComfyUI')).resolves.toBe('')

    expect(childProcess.spawn).toHaveBeenCalledWith('xdg-open', ['/home/user/ComfyUI'], {
      stdio: 'ignore',
      detached: true
    })
    const enoent = Object.assign(new Error('spawn xdg-open ENOENT'), { code: 'ENOENT' })
    expect(() => child.emit('error', enoent)).not.toThrow()
  })
})
