import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as HandlersModule from './registerCreditBalanceHandlers'

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, () => unknown>(),
  broadcast: vi.fn(),
  rejectAccessToken: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, handler: () => unknown) => mocks.handlers.set(channel, handler)
  }
}))
vi.mock('./broadcast', () => ({ _broadcastToRenderer: mocks.broadcast }))
vi.mock('../../devplatform/session', () => ({
  getCloudSession: () => ({ isSignedIn: () => true, getAccessToken: async () => 'ws-token' }),
  rejectAccessToken: mocks.rejectAccessToken
}))

type Handlers = typeof HandlersModule

const fetchMock = vi.fn(async () => new Response(JSON.stringify({ amount_micros: 100 })))
let handlers: Handlers

beforeEach(async () => {
  vi.clearAllMocks()
  vi.useFakeTimers()
  vi.stubGlobal('fetch', async (url: string) =>
    url.endsWith('/billing/status') || url.endsWith('/features')
      ? new Response('{}', { status: 404 })
      : fetchMock()
  )
  vi.resetModules()
  handlers = await import('./registerCreditBalanceHandlers')
  handlers.registerCreditBalanceHandlers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('credit balance handlers', () => {
  it('broadcasts each new balance to the Desktop windows and answers refresh with it', async () => {
    handlers.creditBalanceAuthChanged()

    await vi.waitFor(() =>
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 100
      })
    )
    await expect(mocks.handlers.get('credit-balance:refresh')?.()).resolves.toEqual({
      status: 'ready',
      cents: 100
    })
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('refetches a minute after the last run starts', async () => {
    handlers.refreshCreditBalanceAfterRun()
    await vi.advanceTimersByTimeAsync(handlers.AFTER_RUN_REFRESH_DELAY_MS - 1)
    handlers.refreshCreditBalanceAfterRun()
    await vi.advanceTimersByTimeAsync(handlers.AFTER_RUN_REFRESH_DELAY_MS - 1)
    expect(fetchMock).not.toHaveBeenCalled()

    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('still reads the balance a minute after a run starts when it was read under 30 seconds before', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response(JSON.stringify({ amount_micros: 100 })))
      .mockResolvedValueOnce(new Response(JSON.stringify({ amount_micros: 85 })))

    handlers.refreshCreditBalanceAfterRun()
    await vi.advanceTimersByTimeAsync(handlers.AFTER_RUN_REFRESH_DELAY_MS - 10_000)
    await mocks.handlers.get('credit-balance:refresh')?.()
    expect(fetchMock).toHaveBeenCalledOnce()

    await vi.advanceTimersByTimeAsync(10_000)

    expect(fetchMock).toHaveBeenCalledTimes(2)
    await vi.waitFor(() =>
      expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
        status: 'ready',
        cents: 85
      })
    )
  })

  it('still reads the balance a minute after a run starts when a focus refresh ran under 30 seconds before', async () => {
    handlers.refreshCreditBalanceAfterRun()
    await vi.advanceTimersByTimeAsync(handlers.AFTER_RUN_REFRESH_DELAY_MS - 10_000)
    handlers.refreshCreditBalance()
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledOnce())

    await vi.advanceTimersByTimeAsync(10_000)

    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('broadcasts what a focus refresh read when the after-run read fires during it and fails', async () => {
    await mocks.handlers.get('credit-balance:refresh')?.()
    handlers.refreshCreditBalanceAfterRun()
    await vi.advanceTimersByTimeAsync(handlers.AFTER_RUN_REFRESH_DELAY_MS - 1)
    let answerFocusRead!: (value: Response) => void
    fetchMock
      .mockReturnValueOnce(new Promise((resolve) => (answerFocusRead = resolve)))
      .mockResolvedValueOnce(new Response('{}', { status: 503 }))
    handlers.refreshCreditBalance()
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)

    answerFocusRead(new Response(JSON.stringify({ amount_micros: 85 })))

    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    await expect(mocks.handlers.get('credit-balance:refresh')?.()).resolves.toEqual({
      status: 'ready',
      cents: 85
    })
    expect(mocks.broadcast).toHaveBeenLastCalledWith('credit-balance:changed', {
      status: 'ready',
      cents: 85
    })
  })

  it('keeps normal refresh calls within 30 seconds cached', async () => {
    await mocks.handlers.get('credit-balance:refresh')?.()
    await vi.advanceTimersByTimeAsync(10_000)
    handlers.refreshCreditBalance()
    await mocks.handlers.get('credit-balance:refresh')?.()

    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('hands a refused token to the session so a revoked workspace token is dropped', async () => {
    fetchMock.mockResolvedValueOnce(new Response('{}', { status: 401 }))

    await mocks.handlers.get('credit-balance:refresh')?.()

    expect(mocks.rejectAccessToken).toHaveBeenCalledExactlyOnceWith('ws-token')
  })
})
