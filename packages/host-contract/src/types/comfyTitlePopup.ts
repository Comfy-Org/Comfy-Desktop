/// <reference types="node" />
import type { Category, ViewKind } from '../shared/viewKind'
import type {
  CloseComfyWindowOptions,
  DraftAppPasteAnswer,
  PopupTheme,
  TerminalRestore,
  TitleBarRunOverview,
  TitlePopupMenuItem
} from './ipc'
import type { POPUP_KIND } from './ipc'

export interface PopupInstancePickerInstall {
  id: string
  name: string
  sourceLabel: string
  sourceCategory: string
  version?: string
  statusTag?: { style: string; label: string; detail?: string }
  lastLaunchedAt?: number
  installPath?: string
  status?: string
  [key: string]: unknown
}

export interface PopupInstancePickerSnapshot {
  installs: PopupInstancePickerInstall[]
  activeInstallationId: string | null
  currentView?: ViewKind
  currentCategory?: Category | null
  runningInstallationIds: string[]
  selectedInstallationId: string | null
  pickerSelectionEpoch?: number
  selectedSettings: Record<string, unknown>[] | null
  selectedSnapshots: Record<string, unknown> | null
  initialTab: string | null
  autoAction: string | null
  autoActionNonce: number
  operatingInstallationIds: string[]
  installOperationStatus: Record<
    string,
    {
      status: string
      percent: number
      done: boolean
      ok: boolean | null
      error: string | null
      cancellable: boolean
      title: string
      actionId: string
      actionData?: Record<string, unknown>
    }
  >
}

export interface PopupGlobalSettingsModelsDir {
  path: string
  isPrimary: boolean
}

export interface PopupGlobalSettingsSnapshot {
  initialTab: 'general' | 'updates' | 'storage' | 'advanced' | 'logs' | null
  languageFields: Record<string, unknown>[]
  generalFields: Record<string, unknown>[]
  telemetryFields: Record<string, unknown>[]
  desktopUpdateFields: Record<string, unknown>[]
  cacheFields: Record<string, unknown>[]
  advancedFields: Record<string, unknown>[]
  sharedDirectoriesFields: Record<string, unknown>[]
  installLocationFields: Record<string, unknown>[]
  modelsDirs: PopupGlobalSettingsModelsDir[]
  modelsSystemDefault: string
  telemetryGranted: boolean
  appUpdate: {
    state: Record<string, unknown>
    progress: Record<string, unknown> | null
    isDownloading: boolean
    capabilities: { systemManaged: boolean; canSelfUpdate: boolean }
    installedVersion: string
    platform: NodeJS.Platform
    lastCheckedAt: number | null
  }
  githubUrl: string
  githubStars: number | null
  githubStarsLoading: boolean
  i18n: {
    overview: string
    updates: string
    storage: string
    models: string
    advanced: string
    logs: string
    sharedDirectories: string
  }
}

export type TitlePopupConfig =
  | { kind: typeof POPUP_KIND.menu; items: TitlePopupMenuItem[]; theme: PopupTheme }
  | { kind: typeof POPUP_KIND.downloads; theme: PopupTheme }
  | { kind: typeof POPUP_KIND.downloadsFull; theme: PopupTheme }
  | {
      kind: typeof POPUP_KIND.instancePicker
      snapshot: PopupInstancePickerSnapshot
      theme: PopupTheme
    }
  | {
      kind: typeof POPUP_KIND.globalSettings
      snapshot: PopupGlobalSettingsSnapshot
      theme: PopupTheme
    }
  | { kind: typeof POPUP_KIND.runs; overview: TitleBarRunOverview; theme: PopupTheme }

export interface PopupDownloadEntry {
  id?: string
  url: string
  filename: string
  directory?: string
  savePath?: string
  progress: number
  receivedBytes?: number
  totalBytes?: number
  speedBytesPerSec?: number
  etaSeconds?: number
  needsDiskSpace?: boolean
  status: 'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled'
  error?: string
  createdAt?: number
  isImage?: boolean
  canPause?: boolean
}

export interface PopupDownloadsState {
  active: PopupDownloadEntry[]
  recent: PopupDownloadEntry[]
}

export type PopupDownloadAction =
  | { action: 'pause'; ref?: string; url: string }
  | { action: 'resume'; ref?: string; url: string }
  | { action: 'cancel'; ref?: string; url: string }
  | { action: 'show-in-folder'; ref?: string; url: string; savePath: string }
  | { action: 'dismiss'; ref?: string; url: string }
  | { action: 'retry'; ref?: string; url: string }
  | { action: 'clear-finished' }

export type PopupSettingsTab = 'comfy' | 'directories' | 'downloads' | 'global' | 'global-storage'

export type ShellUiSource = 'bundled' | 'main'

export interface ShellUiSourceStatus {
  source: ShellUiSource
  commit?: string
}

export interface ComfyTitlePopupBridge {
  platform: NodeJS.Platform
  activate(id: string): void
  stopRun(lifeId: number, runId: string): void
  close(): void
  ready(): void
  notifyRendered(): void
  onConfig(cb: (config: TitlePopupConfig) => void): () => void
  onDownloadsChanged(cb: (state: PopupDownloadsState) => void): () => void
  downloadsAction(action: PopupDownloadAction): void
  openSettingsTab(tab: PopupSettingsTab): void
  openDownloadsModal(): void
  requestSize(height: number): void
  onInstancePickerSnapshot(cb: (snapshot: PopupInstancePickerSnapshot) => void): () => void
  pickInstall(installationId: string): void
  openNewInstall(): void
  restartInstall(installationId: string, opts?: { confirmed?: boolean }): void
  getDownloadThumbnail(savePath: string): Promise<string | null>
  setPickerSelectedInstall(installationId: string | null): void
  pickerUpdateField(
    installationId: string,
    fieldId: string,
    value: unknown
  ): Promise<{ ok: boolean; message?: string }>
  pickerRunAction(
    installationId: string,
    actionId: 'snapshot-save' | 'snapshot-restore' | 'snapshot-delete',
    actionData?: Record<string, unknown>
  ): Promise<{ ok: boolean; message?: string }>
  openInstallAction(installationId: string, actionId: string): void
  onWillShow(cb: (info: { kind: TitlePopupConfig['kind'] }) => void): () => void
  onDidHide(cb: () => void): () => void
  onGlobalSettingsSnapshot(cb: (snapshot: PopupGlobalSettingsSnapshot) => void): () => void
  onGlobalSettingsAuthChanged(cb: () => void): () => void
  globalSettingsShellUiSource?(): Promise<ShellUiSourceStatus | null>
  globalSettingsSetShellUiSource?(
    source: ShellUiSource
  ): Promise<'ready' | 'no-build' | 'unavailable'>
  globalSettingsUpdateField(
    fieldId: string,
    value: unknown
  ): Promise<{ ok: boolean; message?: string }>
  globalSettingsSetModelsDirs(dirs: string[]): Promise<{ ok: boolean }>
  globalSettingsBrowseFolder(defaultPath?: string): Promise<string | null>
  globalSettingsOpenPath(path: string): void
  globalSettingsOpenLogsFolder(): void
  globalSettingsRevealPath(path: string): void
  globalSettingsOpenExternal(url: string): void
  globalSettingsRuntimeVersion?(): Promise<string>
  globalSettingsCheckForUpdate(): Promise<{ available: boolean; version?: string; error?: string }>
  globalSettingsDownloadUpdate(): Promise<void>
  globalSettingsInstallUpdate(): void
  globalSettingsSetLastCheckedAt(value: number): void
  globalSettingsRemoveAppData(options: {
    deleteInstances: boolean
    deleteModels: boolean
    deleteInputOutput: boolean
  }): void
  globalSettingsCanOpenDraftApps(): Promise<boolean>
  globalSettingsOpenDraftApp(address: string): Promise<DraftAppPasteAnswer | null>

  pickerSettingsGetDetailSections(installationId: string): Promise<Record<string, unknown>[]>
  pickerSettingsGetDiskSpace(path: string): Promise<{ total: number; free: number }>
  pickerSettingsUpdateInstallation(
    installationId: string,
    data: Record<string, unknown>
  ): Promise<Record<string, unknown> | void>
  pickerSettingsRunAction(
    installationId: string,
    actionId: string,
    actionData?: Record<string, unknown>
  ): Promise<Record<string, unknown>>
  pickerSettingsGetFieldOptions(
    sourceId: string,
    fieldId: string,
    selections: Record<string, unknown>,
    context?: Record<string, unknown>
  ): Promise<Record<string, unknown>[]>
  pickerSettingsGetStableTags(): Promise<string[]>
  pickerSettingsGetUniqueName(baseName: string): Promise<string>
  pickerSettingsGetInstallations(): Promise<Record<string, unknown>[]>
  pickerSettingsGetInstallationSize(installationId: string): Promise<{ sizeBytes: number }>
  pickerSettingsStopComfyUI(installationId: string): Promise<void>
  pickerSettingsCloseComfyWindow(
    installationId: string,
    opts?: CloseComfyWindowOptions
  ): Promise<boolean>
  pickerSettingsGetSnapshots(installationId: string): Promise<Record<string, unknown>>
  pickerSettingsGetSnapshotDetail(
    installationId: string,
    filename: string
  ): Promise<Record<string, unknown>>
  pickerSettingsGetSnapshotDiff(
    installationId: string,
    filename: string,
    mode: 'previous' | 'current'
  ): Promise<Record<string, unknown>>
  pickerSettingsExportSnapshot(
    installationId: string,
    filename: string
  ): Promise<{ ok: boolean; message?: string }>
  pickerSettingsExportAllSnapshots(
    installationId: string
  ): Promise<{ ok: boolean; message?: string }>
  pickerSettingsImportSnapshotsPreview(): Promise<{
    ok: boolean
    preview?: Record<string, unknown>
    message?: string
  }>
  pickerSettingsImportSnapshotsDiff(
    installationId: string
  ): Promise<{ ok: boolean; diff?: Record<string, unknown>; message?: string }>
  pickerSettingsImportSnapshotsConfirm(installationId: string): Promise<{
    ok: boolean
    imported?: number
    restoreToken?: string
    message?: string
  }>
  pickerSettingsPreviewSnapshotFile(): Promise<{
    ok: boolean
    preview?: Record<string, unknown>
    message?: string
  }>
  pickerSettingsGetComfyArgs(
    installationId: string
  ): Promise<{ args: Record<string, unknown>[]; error?: string } | null>
  pickerSettingsGetCoreBetaArgs(
    installationId: string,
    launchArgs?: string
  ): Promise<{ timing: 'session' | 'next-launch'; args: { arg: string; name: string | null }[] }>
  pickerSettingsBrowseFolder(opts?: { defaultPath?: string }): Promise<string | null>
  pickerSettingsCancelOperation(installationId: string): Promise<void>
  pickerSettingsPreviewLocalMigration(installationId: string): Promise<Record<string, unknown>>
  terminalSubscribe(installationId: string): Promise<TerminalRestore>
  terminalUnsubscribe(installationId: string): Promise<void>
  terminalWrite(installationId: string, data: string): Promise<void>
  terminalResize(installationId: string, cols: number, rows: number): Promise<void>
  terminalRestart(installationId: string): Promise<TerminalRestore>
  onTerminalOutput(callback: (data: { installationId: string; data: string }) => void): () => void
  onTerminalExited(callback: (data: { installationId: string }) => void): () => void
  pickerSettingsRelaunchApp(): void
  pickerSettingsOpenGlobalSettings(
    tab?: 'general' | 'updates' | 'storage' | 'advanced' | 'logs',
    opts?: { highlightField?: string }
  ): void
  pickerSettingsGetLocaleMessages(): Promise<Record<string, unknown>>
  pickerSettingsGetLocale(): Promise<string>
  pickerSettingsOnLocaleChanged(
    cb: (payload: { locale: string; messages: Record<string, unknown> }) => void
  ): () => void
  pickerSettingsOnReleaseCacheEnriched(callback: (data: { repo: string }) => void): () => void
  pickerSettingsOnSettingsChanged(callback: (data: { key: string }) => void): () => void
  pickerForwardShowProgress(payload: {
    installationId: string
    actionId: string
    actionData?: Record<string, unknown>
    title: string
    cancellable?: boolean
    triggersInstanceStart?: boolean
    opKind?: 'launch' | 'install' | 'update' | 'destructive' | 'snapshot' | 'generic'
    isRestart?: boolean
    routing?: 'same-host' | 'target-host' | 'inline-picker'
    successChoice?: boolean
  }): void
  pickerStartBackgroundOp(payload: {
    installationId: string
    actionId: string
    actionData?: Record<string, unknown>
    title: string
    cancellable: boolean
  }): void
  pickerCancelBackgroundOp(installationId: string): void
  pickerDismissBackgroundOp(installationId: string): void
  onDismissModals(cb: () => void): () => void
}
