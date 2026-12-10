import { afterEach, describe, expect, it, vi } from 'vitest'
import type * as installationsModule from '../../installations'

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

const update = vi.hoisted(() => vi.fn(async () => null))
const markLaunched = vi.hoisted(() => vi.fn(async () => null))

vi.mock('../../installations', async (importOriginal) => ({
  ...(await importOriginal<typeof installationsModule>()),
  update,
  markLaunched
}))

import {
  launchHadWindow,
  noteWindowClosed,
  _beginLaunch,
  _clearLaunchingFailed,
  _endLaunch,
  _isStartingBuild,
  _markLaunching
} from './shared'

afterEach(() => {
  _clearLaunchingFailed('build-a')
})

describe('telling whether a build is starting', () => {
  it('counts a build whose launch is running', () => {
    const launch = _beginLaunch('build-a')

    expect(_isStartingBuild('build-a')).toBe(true)

    _endLaunch('build-a', launch)
  })

  it('counts a build that a restart marked as starting while it stops the old session', () => {
    _markLaunching('build-a', 'Build A')

    expect(_isStartingBuild('build-a')).toBe(true)
  })

  it('does not count a build that is neither launching nor marked as starting', () => {
    expect(_isStartingBuild('build-a')).toBe(false)
  })
})

describe('remembering a window closed during a restart', () => {
  it('keeps ComfyUI in the background when the window closed before the new launch began', () => {
    _markLaunching('build-a', 'Build A')
    noteWindowClosed('build-a')

    const launch = _beginLaunch('build-a')

    expect(launchHadWindow('build-a')).toBe(true)
    _endLaunch('build-a', launch)
  })

  it('opens a window as usual when nothing closed during the restart', () => {
    _markLaunching('build-a', 'Build A')

    const launch = _beginLaunch('build-a')

    expect(launchHadWindow('build-a')).toBe(false)
    _endLaunch('build-a', launch)
  })

  it('forgets the closed window once the starting mark is cleared', () => {
    _markLaunching('build-a', 'Build A')
    noteWindowClosed('build-a')
    _clearLaunchingFailed('build-a')

    const launch = _beginLaunch('build-a')

    expect(launchHadWindow('build-a')).toBe(false)
    _endLaunch('build-a', launch)
  })
})
