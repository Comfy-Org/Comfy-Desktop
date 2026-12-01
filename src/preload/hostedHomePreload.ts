import { contextBridge, ipcRenderer } from 'electron'
import type {
  ComfyDesktopHost,
  ComfyDesktopRelayReply,
  ComfyDesktopRelayRequest,
  ComfyDesktopRelayShape
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

const COMFY_DESKTOP_HOST_CHANNELS = {
  version: 'pre-comfyui:version',
  panelReady: 'pre-comfyui:panel-ready',
  relay: 'pre-comfyui:relay'
} as const

let port: MessagePort | null = null
let shape: Promise<ComfyDesktopRelayShape> | null = null
let resolveShape: ((value: ComfyDesktopRelayShape) => void) | null = null
let nextId = 1
const pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>()
const listeners = new Map<number, (...args: unknown[]) => void>()
const queued: ComfyDesktopRelayRequest[] = []

function send(request: ComfyDesktopRelayRequest): void {
  if (port) port.postMessage(request)
  else queued.push(request)
}

ipcRenderer.on(COMFY_DESKTOP_HOST_CHANNELS.relay, (event) => {
  const [next] = event.ports
  if (!next) return
  port?.close()
  port = next
  port.onmessage = (message: MessageEvent) => {
    const reply = message.data as ComfyDesktopRelayReply
    if (reply.t === 'shape') {
      const { t: _t, ...rest } = reply
      resolveShape?.(rest)
    } else if (reply.t === 'result') {
      const call = pending.get(reply.id)
      pending.delete(reply.id)
      if (reply.ok) call?.resolve(reply.value)
      else call?.reject(new Error(reply.error))
    } else if (reply.t === 'event') {
      listeners.get(reply.id)?.(...reply.args)
    }
  }
  port.start()
  for (const request of queued.splice(0)) port.postMessage(request)
})

const host: ComfyDesktopHost = {
  version: () => ipcRenderer.invoke(COMFY_DESKTOP_HOST_CHANNELS.version),
  panelReady: (apiVersion) => ipcRenderer.send(COMFY_DESKTOP_HOST_CHANNELS.panelReady, apiVersion),
  connect: () => {
    shape ??= new Promise((resolve) => {
      resolveShape = resolve
      send({ t: 'hello' })
    })
    return shape
  },
  call: (name, args) =>
    new Promise((resolve, reject) => {
      const id = nextId++
      pending.set(id, { resolve, reject })
      send({ t: 'call', id, name, args })
    }),
  subscribe: (name, listener) => {
    const id = nextId++
    listeners.set(id, listener)
    send({ t: 'sub', id, name })
    return id
  },
  unsubscribe: (id) => {
    listeners.delete(id)
    send({ t: 'unsub', id })
  }
}

contextBridge.exposeInMainWorld('comfyDesktopHost', host)
