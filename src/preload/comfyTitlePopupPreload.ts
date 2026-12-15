import { contextBridge, ipcRenderer } from 'electron'
import type { IpcRendererEvent } from 'electron'
import {
  PICKER_SETTINGS_CHANNELS as CH,
  POPUP_KIND
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import type {
  TitleBarRunOverview,
  TitlePopupKind
} from '@comfyorg/desktop-host-contract/src/types/ipc'

import type {
  PopupInstancePickerSnapshot,
  PopupGlobalSettingsSnapshot,
  TitlePopupConfig,
  PopupDownloadsState,
  ComfyTitlePopupBridge
} from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'
export type * from '@comfyorg/desktop-host-contract/src/types/comfyTitlePopup'

function isPopupConfig(value: unknown): value is TitlePopupConfig {
  if (!value || typeof value !== 'object') return false
  const v = value as {
    kind?: unknown
    items?: unknown
    theme?: unknown
    snapshot?: unknown
    overview?: unknown
  }
  if (!isPopupKind(v.kind)) return false
  if (!v.theme || typeof v.theme !== 'object') return false
  const theme = v.theme as { bg?: unknown; text?: unknown }
  if (typeof theme.bg !== 'string' || typeof theme.text !== 'string') return false
  if (v.kind === POPUP_KIND.menu && !Array.isArray(v.items)) return false
  if (v.kind === POPUP_KIND.instancePicker && !isInstancePickerSnapshot(v.snapshot)) return false
  if (v.kind === POPUP_KIND.globalSettings && !isGlobalSettingsSnapshot(v.snapshot)) return false
  if (v.kind === POPUP_KIND.runs && !isRunOverview(v.overview)) return false
  return true
}

const POPUP_KINDS = new Set<unknown>(Object.values(POPUP_KIND))

function isPopupKind(value: unknown): value is TitlePopupKind {
  return POPUP_KINDS.has(value)
}

function isRunOverview(value: unknown): value is TitleBarRunOverview {
  if (!value || typeof value !== 'object') return false
  const v = value as { runs?: unknown; apps?: unknown }
  return Array.isArray(v.runs) && Array.isArray(v.apps)
}

function isGlobalSettingsSnapshot(value: unknown): value is PopupGlobalSettingsSnapshot {
  if (!value || typeof value !== 'object') return false
  const v = value as Record<string, unknown>
  const tab = v['initialTab']
  if (
    tab !== null &&
    tab !== 'general' &&
    tab !== 'updates' &&
    tab !== 'storage' &&
    tab !== 'advanced' &&
    tab !== 'logs'
  ) {
    return false
  }
  if (!Array.isArray(v['languageFields'])) return false
  if (!Array.isArray(v['generalFields'])) return false
  if (!Array.isArray(v['telemetryFields'])) return false
  if (!Array.isArray(v['desktopUpdateFields'])) return false
  if (!Array.isArray(v['cacheFields'])) return false
  if (!Array.isArray(v['advancedFields'])) return false
  if (!Array.isArray(v['sharedDirectoriesFields'])) return false
  if (!Array.isArray(v['installLocationFields'])) return false
  if (!Array.isArray(v['modelsDirs'])) return false
  if (typeof v['modelsSystemDefault'] !== 'string') return false
  if (typeof v['telemetryGranted'] !== 'boolean') return false
  if (!v['appUpdate'] || typeof v['appUpdate'] !== 'object') return false
  return true
}

function isDownloadsState(value: unknown): value is PopupDownloadsState {
  if (!value || typeof value !== 'object') return false
  const v = value as { active?: unknown; recent?: unknown }
  return Array.isArray(v.active) && Array.isArray(v.recent)
}

function isInstancePickerSnapshot(value: unknown): value is PopupInstancePickerSnapshot {
  if (!value || typeof value !== 'object') return false
  const v = value as {
    installs?: unknown
    activeInstallationId?: unknown
    runningInstallationIds?: unknown
    selectedInstallationId?: unknown
    pickerSelectionEpoch?: unknown
    selectedSettings?: unknown
    selectedSnapshots?: unknown
    mode?: unknown
    initialTab?: unknown
    autoAction?: unknown
  }
  if (!Array.isArray(v.installs)) return false
  if (v.activeInstallationId !== null && typeof v.activeInstallationId !== 'string') return false
  if (!Array.isArray(v.runningInstallationIds)) return false
  if (
    v.selectedInstallationId !== undefined &&
    v.selectedInstallationId !== null &&
    typeof v.selectedInstallationId !== 'string'
  )
    return false
  if (v.pickerSelectionEpoch !== undefined && typeof v.pickerSelectionEpoch !== 'number')
    return false
  if (
    v.selectedSettings !== undefined &&
    v.selectedSettings !== null &&
    !Array.isArray(v.selectedSettings)
  )
    return false
  if (
    v.selectedSnapshots !== undefined &&
    v.selectedSnapshots !== null &&
    typeof v.selectedSnapshots !== 'object'
  )
    return false
  if (v.initialTab !== undefined && v.initialTab !== null && typeof v.initialTab !== 'string')
    return false
  if (v.autoAction !== undefined && v.autoAction !== null && typeof v.autoAction !== 'string')
    return false
  return true
}

const bridge: ComfyTitlePopupBridge = {
  platform: process.platform,
  activate: (id) => {
    ipcRenderer.send('comfy-titlepopup:item-activated', { id })
  },
  stopRun: (lifeId, runId) => {
    ipcRenderer.send('comfy-titlepopup:stop-run', lifeId, runId)
  },
  close: () => {
    ipcRenderer.send('comfy-titlepopup:close')
  },
  ready: () => {
    ipcRenderer.send('comfy-titlepopup:ready')
  },
  notifyRendered: () => {
    ipcRenderer.send('comfy-titlepopup:rendered')
  },
  onConfig: (cb) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void => {
      if (isPopupConfig(data)) cb(data)
    }
    ipcRenderer.on('comfy-titlepopup:set-config', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:set-config', handler)
  },
  onDownloadsChanged: (cb) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void => {
      if (isDownloadsState(data)) cb(data)
    }
    ipcRenderer.on('comfy-titlepopup:downloads-changed', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:downloads-changed', handler)
  },
  downloadsAction: (action) => {
    ipcRenderer.send('comfy-titlepopup:downloads-action', action)
  },
  openSettingsTab: (tab) => {
    ipcRenderer.send('comfy-titlepopup:open-settings-tab', { tab })
  },
  openDownloadsModal: () => {
    ipcRenderer.send('comfy-titlepopup:open-downloads-modal')
  },
  requestSize: (height) => {
    if (!Number.isFinite(height) || height <= 0) return
    ipcRenderer.send('comfy-titlepopup:request-size', { height })
  },
  onInstancePickerSnapshot: (cb) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void => {
      if (isInstancePickerSnapshot(data)) cb(data)
    }
    ipcRenderer.on('comfy-titlepopup:installs-changed', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:installs-changed', handler)
  },
  pickInstall: (installationId) => {
    ipcRenderer.send('comfy-titlepopup:pick-install', { installationId })
  },
  openNewInstall: () => {
    ipcRenderer.send('comfy-titlepopup:open-new-install')
  },
  restartInstall: (installationId, opts) => {
    ipcRenderer.send('comfy-titlepopup:restart-install', {
      installationId,
      confirmed: opts?.confirmed === true
    })
  },
  getDownloadThumbnail: (savePath: string) =>
    ipcRenderer.invoke('download-thumbnail', { savePath }),
  setPickerSelectedInstall: (installationId) => {
    ipcRenderer.send('comfy-titlepopup:set-picker-selected-install', { installationId })
  },
  pickerUpdateField: (installationId, fieldId, value) =>
    ipcRenderer.invoke('comfy-titlepopup:picker-update-field', {
      installationId,
      fieldId,
      value
    }),
  pickerRunAction: (installationId, actionId, actionData) =>
    ipcRenderer.invoke('comfy-titlepopup:picker-run-action', {
      installationId,
      actionId,
      actionData
    }),
  openInstallAction: (installationId, actionId) => {
    ipcRenderer.send('comfy-titlepopup:open-install-action', {
      installationId,
      actionId
    })
  },
  onWillShow: (cb) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void => {
      if (!data || typeof data !== 'object') return
      const kind = (data as { kind?: unknown }).kind
      if (!isPopupKind(kind)) return
      cb({ kind })
    }
    ipcRenderer.on('comfy-titlepopup:will-show', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:will-show', handler)
  },
  onDidHide: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on('comfy-titlepopup:did-hide', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:did-hide', handler)
  },
  onGlobalSettingsSnapshot: (cb) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void => {
      if (isGlobalSettingsSnapshot(data)) cb(data)
    }
    ipcRenderer.on('comfy-titlepopup:global-settings-changed', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:global-settings-changed', handler)
  },
  onGlobalSettingsAuthChanged: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on('comfy-titlepopup:auth-changed', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:auth-changed', handler)
  },
  globalSettingsShellUiSource: () => ipcRenderer.invoke('comfy-titlepopup:shell-ui-source'),
  globalSettingsSetShellUiSource: (source) =>
    ipcRenderer.invoke('comfy-titlepopup:set-shell-ui-source', source),
  globalSettingsUpdateField: (fieldId, value) =>
    ipcRenderer.invoke('comfy-titlepopup:global-settings-update-field', { fieldId, value }),
  globalSettingsSetModelsDirs: (dirs) =>
    ipcRenderer.invoke('comfy-titlepopup:global-settings-set-models-dirs', { dirs }),
  globalSettingsBrowseFolder: (defaultPath) =>
    ipcRenderer.invoke('comfy-titlepopup:global-settings-browse-folder', { defaultPath }),
  globalSettingsOpenPath: (path) => {
    ipcRenderer.send('comfy-titlepopup:global-settings-open-path', { path })
  },
  globalSettingsOpenLogsFolder: () => {
    ipcRenderer.send('comfy-titlepopup:global-settings-open-logs-folder')
  },
  globalSettingsRevealPath: (path) => {
    ipcRenderer.send('comfy-titlepopup:global-settings-reveal-path', { path })
  },
  globalSettingsOpenExternal: (url) => {
    ipcRenderer.send('comfy-titlepopup:global-settings-open-external', { url })
  },
  globalSettingsRuntimeVersion: () => ipcRenderer.invoke('comfy-titlepopup:runtime-version'),
  globalSettingsCheckForUpdate: () =>
    ipcRenderer.invoke('comfy-titlepopup:global-settings-check-for-update'),
  globalSettingsDownloadUpdate: () =>
    ipcRenderer.invoke('comfy-titlepopup:global-settings-download-update'),
  globalSettingsInstallUpdate: () => {
    ipcRenderer.send('comfy-titlepopup:global-settings-install-update')
  },
  globalSettingsSetLastCheckedAt: (value) => {
    ipcRenderer.send('comfy-titlepopup:global-settings-set-last-checked', { value })
  },
  globalSettingsRemoveAppData: (options) => {
    ipcRenderer.send('comfy-titlepopup:global-settings-remove-app-data', options)
  },
  globalSettingsCanOpenDraftApps: () => ipcRenderer.invoke('apps:can-paste-draft'),
  globalSettingsOpenDraftApp: (address) => ipcRenderer.invoke('apps:open-pasted-draft', address),
  pickerSettingsGetDetailSections: (installationId) =>
    ipcRenderer.invoke(CH.getDetailSections, { installationId }),
  pickerSettingsGetDiskSpace: (path) => ipcRenderer.invoke(CH.getDiskSpace, { path }),
  pickerSettingsUpdateInstallation: (installationId, data) =>
    ipcRenderer.invoke(CH.updateInstallation, { installationId, data }),
  pickerSettingsRunAction: (installationId, actionId, actionData) =>
    ipcRenderer.invoke(CH.runAction, { installationId, actionId, actionData }),
  pickerSettingsGetFieldOptions: (sourceId, fieldId, selections, context) =>
    ipcRenderer.invoke(CH.getFieldOptions, { sourceId, fieldId, selections, context }),
  pickerSettingsGetInstallations: () => ipcRenderer.invoke(CH.getInstallations),
  pickerSettingsGetStableTags: () => ipcRenderer.invoke(CH.getStableTags),
  pickerSettingsGetUniqueName: (baseName) => ipcRenderer.invoke(CH.getUniqueName, { baseName }),
  pickerSettingsGetInstallationSize: (installationId) =>
    ipcRenderer.invoke(CH.getInstallationSize, { installationId }),
  pickerSettingsStopComfyUI: (installationId) =>
    ipcRenderer.invoke(CH.stopComfyUI, { installationId }),
  pickerSettingsCloseComfyWindow: (installationId, opts) =>
    ipcRenderer.invoke(CH.closeComfyWindow, { installationId, opts }),
  pickerSettingsGetSnapshots: (installationId) =>
    ipcRenderer.invoke(CH.getSnapshots, { installationId }),
  pickerSettingsGetSnapshotDetail: (installationId, filename) =>
    ipcRenderer.invoke(CH.getSnapshotDetail, { installationId, filename }),
  pickerSettingsGetSnapshotDiff: (installationId, filename, mode) =>
    ipcRenderer.invoke(CH.getSnapshotDiff, { installationId, filename, mode }),
  pickerSettingsExportSnapshot: (installationId, filename) =>
    ipcRenderer.invoke(CH.exportSnapshot, { installationId, filename }),
  pickerSettingsExportAllSnapshots: (installationId) =>
    ipcRenderer.invoke(CH.exportAllSnapshots, { installationId }),
  pickerSettingsImportSnapshotsPreview: () => ipcRenderer.invoke(CH.importSnapshotsPreview),
  pickerSettingsImportSnapshotsDiff: (installationId) =>
    ipcRenderer.invoke(CH.importSnapshotsDiff, { installationId }),
  pickerSettingsImportSnapshotsConfirm: (installationId) =>
    ipcRenderer.invoke(CH.importSnapshotsConfirm, { installationId }),
  pickerSettingsPreviewSnapshotFile: () => ipcRenderer.invoke(CH.previewSnapshotFile),
  pickerSettingsGetComfyArgs: (installationId) =>
    ipcRenderer.invoke(CH.getComfyArgs, { installationId }),
  pickerSettingsGetCoreBetaArgs: (installationId, launchArgs) =>
    ipcRenderer.invoke(CH.getCoreBetaArgs, { installationId, launchArgs }),
  pickerSettingsBrowseFolder: (opts) =>
    ipcRenderer.invoke(CH.browseFolder, { defaultPath: opts?.defaultPath }),
  pickerSettingsCancelOperation: (installationId) =>
    ipcRenderer.invoke(CH.cancelOperation, { installationId }),
  pickerSettingsPreviewLocalMigration: (installationId) =>
    ipcRenderer.invoke(CH.previewLocalMigration, { installationId }),
  terminalSubscribe: (installationId) => ipcRenderer.invoke('terminal-subscribe', installationId),
  terminalUnsubscribe: (installationId) =>
    ipcRenderer.invoke('terminal-unsubscribe', installationId),
  terminalWrite: (installationId, data) =>
    ipcRenderer.invoke('terminal-write', installationId, data),
  terminalResize: (installationId, cols, rows) =>
    ipcRenderer.invoke('terminal-resize', installationId, cols, rows),
  terminalRestart: (installationId) => ipcRenderer.invoke('terminal-restart', installationId),
  onTerminalOutput: (callback) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void =>
      callback(data as { installationId: string; data: string })
    ipcRenderer.on('terminal-output', handler)
    return () => ipcRenderer.removeListener('terminal-output', handler)
  },
  onTerminalExited: (callback) => {
    const handler = (_event: IpcRendererEvent, data: unknown): void =>
      callback(data as { installationId: string })
    ipcRenderer.on('terminal-exited', handler)
    return () => ipcRenderer.removeListener('terminal-exited', handler)
  },
  pickerSettingsRelaunchApp: () => {
    ipcRenderer.send(CH.relaunchApp)
  },
  pickerSettingsOpenGlobalSettings: (tab, opts) => {
    ipcRenderer.send(CH.openGlobalSettings, { tab, highlightField: opts?.highlightField })
  },
  pickerSettingsGetLocaleMessages: () => ipcRenderer.invoke(CH.getLocaleMessages),
  pickerSettingsGetLocale: () => ipcRenderer.invoke(CH.getLocale),
  pickerSettingsOnLocaleChanged: (cb) => {
    const handler = (_event: IpcRendererEvent, payload: unknown): void =>
      cb(payload as { locale: string; messages: Record<string, unknown> })
    ipcRenderer.on('locale-changed', handler)
    return () => ipcRenderer.removeListener('locale-changed', handler)
  },
  pickerSettingsOnReleaseCacheEnriched: (callback) => {
    const handler = (_event: IpcRendererEvent, data: unknown) => callback(data as { repo: string })
    ipcRenderer.on('release-cache-enriched', handler)
    return () => ipcRenderer.removeListener('release-cache-enriched', handler)
  },
  pickerSettingsOnSettingsChanged: (callback) => {
    const handler = (_event: IpcRendererEvent, data: { key: string }): void => callback(data)
    ipcRenderer.on('settings-changed', handler)
    return () => ipcRenderer.removeListener('settings-changed', handler)
  },
  pickerForwardShowProgress: (payload) => {
    ipcRenderer.send('comfy-titlepopup:forward-show-progress', payload)
  },
  pickerStartBackgroundOp: (payload) => {
    ipcRenderer.send('comfy-titlepopup:start-background-op', payload)
  },
  pickerCancelBackgroundOp: (installationId) => {
    ipcRenderer.send('comfy-titlepopup:cancel-background-op', { installationId })
  },
  pickerDismissBackgroundOp: (installationId) => {
    ipcRenderer.send('comfy-titlepopup:dismiss-background-op', { installationId })
  },
  onDismissModals: (cb) => {
    const handler = (): void => cb()
    ipcRenderer.on('comfy-titlepopup:dismiss-modals', handler)
    return () => ipcRenderer.removeListener('comfy-titlepopup:dismiss-modals', handler)
  }
}

if (process.contextIsolated) {
  contextBridge.exposeInMainWorld('__comfyTitlePopup', bridge)
} else {
  ;(globalThis as Record<string, unknown>).__comfyTitlePopup = bridge
}
