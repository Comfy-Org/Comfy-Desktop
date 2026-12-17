import { describe, expect, it } from 'vitest'
import type { IpcRendererEvent } from 'electron'
import {
  afterEventsSentDuring,
  EVENTS_FLUSH_CHANNEL,
  EVENTS_FLUSHED_CHANNEL,
  type FlushIpc
} from './afterEventsSentSoFar'

type Listener = (event: IpcRendererEvent, ...args: unknown[]) => void

function fakeMainProcess() {
  const listeners = new Map<string, Set<Listener>>()
  const queuedSends: [string, unknown][] = []
  const deliver = (channel: string, payload: unknown): void => {
    for (const listener of [...(listeners.get(channel) ?? [])]) {
      listener({} as IpcRendererEvent, payload)
    }
  }
  const ipc: FlushIpc = {
    on(channel: string, listener: Listener) {
      if (!listeners.has(channel)) listeners.set(channel, new Set())
      listeners.get(channel)!.add(listener)
      return ipc as never
    },
    removeListener(channel: string, listener: Listener) {
      listeners.get(channel)?.delete(listener)
      return ipc as never
    },
    send(channel: string, flushId: unknown) {
      if (channel === EVENTS_FLUSH_CHANNEL) queuedSends.push([EVENTS_FLUSHED_CHANNEL, flushId])
    }
  }
  return {
    ipc,
    listeners,
    queueSend: (channel: string, payload: unknown) => queuedSends.push([channel, payload]),
    deliverQueuedSends: () => {
      for (const [channel, payload] of queuedSends.splice(0)) deliver(channel, payload)
    },
    listen: (channel: string, listener: Listener) => ipc.on(channel, listener)
  }
}

function settled(promise: Promise<unknown>): Promise<boolean> {
  let done = false
  void promise.then(
    () => (done = true),
    () => (done = true)
  )
  return new Promise((resolve) => setTimeout(() => resolve(done), 0))
}

describe('afterEventsSentDuring', () => {
  it('holds a reply that overtook an event main sent first, until that event is handled', async () => {
    const main = fakeMainProcess()
    const seen: string[] = []
    main.listen('instance-launching', () => seen.push('instance-launching'))
    main.queueSend('instance-launching', { installationId: 'a' })

    const result = afterEventsSentDuring(main.ipc, Promise.resolve({ ok: false }))

    expect(await settled(result), 'reply waits for the events sent before it').toBe(false)
    main.deliverQueuedSends()
    await expect(result).resolves.toEqual({ ok: false })
    expect(seen).toEqual(['instance-launching'])
  })

  it('waits the same way before passing on a rejected reply', async () => {
    const main = fakeMainProcess()
    const result = afterEventsSentDuring(main.ipc, Promise.reject(new Error('boom')))

    expect(await settled(result)).toBe(false)
    main.deliverQueuedSends()
    await expect(result).rejects.toThrow('boom')
  })

  it('answers only to its own flush and leaves no listener behind', async () => {
    const main = fakeMainProcess()
    const first = afterEventsSentDuring(main.ipc, Promise.resolve('first'))
    const second = afterEventsSentDuring(main.ipc, Promise.resolve('second'))
    await settled(first)

    main.deliverQueuedSends()

    await expect(first).resolves.toBe('first')
    await expect(second).resolves.toBe('second')
    expect(main.listeners.get(EVENTS_FLUSHED_CHANNEL)?.size ?? 0).toBe(0)
  })
})
