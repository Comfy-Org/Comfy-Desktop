import { contextBridge, ipcRenderer } from 'electron'
import { buildElectronApi } from './api'

const api = buildElectronApi()
const desktopPanelHost = {
  setNativeDialogOpen: (open: boolean) => ipcRenderer.send('comfy-window:native-dialog', open)
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('api', api)
  contextBridge.exposeInMainWorld('desktopPanelHost', desktopPanelHost)
} else {
  Object.assign(globalThis, { api, desktopPanelHost })
}
