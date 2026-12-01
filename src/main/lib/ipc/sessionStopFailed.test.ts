import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ChildProcess } from 'node:child_process'
import type * as installationsModule from '../../installations'
import type * as processModule from '../process'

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

const killProcessTree = vi.hoisted(() => vi.fn())
const broadcast = vi.hoisted(() => vi.fn())

vi.mock('../../installations', async (importOriginal) => ({
  ...(await importOriginal<typeof installationsModule>()),
  update: vi.fn(async () => null)
}))
vi.mock('../process', async (importOriginal) => ({
  ...(await importOriginal<typeof processModule>()),
  killProcessTree
}))
vi.mock('./broadcast', () => ({ _broadcastToRenderer: broadcast }))

import {
  _addSession,
  _getPublicSessions,
  _test_clearRunningSessions,
  hasRunningSessionForInstallation,
  stopRunning
} from './shared'

function addLiveBuild(): void {
  _addSession('build-a', {
    proc: { pid: 4242, killed: false } as unknown as ChildProcess,
    port: 8188,
    url: undefined,
    mode: 'window',
    installationName: 'Build A'
  })
}

beforeEach(() => {
  killProcessTree.mockReset()
  broadcast.mockClear()
})

afterEach(() => {
  _test_clearRunningSessions()
})

describe('stopping a build', () => {
  it('keeps a build that did not exit marked running, so nothing that needs it stopped can run', async () => {
    killProcessTree.mockResolvedValue({ exited: false, waitMs: 5_000 })
    addLiveBuild()

    await expect(stopRunning('build-a')).resolves.toBe(false)

    expect(hasRunningSessionForInstallation('build-a')).toBe(true)
    expect(_getPublicSessions()).toEqual([
      expect.objectContaining({ installationId: 'build-a', port: 8188 })
    ])
    expect(broadcast).not.toHaveBeenCalledWith('instance-stopped', expect.anything())
    expect(broadcast).toHaveBeenCalledWith(
      'instance-started',
      expect.objectContaining({ installationId: 'build-a', installationName: 'Build A' })
    )
  })

  it('forgets a build once its process has exited', async () => {
    killProcessTree.mockResolvedValue({ exited: true, waitMs: 10 })
    addLiveBuild()

    await expect(stopRunning('build-a')).resolves.toBe(true)

    expect(hasRunningSessionForInstallation('build-a')).toBe(false)
    expect(broadcast).toHaveBeenCalledWith('instance-stopped', { installationId: 'build-a' })
  })
})
