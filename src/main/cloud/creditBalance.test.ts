import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { CREDIT_BALANCE_MIN_INTERVAL_MS, CreditBalance, balanceCentsOf } from './creditBalance'
import { CLOUD_CONFIG } from './config'
import type { CreditBalanceState } from '@comfyorg/desktop-host-contract/src/types/ipc'

const fetchMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const statusMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const featuresMock = vi.fn<(url: string, init: RequestInit) => Promise<Response>>()
const STATUS_URL = `${CLOUD_CONFIG.apiBase}/billing/status`
const FEATURES_URL = `${CLOUD_CONFIG.apiBase}/features`

function balanceReply(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status })
}

function deferred(): { promise: Promise<Response>; resolve: (value: Response) => void } {
  let resolve!: (value: Response) => void
  const promise = new Promise<Response>((done) => {
    resolve = done
  })
  return { promise, resolve }
}

beforeEach(() => {
  vi.useFakeTimers()
  fetchMock.mockReset()
  fetchMock.mockImplementation(async () => balanceReply({ amount_micros: 500, currency: 'usd' }))
  statusMock.mockReset()
  statusMock.mockImplementation(async () => balanceReply({}, 404))
  featuresMock.mockReset()
  featuresMock.mockImplementation(async () => balanceReply({}, 404))
  vi.stubGlobal('fetch', (url: string, init: RequestInit) => {
    if (url === STATUS_URL) return statusMock(url, init)
    if (url === FEATURES_URL) return featuresMock(url, init)
    return fetchMock(url, init)
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setup(over: { signedIn?: boolean; token?: string | null } = {}) {
  const signed = { in: over.signedIn ?? true }
  const states: CreditBalanceState[] = []
  const rejectAccessToken = vi.fn()
  const balance = new CreditBalance(
    {
      isSignedIn: () => signed.in,
      getAccessToken: async () => (over.token === undefined ? 'ws-token' : over.token),
      rejectAccessToken
    },
    (state) => states.push(state)
  )
  return { balance, signed, states, rejectAccessToken }
}

describe('balanceCentsOf', () => {
  it('prefers the effective balance, which takes pending charges off', () => {
    expect(balanceCentsOf({ amount_micros: 900, effective_balance_micros: -40 })).toBe(-40)
  })

  it('falls back to the total balance when there is no effective one', () => {
    expect(balanceCentsOf({ amount_micros: 900, currency: 'usd' })).toBe(900)
  })

  it.each([
    ['no body', null],
    ['a list', [1]],
    ['a string amount', { amount_micros: '900' }],
    ['a non-finite amount', { amount_micros: Number.POSITIVE_INFINITY }],
    ['no amount at all', { currency: 'usd' }]
  ])('reads nothing from %s', (_what, body) => {
    expect(balanceCentsOf(body)).toBeNull()
  })
})

describe('CreditBalance', () => {
  it('reads the workspace balance with the workspace token and broadcasts it', async () => {
    const { balance, states } = setup()

    await expect(balance.refresh()).resolves.toEqual({ status: 'ready', cents: 500 })

    expect(fetchMock).toHaveBeenCalledExactlyOnceWith(
      `${CLOUD_CONFIG.apiBase}/billing/balance`,
      expect.objectContaining({ headers: { Authorization: 'Bearer ws-token' } })
    )
    expect(states).toEqual([{ status: 'ready', cents: 500 }])
  })

  it('fetches at most once every 30 seconds', async () => {
    const { balance } = setup()

    await balance.refresh()
    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS - 1)
    await balance.refresh()
    expect(fetchMock).toHaveBeenCalledOnce()

    vi.advanceTimersByTime(1)
    await balance.refresh()
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('reads again at once after a failed read, so Try again works', async () => {
    fetchMock.mockResolvedValueOnce(balanceReply({}, 500))
    const { balance } = setup()

    await expect(balance.refresh()).resolves.toEqual({ status: 'error' })
    await expect(balance.refresh()).resolves.toEqual({ status: 'ready', cents: 500 })
    expect(fetchMock).toHaveBeenCalledTimes(2)
  })

  it('shares one fetch between callers while it is in flight', async () => {
    const { balance } = setup()
    const reply = deferred()
    fetchMock.mockReturnValueOnce(reply.promise)

    const first = balance.refresh()
    const second = balance.refresh()
    reply.resolve(balanceReply({ amount_micros: 700 }))

    expect(await Promise.all([first, second])).toEqual([
      { status: 'ready', cents: 700 },
      { status: 'ready', cents: 700 }
    ])
    expect(fetchMock).toHaveBeenCalledOnce()
  })

  it('refetches at once on sign-in or a workspace switch, inside the 30 seconds', async () => {
    const { balance, states } = setup()
    await balance.refresh()

    balance.authChanged()

    expect(states.at(-1)).toEqual({ status: 'loading' })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2))
  })

  it('drops the old workspace value when the workspace switches mid-fetch', async () => {
    const { balance, states } = setup()
    const oldWorkspace = deferred()
    fetchMock
      .mockReturnValueOnce(oldWorkspace.promise)
      .mockResolvedValueOnce(balanceReply({ amount_micros: 42 }))

    const pending = balance.refresh()
    balance.authChanged()
    oldWorkspace.resolve(balanceReply({ amount_micros: 999 }))
    await pending

    await vi.waitFor(() => expect(balance.current()).toEqual({ status: 'ready', cents: 42 }))
    expect(states).not.toContainEqual({ status: 'ready', cents: 999 })
  })

  it('keeps a successful read when a forced refresh queued behind it fails', async () => {
    const { balance, states } = setup()
    await balance.refresh()
    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    const read = deferred()
    fetchMock.mockReturnValueOnce(read.promise).mockResolvedValueOnce(balanceReply({}, 503))

    const pending = balance.refresh()
    void balance.refresh(true)
    read.resolve(balanceReply({ amount_micros: 85 }))

    await expect(pending).resolves.toEqual({ status: 'ready', cents: 85 })
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(3))
    await balance.refresh()
    expect(balance.current()).toEqual({ status: 'ready', cents: 85 })
    expect(states).toEqual([
      { status: 'ready', cents: 500 },
      { status: 'ready', cents: 85 }
    ])
  })

  it('shows no error for a failed first read while a forced refresh is queued behind it', async () => {
    const { balance, states } = setup()
    const read = deferred()
    fetchMock.mockReturnValueOnce(read.promise)

    const pending = balance.refresh()
    void balance.refresh(true)
    read.resolve(balanceReply({}, 503))
    await pending

    await vi.waitFor(() => expect(balance.current()).toEqual({ status: 'ready', cents: 500 }))
    expect(states).toEqual([{ status: 'ready', cents: 500 }])
  })

  it('drops the old workspace value when a forced refresh was queued before the switch', async () => {
    const { balance, states } = setup()
    const oldWorkspace = deferred()
    fetchMock.mockReturnValueOnce(oldWorkspace.promise).mockResolvedValueOnce(balanceReply({}, 503))

    const pending = balance.refresh()
    void balance.refresh(true)
    balance.authChanged()
    oldWorkspace.resolve(balanceReply({ amount_micros: 999 }))
    await pending

    await vi.waitFor(() => expect(balance.current()).toEqual({ status: 'error' }))
    expect(states).toEqual([{ status: 'loading' }, { status: 'error' }])
  })

  it('has no value and fetches nothing while signed out', async () => {
    const { balance, signed, states } = setup({ signedIn: false })

    await expect(balance.refresh()).resolves.toEqual({ status: 'signed_out' })
    expect(fetchMock).not.toHaveBeenCalled()

    signed.in = true
    await balance.refresh()
    signed.in = false
    balance.authChanged()

    expect(states.at(-1)).toEqual({ status: 'signed_out' })
    expect(balance.current()).toEqual({ status: 'signed_out' })
  })

  it('shows an error when the first read fails, and keeps a known value when a later one fails', async () => {
    const { balance } = setup()
    fetchMock.mockResolvedValueOnce(balanceReply({}, 503))
    await expect(balance.refresh()).resolves.toEqual({ status: 'error' })

    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    await balance.refresh()
    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    fetchMock.mockResolvedValueOnce(new Response('not json'))

    await expect(balance.refresh()).resolves.toEqual({ status: 'ready', cents: 500 })
  })

  it('hands a token Cloud refuses back to the session, and only that one', async () => {
    const { balance, rejectAccessToken } = setup()
    fetchMock.mockResolvedValueOnce(balanceReply({}, 503))
    await balance.refresh()
    expect(rejectAccessToken).not.toHaveBeenCalled()

    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    fetchMock.mockResolvedValueOnce(balanceReply({}, 401))

    await expect(balance.refresh()).resolves.toEqual({ status: 'error' })
    expect(rejectAccessToken).toHaveBeenCalledExactlyOnceWith('ws-token')
  })

  it('says the balance is restricted when Cloud forbids it, even after a known value', async () => {
    const { balance, rejectAccessToken } = setup()
    await expect(balance.refresh()).resolves.toEqual({ status: 'ready', cents: 500 })

    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    fetchMock.mockResolvedValueOnce(balanceReply({ code: 'FORBIDDEN' }, 403))

    await expect(balance.refresh()).resolves.toEqual({ status: 'restricted' })
    expect(rejectAccessToken).not.toHaveBeenCalled()
  })

  it('keeps the balance restricted when a later read fails for another reason', async () => {
    const { balance } = setup()
    fetchMock.mockResolvedValueOnce(balanceReply({ code: 'FORBIDDEN' }, 403))
    await expect(balance.refresh()).resolves.toEqual({ status: 'restricted' })

    vi.advanceTimersByTime(CREDIT_BALANCE_MIN_INTERVAL_MS)
    fetchMock.mockResolvedValueOnce(balanceReply({}, 503))

    await expect(balance.refresh()).resolves.toEqual({ status: 'restricted' })
  })

  it('shows an error when Desktop has no Cloud token to read with', async () => {
    const { balance } = setup({ token: null })

    await expect(balance.refresh()).resolves.toEqual({ status: 'error' })
    expect(fetchMock).not.toHaveBeenCalled()
  })
  it('sends the plan and top-up split along with the total when Cloud answers both', async () => {
    fetchMock.mockResolvedValueOnce(
      balanceReply({
        amount_micros: 900,
        prepaid_balance_micros: 300,
        cloud_credit_balance_micros: 600
      })
    )
    statusMock.mockResolvedValueOnce(
      balanceReply({
        subscription_tier: 'STANDARD',
        subscription_state: 'active',
        period_credit_grant: { state: 'amount', credits: 4200 },
        next_credit_refill_at: '2027-01-07T00:00:00Z'
      })
    )
    const { balance } = setup()

    await expect(balance.refresh()).resolves.toEqual({
      status: 'ready',
      cents: 900,
      breakdown: {
        plan: {
          tier: 'STANDARD',
          cents: 600,
          poolCredits: 4200,
          refillsAt: '2027-01-07T00:00:00Z'
        },
        topUpCents: 300
      }
    })
    expect(statusMock).toHaveBeenCalledExactlyOnceWith(
      STATUS_URL,
      expect.objectContaining({ headers: { Authorization: 'Bearer ws-token' } })
    )
  })

  it('sends the free runs left on the free plan', async () => {
    fetchMock.mockResolvedValueOnce(balanceReply({ amount_micros: 0, prepaid_balance_micros: 0 }))
    statusMock.mockResolvedValueOnce(balanceReply({ subscription_tier: 'FREE' }))
    featuresMock.mockResolvedValueOnce(
      balanceReply({ free_tier_balance: { allowance: 5, used: 2, remaining: 3 } })
    )
    const { balance } = setup()

    await expect(balance.refresh()).resolves.toEqual({
      status: 'ready',
      cents: 0,
      breakdown: { plan: null, topUpCents: 0, freeRuns: { left: 3, total: 5 } }
    })
    expect(featuresMock).toHaveBeenCalledExactlyOnceWith(
      FEATURES_URL,
      expect.objectContaining({ headers: { Authorization: 'Bearer ws-token' } })
    )
  })

  it('still shows the total when the plan status cannot be read', async () => {
    statusMock.mockRejectedValueOnce(new TypeError('offline'))
    const { balance } = setup()

    await expect(balance.refresh()).resolves.toEqual({ status: 'ready', cents: 500 })
  })

  it('still shows the total when the plan status answers after the balance request timed out', async () => {
    let balanceTimedOut = false
    fetchMock.mockImplementationOnce(async () => {
      const reply = balanceReply({ amount_micros: 500, currency: 'usd' })
      const readBody = reply.json.bind(reply)
      return Object.assign(reply, {
        json: () =>
          balanceTimedOut
            ? Promise.reject(new DOMException('The operation was aborted.', 'AbortError'))
            : readBody()
      })
    })
    const slowStatus = deferred()
    statusMock.mockReturnValueOnce(slowStatus.promise)
    const { balance } = setup()

    const read = balance.refresh()
    await vi.advanceTimersByTimeAsync(15_000)
    balanceTimedOut = true
    slowStatus.resolve(balanceReply({}, 404))

    await expect(read).resolves.toEqual({ status: 'ready', cents: 500 })
  })
})
