import { contextBridge, ipcRenderer } from 'electron'
import { HOSTED_WORKSPACE_CHANNELS as channels } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import type { ComfyDesktopHost } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

if (process.isMainFrame) {
  const host: ComfyDesktopHost = {
    version: () => ipcRenderer.invoke(channels.version),
    builds: { list: () => ipcRenderer.invoke(channels.listBuilds) },
    panelReady: () => ipcRenderer.invoke(channels.panelReady)
  }
  contextBridge.exposeInMainWorld('comfyDesktopHost', host)
}
