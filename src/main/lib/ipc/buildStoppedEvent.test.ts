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
  BUILD_STOPPED,
  _isStopping,
  _removeSession,
  sessionLifecycleEvents,
  _test_addRunningSession,
  _test_clearRunningSessions,
  stopRunning
} from './shared'

const stopped = vi.fn<(installationId: string) => void>()

sessionLifecycleEvents.on(BUILD_STOPPED, stopped)

afterEach(() => {
  stopped.mockClear()
  _test_clearRunningSessions()
})

describe('telling Desktop a build stopped', () => {
  it.each([
    { target: 'build-a', stopping: ['build-a'] },
    { target: undefined, stopping: ['build-a', 'build-b'] }
  ])('reports stopping builds before completing stop for $target', async ({ target, stopping }) => {
    const builds = ['build-a', 'build-b']
    for (const id of builds) _test_addRunningSession(id, id)
    const snapshots: string[][] = []
    const capture = () => snapshots.push(builds.filter(_isStopping))
    sessionLifecycleEvents.on('changed', capture)
    try {
      await stopRunning(target)
      expect(snapshots).toEqual([stopping, []])
    } finally {
      sessionLifecycleEvents.off('changed', capture)
    }
  })

  it('tells it when the build is stopped from anywhere, not only the Stop button', async () => {
    _test_addRunningSession('build-a', 'Build A')

    await stopRunning('build-a')

    expect(stopped).toHaveBeenCalledExactlyOnceWith('build-a')
  })

  it('tells it for every build when Desktop stops them all', async () => {
    _test_addRunningSession('build-a', 'Build A')
    _test_addRunningSession('build-b', 'Build B')

    await stopRunning()

    expect(stopped.mock.calls).toEqual([['build-a'], ['build-b']])
  })

  it('tells it when ComfyUI exits or crashes on its own', () => {
    _test_addRunningSession('build-a', 'Build A')

    _removeSession('build-a', true)

    expect(stopped).toHaveBeenCalledExactlyOnceWith('build-a')
  })

  it('says nothing for a build that was not running', async () => {
    await stopRunning('build-a')
    _removeSession('build-a')

    expect(stopped).not.toHaveBeenCalled()
  })
})
