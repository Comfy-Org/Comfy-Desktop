import { contextBridge, ipcRenderer } from 'electron'
import { HOSTED_WORKSPACE_CHANNELS as channels } from '../types/comfyDesktopHost'
import type { ComfyDesktopHost } from '../types/comfyDesktopHost'

if (process.isMainFrame) {
  const host: ComfyDesktopHost = {
    version: () => ipcRenderer.invoke(channels.version),
    builds: { list: () => ipcRenderer.invoke(channels.listBuilds) },
    panelReady: () => ipcRenderer.invoke(channels.panelReady)
  }
  contextBridge.exposeInMainWorld('comfyDesktopHost', host)
}
