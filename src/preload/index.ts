import { contextBridge, ipcRenderer } from 'electron'
import { buildElectronApi } from './api'
import { servePreComfyuiRelay } from './preComfyuiRelay'
import { COMFY_DESKTOP_HOST_CHANNELS } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

const api = buildElectronApi()

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
} else {
  ;(globalThis as Record<string, unknown>).api = api
}

let stopRelay: (() => void) | null = null
ipcRenderer.on(COMFY_DESKTOP_HOST_CHANNELS.relay, (event) => {
  const [port] = event.ports
  if (!port) return
  stopRelay?.()
  stopRelay = servePreComfyuiRelay(port, api as unknown as Record<string, unknown>, {
    platform: process.platform,
    firstUseCompleted:
      new URLSearchParams(globalThis.location?.search ?? '').get('firstUseCompleted') === 'true'
  })
})
