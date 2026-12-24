import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  on: vi.fn(),
  killByPort: vi.fn(async () => {}),
  findPidsByPort: vi.fn(async (): Promise<number[]> => []),
  isPortListening: vi.fn(async () => false),
  removePortLock: vi.fn(),
  stopRunningOnPort: vi.fn(async (_port: number) => {}),
  installationsGet: vi.fn(async (_id: string) => ({ id: _id })),
  dispatchSessionAction: vi.fn(async () => ({ ok: true })),
  hasOccupyingOperation: vi.fn(() => false),
  cancelPendingSessionAction: vi.fn(() => false),
  operationAborts: new Map<string, AbortController>()
}))

vi.mock('./shared', () => ({
  ipcMain: { handle: mocks.handle, on: mocks.on },
  installations: { get: mocks.installationsGet },
  i18n: { t: (k: string) => k },
  killByPort: mocks.killByPort,
  findPidsByPort: mocks.findPidsByPort,
  isPortListening: mocks.isPortListening,
  removePortLock: mocks.removePortLock,
  REQUIRES_STOPPED: new Set(['update-comfyui', 'delete']),
  _onStop: null,
  _operationAborts: mocks.operationAborts,
  _getPublicSessions: () => [],
  _getLaunchingInstances: () => [],
  _getStoppingInstallationIds: () => [],
  hasRunningSessionForInstallation: () => false,
  stopRunning: vi.fn(),
  stopRunningOnPort: mocks.stopRunningOnPort
}))
vi.mock('./sessionActions', () => ({
  dispatchSessionAction: mocks.dispatchSessionAction,
  _getActiveOperations: () => [],
  _hasOccupyingOperation: mocks.hasOccupyingOperation,
  _cancelPendingSessionAction: mocks.cancelPendingSessionAction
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

describe('run-action exclusion and cancel-operation during observer.before', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.operationAborts.clear()
    mocks.hasOccupyingOperation.mockReturnValue(false)
    mocks.cancelPendingSessionAction.mockReturnValue(false)
    registerSessionHandlers()
  })

  function ipcHandler<T>(name: string): T {
    const call = mocks.handle.mock.calls.find(([channel]) => channel === name)
    expect(call).toBeDefined()
    return call![1] as T
  }

  it('rejects concurrent occupying run-action while another occupying action is reserved before _operationAborts is populated', async () => {
    mocks.hasOccupyingOperation.mockReturnValue(true)
    const runAction =
      ipcHandler<
        (
          _event: unknown,
          installationId: string,
          actionId: string
        ) => Promise<{ ok: boolean; message?: string }>
      >('run-action')

    const result = await runAction(null, 'inst-1', 'update-comfyui')
    expect(result).toEqual({ ok: false, message: 'errors.operationInProgress' })
    expect(mocks.dispatchSessionAction).not.toHaveBeenCalled()
  })

  it('forwards cancel-operation to pending observer.before cancellation and active _operationAborts', async () => {
    const abort = new AbortController()
    mocks.operationAborts.set('inst-1', abort)
    const cancelOp =
      ipcHandler<(_event: unknown, installationId: string) => void>('cancel-operation')

    cancelOp(null, 'inst-1')
    expect(mocks.cancelPendingSessionAction).toHaveBeenCalledWith('inst-1')
    expect(abort.signal.aborted).toBe(true)
  })
})
