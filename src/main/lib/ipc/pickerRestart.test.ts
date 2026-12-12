import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

import { prepareRestartFromPicker } from './pickerRestart'
import {
  _beginLaunch,
  _endLaunch,
  _runningSessions,
  _test_addRunningSession,
  _test_clearRunningSessions
} from './shared'

const INSTALL = 'install-under-test'

afterEach(() => _test_clearRunningSessions())

describe('prepareRestartFromPicker', () => {
  it('leaves a running build running, so its window never shows the stopped page', async () => {
    _test_addRunningSession(INSTALL, 'Build')

    await expect(prepareRestartFromPicker(INSTALL)).resolves.toBe(false)

    expect(_runningSessions.has(INSTALL)).toBe(true)
  })

  it('cancels a build that is still starting', async () => {
    const launch = _beginLaunch(INSTALL)
    launch.abort.signal.addEventListener('abort', () => _endLaunch(INSTALL, launch), { once: true })

    await expect(prepareRestartFromPicker(INSTALL)).resolves.toBe(true)

    expect(launch.abort.signal.aborted).toBe(true)
  })

  it('stops a running build whose launch has not settled, which the restart action would refuse', async () => {
    const launch = _beginLaunch(INSTALL)
    _test_addRunningSession(INSTALL, 'Build')
    try {
      await prepareRestartFromPicker(INSTALL)

      expect(_runningSessions.has(INSTALL)).toBe(false)
      expect(launch.abort.signal.aborted).toBe(true)
    } finally {
      _endLaunch(INSTALL, launch)
    }
  })
})
