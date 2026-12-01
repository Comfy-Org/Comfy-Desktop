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
import { _runningSessions } from './runningSessions'

interface FakeProc {
  pid: number
  killed: boolean
  exitCode: number | null
  signalCode: NodeJS.Signals | null
}

function addLiveBuild(): FakeProc {
  const proc: FakeProc = { pid: 4242, killed: false, exitCode: null, signalCode: null }
  _addSession('build-a', {
    proc: proc as unknown as ChildProcess,
    port: 8188,
    url: undefined,
    mode: 'window',
    installationName: 'Build A'
  })
  return proc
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
    broadcast.mockClear()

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

  it('marks a build that did not exit as stop requested, so its later exit is not a crash', async () => {
    killProcessTree.mockResolvedValue({ exited: false, waitMs: 5_000 })
    addLiveBuild()

    await stopRunning('build-a')

    expect(_runningSessions.get('build-a')?.stopRequested).toBe(true)
  })

  it('forgets a build whose process exited while the stop timed out', async () => {
    const proc = addLiveBuild()
    killProcessTree.mockImplementation(async () => {
      proc.exitCode = 0
      return { exited: false, waitMs: 5_000 }
    })

    await expect(stopRunning('build-a')).resolves.toBe(true)

    expect(hasRunningSessionForInstallation('build-a')).toBe(false)
    expect(broadcast).toHaveBeenCalledWith('instance-stopped', { installationId: 'build-a' })
  })

  it('forgets a build once its process has exited', async () => {
    killProcessTree.mockResolvedValue({ exited: true, waitMs: 10 })
    addLiveBuild()

    await expect(stopRunning('build-a')).resolves.toBe(true)

    expect(hasRunningSessionForInstallation('build-a')).toBe(false)
    expect(broadcast).toHaveBeenCalledWith('instance-stopped', { installationId: 'build-a' })
  })

  it('keeps tracking a build that was started again while the stop waited', async () => {
    addLiveBuild()
    killProcessTree.mockImplementation(async () => {
      _addSession('build-a', {
        proc: {
          pid: 5151,
          killed: false,
          exitCode: null,
          signalCode: null
        } as unknown as ChildProcess,
        port: 8189,
        url: undefined,
        mode: 'window',
        installationName: 'Build A'
      })
      return { exited: false, waitMs: 5_000 }
    })

    await expect(stopRunning('build-a')).resolves.toBe(false)

    expect(_runningSessions.get('build-a')?.proc?.pid).toBe(5151)
    expect(_runningSessions.get('build-a')?.stopRequested).toBeUndefined()
  })
})
