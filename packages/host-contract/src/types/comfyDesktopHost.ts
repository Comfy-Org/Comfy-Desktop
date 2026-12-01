export const PRE_COMFYUI_API_VERSION = 1

export const COMFY_DESKTOP_HOST_CHANNELS = {
  version: 'pre-comfyui:version',
  panelReady: 'pre-comfyui:panel-ready',
  relay: 'pre-comfyui:relay'
} as const

export interface ComfyDesktopRelayShape {
  platform: string
  firstUseCompleted: boolean
  methods: string[]
}

export type ComfyDesktopRelayRequest =
  | { t: 'hello' }
  | { t: 'call'; id: number; name: string; args: unknown[] }
  | { t: 'sub'; id: number; name: string }
  | { t: 'unsub'; id: number }

export type ComfyDesktopRelayReply =
  | ({ t: 'shape' } & ComfyDesktopRelayShape)
  | { t: 'result'; id: number; ok: true; value: unknown }
  | { t: 'result'; id: number; ok: false; error: string }
  | { t: 'event'; id: number; args: unknown[] }

export interface ComfyDesktopHost {
  version(): Promise<string>
  panelReady(apiVersion?: number): void
  connect(): Promise<ComfyDesktopRelayShape>
  call(name: string, args: unknown[]): Promise<unknown>
  subscribe(name: string, listener: (...args: unknown[]) => void): number
  unsubscribe(id: number): void
}

export const RELAY_REFUSED_METHODS: ReadonlySet<string> = new Set([
  'getPathForFile',
  'killPortProcess',
  'openPath',
  'quitApp',
  'relaunchApp',
  'terminalRestart',
  'terminalResize',
  'terminalSubscribe',
  'terminalUnsubscribe',
  'terminalWrite'
])

export function isRelayable(name: string): boolean {
  const [head, tail, ...rest] = name.split('.')
  if (!head || rest.length > 0) return false
  if (tail !== undefined) return head === 'comfybuilder' && tail.length > 0
  return !RELAY_REFUSED_METHODS.has(head)
}
