import { contextBridge, ipcRenderer } from 'electron'
import { HOSTED_WORKSPACE_CHANNELS as channels } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import type { ComfyDesktopHost } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

if (process.isMainFrame) {
  const host: ComfyDesktopHost = {
    openBilling: (page, workspaceId) => ipcRenderer.invoke(channels.openBilling, page, workspaceId),
    sessionToken: () => ipcRenderer.invoke(channels.sessionToken),
    version: () => ipcRenderer.invoke(channels.version),
    builds: {
      list: () => ipcRenderer.invoke(channels.listBuilds),
      open: async (id) =>
        navigator.userActivation.isActive && ipcRenderer.invoke(channels.openBuild, id)
    },
    panelReady: () => ipcRenderer.invoke(channels.panelReady)
  }
  contextBridge.exposeInMainWorld('comfyDesktopHost', host)
}
