import { contextBridge, ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  ComfyDesktop2AuthState,
  ComfyDesktopAssetFailure,
  ComfyDesktopHostedFeedbackBridge,
  ComfyDesktopHostedAssetsBridge,
  ComfyDesktopHostedAuthBridge,
  ComfyDesktopHostedLocalBridge,
  ComfyDesktopHostedOutputsBridge,
  ComfyDesktopHostedRunsBridge,
  ComfyDesktopHostedTelemetryBridge,
  ComfyDesktopLocalBuild,
  ComfyDesktopLocalEvent,
  ComfyDesktopOutputAction
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import { isAppFeedbackSurveyReady } from '@comfyorg/desktop-host-contract/src/shared/appFeedbackSurvey'
import { createRunReporter } from './appRunWatcher'

const auth: Required<ComfyDesktopHostedAuthBridge> = {
  getState: () => ipcRenderer.invoke('desktop2-auth:get-state'),
  getWorkspaceToken: (workspaceId) =>
    ipcRenderer.invoke('desktop2-auth:get-workspace-token', workspaceId),
  getPartnerNodeToken: (workspaceId) =>
    ipcRenderer.invoke('desktop2-auth:get-partner-node-token', workspaceId),
  getCloudOrigin: () => ipcRenderer.invoke('desktop2-auth:get-cloud-origin'),
  requestSignIn: () => ipcRenderer.invoke('desktop2-auth:request-sign-in'),
  onChanged: (callback) => {
    const handler = (_event: IpcRendererEvent, state: ComfyDesktop2AuthState): void =>
      callback(state)
    ipcRenderer.on('desktop2-auth:changed', handler)
    return () => ipcRenderer.removeListener('desktop2-auth:changed', handler)
  }
}

const local: ComfyDesktopHostedLocalBridge = {
  getLocal: (want) => ipcRenderer.invoke('apps-local:get', want),
  startLocal: (want) => ipcRenderer.invoke('apps-local:start', want),
  updateLocal: (request) => ipcRenderer.invoke('apps-local:update', request),
  localFetch: (request) => ipcRenderer.invoke('apps-local:fetch', request),
  localDownload: (model) => ipcRenderer.invoke('apps-local:download', model),
  cancelLocalDownload: (model) => ipcRenderer.invoke('apps-local:cancel-download', model),
  openInComfy: (request) => ipcRenderer.invoke('apps-local:open-in-comfy', request),
  localBuilds: () => ipcRenderer.invoke('apps-local:builds'),
  machine: () => ipcRenderer.invoke('apps-local:machine'),
  onLocalBuildsChanged: (callback) => {
    const handler = (_event: IpcRendererEvent, builds: ComfyDesktopLocalBuild[]): void =>
      callback(builds)
    ipcRenderer.on('apps-local:builds-changed', handler)
    return () => ipcRenderer.removeListener('apps-local:builds-changed', handler)
  },
  onLocalEvent: (callback) => {
    const handler = (_event: IpcRendererEvent, update: ComfyDesktopLocalEvent): void =>
      callback(update)
    ipcRenderer.on('apps-local:event', handler)
    return () => ipcRenderer.removeListener('apps-local:event', handler)
  }
}

const telemetry: ComfyDesktopHostedTelemetryBridge = {
  track: (name, props) => ipcRenderer.send('apps-telemetry:track', { name, props })
}

const outputs: ComfyDesktopHostedOutputsBridge = {
  showOutput: (request) => ipcRenderer.invoke('apps-outputs:show', request),
  onOutputAction: (callback) => {
    const handler = (_event: IpcRendererEvent, action: ComfyDesktopOutputAction): void =>
      callback(action)
    ipcRenderer.on('apps-outputs:action', handler)
    return () => ipcRenderer.removeListener('apps-outputs:action', handler)
  }
}

const NO_PATH: ComfyDesktopAssetFailure = { error: 'no-path' }

function pathOfFile(file: File): string {
  try {
    return webUtils.getPathForFile(file)
  } catch {
    return ''
  }
}

const assets: ComfyDesktopHostedAssetsBridge = {
  recent: (request) => ipcRenderer.invoke('apps-assets:recent', request),
  fromFile: async (file, request) => {
    const filePath = pathOfFile(file)
    return filePath ? ipcRenderer.invoke('apps-assets:from-path', filePath, request) : NO_PATH
  },
  read: (ref) => ipcRenderer.invoke('apps-assets:read', ref),
  valueFor: (ref, request) => ipcRenderer.invoke('apps-assets:value-for', ref, request)
}

contextBridge.exposeInMainWorld('comfyDesktopAuth', auth)
contextBridge.exposeInMainWorld('comfyDesktopLocal', local)
contextBridge.exposeInMainWorld('comfyDesktopTelemetry', telemetry)
contextBridge.exposeInMainWorld('comfyDesktopOutputs', outputs)
contextBridge.exposeInMainWorld('comfyDesktopAssets', assets)

const feedback: ComfyDesktopHostedFeedbackBridge = {
  open: () => ipcRenderer.invoke('apps-feedback:open')
}

if (isAppFeedbackSurveyReady()) contextBridge.exposeInMainWorld('comfyDesktopFeedback', feedback)

const runReporter = createRunReporter(
  document,
  (running) => ipcRenderer.send('apps-page:running', running),
  (reported) => ipcRenderer.send('apps-page:runs', reported)
)

const runs: ComfyDesktopHostedRunsBridge = {
  reportRun: (state) => runReporter.reportRun(state),
  onStopRequested: (callback) => {
    const handler = (_event: IpcRendererEvent, runId: unknown): void => {
      if (typeof runId === 'string') callback(runId)
    }
    ipcRenderer.on('apps-page:stop-run', handler)
    return () => ipcRenderer.removeListener('apps-page:stop-run', handler)
  }
}

contextBridge.exposeInMainWorld('comfyDesktopRuns', runs)

window.addEventListener('DOMContentLoaded', () => runReporter.watchToast())
