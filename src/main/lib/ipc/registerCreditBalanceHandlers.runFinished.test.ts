import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as BalanceHandlersModule from './registerCreditBalanceHandlers'
import type * as TelemetryHandlersModule from './registerAppsTelemetryHandlers'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, () => unknown>(),
  broadcast: vi.fn(),
  rejectAccessToken: vi.fn(),
  signedIn: true,
  capture: vi.fn(() => true)
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: () => unknown) => mocks.handlers.set(channel, handler),
    on: vi.fn()
  }
}))
vi.mock('./broadcast', () => ({ _broadcastToRenderer: mocks.broadcast }))
vi.mock('../../devplatform/session', () => ({
  getCloudSession: () => ({
    isSignedIn: () => mocks.signedIn,
    getAccessToken: async () => 'ws-token'
  }),
  rejectAccessToken: mocks.rejectAccessToken
}))
vi.mock('../../apps/appsPages', () => ({
  appsPageAdmits: async () => true,
  isAppsPageSender: () => true
}))
vi.mock('../../apps/appPageView', () => ({
  loadedAppPage: () => ({ appId: 'video-generator', document: 1 })
}))
vi.mock('../telemetry', () => ({
  capture: mocks.capture,
  DEFAULT_EVENT_PROPERTY_NAMES: new Set<string>()
}))

const EVENT = { sender: {}, senderFrame: {} } as unknown as Electron.IpcMainEvent

const fetchMock = vi.fn<() => Promise<Response>>()
let balanceHandlers: typeof BalanceHandlersModule
let telemetryHandlers: typeof TelemetryHandlersModule

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  mocks.signedIn = true
  mocks.capture.mockReturnValue(true)
  fetchMock.mockImplementation(async () => new Response(JSON.stringify({ amount_micros: 100 })))
  vi.stubGlobal('fetch', fetchMock)
  vi.resetModules()
  balanceHandlers = await import('./registerCreditBalanceHandlers')
  telemetryHandlers = await import('./registerAppsTelemetryHandlers')
  balanceHandlers.registerCreditBalanceHandlers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('credit balance refresh on run finished', () => {
  it('refetches and broadcasts the charged balance when a run finishes after more than a minute, even within the 30-second cache window', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ amount_micros: 100 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ amount_micros: 75 })))

    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_started',
      props: { where: 'cloud' }
    })

    await vi.advanceTimersByTimeAsync(balanceHandlers.AFTER_RUN_REFRESH_DELAY_MS)
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())
    expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
      status: 'ready',
      cents: 100
    })

    await vi.advanceTimersByTimeAsync(10_000)

    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'cloud', outcome: 'success' }
    })

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 75
      })
    )
  })

  it('queues one fresh fetch when a run finishes while a balance read is already in flight', async () => {
    let resolveFirst!: (response: Response) => void
    const firstFetch = new Promise<Response>((resolve) => {
      resolveFirst = resolve
    })
    fetchMock
      .mockReturnValueOnce(firstFetch)
      .mockResolvedValueOnce(new Response(JSON.stringify({ amount_micros: 60 })))

    balanceHandlers.refreshCreditBalance()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())

    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'cloud', outcome: 'success' }
    })
    expect(fetchMock).toHaveBeenCalledOnce()

    resolveFirst(new Response(JSON.stringify({ amount_micros: 100 })))

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
    await vi.waitFor(() =>
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 60
      })
    )
  })

  it('does not fetch on a local run_finished event', async () => {
    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'local', outcome: 'success' }
    })

    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not fetch when signed out', async () => {
    mocks.signedIn = false

    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'cloud', outcome: 'success' }
    })

    expect(fetchMock).not.toHaveBeenCalled()
  })
})
