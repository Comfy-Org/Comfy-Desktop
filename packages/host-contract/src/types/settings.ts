import type { NewWindowDashboardPage } from '../shared/dashboardPages'

export interface KnownSettings {
  cacheDir: string
  maxCachedDownloads: number
  onAppClose: 'tray' | 'quit'
  modelsDirs: string[]
  inputDir: string
  outputDir: string
  installDir: string
  language?: string
  theme?: string
  autoUpdate?: boolean
  autoInstallUpdates?: boolean
  autoLaunchOnStartup?: string
  autoStartAwaitingFirstStart?: string
  confirmBeforeClosingWindow?: boolean
  openComfyInNewWindow?: boolean
  startPage?: NewWindowDashboardPage
  keepComfyRunningWhenWindowCloses?: boolean
  warnBeforeRunningMultipleInstances?: boolean
  hardwareAcceleration?: boolean
  pypiMirror?: string
  useChineseMirrors?: boolean
  chineseMirrorsPrompted?: boolean
  telemetryEnabled?: boolean
  betaFeaturesEnabled?: boolean
  agentEnabled?: boolean
  firstUseCompleted?: boolean
  minimaxAnnouncementSeen?: boolean
  cloudNodesAnnouncementSeen?: boolean
  comfyRouterAnnouncementSeen?: boolean
  hasSeenCentralPillHint?: boolean
  homeTourAudience?: 'new' | 'updated'
  homeTourDone?: boolean
  betaNoticeAnnouncedArgs?: string[]
  hideCloudFromPicker?: boolean
  oemManagedModelDirs?: string[]
  oemWorkflowImportVersion?: number
  lastSaveDialogDir?: string
  dashboardWorkspaceId?: string
  pendingDownloadedUpdateVersion?: string
  lastStartupUpdateAttemptVersion?: string
  startupInstallNotReadyVersion?: string
  startupInstallNotReadyCount?: number
  pendingDesktopUpdateAttemptId?: string
  pendingDesktopUpdateAttemptVersion?: string
  installUpdatesOnStartup?: boolean
  showInstallerUI?: boolean
  templateSearchPartners?: boolean
}

export type KnownSettingKey = keyof KnownSettings
