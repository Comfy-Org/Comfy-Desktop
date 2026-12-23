import type { DesktopHomeAction } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import { ipcRenderer, webUtils } from 'electron'
import type { IpcRendererEvent } from 'electron'
import type {
  AppOutputs,
  DraftAppRequest,
  DraftClosingStop,
  AppPageStatus,
  AppRun,
  CatalogWorkflow,
  CatalogWorkflowFileProgress,
  ElectronApi,
  HomeTourReplayState,
  ResolvedTheme,
  AdoptPromptRequest,
  TemplateSearchAvailability,
  TemplateSearchElectronApi
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import { afterEventsSentDuring } from './afterEventsSentSoFar'

export function buildElectronApi(): ElectronApi & TemplateSearchElectronApi {
  return {
    platform: process.platform,

    getSources: () => ipcRenderer.invoke('get-sources'),
    getFieldOptions: (sourceId, fieldId, selections, context) =>
      ipcRenderer.invoke('get-field-options', sourceId, fieldId, selections, context),
    buildInstallation: (sourceId, selections) =>
      ipcRenderer.invoke('build-installation', sourceId, selections),
    getDefaultInstallDir: () => ipcRenderer.invoke('get-default-install-dir'),
    searchCustomNodes: (query) => ipcRenderer.invoke('search-custom-nodes', query),
    detectGPU: () => ipcRenderer.invoke('detect-gpu'),
    validateHardware: () => ipcRenderer.invoke('validate-hardware'),
    checkNvidiaDriver: () => ipcRenderer.invoke('check-nvidia-driver'),

    browseFolder: (defaultPath?) => ipcRenderer.invoke('browse-folder', defaultPath),
    importPerformanceTestWorkflow: (filePath?) =>
      ipcRenderer.invoke('import-performance-test-workflow', filePath),
    getPerformanceTestExampleWorkflows: (installationId) =>
      ipcRenderer.invoke('get-performance-test-example-workflows', installationId),
    preparePerformanceTestExampleWorkflow: (installationId, templateId) =>
      ipcRenderer.invoke('prepare-performance-test-example-workflow', installationId, templateId),
    deletePerformanceTestWorkflow: (filePath) =>
      ipcRenderer.invoke('delete-performance-test-workflow', filePath),
    savePerformanceTestLogs: (filePath, logs) =>
      ipcRenderer.invoke('save-performance-test-logs', filePath, logs),
    listPerformanceTestBenchmarks: (folderPath?) =>
      ipcRenderer.invoke('list-performance-test-benchmarks', folderPath),
    deletePerformanceTestBenchmark: (folderPath, sessionId) =>
      ipcRenderer.invoke('delete-performance-test-benchmark', folderPath, sessionId),
    renamePerformanceTestBenchmark: (folderPath, sessionId, newSessionId) =>
      ipcRenderer.invoke('rename-performance-test-benchmark', folderPath, sessionId, newSessionId),
    readPerformanceTestResultsSummary: (filePath) =>
      ipcRenderer.invoke('read-performance-test-results-summary', filePath),
    runPerformanceTestWorkflow: (sessionId, filePath, measuredRuns, warmupRuns) =>
      ipcRenderer.invoke(
        'run-performance-test-workflow',
        sessionId,
        filePath,
        measuredRuns,
        warmupRuns
      ),
    exportResultsImage: (png, imageType, defaultPath?) =>
      ipcRenderer.invoke('export-results-image', png, imageType, defaultPath),
    openPath: (targetPath) => ipcRenderer.invoke('open-path', targetPath),
    revealPath: (targetPath) => ipcRenderer.send('reveal-path', targetPath),
    openExternal: (url) => ipcRenderer.invoke('open-external', url),
    getDiskSpace: (targetPath) => ipcRenderer.invoke('get-disk-space', targetPath),
    logsSnapshot: (installationId: string): Promise<string> =>
      ipcRenderer.invoke('logs-snapshot', installationId),
    openLogsWindow: (installationId: string): Promise<void> =>
      ipcRenderer.invoke('logs-popout-open', installationId),
    validateInstallPath: (targetPath) => ipcRenderer.invoke('validate-install-path', targetPath),
    getInstallationSize: (installationId) =>
      ipcRenderer.invoke('get-installation-size', installationId),
    cancelInstallationSize: () => ipcRenderer.invoke('cancel-installation-size'),

    getLocaleMessages: () => ipcRenderer.invoke('get-locale-messages'),
    getAvailableLocales: () => ipcRenderer.invoke('get-available-locales'),
    getLocale: () => ipcRenderer.invoke('get-locale'),

    getFirstUseState: () => ipcRenderer.invoke('get-first-use-state'),

    getInstallations: () => ipcRenderer.invoke('get-installations'),
    getInstallationsSummary: () => ipcRenderer.invoke('get-installations-summary'),
    addInstallation: (data) => ipcRenderer.invoke('add-installation', data),
    reorderInstallations: (orderedIds) => ipcRenderer.invoke('reorder-installations', orderedIds),
    probeInstallation: (dirPath) => ipcRenderer.invoke('probe-installation', dirPath),
    trackInstallation: (data) => ipcRenderer.invoke('track-installation', data),
    installInstance: (installationId, express) =>
      ipcRenderer.invoke('install-instance', installationId, express),
    reinstallBuild: (installationId) => ipcRenderer.invoke('reinstall-build', installationId),
    getInstallFailure: (installationId) =>
      ipcRenderer.invoke('get-install-failure', installationId),
    updateInstallation: (installationId, data) =>
      ipcRenderer.invoke('update-installation', installationId, data),

    stopComfyUI: (installationId) => ipcRenderer.invoke('stop-comfyui', installationId),
    focusComfyWindow: (installationId, pickerWorkspaceId) =>
      ipcRenderer.invoke('focus-comfy-window', installationId, pickerWorkspaceId),

    terminalSubscribe: (installationId) => ipcRenderer.invoke('terminal-subscribe', installationId),
    terminalUnsubscribe: (installationId) =>
      ipcRenderer.invoke('terminal-unsubscribe', installationId),
    terminalWrite: (installationId, data) =>
      ipcRenderer.invoke('terminal-write', installationId, data),
    terminalResize: (installationId, cols, rows) =>
      ipcRenderer.invoke('terminal-resize', installationId, cols, rows),
    terminalRestart: (installationId) => ipcRenderer.invoke('terminal-restart', installationId),
    openInstallWindow: (installationId) =>
      ipcRenderer.invoke('open-install-window', installationId),
    closeComfyWindow: (installationId, opts) =>
      ipcRenderer.invoke('close-comfy-window', installationId, opts),
    closeHostWindow: () => ipcRenderer.invoke('close-host-window'),
    returnToDashboard: () => ipcRenderer.invoke('return-to-dashboard'),
    closeCurrentPanel: () => ipcRenderer.send('comfy-window:close-current-panel'),
    setNativeDialogOpen: (open) => ipcRenderer.send('comfy-window:native-dialog', open),
    signalOverlayReady: () => ipcRenderer.send('comfy-window:overlay-ready'),
    navigatePanel: (page) => ipcRenderer.send('comfy-window:navigate-panel', page),
    openPageInNewWindow: (page) => ipcRenderer.send('comfy-window:open-page-in-new-window', page),
    listAssets: (installationId, page) => ipcRenderer.invoke('assets:list', installationId, page),
    listLocalAssets: (installationId, page) =>
      ipcRenderer.invoke('assets:list-local', installationId, page),
    listOutputFolders: () => ipcRenderer.invoke('assets:output-folders'),
    openOutputFolder: (installationId) =>
      ipcRenderer.invoke('assets:open-output-folder', installationId),
    downloadAsset: (source, assetId, fileName) =>
      ipcRenderer.invoke('assets:download', source, assetId, fileName),
    revealAsset: (source, assetId) => ipcRenderer.invoke('assets:reveal', source, assetId),
    openAsset: (source, assetId) => ipcRenderer.invoke('assets:open', source, assetId),
    findCloudAsset: (installationId, name) =>
      ipcRenderer.invoke('assets:find', installationId, name),
    copyAsset: (source, assetId) => ipcRenderer.invoke('assets:copy', source, assetId),
    readAssetModel: (source, assetId) => ipcRenderer.invoke('assets:read-model', source, assetId),
    hasAssetWorkflow: (source, assetId) =>
      ipcRenderer.invoke('assets:has-workflow', source, assetId),
    openAssetWorkflow: (source, assetId, name, build) =>
      ipcRenderer.invoke('assets:open-workflow', source, assetId, name, build),
    trashAsset: (source, assetId) => ipcRenderer.invoke('assets:trash', source, assetId),
    listHomeWorkflows: () => ipcRenderer.invoke('catalog:list-home-workflows'),
    listCatalogWorkflows: () => ipcRenderer.invoke('catalog:list-workflows'),
    savedCatalogWorkflows: () => ipcRenderer.invoke('catalog:saved-workflows'),
    onCatalogWorkflowsArriving: (callback) => {
      const handler = (_event: IpcRendererEvent, cards: CatalogWorkflow[]): void => callback(cards)
      ipcRenderer.on('catalog:workflows-arriving', handler)
      return () => ipcRenderer.removeListener('catalog:workflows-arriving', handler)
    },
    openCatalogWorkflow: (id) => ipcRenderer.invoke('catalog:open-workflow', id),
    listRecentWorkflows: (buildIds, workspaceId) =>
      ipcRenderer.invoke('workflows:list-recent', buildIds, workspaceId),
    openRecentWorkflow: ({ installationId, path, workspaceId, account }) =>
      ipcRenderer.invoke('workflows:open-recent', { installationId, path, workspaceId, account }),
    catalogLocalBuildVersions: () => ipcRenderer.invoke('catalog:local-build-versions'),
    catalogWorkflowNeeds: (id) => ipcRenderer.invoke('catalog:workflow-needs', id),
    catalogMachine: () => ipcRenderer.invoke('catalog:machine'),
    launchCatalogWorkflow: (id, target, workspaceId, options) =>
      ipcRenderer.invoke('catalog:launch-workflow', id, target, workspaceId, options),
    getTemplateSearchConfig: () => ipcRenderer.invoke('template-search:config'),
    getTemplateSearchAvailability: () => ipcRenderer.invoke('template-search:availability'),
    prepareTemplateSearch: () => ipcRenderer.invoke('template-search:prepare'),
    downloadTemplateSearch: () => ipcRenderer.invoke('template-search:download'),
    onTemplateSearchAvailability: (callback) => {
      const handler = (_event: IpcRendererEvent, availability: TemplateSearchAvailability): void =>
        callback(availability)
      ipcRenderer.on('template-search:availability', handler)
      return () => ipcRenderer.removeListener('template-search:availability', handler)
    },
    searchTemplates: (query, options) =>
      ipcRenderer.invoke('template-search:search', query, options),
    downloadCatalogWorkflowFile: (id, build, workspaceId, file) =>
      ipcRenderer.invoke('catalog:download-workflow-file', id, build, workspaceId, file),
    cancelCatalogWorkflowFile: (id, build, file) =>
      ipcRenderer.invoke('catalog:cancel-workflow-file', id, build, file),
    openCatalogModelAccess: (url) => ipcRenderer.invoke('catalog:open-model-access', url),
    onCatalogWorkflowFileProgress: (callback) => {
      const handler = (_event: IpcRendererEvent, progress: CatalogWorkflowFileProgress): void =>
        callback(progress)
      ipcRenderer.on('catalog:workflow-file-progress', handler)
      return () => ipcRenderer.removeListener('catalog:workflow-file-progress', handler)
    },
    listApps: () => ipcRenderer.invoke('apps:list'),
    listHiddenApps: () => ipcRenderer.invoke('apps:list-hidden'),
    openHiddenAppDraft: (appId) => ipcRenderer.invoke('apps:open-hidden-draft', appId),
    openHiddenAppHubPage: (appId) => ipcRenderer.invoke('apps:open-hidden-hub-page', appId),
    showAppPage: (appId, placement, options) =>
      options === undefined
        ? ipcRenderer.invoke('apps:show-page', appId, placement)
        : ipcRenderer.invoke('apps:show-page', appId, placement, options),
    captureAppPage: () => ipcRenderer.invoke('apps:capture-page'),
    getAppRuns: () => ipcRenderer.invoke('apps:get-runs'),
    appSwitchStopsRun: (appId) => ipcRenderer.invoke('apps:switch-stops-run', appId),
    onAppRunsChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, runs: AppRun[]): void => callback(runs)
      ipcRenderer.on('apps:runs-changed', handler)
      return () => ipcRenderer.removeListener('apps:runs-changed', handler)
    },
    onOpenRunningApp: (callback) => {
      const handler = (_event: IpcRendererEvent, appId: string): void => callback(appId)
      ipcRenderer.on('apps:open-running-app', handler)
      return () => ipcRenderer.removeListener('apps:open-running-app', handler)
    },
    hideAppPage: () => ipcRenderer.send('apps:hide-page'),
    onAppPageStatusChanged: (callback) => {
      const handler = (
        _event: IpcRendererEvent,
        appId: string | null,
        status: AppPageStatus
      ): void => callback(appId, status)
      ipcRenderer.on('apps:page-status-changed', handler)
      return () => ipcRenderer.removeListener('apps:page-status-changed', handler)
    },
    onAppPageClosed: (callback) => {
      const handler = (): void => callback()
      ipcRenderer.on('apps:page-closed', handler)
      return () => ipcRenderer.removeListener('apps:page-closed', handler)
    },
    onAppBackToListAsked: (callback) => {
      const handler = (_event: IpcRendererEvent, appId: string, stop: DraftClosingStop): void =>
        callback(appId, stop)
      ipcRenderer.on('apps:back-to-list-asked', handler)
      return () => ipcRenderer.removeListener('apps:back-to-list-asked', handler)
    },
    closeAppPage: (appId) => ipcRenderer.send('apps:close-page', appId),
    onAppsListChanged: (callback) => {
      const handler = (): void => callback()
      ipcRenderer.on('apps:list-changed', handler)
      return () => ipcRenderer.removeListener('apps:list-changed', handler)
    },
    onOpenDraftApp: (callback) => {
      const handler = (_event: IpcRendererEvent, request: DraftAppRequest): void =>
        callback(request)
      ipcRenderer.on('apps:open-draft', handler)
      return () => ipcRenderer.removeListener('apps:open-draft', handler)
    },
    acceptDraftApp: (token) => ipcRenderer.invoke('apps:accept-draft', token),
    onAppOutputs: (callback) => {
      const handler = (_event: IpcRendererEvent, appId: string, outputs: AppOutputs | null): void =>
        callback(appId, outputs)
      ipcRenderer.on('apps:outputs', handler)
      return () => ipcRenderer.removeListener('apps:outputs', handler)
    },
    sendAppOutputAction: (action) => ipcRenderer.send('apps:output-action', action),
    sendAppRequest: (request) => ipcRenderer.invoke('apps:send-request', request),
    getBuildStorageSnapshot: () => ipcRenderer.invoke('comfy-window:build-storage-snapshot'),
    openGlobalSettings: (tab, opts) =>
      ipcRenderer.send(
        'comfy-titlepopup:open-global-settings',
        tab || opts?.highlightField ? { tab, highlightField: opts?.highlightField } : undefined
      ),
    openInstancePicker: (opts) =>
      ipcRenderer.send('comfy-window:open-instance-picker-for-install', {
        installationId: opts?.installationId ?? null,
        initialTab: opts?.initialTab ?? null,
        autoAction: opts?.autoAction ?? null
      }),
    setFirstUseMode: (mode) => ipcRenderer.send('comfy-window:set-first-use-mode', { mode }),
    onFirstUseSkip: (callback) => {
      const handler = (): void => callback()
      ipcRenderer.on('comfy-panel:first-use-skip', handler)
      return () => ipcRenderer.removeListener('comfy-panel:first-use-skip', handler)
    },
    onOpenFeedback: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown): void => {
        const source = (data as { source?: unknown } | null)?.source
        callback({ source: source === 'menu' ? 'menu' : 'titlebar' })
      }
      ipcRenderer.on('comfy-panel:open-feedback', handler)
      return () => ipcRenderer.removeListener('comfy-panel:open-feedback', handler)
    },
    onCloseRequest: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { requestId: string })
      ipcRenderer.on('comfy-window:request-close', handler)
      return () => ipcRenderer.removeListener('comfy-window:request-close', handler)
    },
    respondCloseRequest: (payload) =>
      ipcRenderer.send('comfy-window:request-close-response', payload),
    ackCloseRequest: (payload) => ipcRenderer.send('comfy-window:request-close-ack', payload),
    onReturnToDashboardRequest: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { requestId: string })
      ipcRenderer.on('comfy-window:request-return-to-dashboard', handler)
      return () => ipcRenderer.removeListener('comfy-window:request-return-to-dashboard', handler)
    },
    respondReturnToDashboardRequest: (payload) =>
      ipcRenderer.send('comfy-window:request-return-to-dashboard-response', payload),
    ackReturnToDashboardRequest: (payload) =>
      ipcRenderer.send('comfy-window:request-return-to-dashboard-ack', payload),
    transferHostBoundsToInstall: (installationId) =>
      ipcRenderer.invoke('transfer-host-bounds-to-install', installationId),
    claimAttachHost: (installationId) => ipcRenderer.invoke('claim-attach-host', installationId),
    releaseAttachHostPreview: () => ipcRenderer.invoke('release-attach-host-preview'),
    getRunningInstances: () => ipcRenderer.invoke('get-running-instances'),
    getLaunchingInstances: () => ipcRenderer.invoke('get-launching-instances'),
    getStoppingInstances: () => ipcRenderer.invoke('get-stopping-instances'),
    getActiveOperations: () => ipcRenderer.invoke('get-active-operations'),
    isInstallRunning: () => ipcRenderer.invoke('is-install-running'),
    getLastCrashError: (installationId: string) =>
      ipcRenderer.invoke('get-last-crash-error', installationId),
    getCrashInstances: () => ipcRenderer.invoke('get-crash-instances'),
    cancelLaunch: () => ipcRenderer.invoke('cancel-launch'),
    cancelOperation: (installationId) => ipcRenderer.invoke('cancel-operation', installationId),
    killPortProcess: (port) => ipcRenderer.invoke('kill-port-process', port),

    getListActions: (installationId) => ipcRenderer.invoke('get-list-actions', installationId),
    getDetailSections: (installationId) =>
      ipcRenderer.invoke('get-detail-sections', installationId),
    getComfyArgs: (installationId) => ipcRenderer.invoke('get-comfy-args', installationId),
    getCoreBetaArgs: (installationId, launchArgs) =>
      ipcRenderer.invoke('get-core-beta-args', installationId, launchArgs),
    runAction: (installationId, actionId, actionData?) =>
      afterEventsSentDuring(
        ipcRenderer,
        ipcRenderer.invoke('run-action', installationId, actionId, actionData)
      ),

    getSnapshots: (installationId) => ipcRenderer.invoke('get-snapshots', installationId),
    getSnapshotDetail: (installationId, filename) =>
      ipcRenderer.invoke('get-snapshot-detail', installationId, filename),
    getSnapshotDiff: (installationId, filename, mode) =>
      ipcRenderer.invoke('get-snapshot-diff', installationId, filename, mode),
    exportSnapshot: (installationId, filename) =>
      ipcRenderer.invoke('export-snapshot', installationId, filename),
    exportAllSnapshots: (installationId) =>
      ipcRenderer.invoke('export-all-snapshots', installationId),
    importSnapshotsPreview: () => ipcRenderer.invoke('import-snapshots-preview'),
    importSnapshotsDiff: (installationId: string) =>
      ipcRenderer.invoke('import-snapshots-diff', installationId),
    importSnapshotsConfirm: (installationId: string) =>
      ipcRenderer.invoke('import-snapshots-confirm', installationId),
    previewSnapshotFile: () => ipcRenderer.invoke('preview-snapshot-file'),
    previewLocalMigration: (installationId: string) =>
      ipcRenderer.invoke('preview-local-migration', installationId),
    previewSnapshotPath: (filePath: string) =>
      ipcRenderer.invoke('preview-snapshot-path', filePath),
    createFromSnapshot: (
      filePath: string,
      name?: string,
      releaseTag?: string,
      variantId?: string
    ) => ipcRenderer.invoke('create-from-snapshot', filePath, name, releaseTag, variantId),
    getPathForFile: (file: File) => webUtils.getPathForFile(file),

    getSettingsSections: () => ipcRenderer.invoke('get-settings-sections'),
    getModelsSections: () => ipcRenderer.invoke('get-models-sections'),
    getUniqueName: (baseName: string) => ipcRenderer.invoke('get-unique-name', baseName),
    getMediaSections: () => ipcRenderer.invoke('get-media-sections'),
    setSetting: (key, value) => ipcRenderer.invoke('set-setting', key, value),
    getSetting: (key) => ipcRenderer.invoke('get-setting', key),
    getHomeTourReplay: () => ipcRenderer.invoke('get-home-tour-replay'),
    finishHomeTour: (shownReplayId) => ipcRenderer.invoke('finish-home-tour', shownReplayId),
    getPendingBetaNotice: (installationId) =>
      ipcRenderer.invoke('get-pending-beta-notice', installationId),
    acknowledgeBetaNotice: (installationId, shownArgs) =>
      ipcRenderer.invoke('acknowledge-beta-notice', installationId, shownArgs),

    getResolvedTheme: () => ipcRenderer.invoke('get-resolved-theme'),

    getAppVersion: () => ipcRenderer.invoke('get-app-version'),
    getStableTags: (): Promise<string[]> => ipcRenderer.invoke('get-stable-tags'),
    getCloudUserTier: () => ipcRenderer.invoke('get-cloud-user-tier'),
    refreshCreditBalance: () => ipcRenderer.invoke('credit-balance:refresh'),
    onCreditBalanceChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, state: unknown) =>
        callback(state as Parameters<typeof callback>[0])
      ipcRenderer.on('credit-balance:changed', handler)
      return () => ipcRenderer.removeListener('credit-balance:changed', handler)
    },
    getCloudFreeRunsEnabled: () => ipcRenderer.invoke('get-cloud-free-runs-enabled'),
    getManagedBuildsEnabled: () => ipcRenderer.invoke('get-managed-builds-enabled'),
    quitApp: () => ipcRenderer.invoke('quit-app'),
    relaunchApp: () => ipcRenderer.invoke('app:relaunch'),
    resetZoom: () => ipcRenderer.invoke('reset-zoom'),
    getSystemInfo: () => ipcRenderer.invoke('get-system-info'),
    getChassisType: () => ipcRenderer.invoke('get-chassis-type'),
    getInstallationDdContext: (installationId: string) =>
      ipcRenderer.invoke('get-installation-dd-context', installationId),
    getInstallsInventory: () => ipcRenderer.invoke('get-installs-inventory'),
    getDeviceId: () => ipcRenderer.invoke('get-device-id'),

    comfybuilder: {
      signIn: () => ipcRenderer.invoke('comfybuilder:signIn'),
      signOut: () => ipcRenderer.invoke('comfybuilder:signOut'),
      getAuthStatus: () => ipcRenderer.invoke('comfybuilder:getAuthStatus'),
      onAuthChanged: (callback) => {
        const handler = (_event: IpcRendererEvent, status: unknown) =>
          callback(status as Parameters<typeof callback>[0])
        ipcRenderer.on('comfybuilder:authChanged', handler)
        return () => ipcRenderer.removeListener('comfybuilder:authChanged', handler)
      },
      listWorkspaces: () => ipcRenderer.invoke('comfybuilder:listWorkspaces'),
      switchWorkspace: (workspaceId, intent) =>
        ipcRenderer.invoke('comfybuilder:switchWorkspace', workspaceId, intent),
      listBuilds: () => ipcRenderer.invoke('comfybuilder:listBuilds'),
      openBuildsPage: (workspaceId) =>
        ipcRenderer.invoke('comfybuilder:openBuildsPage', workspaceId),
      openSettingsPage: (page, workspaceId) =>
        ipcRenderer.invoke('comfybuilder:openSettingsPage', page, workspaceId),
      installBuild: (request) => ipcRenderer.invoke('comfybuilder:installBuild', request),
      promoteLocalInstance: (installationId) =>
        ipcRenderer.invoke('comfybuilder:promoteLocalInstance', installationId),
      openAgentApp: (app, prompt) => ipcRenderer.invoke('comfybuilder:openAgentApp', app, prompt),
      ...(typeof __DESKTOP_BUILD_SHARING__ !== 'undefined' && __DESKTOP_BUILD_SHARING__
        ? {
            localSharing: {
              options: () => ipcRenderer.invoke('comfybuilder:shareOptions'),
              list: () => ipcRenderer.invoke('comfybuilder:shareList'),
              existingBuilds: () => ipcRenderer.invoke('comfybuilder:shareExistingBuilds'),
              takenNames: () => ipcRenderer.invoke('comfybuilder:shareTakenNames'),
              start: (request) => ipcRenderer.invoke('comfybuilder:shareStart', request),
              approve: (id, names) => ipcRenderer.invoke('comfybuilder:shareApprove', id, names),
              skipSearch: (id) => ipcRenderer.invoke('comfybuilder:shareSkipSearch', id),
              retryWindows: (id) => ipcRenderer.invoke('comfybuilder:shareRetryWindows', id),
              cancel: (id) => ipcRenderer.invoke('comfybuilder:shareCancel', id),
              room: {
                limits: () => ipcRenderer.invoke('comfybuilder:shareLimits'),
                list: (limit) => ipcRenderer.invoke('comfybuilder:shareOccupants', limit),
                remove: (limit, id, deploymentIds) =>
                  ipcRenderer.invoke('comfybuilder:shareRemove', limit, id, deploymentIds),
                resume: (jobId) => ipcRenderer.invoke('comfybuilder:shareResume', jobId)
              },
              onChange: (callback) => {
                const handler = (_event: IpcRendererEvent, versionDeletedJobId?: string) =>
                  callback(versionDeletedJobId)
                ipcRenderer.on('comfybuilder:shareChanged', handler)
                return () => ipcRenderer.removeListener('comfybuilder:shareChanged', handler)
              }
            },
            getBuildContents: (installationId: string | null) =>
              ipcRenderer.invoke('comfybuilder:getBuildContents', installationId)
          }
        : {}),
      prepareDeployHandoff: (installationId) =>
        ipcRenderer.invoke('comfybuilder:prepareDeployHandoff', installationId),
      listCloudBuilds: () => ipcRenderer.invoke('comfybuilder:listCloudBuilds'),
      runCloudBuildAction: (deploymentId, action) =>
        ipcRenderer.invoke('comfybuilder:runCloudBuildAction', deploymentId, action),
      openOnPlatform: (target) => ipcRenderer.invoke('comfybuilder:openOnPlatform', target),
      openCloudBuild: (deploymentId, title) =>
        ipcRenderer.invoke('comfybuilder:openCloudBuild', deploymentId, title),
      cloudBuildLink: (deploymentId) =>
        ipcRenderer.invoke('comfybuilder:cloudBuildLink', deploymentId),
      cloudBuildDetails: (deploymentId) =>
        ipcRenderer.invoke('comfybuilder:cloudBuildDetails', deploymentId),
      cloudBuildContents: (deploymentId) =>
        ipcRenderer.invoke('comfybuilder:cloudBuildContents', deploymentId),
      updateCloudBuild: (deploymentId, releaseId) =>
        ipcRenderer.invoke('comfybuilder:updateCloudBuild', deploymentId, releaseId),
      hasWorkspaceBuilds: () => ipcRenderer.invoke('comfybuilder:hasWorkspaceBuilds')
    },

    listModelDownloads: () => ipcRenderer.invoke('model-download-list'),
    pauseModelDownload: (ref) => ipcRenderer.invoke('model-download-pause', { ref }),
    resumeModelDownload: (ref) => ipcRenderer.invoke('model-download-resume', { ref }),
    cancelModelDownload: (ref) => ipcRenderer.invoke('model-download-cancel', { ref }),
    dismissModelDownload: (ref) => ipcRenderer.invoke('model-download-dismiss', { ref }),
    clearFinishedModelDownloads: () => ipcRenderer.invoke('model-download-clear-finished'),
    retryModelDownload: (ref) => ipcRenderer.invoke('model-download-retry', { ref }),
    showDownloadInFolder: (savePath) => ipcRenderer.invoke('show-download-in-folder', { savePath }),
    getDownloadThumbnail: (savePath) => ipcRenderer.invoke('download-thumbnail', { savePath }),

    checkForUpdate: () => ipcRenderer.invoke('check-for-update'),
    downloadUpdate: () => ipcRenderer.invoke('download-update'),
    installUpdate: () => ipcRenderer.invoke('install-update'),
    getUpdateCapabilities: () => ipcRenderer.invoke('get-update-capabilities'),
    getAppUpdateState: () => ipcRenderer.invoke('get-app-update-state'),

    onAdoptPrompt: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as AdoptPromptRequest)
      ipcRenderer.on('adopt-prompt', handler)
      return () => ipcRenderer.removeListener('adopt-prompt', handler)
    },
    ackAdoptPrompt: (payload) => ipcRenderer.send('adopt-prompt-ack', payload),
    respondAdoptPrompt: (payload) => ipcRenderer.send('adopt-prompt-response', payload),

    onInstallProgress: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('install-progress', handler)
      return () => ipcRenderer.removeListener('install-progress', handler)
    },
    onComfyOutput: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('comfy-output', handler)
      return () => ipcRenderer.removeListener('comfy-output', handler)
    },
    onPerformanceTestProgress: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('performance-test-progress', handler)
      return () => ipcRenderer.removeListener('performance-test-progress', handler)
    },
    onPerformanceTestExampleDownload: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('performance-test-example-download', handler)
      return () => ipcRenderer.removeListener('performance-test-example-download', handler)
    },
    onComfyExited: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('comfy-exited', handler)
      return () => ipcRenderer.removeListener('comfy-exited', handler)
    },
    onInstanceCrashed: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-crashed', handler)
      return () => ipcRenderer.removeListener('instance-crashed', handler)
    },
    onTerminalOutput: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('terminal-output', handler)
      return () => ipcRenderer.removeListener('terminal-output', handler)
    },
    onTerminalExited: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('terminal-exited', handler)
      return () => ipcRenderer.removeListener('terminal-exited', handler)
    },
    onComfyBootLog: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('comfy-boot-log', handler)
      return () => ipcRenderer.removeListener('comfy-boot-log', handler)
    },
    onInstanceLaunching: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-launching', handler)
      return () => ipcRenderer.removeListener('instance-launching', handler)
    },
    onInstanceLaunchFailed: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-launch-failed', handler)
      return () => ipcRenderer.removeListener('instance-launch-failed', handler)
    },
    onInstanceStarted: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-started', handler)
      return () => ipcRenderer.removeListener('instance-started', handler)
    },
    onInstanceStopping: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-stopping', handler)
      return () => ipcRenderer.removeListener('instance-stopping', handler)
    },
    onInstanceStopped: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('instance-stopped', handler)
      return () => ipcRenderer.removeListener('instance-stopped', handler)
    },
    onOperationChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('operation-changed', handler)
      return () => ipcRenderer.removeListener('operation-changed', handler)
    },
    onThemeChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, theme: unknown) => callback(theme as ResolvedTheme)
      ipcRenderer.on('theme-changed', handler)
      return () => ipcRenderer.removeListener('theme-changed', handler)
    },
    onLocaleChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, payload: unknown) =>
        callback(payload as { locale: string; messages: Record<string, unknown> })
      ipcRenderer.on('locale-changed', handler)
      return () => ipcRenderer.removeListener('locale-changed', handler)
    },
    onConfirmQuit: (callback) => {
      const handler = (_event: IpcRendererEvent, details: unknown) =>
        callback(details as Parameters<typeof callback>[0])
      ipcRenderer.on('confirm-quit', handler)
      return () => ipcRenderer.removeListener('confirm-quit', handler)
    },
    onInstallationsChanged: (callback) => {
      const handler = () => callback()
      ipcRenderer.on('installations-changed', handler)
      return () => ipcRenderer.removeListener('installations-changed', handler)
    },
    onReleaseCacheEnriched: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { repo: string })
      ipcRenderer.on('release-cache-enriched', handler)
      return () => ipcRenderer.removeListener('release-cache-enriched', handler)
    },
    onInstallationsVersionsUpdated: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) => {
        const updates = (data as Record<string, unknown>).updates as {
          id: string
          version: string
        }[]
        callback(updates)
      }
      ipcRenderer.on('installations-versions-updated', handler)
      return () => ipcRenderer.removeListener('installations-versions-updated', handler)
    },
    onAppUpdatePromptRestart: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { version: string })
      ipcRenderer.on('app-update:prompt-restart', handler)
      return () => ipcRenderer.removeListener('app-update:prompt-restart', handler)
    },
    onAppUpdateStateChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('app-update:state-changed', handler)
      return () => ipcRenderer.removeListener('app-update:state-changed', handler)
    },
    onAppUpdateDownloadProgress: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('app-update:download-progress', handler)
      return () => ipcRenderer.removeListener('app-update:download-progress', handler)
    },
    onAppUpdateUserActionFailed: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { message: string })
      ipcRenderer.on('app-update:user-action-failed', handler)
      return () => ipcRenderer.removeListener('app-update:user-action-failed', handler)
    },
    onZoomChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, level: unknown) => callback(level as number)
      ipcRenderer.on('zoom-changed', handler)
      return () => ipcRenderer.removeListener('zoom-changed', handler)
    },
    onModelDownloadProgress: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('model-download-progress', handler)
      return () => ipcRenderer.removeListener('model-download-progress', handler)
    },
    onModelDownloadRemoved: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('model-download-removed', handler)
      return () => ipcRenderer.removeListener('model-download-removed', handler)
    },
    onModelDownloadsClearedFinished: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('model-downloads-cleared-finished', handler)
      return () => ipcRenderer.removeListener('model-downloads-cleared-finished', handler)
    },
    onTelemetrySettingChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, enabled: unknown) =>
        callback(enabled as Parameters<typeof callback>[0])
      ipcRenderer.on('telemetry-setting-changed', handler)
      return () => ipcRenderer.removeListener('telemetry-setting-changed', handler)
    },
    captureTelemetry: (event, properties) => {
      try {
        ipcRenderer.send('telemetry:capture', { event, properties })
      } catch {}
    },
    captureExceptionTelemetry: (payload) => {
      try {
        ipcRenderer.send('telemetry:captureException', payload)
      } catch {}
    },
    registerTelemetryProperties: (properties) => {
      try {
        ipcRenderer.send('telemetry:registerProperties', properties)
      } catch {}
    },
    telemetryRelayReady: () => {
      try {
        ipcRenderer.send('telemetry:relayReady')
      } catch {}
    },
    telemetryGetExperimentFlag: (key) => ipcRenderer.invoke('telemetry:getExperimentFlag', key),
    telemetryRecordExposure: (payload) => {
      try {
        ipcRenderer.send('telemetry:recordExposure', payload)
      } catch {}
    },
    onDatadogError: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('dd-error', handler)
      return () => ipcRenderer.removeListener('dd-error', handler)
    },
    onTelemetryActionFromMain: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('telemetry-action-from-main', handler)
      return () => ipcRenderer.removeListener('telemetry-action-from-main', handler)
    },
    onErrorDetail: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as Parameters<typeof callback>[0])
      ipcRenderer.on('error-detail', handler)
      return () => ipcRenderer.removeListener('error-detail', handler)
    },
    onSuggestChineseMirrors: (callback) => {
      const handler = () => callback()
      ipcRenderer.on('suggest-chinese-mirrors', handler)
      return () => ipcRenderer.removeListener('suggest-chinese-mirrors', handler)
    },
    onSettingsChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) => callback(data as { key: string })
      ipcRenderer.on('settings-changed', handler)
      return () => ipcRenderer.removeListener('settings-changed', handler)
    },
    onDesktopHomeAction: (callback) => {
      const handler = async (
        _event: IpcRendererEvent,
        action: DesktopHomeAction,
        reply: string
      ) => {
        try {
          await callback(action)
          ipcRenderer.send(reply, true)
        } catch {
          ipcRenderer.send(reply, false)
        }
      }
      ipcRenderer.on('comfy-panel:desktop-home-action', handler)
      ipcRenderer.send('comfy-panel:desktop-home-listening', true)
      return () => {
        ipcRenderer.removeListener('comfy-panel:desktop-home-action', handler)
        if (ipcRenderer.listenerCount('comfy-panel:desktop-home-action') === 0) {
          ipcRenderer.send('comfy-panel:desktop-home-listening', false)
        }
      }
    },
    onShowHomePage: (callback) => {
      const handler = () => callback()
      ipcRenderer.on('comfy-panel:show-home-page', handler)
      return () => ipcRenderer.removeListener('comfy-panel:show-home-page', handler)
    },
    onHomeTourReplayChanged: (callback) => {
      const handler = (_event: IpcRendererEvent, state: unknown) =>
        callback(state as HomeTourReplayState)
      ipcRenderer.on('home-tour-replay-changed', handler)
      return () => ipcRenderer.removeListener('home-tour-replay-changed', handler)
    },
    onPanelSwitch: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(data as { panel: string; installationId?: string })
      ipcRenderer.on('panel-switch', handler)
      return () => ipcRenderer.removeListener('panel-switch', handler)
    },
    onPanelTriggerOverlay: (callback) => {
      const handler = (_event: IpcRendererEvent, data: unknown) =>
        callback(
          data as {
            kind:
              | 'install-update'
              | 'app-update-restart-prompt'
              | 'app-update-download-prompt'
              | 'open-settings'
              | 'picker-pick-install'
              | 'picker-install-action'
            installationId?: string
            actionId?: string
            version?: string | null
            settingsTab?: 'comfy' | 'directories' | 'downloads' | 'global' | 'global-storage'
          }
        )
      ipcRenderer.on('panel-trigger-overlay', handler)
      return () => ipcRenderer.removeListener('panel-trigger-overlay', handler)
    }
  }
}
