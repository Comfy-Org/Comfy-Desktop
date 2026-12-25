import type { WebContents } from 'electron'
import { writeOperationOutput } from './appLog'

export const MAX_LOG_BUFFER_CHARS = 256 * 1024

type MayReceiveLogs = (installationId: string, contents: WebContents) => boolean

interface InstallLogState {
  buffer: string[]
  bufferSize: number
  subscribers: Map<WebContents, MayReceiveLogs>
}

const states = new Map<string, InstallLogState>()

function ensureState(installationId: string): InstallLogState {
  let s = states.get(installationId)
  if (!s) {
    s = { buffer: [], bufferSize: 0, subscribers: new Map() }
    states.set(installationId, s)
  }
  return s
}

function evictUntilBelowCap(state: InstallLogState): void {
  while (state.bufferSize > MAX_LOG_BUFFER_CHARS && state.buffer.length > 0) {
    const dropped = state.buffer.shift()!
    state.bufferSize -= dropped.length
  }
}

export function appendLog(installationId: string, text: string): void {
  if (!text) return
  writeOperationOutput(installationId, text)
  const state = ensureState(installationId)
  state.buffer.push(text)
  state.bufferSize += text.length
  evictUntilBelowCap(state)
  for (const [wc, mayReceive] of state.subscribers) {
    if (wc.isDestroyed() || !mayReceive(installationId, wc)) {
      state.subscribers.delete(wc)
      continue
    }
    try {
      wc.send('logs-output', { installationId, text })
    } catch {}
  }
}

export interface LogsRestore {
  installationId: string
  buffer: string[]
}

export function subscribeLogs(
  installationId: string,
  wc: WebContents,
  mayReceive: MayReceiveLogs
): LogsRestore {
  const state = ensureState(installationId)
  if (!state.subscribers.has(wc)) {
    wc.once('destroyed', () => state.subscribers.delete(wc))
  }
  state.subscribers.set(wc, mayReceive)
  return {
    installationId,
    buffer: state.buffer.slice()
  }
}

export function unsubscribeLogs(installationId: string, wc: WebContents): void {
  const state = states.get(installationId)
  if (!state) return
  state.subscribers.delete(wc)
}

export function getLogsBuffer(installationId: string): string[] {
  const state = states.get(installationId)
  if (!state) return []
  return state.buffer.slice()
}
