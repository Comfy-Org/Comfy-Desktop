import type { IpcRenderer, IpcRendererEvent } from 'electron'

export const EVENTS_FLUSH_CHANNEL = 'run-action-events-flush'
export const EVENTS_FLUSHED_CHANNEL = 'run-action-events-flushed'

export type FlushIpc = Pick<IpcRenderer, 'send' | 'on' | 'removeListener'>

let lastFlushId = 0

export function afterEventsSentSoFar(ipc: FlushIpc): Promise<void> {
  const flushId = ++lastFlushId
  return new Promise((resolve) => {
    const onFlushed = (_event: IpcRendererEvent, id: unknown): void => {
      if (id !== flushId) return
      ipc.removeListener(EVENTS_FLUSHED_CHANNEL, onFlushed)
      resolve()
    }
    ipc.on(EVENTS_FLUSHED_CHANNEL, onFlushed)
    ipc.send(EVENTS_FLUSH_CHANNEL, flushId)
  })
}

export function afterEventsSentDuring<T>(ipc: FlushIpc, reply: Promise<T>): Promise<T> {
  return reply.then(
    async (result) => {
      await afterEventsSentSoFar(ipc)
      return result
    },
    async (error: unknown) => {
      await afterEventsSentSoFar(ipc)
      throw error
    }
  )
}
