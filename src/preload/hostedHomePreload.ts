import { contextBridge, ipcRenderer } from 'electron'
import { COMFY_DESKTOP_HOST_CHANNELS } from '../types/comfyDesktopHost'
import type { ComfyDesktopHost, ComfyDesktopHostPage } from '../types/comfyDesktopHost'

const host: ComfyDesktopHost = {
  version: () => ipcRenderer.invoke(COMFY_DESKTOP_HOST_CHANNELS.version),
  builds: { list: () => ipcRenderer.invoke(COMFY_DESKTOP_HOST_CHANNELS.buildsList) },
  panelReady: () => ipcRenderer.send(COMFY_DESKTOP_HOST_CHANNELS.panelReady),
  openPage: (page: ComfyDesktopHostPage) =>
    ipcRenderer.send(COMFY_DESKTOP_HOST_CHANNELS.openPage, page)
}

contextBridge.exposeInMainWorld('comfyDesktopHost', host)
