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
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/billing/balance')) return fetchMock()
    if (url.endsWith('/billing/status') || url.endsWith('/features'))
      return new Response('{}', { status: 404 })
    throw new Error('Unexpected request')
  })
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

  const finish = () =>
    telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'cloud', outcome: 'success' }
    })

  it.each([40_000, 180_000])(
    'reflects a delayed charge after a %i ms Cloud run without a focus event',
    async (duration) => {
      let amount = 100
      fetchMock.mockImplementation(
        async () => new Response(JSON.stringify({ amount_micros: amount }))
      )
      await telemetryHandlers.trackFromAppsPage(EVENT, {
        name: 'run_started',
        props: { where: 'cloud' }
      })
      await vi.advanceTimersByTimeAsync(duration)
      const readsBeforeFinish = fetchMock.mock.calls.length
      await finish()
      await vi.advanceTimersByTimeAsync(0)
      expect(fetchMock).toHaveBeenCalledTimes(readsBeforeFinish + 1)
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 100
      })
      await vi.advanceTimersByTimeAsync(5000)
      amount = 75
      await vi.advanceTimersByTimeAsync(25000)
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 75
      })
      await vi.advanceTimersByTimeAsync(120000)
      expect(fetchMock).toHaveBeenCalledTimes(readsBeforeFinish + 2)
    }
  )

  it('coalesces delayed reads after multiple finishes without delaying immediate reads', async () => {
    await finish()
    await vi.advanceTimersByTimeAsync(1000)
    await finish()
    await vi.advanceTimersByTimeAsync(29000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('discards pending checks when the account changes', async () => {
    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_started',
      props: { where: 'cloud' }
    })
    await finish()
    await vi.advanceTimersByTimeAsync(1000)
    balanceHandlers.creditBalanceAuthChanged()
    await vi.advanceTimersByTimeAsync(120000)
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('does not fetch on a local run_finished event', async () => {
    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'local', outcome: 'success' }
    })

    await vi.advanceTimersByTimeAsync(120000)
    expect(fetchMock).not.toHaveBeenCalled()
  })

  it('does not fetch when signed out', async () => {
    mocks.signedIn = false

    await telemetryHandlers.trackFromAppsPage(EVENT, {
      name: 'run_finished',
      props: { where: 'cloud', outcome: 'success' }
    })

    mocks.signedIn = true
    await vi.advanceTimersByTimeAsync(120000)
    expect(fetchMock).not.toHaveBeenCalled()
  })
})
