import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  on: vi.fn(),
  killByPort: vi.fn(async () => {}),
  findPidsByPort: vi.fn(async (): Promise<number[]> => []),
  isPortListening: vi.fn(async () => false),
  removePortLock: vi.fn(),
  stopRunningOnPort: vi.fn(async (_port: number) => {})
}))

vi.mock('./shared', () => ({
  ipcMain: { handle: mocks.handle, on: mocks.on },
  installations: {},
  i18n: { t: (k: string) => k },
  killByPort: mocks.killByPort,
  findPidsByPort: mocks.findPidsByPort,
  isPortListening: mocks.isPortListening,
  removePortLock: mocks.removePortLock,
  REQUIRES_STOPPED: new Set(),
  _onStop: null,
  _operationAborts: new Map(),
  _getPublicSessions: () => [],
  _getLaunchingInstances: () => [],
  _getStoppingInstallationIds: () => [],
  hasRunningSessionForInstallation: () => false,
  stopRunning: vi.fn(),
  stopRunningOnPort: mocks.stopRunningOnPort
}))
vi.mock('./sessionActions', () => ({
  dispatchSessionAction: vi.fn(),
  _getActiveOperations: () => []
}))
vi.mock('../e2eOverrides', () => ({ recordIpcInvocation: vi.fn() }))

import { registerSessionHandlers } from './registerSessionHandlers'

type Handler = (_event: unknown, port: number) => Promise<{ ok: boolean }>

function killPortProcess(): Handler {
  const call = mocks.handle.mock.calls.find(([name]) => name === 'kill-port-process')
  expect(call).toBeDefined()
  return call![1] as Handler
}

describe('kill-port-process', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    vi.useFakeTimers({ toFake: ['setTimeout'] })
    vi.spyOn(console, 'info').mockImplementation(() => {})
    registerSessionHandlers()
  })

  async function run(port: number): Promise<{ ok: boolean }> {
    const pending = killPortProcess()(null, port)
    await vi.runAllTimersAsync()
    return pending
  }

  it('reports success and drops the port lock once the port is really free', async () => {
    mocks.findPidsByPort.mockResolvedValueOnce([4242]).mockResolvedValueOnce([])
    mocks.isPortListening.mockResolvedValue(false)
    expect(await run(8188)).toEqual({ ok: true })
    expect(mocks.removePortLock).toHaveBeenCalledWith(8188)
  })

  it('stops its own build on the port as a stop, before it kills what is left', async () => {
    await run(8188)

    expect(mocks.stopRunningOnPort.mock.calls).toEqual([[8188]])
    expect(mocks.stopRunningOnPort.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.killByPort.mock.invocationCallOrder[0]!
    )
  })

  it('does not claim success, and keeps the lock, for a holder no listener list shows', async () => {
    mocks.findPidsByPort.mockResolvedValue([])
    mocks.isPortListening.mockResolvedValue(true)
    expect(await run(8188)).toEqual({ ok: false })
    expect(mocks.removePortLock).not.toHaveBeenCalled()
  })
})

describe('run-action-events-flush', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    registerSessionHandlers()
  })

  function flushListener(): (event: unknown, flushId: unknown) => void {
    const call = mocks.on.mock.calls.find(([name]) => name === 'run-action-events-flush')
    expect(call, 'flush listener registered').toBeDefined()
    return call![1] as (event: unknown, flushId: unknown) => void
  }

  it('echoes the flush id back to the asking page, after what main already sent it', () => {
    const send = vi.fn()
    flushListener()({ sender: { isDestroyed: () => false, send } }, 7)
    expect(send.mock.calls).toEqual([['run-action-events-flushed', 7]])
  })

  it('sends nothing to a page that is gone', () => {
    const send = vi.fn()
    flushListener()({ sender: { isDestroyed: () => true, send } }, 7)
    expect(send).not.toHaveBeenCalled()
  })
})
