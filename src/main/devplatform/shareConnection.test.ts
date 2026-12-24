import { setTimeout as delay } from 'node:timers/promises'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ComfyBuilderApiError } from '../comfybuilder/errors'
import { neverSent, shareConnection } from './shareConnection'

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn() }))

const MINUTE = 60_000
const offline = new ComfyBuilderApiError('network', 'Offline')
let asleepFor = 0

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  asleepFor = 0
  vi.mocked(delay).mockImplementation(async (ms = 0, _value, options) => {
    options?.signal?.throwIfAborted()
    vi.setSystemTime(Date.now() + ms + asleepFor)
    asleepFor = 0
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.mocked(delay).mockReset()
})

function setup() {
  const stop = new AbortController()
  const signedIn = vi.fn(() => true)
  const waiting = vi.fn()
  return { stop, signedIn, waiting, ...shareConnection(stop.signal, signedIn, waiting) }
}

function backAfter(minutes: number) {
  const back = Date.now() + minutes * MINUTE
  return async () => {
    if (Date.now() < back) throw offline
    return 'answer'
  }
}

it('outlasts a long outage and reports when it starts and ends', async () => {
  const { untilAnswered, waiting } = setup()
  await expect(untilAnswered(backAfter(50))).resolves.toBe('answer')
  expect(waiting.mock.calls[0]).toEqual([true])
  expect(waiting.mock.calls.at(-1)).toEqual([false])
})

it('gives up after an hour without a connection', async () => {
  const { untilAnswered, waiting } = setup()
  await expect(untilAnswered(backAfter(70))).rejects.toThrow('too long')
  expect(waiting.mock.calls.at(-1)).toEqual([false])
})

it('does not count a night asleep against the hour', async () => {
  asleepFor = 9 * 60 * MINUTE
  await expect(setup().untilAnswered(backAfter(9 * 60 + 5))).resolves.toBe('answer')
})

it('gives up on time when the computer clock is set back', async () => {
  const { untilAnswered } = setup()
  let tries = 0
  const attempt = async () => {
    tries += 1
    if (tries === 10) asleepFor = -24 * 60 * MINUTE
    if (tries > 1000) return 'never gave up'
    throw offline
  }
  await expect(untilAnswered(attempt)).rejects.toThrow('The share took too long.')
})

it('waits when the sign-in cannot be renewed offline, but not when the server refuses it', async () => {
  const { untilAnswered } = setup()
  const attempt = vi
    .fn(async () => 'answer')
    .mockRejectedValueOnce(new ComfyBuilderApiError('unauthorized', 'No token'))
  await expect(untilAnswered(attempt)).resolves.toBe('answer')
  const refused = new ComfyBuilderApiError('unauthorized', 'Refused', 401)
  await expect(untilAnswered(() => Promise.reject(refused))).rejects.toBe(refused)
})

it('sends nothing more when the person signs out between two tries', async () => {
  const { untilAnswered, signedIn, waiting } = setup()
  signedIn.mockReturnValueOnce(true).mockReturnValue(false)
  const attempt = vi.fn(() => Promise.reject(offline))
  await expect(untilAnswered(attempt)).rejects.toBe(offline)
  expect(attempt).toHaveBeenCalledOnce()
  expect(waiting.mock.calls).toEqual([[true], [false]])
})

it('stops waiting when the share is canceled between two tries', async () => {
  const { untilAnswered, stop } = setup()
  vi.mocked(delay).mockImplementation(async (_ms, _value, options) => {
    stop.abort(new Error('Cancelled share'))
    options?.signal?.throwIfAborted()
  })
  const attempt = vi.fn(() => Promise.reject(offline))
  await expect(untilAnswered(attempt)).rejects.toThrow('Cancelled share')
  expect(attempt).toHaveBeenCalledOnce()
})

it('retries a busy server three times without calling it a lost connection', async () => {
  const { untilAnswered, waiting } = setup()
  const attempt = vi.fn(() => Promise.reject(new ComfyBuilderApiError('server', 'Busy', 503)))
  await expect(untilAnswered(attempt)).rejects.toThrow('Busy')
  expect(attempt).toHaveBeenCalledTimes(4)
  expect(waiting).not.toHaveBeenCalledWith(true)
})

it('does not retry a plan limit', async () => {
  const attempt = vi.fn(() =>
    Promise.reject(new ComfyBuilderApiError('server', 'Full', 429, 'CONCURRENCY_LIMIT'))
  )
  await expect(setup().untilAnswered(attempt)).rejects.toThrow('Full')
  expect(attempt).toHaveBeenCalledOnce()
})

it.each([
  ['ENOTFOUND', true],
  ['ECONNRESET', false]
])('knows whether a request that failed with %s left this computer', (code, expected) => {
  const cause = new TypeError('fetch failed', { cause: Object.assign(new Error(), { code }) })
  const error = new ComfyBuilderApiError('network', '', undefined, undefined, { cause })
  expect(neverSent(error)).toBe(expected)
})
