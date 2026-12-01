import type {
  ComfyDesktopRelayReply,
  ComfyDesktopRelayRequest,
  ComfyDesktopRelayShape
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import { isRelayable } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

type Fn = (...args: unknown[]) => unknown
type Port = Pick<MessagePort, 'postMessage' | 'start' | 'close'> & {
  onmessage: ((event: MessageEvent) => void) | null
}

function methodNames(api: Record<string, unknown>): string[] {
  const names: string[] = []
  for (const [key, value] of Object.entries(api)) {
    if (typeof value === 'function' && isRelayable(key)) names.push(key)
    if (key === 'comfybuilder' && value && typeof value === 'object') {
      for (const [inner, fn] of Object.entries(value)) {
        if (typeof fn === 'function') names.push(`comfybuilder.${inner}`)
      }
    }
  }
  return names
}

function resolve(api: Record<string, unknown>, name: string): Fn | null {
  if (!isRelayable(name)) return null
  const [head, tail] = name.split('.')
  const owner = tail === undefined ? api : (api[head!] as Record<string, unknown> | undefined)
  const key = tail ?? head!
  if (!owner || !Object.hasOwn(owner, key)) return null
  const fn = owner[key]
  return typeof fn === 'function' ? (fn as Fn).bind(owner) : null
}

function message(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function servePreComfyuiRelay(
  port: Port,
  api: Record<string, unknown>,
  shape: Omit<ComfyDesktopRelayShape, 'methods'>
): () => void {
  const subscriptions = new Map<number, () => void>()
  const send = (reply: ComfyDesktopRelayReply): void => {
    try {
      port.postMessage(reply)
    } catch {}
  }

  port.onmessage = (event: MessageEvent) => {
    const request = event.data as ComfyDesktopRelayRequest
    if (request.t === 'hello') {
      send({ t: 'shape', ...shape, methods: methodNames(api) })
    } else if (request.t === 'call') {
      const fn = resolve(api, request.name)
      if (!fn || request.name.split('.').pop()!.startsWith('on')) {
        send({ t: 'result', id: request.id, ok: false, error: `refused: ${request.name}` })
        return
      }
      Promise.resolve()
        .then(() => fn(...(Array.isArray(request.args) ? request.args : [])))
        .then(
          (value) => send({ t: 'result', id: request.id, ok: true, value }),
          (error) => send({ t: 'result', id: request.id, ok: false, error: message(error) })
        )
    } else if (request.t === 'sub') {
      const fn = resolve(api, request.name)
      if (!fn || !request.name.split('.').pop()!.startsWith('on')) return
      const off = fn((...args: unknown[]) => send({ t: 'event', id: request.id, args }))
      if (typeof off === 'function') subscriptions.set(request.id, off as () => void)
    } else if (request.t === 'unsub') {
      subscriptions.get(request.id)?.()
      subscriptions.delete(request.id)
    }
  }
  port.start()

  return () => {
    for (const off of subscriptions.values()) off()
    subscriptions.clear()
    port.onmessage = null
    port.close()
  }
}
