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
