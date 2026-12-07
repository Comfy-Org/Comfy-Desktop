import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as PerformanceTestResultsSvg from '../lib/performanceTestResultsSvg'
import type {
  CatalogWorkflow,
  ExampleWorkflowDownload,
  ProgressData,
  RunPerformanceTestWorkflowResult
} from '../types/ipc'

const installWizardOpen = vi.hoisted(() => vi.fn())
const createFeedbackWidget = vi.hoisted(() =>
  vi.fn(() => ({ unmount: vi.fn(), refresh: vi.fn(), focus: vi.fn() }))
)
vi.mock('@typeform/embed', () => ({ createWidget: createFeedbackWidget }))

const catalogWorkflows = vi.hoisted(() => ({ enabled: true }))
vi.mock('@comfyorg/desktop-host-contract/src/shared/catalogWorkflows', () => ({
  catalogWorkflowsEnabled: () => catalogWorkflows.enabled
}))
beforeEach(() => {
  catalogWorkflows.enabled = true
})
const createResultsPngMock = vi.hoisted(() =>
  vi.fn(async () => new Uint8Array([0x89, 0x50, 0x4e, 0x47]).buffer)
)

vi.mock('../lib/performanceTestResultsSvg', async (importOriginal) => ({
  ...(await importOriginal<typeof PerformanceTestResultsSvg>()),
  createResultsPng: createResultsPngMock
}))

vi.mock('../main', () => ({
  i18n: {
    global: { t: (key: string) => key }
  }
}))

vi.mock('../composables/useTheme', () => ({ useTheme: () => ({ theme: 'dark' }) }))
const mockModal = {
  state: reactive({ visible: false }),
  alert: vi.fn(),
  confirm: vi.fn(),
  close: vi.fn()
}
vi.mock('../composables/useModal', () => ({
  useModal: () => mockModal
}))

vi.mock('../views/ProgressModal.vue', () => ({
  default: {
    name: 'ProgressModal',
    props: ['installationId'],
    template: '<div data-testid="progress-modal" />',
    methods: { startOperation: vi.fn(), showOperation: vi.fn() }
  }
}))
vi.mock('../components/ModalDialog.vue', () => ({
  default: { name: 'ModalDialog', template: '<div />' }
}))
vi.mock('../components/Modal.vue', () => ({
  default: {
    name: 'Modal',
    props: ['binding', 'opacity', 'width', 'contentClass', 'inline'],
    template: '<div data-testid="modal-stub"><slot /></div>'
  }
}))
vi.mock('./ComfyLifecycleView.vue', () => ({
  default: {
    name: 'ComfyLifecycleView',
    props: ['installation', 'installationId'],
    template: '<div data-testid="comfy-lifecycle" :data-installation-id="installationId" />'
  }
}))
vi.mock('../views/ChooserView.vue', () => ({
  default: {
    name: 'ChooserView',
    props: ['visible'],
    emits: ['pick', 'open-details', 'show-new-install', 'show-build-import'],
    template:
      '<div data-testid="chooser-view" :data-visible="visible"><button data-testid="chooser-new-install" @click="$emit(\'show-new-install\')">New</button></div>'
  }
}))
vi.mock('./AssetsView.vue', () => ({
  default: {
    name: 'AssetsView',
    props: ['focusName'],
    emits: ['focus-used'],
    template: '<div data-testid="assets-view" :data-focus-name="focusName ?? undefined" />'
  }
}))
vi.mock('./CatalogWorkflowDialog.vue', () => ({
  default: {
    name: 'CatalogWorkflowDialog',
    props: ['workflow', 'installations', 'workspaceId', 'fromPage'],
    emits: ['close'],
    template: '<div data-testid="workflow-dialog">{{ workflow.title }}</div>'
  }
}))
vi.mock('./BuildDetailsView.vue', () => ({
  default: {
    name: 'BuildDetailsView',
    props: ['installation', 'request'],
    emits: ['back', 'launch', 'show-progress'],
    template: '<div data-testid="build-details">{{ installation.name }}</div>'
  }
}))
vi.mock('../views/InstallWizardModal.vue', () => ({
  default: {
    name: 'InstallWizardModal',
    emits: ['close', 'navigate-list', 'show-progress', 'back-to-setup', 'save-setup'],
    template: '<div data-testid="new-install-modal" />',
    methods: { open: installWizardOpen }
  }
}))
vi.mock('../views/TrackModal.vue', () => ({
  default: {
    name: 'TrackModal',
    emits: ['close', 'navigate-list'],
    template: '<div data-testid="track-modal" />',
    methods: { open: vi.fn() }
  }
}))
vi.mock('../views/LoadSnapshotModal.vue', () => ({
  default: {
    name: 'LoadSnapshotModal',
    emits: ['close', 'show-progress'],
    template: '<div data-testid="load-snapshot-modal" />',
    methods: { open: vi.fn() }
  }
}))
vi.mock('../views/FirstUseTakeover.vue', () => ({
  default: {
    name: 'FirstUseTakeover',
    props: ['consent', 'savedPlan'],
    emits: ['install', 'change', 'complete-skip', 'chain-migrate'],
    data: () => ({
      plan: {
        sourceId: 'standalone',
        selections: { release: { value: 'stable', label: 'Stable' } },
        installRoot: '/Users/ada/ComfyUI-Installs',
        downloadBytes: 1024 ** 3,
        requiredBytes: 2 * 1024 ** 3
      },
      consent: {
        acceptedTos: true,
        telemetryEnabled: true,
        betaFeaturesEnabled: true,
        betaTouched: false,
        preservePersistedBetaOptIn: false,
        locale: 'en'
      }
    }),
    template:
      '<div data-testid="first-use-takeover">' +
      '<span data-testid="first-use-version">{{ (savedPlan ?? plan).selections.release.label }}</span>' +
      '<button data-testid="first-use-install" @click="$emit(\'install\', savedPlan ?? plan)">Install</button>' +
      '<button data-testid="first-use-change" @click="$emit(\'change\', consent)">Change</button>' +
      '<button data-testid="first-use-change-before-eula" @click="$emit(\'change\', { ...consent, acceptedTos: false })">Change</button>' +
      '<button data-testid="first-use-skip" @click="$emit(\'complete-skip\')">Skip</button>' +
      '</div>',
    methods: { open: vi.fn(), resetContinue: vi.fn() }
  }
}))
vi.mock('../views/MigrateConfirmTakeover.vue', () => ({
  default: {
    name: 'MigrateConfirmTakeover',
    emits: ['close'],
    template: '<div data-testid="migrate-confirm-takeover" />',
    methods: { open: vi.fn() }
  }
}))
import { mount, flushPromises } from '@vue/test-utils'
import { reactive } from 'vue'
import { __resetHomeTourForTest, useHomeTour } from './home/useHomeTour'
import HomeTour from './home/HomeTour.vue'
import { useDialogs } from '../composables/useDialogs'
import { createPinia, setActivePinia } from 'pinia'
import PanelApp from './PanelApp.vue'
import AppsView from './AppsView.vue'
import { _forgetShownCatalogWorkflowsForTest } from './shownCatalogWorkflows'
import { en } from '../lib/i18nMessages'
import { __resetLauncherPrefsForTest } from '../composables/useLauncherPrefs'
import { useOverlay } from '../composables/useOverlay'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useProgressStore } from '../stores/progressStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import { PERSONAL_WORKSPACE_ID } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { TELEMETRY_ACTION_EVENT_NAME, type TelemetryActionEventDetail } from '../lib/telemetry'
import { closeDeployToCloud, openDeployToCloud } from '../composables/useDeployToCloud'
import type { Installation } from '../types/ipc'

interface InstallationLike {
  id: string
  name: string
  sourceLabel: string
  sourceCategory: string
  sourceId?: string
  workspaceId?: string
  status?: string
  version?: string
  statusTag?: { style: string; label: string; detail?: string }
}

type PanelTriggerPayload = {
  kind:
    | 'install-update'
    | 'app-update-restart-prompt'
    | 'app-update-download-prompt'
    | 'picker-pick-install'
  installationId?: string
  version?: string | null
  isRestart?: boolean
}

interface MockApiState {
  comfybuilder: {
    getAuthStatus: ReturnType<typeof vi.fn>
    signIn: ReturnType<typeof vi.fn>
    signOut: ReturnType<typeof vi.fn>
    onAuthChanged: ReturnType<typeof vi.fn>
    listWorkspaces: ReturnType<typeof vi.fn>
    listBuilds: ReturnType<typeof vi.fn>
    switchWorkspace: ReturnType<typeof vi.fn>
  }
  panelSwitchCallbacks: ((data: { panel: string; installationId?: string }) => void)[]
  panelTriggerOverlayCallbacks: ((data: PanelTriggerPayload) => void)[]
  appUpdatePromptRestartCallbacks: ((data: { version: string }) => void)[]
  appUpdateUserActionFailedCallbacks: ((data: { message: string }) => void)[]
  installationsChangedCallbacks: (() => void)[]
  performanceTestProgressCallbacks: ((data: {
    sessionId: string
    completedRuns: number
    totalRuns: number
  }) => void)[]
  performanceTestExampleDownloadCallbacks: ((data: {
    filePath: string
    download: ExampleWorkflowDownload
  }) => void)[]
  firstUseSkipCallbacks: (() => void)[]
  openFeedbackCallbacks: ((data: { source: 'titlebar' | 'menu' }) => void)[]
  closeRequestCallbacks: ((data: { requestId: string }) => void)[]
  openRunningAppCallbacks: ((appId: string) => void)[]
  installations: InstallationLike[]
  getInstallations: ReturnType<typeof vi.fn>
  openExternal: ReturnType<typeof vi.fn>
  getAppVersion: ReturnType<typeof vi.fn>
  getSetting: ReturnType<typeof vi.fn>
  settings: Record<string, unknown>
  installUpdate: ReturnType<typeof vi.fn>
  downloadUpdate: ReturnType<typeof vi.fn>
}

function installMockApi(initial?: {
  installations?: InstallationLike[]
  settings?: Record<string, unknown>
}): MockApiState {
  const installations: InstallationLike[] = initial?.installations ?? []
  const state: MockApiState = {
    comfybuilder: {
      getAuthStatus: vi.fn().mockResolvedValue({
        signedIn: true,
        workspaceId: 'workspace-1',
        workspaceName: 'Workspace One',
        workspaceType: 'team'
      }),
      signIn: vi.fn(async () => ({ signedIn: true })),
      signOut: vi.fn(async () => ({ signedIn: false })),
      onAuthChanged: vi.fn(() => () => {}),
      listWorkspaces: vi.fn().mockResolvedValue([]),
      listBuilds: vi.fn().mockResolvedValue([]),
      switchWorkspace: vi.fn(async () => ({ signedIn: true }))
    },
    panelSwitchCallbacks: [],
    panelTriggerOverlayCallbacks: [],
    appUpdatePromptRestartCallbacks: [],
    appUpdateUserActionFailedCallbacks: [],
    installationsChangedCallbacks: [],
    performanceTestProgressCallbacks: [],
    performanceTestExampleDownloadCallbacks: [],
    firstUseSkipCallbacks: [],
    openFeedbackCallbacks: [],
    closeRequestCallbacks: [],
    openRunningAppCallbacks: [],
    installations,
    getInstallations: vi.fn(async () => state.installations),
    openExternal: vi.fn(async () => {}),
    getAppVersion: vi.fn(async () => '0.5.0'),
    getSetting: vi.fn(async (key: string) => state.settings[key]),
    settings: { firstUseCompleted: true, ...initial?.settings },
    installUpdate: vi.fn(async () => {}),
    downloadUpdate: vi.fn(async () => {})
  }
  const persistedResultsSummary = {
    createdAt: '2026-09-07T22:56:00.000Z',
    instance: { id: 'workspace-install', name: 'Workspace Install' },
    workspace: { id: 'workspace-1', name: 'Workspace One' },
    workflowName: 'cat-workflow.json',
    fastestJobDurationSeconds: 1.25,
    slowestJobDurationSeconds: 2.75,
    averageJobDurationSeconds: 2,
    medianJobDurationSeconds: 1.875,
    measuredJobCount: 5,
    failedRunCount: 0,
    hardware: {
      deviceType: 'cuda',
      deviceIndex: 0,
      deviceName: 'Top-level fallback should not be displayed',
      backend: 'native',
      devices: [
        {
          deviceType: 'cuda',
          deviceIndex: 0,
          deviceName: 'NVIDIA GeForce RTX 4090',
          backend: 'native'
        }
      ],
      vramMb: 24576,
      ramMb: 65461,
      pytorchVersion: '2.10.0+cu130',
      xformersVersion: '0.0.31',
      cudaDeviceSet: 0
    },
    systemInfo: {
      gpu_vendor: 'nvidia',
      gpu_label: 'NVIDIA',
      gpu_model: 'NVIDIA GeForce RTX 4090',
      gpu_vram_mb: 24576,
      gpu_vram_gb: 24,
      gpu_tier: 'high',
      gpus: [],
      nvidia_driver_version: '580.88',
      nvidia_driver_supported: true,
      amd_driver_version: null,
      intel_driver_version: null,
      platform: 'win32',
      arch: 'x64',
      os_version: '10.0.26200',
      os_distro: 'Microsoft Windows 11 Pro',
      os_release: '10.0.26200',
      os_arch: '64-bit',
      electron_version: '37.2.3',
      chrome_version: '138.0.7204.100',
      total_memory_gb: 64,
      cpu_model: 'AMD Ryzen 9 7950X',
      cpu_cores: 32,
      cpu_physical_cores: 16,
      cpu_speed_ghz: 4.5,
      cpu_manufacturer: 'AMD',
      app_version: '1.0.47',
      auto_update: true,
      locale: 'en',
      installation_count: 1,
      installations: []
    }
  } as const
  const api = {
    comfybuilder: state.comfybuilder,
    getLocaleMessages: vi.fn().mockResolvedValue(en),
    getLocale: vi.fn().mockResolvedValue('en'),
    onLocaleChanged: vi.fn(() => () => {}),
    onPanelSwitch: vi.fn((cb: (d: { panel: string; installationId?: string }) => void) => {
      state.panelSwitchCallbacks.push(cb)
      return () => {}
    }),
    onPanelTriggerOverlay: vi.fn((cb: (d: PanelTriggerPayload) => void) => {
      state.panelTriggerOverlayCallbacks.push(cb)
      return () => {}
    }),
    onAppUpdatePromptRestart: vi.fn((cb: (d: { version: string }) => void) => {
      state.appUpdatePromptRestartCallbacks.push(cb)
      return () => {}
    }),
    onAppUpdateUserActionFailed: vi.fn((cb: (d: { message: string }) => void) => {
      state.appUpdateUserActionFailedCallbacks.push(cb)
      return () => {}
    }),
    getAppUpdateState: vi.fn().mockResolvedValue({ kind: null, version: null, autoUpdate: true }),
    isInstallRunning: vi.fn().mockResolvedValue(false),
    getActiveOperations: vi.fn().mockResolvedValue([]),
    onAppUpdateStateChanged: vi.fn(() => () => {}),
    installUpdate: state.installUpdate,
    downloadUpdate: state.downloadUpdate,
    setFirstUseMode: vi.fn(),
    closeCurrentPanel: vi.fn(),
    onFirstUseSkip: vi.fn((cb: () => void) => {
      state.firstUseSkipCallbacks.push(cb)
      return () => {}
    }),
    onOpenFeedback: vi.fn((cb: (data: { source: 'titlebar' | 'menu' }) => void) => {
      state.openFeedbackCallbacks.push(cb)
      return () => {}
    }),
    onShowHomePage: vi.fn(() => () => {}),
    openExternal: state.openExternal,
    getAppVersion: state.getAppVersion,
    onSettingsChanged: vi.fn(() => () => {}),
    onCloseRequest: vi.fn((cb: (d: { requestId: string }) => void) => {
      state.closeRequestCallbacks.push(cb)
      return () => {}
    }),
    respondCloseRequest: vi.fn(),
    ackCloseRequest: vi.fn(),
    onReturnToDashboardRequest: vi.fn(() => () => {}),
    respondReturnToDashboardRequest: vi.fn(),
    ackReturnToDashboardRequest: vi.fn(),
    onRequestCloseDrawer: vi.fn(() => () => {}),
    onInstallationsChanged: vi.fn((cb: () => void) => {
      state.installationsChangedCallbacks.push(cb)
      return () => {}
    }),
    onInstallationsVersionsUpdated: vi.fn(() => () => {}),
    getInstallations: state.getInstallations,
    getRunningInstances: vi.fn().mockResolvedValue([]),
    onInstanceLaunching: vi.fn(() => () => {}),
    onInstanceLaunchFailed: vi.fn(() => () => {}),
    onInstanceStarted: vi.fn(() => () => {}),
    onInstanceStopped: vi.fn(() => () => {}),
    onInstanceStopping: vi.fn(() => () => {}),
    stopComfyUI: vi.fn(async () => {}),
    cancelOperation: vi.fn(async () => {}),
    onComfyOutput: vi.fn(() => () => {}),
    onComfyExited: vi.fn(() => () => {}),
    onInstanceCrashed: vi.fn(() => () => {}),
    onAdoptPrompt: vi.fn(() => () => {}),
    ackAdoptPrompt: vi.fn(),
    respondAdoptPrompt: vi.fn(),
    onErrorDetail: vi.fn(() => () => {}),
    getSetting: state.getSetting,
    setSetting: vi.fn(async (key: string, value: unknown) => {
      state.settings[key] = value
    }),
    getFirstUseState: vi.fn(async () => ({ skipPick: false, hasLegacyDesktop: false })),
    claimAttachHost: vi.fn(async () => true),
    releaseAttachHostPreview: vi.fn(async () => true),
    transferHostBoundsToInstall: vi.fn(async () => {}),
    closeHostWindow: vi.fn(async () => {}),
    focusComfyWindow: vi.fn(async () => {}),
    navigatePanel: vi.fn(),
    listHomeWorkflows: vi.fn(async () => []),
    listCatalogWorkflows: vi.fn(async () => []),
    savedCatalogWorkflows: vi.fn(async () => null),
    onCatalogWorkflowsArriving: vi.fn(() => () => {}),
    openCatalogWorkflow: vi.fn(async () => true),
    listApps: vi.fn(async () => []),
    listHiddenApps: vi.fn(async () => ({ apps: [] })),
    openHiddenAppDraft: vi.fn(async () => null),
    openHiddenAppHubPage: vi.fn(async () => true),
    showAppPage: vi.fn(async () => 'loading'),
    captureAppPage: vi.fn(async () => null),
    getAppRuns: vi.fn(async () => []),
    appSwitchStopsRun: vi.fn(async () => null),
    onAppRunsChanged: vi.fn(
      (_cb: (runs: { appId: string; running: boolean; finished: boolean }[]) => void) => () => {}
    ),
    onOpenRunningApp: vi.fn((cb: (appId: string) => void) => {
      state.openRunningAppCallbacks.push(cb)
      return () => {}
    }),
    hideAppPage: vi.fn(),
    onAppPageStatusChanged: vi.fn(() => () => {}),
    onAppPageClosed: vi.fn(() => () => {}),
    onAppBackToListAsked: vi.fn(() => () => {}),
    onAppsListChanged: vi.fn(() => () => {}),
    onOpenDraftApp: vi.fn(() => () => {}),
    acceptDraftApp: vi.fn(async () => null),
    onAppOutputs: vi.fn(() => () => {}),
    refreshCreditBalance: vi.fn(async () => ({ status: 'signed_out' })),
    onCreditBalanceChanged: vi.fn(() => () => {}),
    getListActions: vi.fn(async () => []),
    runAction: vi.fn(async () => ({ ok: true })),
    getFieldOptions: vi.fn(async () => []),
    getPathForFile: vi.fn((file: File) => `C:\\incoming\\${file.name}`),
    importPerformanceTestWorkflow: vi.fn(async () => ({
      ok: true,
      filePath: 'C:\\ComfyUI\\performance-tests\\20260907225500\\cat-workflow.json'
    })),
    getPerformanceTestExampleWorkflows: vi.fn(async () => ({ options: [], diskSpace: null })),
    preparePerformanceTestExampleWorkflow: vi.fn(async () => ({
      ok: true,
      filePath: 'C:\\ComfyUI\\performance-tests\\20260907225500\\image_z_image_turbo.json',
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })),
    onPerformanceTestExampleDownload: vi.fn((cb) => {
      state.performanceTestExampleDownloadCallbacks.push(cb)
      return () => {
        state.performanceTestExampleDownloadCallbacks =
          state.performanceTestExampleDownloadCallbacks.filter((callback) => callback !== cb)
      }
    }),
    deletePerformanceTestWorkflow: vi.fn(async () => ({ ok: true, status: 'deleted' as const })),
    listPerformanceTestBenchmarks: vi.fn(async () => ({ folderPath: '', benchmarks: [] })),
    onPerformanceTestProgress: vi.fn((cb) => {
      state.performanceTestProgressCallbacks.push(cb)
      return () => {
        state.performanceTestProgressCallbacks = state.performanceTestProgressCallbacks.filter(
          (callback) => callback !== cb
        )
      }
    }),
    runPerformanceTestWorkflow: vi.fn(
      async (
        _sessionId: string,
        _filePath: string,
        measuredRuns: number,
        warmupRuns: number
      ): Promise<RunPerformanceTestWorkflowResult> => ({
        ok: true,
        submitted: measuredRuns,
        preparationRuns: warmupRuns,
        totalSubmitted: measuredRuns + warmupRuns,
        promptIds: Array.from(
          { length: measuredRuns + warmupRuns },
          (_, index) => `prompt-${index + 1}`
        ),
        resultPath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\jobs.json',
        resultsSummaryPath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\results.json',
        failedRuns: 0,
        statistics: {
          fastest: { jobId: 'prompt-3', durationSeconds: 1.25 },
          slowest: { jobId: 'prompt-7', durationSeconds: 2.75 },
          averageDurationSeconds: 2,
          medianDurationSeconds: 1.875,
          measuredJobCount: measuredRuns
        },
        hardware: persistedResultsSummary.hardware,
        systemInfo: persistedResultsSummary.systemInfo,
        resultsSummary: persistedResultsSummary
      })
    ),
    savePerformanceTestLogs: vi.fn(async () => ({
      ok: true,
      logsPath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\logs.txt'
    })),
    readPerformanceTestResultsSummary: vi.fn(async () => ({
      ...persistedResultsSummary,
      createdAt: '2001-02-03T04:05:00.000Z',
      workflowName: 'results-json-workflow.json',
      fastestJobDurationSeconds: 9.1,
      slowestJobDurationSeconds: 12.3,
      averageJobDurationSeconds: 10.2,
      medianJobDurationSeconds: 10,
      measuredJobCount: 7,
      failedRunCount: 2,
      hardware: {
        ...persistedResultsSummary.hardware,
        devices: [
          {
            ...persistedResultsSummary.hardware.devices[0],
            deviceName: 'Results JSON GPU'
          }
        ]
      },
      systemInfo: {
        ...persistedResultsSummary.systemInfo,
        cpu_model: 'Results JSON CPU',
        os_distro: 'Results JSON OS',
        os_release: '1.0'
      }
    })),
    openPath: vi.fn(async () => {}),
    exportResultsImage: vi.fn(async () => ({
      ok: true,
      filePath: 'C:\\Exports\\performance-test-results.png'
    })),
    openGlobalSettings: vi.fn(),
    openInstancePicker: vi.fn()
  }
  ;(window as unknown as { api: typeof api }).api = api
  return state
}

function dataTransferWith(file: File): DataTransfer {
  const dataTransfer = new DataTransfer()
  dataTransfer.items.add(file)
  return dataTransfer
}

async function openWorkflowMenu(wrapper: ReturnType<typeof mountPanel>) {
  const trigger = wrapper.get('.performance-test__workflow-trigger')
  ;(trigger.element as HTMLButtonElement).focus()
  await trigger.trigger('keydown', { key: 'ArrowDown' })
  await flushPromises()
}

async function waitForBuildMenuFocusReturn() {
  await vi.waitFor(() =>
    expect(document.activeElement).toBe(document.querySelector('.performance-test__build-trigger'))
  )
}

function workflowMenuItem(selector: string): HTMLElement | null {
  return document.body.querySelector<HTMLElement>(`[role="menu"] ${selector}`)
}

async function chooseWorkflowItem(wrapper: ReturnType<typeof mountPanel>, selector: string) {
  await openWorkflowMenu(wrapper)
  const item = workflowMenuItem(selector)
  expect(item).not.toBeNull()
  item!.click()
  await flushPromises()
  await settleWorkflowMenu(wrapper)
}

async function settleWorkflowMenu(wrapper: ReturnType<typeof mountPanel>) {
  const trigger = wrapper.get('.performance-test__workflow-trigger').element
  await vi.waitFor(() =>
    expect(
      document.activeElement === trigger || document.querySelector('[role="dialog"]') !== null
    ).toBe(true)
  )
}

async function closeWorkflowMenu(wrapper: ReturnType<typeof mountPanel>) {
  document.activeElement?.dispatchEvent(
    new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })
  )
  await flushPromises()
  await settleWorkflowMenu(wrapper)
}

function reportRuns(running: string[], finished: string[] = []): void {
  const runs = [
    ...running.map((appId) => ({ appId, running: true, finished: false })),
    ...finished.map((appId) => ({ appId, running: false, finished: true }))
  ]
  vi.mocked(window.api.onAppRunsChanged).mock.calls.forEach(([appRunsChanged]) =>
    appRunsChanged(runs)
  )
}

function mountPanel() {
  return mount(PanelApp, {
    attachTo: document.body,
    global: { plugins: [createPinia()] }
  })
}

async function goBackToAllAppsFromThePage(): Promise<void> {
  vi.mocked(window.api.onAppPageClosed).mock.calls.forEach(([appPageClosed]) => appPageClosed())
  await flushPromises()
}

async function viewAnOutputInAssets(wrapper: ReturnType<typeof mountPanel>): Promise<void> {
  wrapper.findComponent(AppsView).vm.$emit('view-in-assets', 'cutout.png')
  await flushPromises()
}

async function showBuilds(wrapper: ReturnType<typeof mountPanel>): Promise<void> {
  await wrapper.get('[data-testid="app-sidebar-chooser"]').trigger('click')
  await flushPromises()
}

const telemetryListeners = new Set<EventListener>()

function captureTelemetry(): TelemetryActionEventDetail[] {
  const events: TelemetryActionEventDetail[] = []
  const listener: EventListener = (event) => {
    events.push((event as CustomEvent<TelemetryActionEventDetail>).detail)
  }
  telemetryListeners.add(listener)
  window.addEventListener(TELEMETRY_ACTION_EVENT_NAME, listener)
  return events
}

afterEach(() => {
  for (const listener of telemetryListeners) {
    window.removeEventListener(TELEMETRY_ACTION_EVENT_NAME, listener)
  }
  telemetryListeners.clear()
})

const SAMPLE_INSTALL: InstallationLike = {
  id: 'test-id',
  name: 'Test Install',
  sourceLabel: 'Standalone',
  sourceCategory: 'local'
}

describe('PanelApp', () => {
  let mockState: MockApiState

  beforeEach(() => {
    setActivePinia(createPinia())
    installWizardOpen.mockClear()
    createFeedbackWidget.mockClear()
    __resetLauncherPrefsForTest()
    _forgetShownCatalogWorkflowsForTest()
    useOverlay().current.value = null
    mockModal.alert.mockReset()
    mockModal.confirm.mockReset()
    mockModal.close.mockReset()
    mockState = installMockApi({ installations: [SAMPLE_INSTALL] })
    window.history.replaceState({}, '', '/?installationId=test-id&firstUseCompleted=true')
  })

  it('renders the comfy-lifecycle body by default for install-backed hosts', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)
  })

  it('toggles overlay transparency and clears it when the panel unmounts', async () => {
    const signalOverlayReady = vi.fn()
    window.api.signalOverlayReady = signalOverlayReady
    const wrapper = mountPanel()
    await flushPromises()

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'feedback' }))
    await flushPromises()
    expect(document.body.classList.contains('panel-overlay-mode')).toBe(true)
    expect(signalOverlayReady).toHaveBeenCalledTimes(1)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()
    expect(document.body.classList.contains('panel-overlay-mode')).toBe(false)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'feedback' }))
    await flushPromises()
    wrapper.unmount()
    expect(document.body.classList.contains('panel-overlay-mode')).toBe(false)
  })

  it('ignores unknown panel keys from onPanelSwitch', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'not-a-real-panel' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)
  })

  it('refetches the installation when onInstallationsChanged fires', async () => {
    window.history.replaceState({}, '', '/?installationId=test-id&firstUseCompleted=true')
    mountPanel()
    await flushPromises()
    expect(mockState.getInstallations).toHaveBeenCalledTimes(1)

    mockState.installations = [{ ...SAMPLE_INSTALL, name: 'Renamed Install' }]
    expect(mockState.installationsChangedCallbacks.length).toBeGreaterThan(0)
    mockState.installationsChangedCallbacks.forEach((cb) => cb())
    await flushPromises()

    expect(mockState.getInstallations).toHaveBeenCalledTimes(2)
  })

  it('renders the comfy-lifecycle view when initialised with that panel', async () => {
    window.history.replaceState(
      {},
      '',
      '/?installationId=test-id&panel=comfy-lifecycle&firstUseCompleted=true'
    )
    const wrapper = mountPanel()
    await flushPromises()
    const lifecycle = wrapper.find('[data-testid="comfy-lifecycle"]')
    expect(lifecycle.exists()).toBe(true)
    expect(lifecycle.attributes('data-installation-id')).toBe('test-id')
  })

  it('renders the benchmarks body with its branded introduction', async () => {
    window.history.replaceState({}, '', '/?panel=benchmarks&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('[data-testid="benchmarks"]').exists()).toBe(true)
    expect(wrapper.get('.branded-page-header h1').text()).toBe('Benchmarks')
    expect(wrapper.find('.branded-page-header__description').exists()).toBe(false)
  })

  it('preserves the dashboard workspace when opening Performance Test', async () => {
    mockState.installations = [
      { ...SAMPLE_INSTALL, id: 'workspace-1-install', workspaceId: 'workspace-1' },
      { ...SAMPLE_INSTALL, id: 'workspace-2-install', workspaceId: 'workspace-2' }
    ]
    const listWorkspaces = window.api.comfybuilder.listWorkspaces as ReturnType<typeof vi.fn>
    listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' },
      { id: 'workspace-2', name: 'Workspace Two', type: 'team' }
    ])
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    const dashboardScope = useDashboardScopeStore()
    dashboardScope.selectWorkspace('workspace-2')

    mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel: 'performance-test' }))
    await flushPromises()

    expect(useDashboardScopeStore().selectedWorkspaceId).toBe('workspace-2')
    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(document.querySelectorAll('.performance-test__build-option')).toHaveLength(1)
  })

  it('shows only installed Personal instances on Performance Test while signed out', async () => {
    mockState.comfybuilder.getAuthStatus.mockResolvedValue({ signedIn: false })
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'personal-installed',
        name: 'Personal Installed',
        status: 'installed'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'personal-failed',
        name: 'Personal Failed',
        status: 'failed'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'team-installed',
        name: 'Team Installed',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ]
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')

    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('.performance-test__content').exists()).toBe(true)
    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(
      Array.from(document.querySelectorAll('.performance-test__build-option-label')).map(
        (option) => option.textContent
      )
    ).toEqual(['Personal Installed'])
  })

  it('renders the performance test body with scoped instance rows', async () => {
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'workspace-install',
        name: 'Workspace Install',
        sourceId: 'standalone',
        status: 'installed',
        version: '0.3.50',
        statusTag: { style: 'update', label: 'Update to 0.3.51' },
        workspaceId: 'workspace-1'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'migrate-install',
        name: 'Legacy Install',
        sourceId: 'legacy-desktop',
        sourceCategory: 'local',
        status: 'installed',
        statusTag: { style: 'migrate', label: 'Migrate' },
        workspaceId: 'workspace-1'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'danger-install',
        name: 'Missing Install',
        sourceId: 'standalone',
        sourceCategory: 'local',
        status: 'installed',
        statusTag: {
          style: 'danger',
          label: 'Folder not found',
          detail: 'The instance folder could not be found.'
        },
        workspaceId: 'workspace-1'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'other-workspace-install',
        name: 'Other Workspace Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-2'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'unmanaged-install',
        name: 'Unmanaged Install',
        sourceId: 'standalone',
        status: 'installed'
      },
      {
        ...SAMPLE_INSTALL,
        id: 'cloud-install',
        name: 'Comfy Cloud Instance',
        sourceId: 'cloud',
        sourceLabel: 'Comfy Cloud',
        sourceCategory: 'cloud',
        status: 'installed'
      }
    ]
    const listWorkspaces = window.api.comfybuilder.listWorkspaces as ReturnType<typeof vi.fn>
    listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' },
      { id: 'workspace-2', name: 'Workspace Two', type: 'team' }
    ])
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.find('[data-testid="performance-test"]').exists()).toBe(true)
    expect(wrapper.get('.branded-page-header h1').text()).toBe('Performance tests')
    expect(wrapper.find('[data-testid="app-sidebar"]').exists()).toBe(true)
    expect(wrapper.find('.performance-test__workspace-select').exists()).toBe(false)
    expect(wrapper.find('.performance-test__setup').exists()).toBe(true)
    expect(wrapper.findAll('.performance-test__step')).toHaveLength(3)
    expect(wrapper.findAll('.performance-test__step h2').map((heading) => heading.text())).toEqual([
      'Build',
      'Workflow',
      'Runs'
    ])
    const settings = wrapper.findAll('.performance-test__setting')
    expect(settings).toHaveLength(2)
    expect(settings.map((setting) => setting.find('label').text())).toEqual([
      'Warm-up runs',
      'Measured runs'
    ])
    expect(
      settings.map((setting) =>
        setting.get('.info-tooltip-trigger[data-icon="info"]').attributes('aria-label')
      )
    ).toEqual([
      'Runs executed first to load models and warm up caches. They are not included in the results.',
      'Runs timed after the warm-up runs. Their durations are used to calculate the results.'
    ])
    const warmupRunsInput = settings[0]!.get('input')
    expect(warmupRunsInput.element).toHaveProperty('value', '1')
    expect(warmupRunsInput.attributes()).toMatchObject({ min: '0', max: '5', step: '1' })
    await warmupRunsInput.setValue('6')
    expect(warmupRunsInput.element).toHaveProperty('value', '5')
    await warmupRunsInput.setValue('0')
    expect(warmupRunsInput.element).toHaveProperty('value', '0')
    await warmupRunsInput.setValue('-1')
    expect(warmupRunsInput.element).toHaveProperty('value', '0')
    await warmupRunsInput.setValue('')
    expect(warmupRunsInput.element).toHaveProperty('value', '1')
    await warmupRunsInput.setValue('3')
    expect(warmupRunsInput.element).toHaveProperty('value', '3')
    const measuredRunsInput = settings[1]!.get('input')
    expect(measuredRunsInput.element).toHaveProperty('value', '5')
    expect(measuredRunsInput.attributes()).toMatchObject({
      min: '1',
      max: '100',
      step: '1'
    })
    await measuredRunsInput.setValue('101')
    expect(measuredRunsInput.element).toHaveProperty('value', '100')
    await measuredRunsInput.setValue('0')
    expect(measuredRunsInput.element).toHaveProperty('value', '1')
    await measuredRunsInput.setValue('4.6')
    expect(measuredRunsInput.element).toHaveProperty('value', '5')
    await measuredRunsInput.setValue('')
    expect(measuredRunsInput.element).toHaveProperty('value', '5')
    const logsToggle = wrapper.get('.performance-test__logs-section button')
    expect(logsToggle.text()).toBe('Logs')
    expect(logsToggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('.performance-test__logs-summary').text()).toBe(
      'Build logs will appear here.'
    )
    expect(wrapper.get('.performance-test__results-section h2').text()).toBe('Results')
    expect(
      wrapper
        .findAll('.performance-test__content > section')
        .map((section) =>
          ['performance-test__results-section', 'performance-test__logs-section'].find((name) =>
            section.classes(name)
          )
        )
    ).toEqual(['performance-test__results-section', 'performance-test__logs-section'])
    expect(wrapper.find('.performance-test__system-section').exists()).toBe(false)
    expect(wrapper.get('.performance-test__results').text()).toContain('No results yet')
    expect(wrapper.get('.performance-test__setup .performance-test__run').exists()).toBe(true)
    expect(wrapper.get('.performance-test__workflow-trigger').text()).toBe(
      'WorkflowChoose a workflow'
    )
    expect(wrapper.find('.performance-test__run').text()).toBe('Run')
    expect(wrapper.get('.performance-test__logs').attributes('style')).toContain('display: none')
    await logsToggle.trigger('click')
    expect(logsToggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.find('.performance-test__logs').text()).toBe('Build logs will appear here.')
    expect(wrapper.get('.performance-test__logs').classes()).toContain('scroll-visible')
    await logsToggle.trigger('click')
    const instanceSelect = wrapper.get('.performance-test__build-trigger')
    expect(instanceSelect.attributes()).toMatchObject({
      'aria-haspopup': 'menu',
      'aria-label': 'Select a build',
      'aria-expanded': 'false'
    })
    expect(instanceSelect.text()).toBe('BuildSelect a build')
    await instanceSelect.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(
      Array.from(document.querySelectorAll('.performance-test__build-option-label')).map(
        (option) => option.textContent
      )
    ).toEqual(['Workspace Install', 'Legacy Install', 'Missing Install'])
    expect(
      Array.from(document.querySelectorAll('.performance-test__build-option-description')).map(
        (option) => option.textContent
      )
    ).toEqual(['Standalone · 0.3.50', 'Standalone', 'Standalone'])
    expect(wrapper.text()).not.toContain('Other Workspace Install')
    expect(wrapper.find('.branded-page-header__description').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(false)
    ;(document.querySelectorAll('.performance-test__build-option')[0] as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    expect(instanceSelect.text()).toBe('BuildWorkspace Install')
    expect(instanceSelect.attributes('aria-label')).toBe('Build: Workspace Install')

    const api = (
      window as unknown as {
        api: {
          openInstancePicker: ReturnType<typeof vi.fn>
          importPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          deletePerformanceTestWorkflow: ReturnType<typeof vi.fn>
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          getPathForFile: ReturnType<typeof vi.fn>
          runAction: ReturnType<typeof vi.fn>
          stopComfyUI: ReturnType<typeof vi.fn>
          cancelOperation: ReturnType<typeof vi.fn>
          onInstanceStarted: ReturnType<typeof vi.fn>
          onInstanceStopped: ReturnType<typeof vi.fn>
          onComfyOutput: ReturnType<typeof vi.fn>
          savePerformanceTestLogs: ReturnType<typeof vi.fn>
        }
      }
    ).api
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    await flushPromises()
    expect(api.importPerformanceTestWorkflow).toHaveBeenCalledWith(undefined)
    expect(wrapper.get('.performance-test__workflow-file').text()).toContain('cat-workflow.json')
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('title')).toBe(
      'C:\\ComfyUI\\performance-tests\\20260907225500\\cat-workflow.json'
    )
    expect(wrapper.get('.performance-test__workflow-trigger').text()).not.toContain(
      'Choose a workflow'
    )

    api.importPerformanceTestWorkflow.mockResolvedValueOnce({
      ok: true,
      filePath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json'
    })
    const droppedFile = new File(['{}'], 'dropped.json', { type: 'application/json' })
    await wrapper.get('.performance-test__drop-zone').trigger('drop', {
      dataTransfer: dataTransferWith(droppedFile)
    })
    await flushPromises()
    expect(api.getPathForFile).toHaveBeenCalledWith(droppedFile)
    expect(api.importPerformanceTestWorkflow).toHaveBeenLastCalledWith('C:\\incoming\\dropped.json')
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('title')).toBe(
      'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json'
    )

    const telemetryEvents = captureTelemetry()
    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    expect(api.runAction).toHaveBeenCalledWith('workspace-install', 'launch', {
      launchModeOverride: 'console',
      autoPortOnConflict: true,
      sessionIdOverride: 'performance-test:workspace-install'
    })
    expect(api.runPerformanceTestWorkflow).toHaveBeenCalledWith(
      'performance-test:workspace-install',
      'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json',
      5,
      3
    )
    expect(wrapper.get('.performance-test__logs').text()).toContain(
      'Submitting 3 warm-up runs and 5 measured runs…'
    )
    expect(wrapper.get('.performance-test__logs').text()).toContain(
      'Finished 5 measured runs (0 failed). Final response saved to '
    )
    expect(wrapper.get('.performance-test__logs').text()).toContain(
      'C:\\ComfyUI\\performance-tests\\20260907225600\\jobs.json'
    )
    expect(api.savePerformanceTestLogs).toHaveBeenCalledWith(
      'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json',
      expect.stringContaining('Submitting 3 warm-up runs and 5 measured runs…')
    )
    expect(api.savePerformanceTestLogs.mock.calls[0]![1]).toContain(
      'Finished 5 measured runs (0 failed). Final response saved to '
    )
    expect(
      telemetryEvents.filter(
        (event) => event.actionName === 'comfy.desktop.performance_test.started'
      )
    ).toEqual([
      {
        actionName: 'comfy.desktop.performance_test.started',
        context: {
          installation_id: 'workspace-install',
          workflow_name: 'custom',
          warmup_runs: 3,
          measured_runs: 5,
          total_runs: 8
        }
      }
    ])
    expect(
      telemetryEvents.filter(
        (event) => event.actionName === 'comfy.desktop.performance_test.completed'
      )
    ).toEqual([
      {
        actionName: 'comfy.desktop.performance_test.completed',
        context: {
          installation_id: 'workspace-install',
          workflow_name: 'custom',
          warmup_runs: 3,
          measured_runs: 5,
          successful_runs: 5,
          failed_runs: 0,
          duration_ms: expect.any(Number),
          fastest_run_duration_ms: 1250,
          average_run_duration_ms: 2000,
          median_run_duration_ms: 1875,
          slowest_run_duration_ms: 2750,
          deviceType: 'cuda',
          deviceIndex: 0,
          deviceName: 'Top-level fallback should not be displayed',
          backend: 'native',
          devicesDeviceType: ['cuda'],
          devicesDeviceIndex: [0],
          devicesDeviceName: ['NVIDIA GeForce RTX 4090'],
          devicesBackend: ['native'],
          vramMb: 24576,
          ramMb: 65461,
          pytorchVersion: '2.10.0+cu130',
          xformersVersion: '0.0.31',
          cudaDeviceSet: 0
        }
      }
    ])
    expect(
      telemetryEvents.some((event) => event.actionName === 'comfy.desktop.performance_test.stopped')
    ).toBe(false)
    const results = wrapper.get('.performance-test__results').text()
    expect(wrapper.get('.performance-test__run-label').text()).toBe(
      'cat-workflow.json on Workspace Install'
    )
    expect(results).toContain('Fastest run')
    expect(results).toContain('1.250 s')
    expect(results).toContain('Slowest run')
    expect(results).toContain('2.750 s')
    expect(wrapper.get('.performance-test__logs-summary').text()).toBe(
      'Finished 5 measured runs (0 failed). Final response saved to C:\\ComfyUI\\performance-tests\\20260907225600\\jobs.json'
    )
    expect(results).not.toContain('prompt-3')
    expect(results).not.toContain('prompt-7')
    expect(results).toContain('Average run')
    expect(results).toContain('2.000 s')
    expect(results).toContain('1.875 s')
    expect(results).toContain('Median run · 5 measured · 0 failed')
    expect(wrapper.get('.performance-test__summary').findAll(':scope > *')).toHaveLength(2)
    const durationChart = wrapper.get('.performance-test__duration-chart')
    expect(durationChart.findAll('dt').map((label) => label.text())).toEqual([
      'Fastest run',
      'Median run',
      'Average run',
      'Slowest run'
    ])
    expect(
      durationChart
        .findAll('.performance-test__duration-row i')
        .map((bar) => Math.round(Number.parseFloat(bar.element.style.width)))
    ).toEqual([45, 68, 73, 100])
    expect(durationChart.attributes('aria-label')).toBe('Run duration')
    const systemSection = wrapper.get('.performance-test__system-section')
    expect(systemSection.get('h2').text()).toBe('System information')
    expect(systemSection.get('.performance-test__system').isVisible()).toBe(true)
    const system = systemSection.get('.performance-test__system').text()
    expect(system).toContain('NVIDIA GeForce RTX 4090')
    expect(system).not.toContain('Top-level fallback should not be displayed')
    expect(system).toContain('VRAM24.0 GB')
    expect(system).toContain('RAM63.9 GB')
    expect(system).toContain('PyTorch version2.10.0+cu130')
    expect(system).toContain('xFormers version0.0.31')
    expect(system).toContain('CPUAMD Ryzen 9 7950X')
    expect(system).toContain('CPU cores32')
    expect(system).toContain('Architecturex64')
    expect(system).toContain('Operating systemMicrosoft Windows 11 Pro 10.0.26200')
    for (const hidden of ['GPU driver', 'Device index', 'Backend', '24576 MB', '65461 MB']) {
      expect(results).not.toContain(hidden)
      expect(system).not.toContain(hidden)
    }
    expect(
      wrapper
        .get(
          '.performance-test__results-section .performance-test__card-head .performance-test__results-actions'
        )
        .exists()
    ).toBe(true)
    const openResultsFolder = wrapper.get('.performance-test__open-results')
    expect(openResultsFolder.text()).toBe('Show in folder')
    await openResultsFolder.trigger('click')
    expect(api.openPath).toHaveBeenCalledWith('C:\\ComfyUI\\performance-tests\\20260907225600')
    const exportResultsImage = wrapper.get('.performance-test__export-results')
    expect(exportResultsImage.text()).toBe('Export results')
    await exportResultsImage.trigger('click')
    await flushPromises()
    expect(api.readPerformanceTestResultsSummary).toHaveBeenCalledWith(
      'C:\\ComfyUI\\performance-tests\\20260907225600\\results.json'
    )
    expect(api.exportResultsImage).toHaveBeenCalledTimes(1)
    const [png, imageType, defaultPath] = api.exportResultsImage.mock.calls[0]!
    expect(imageType).toBe('performance-test')
    expect(defaultPath).toBe('C:\\ComfyUI\\performance-tests\\20260907225600')
    expect(png).toBeInstanceOf(ArrayBuffer)
    expect(createResultsPngMock).toHaveBeenCalledTimes(1)
    const svg = createResultsPngMock.mock.calls[0]![0]
    expect(svg).toContain('<svg')
    expect(svg).toContain('Performance test: results-json-workflow.json')
    expect(svg).not.toContain('Performance test: cat-workflow.json')
    expect(svg).toContain('role="img" aria-label="Comfy"')
    expect(svg).toContain('Median run · 7 measured · 2 failed')
    expect(svg).toContain('9.100 s')
    expect(svg).toContain('Results JSON GPU')
    expect(svg).toContain('Results JSON CPU')
    expect(svg).toContain('Results JSON OS 1.0')
    expect(svg).toContain('2001')
    expect(svg).not.toContain('NVIDIA GeForce RTX 4090')
    expect(svg).not.toContain('AMD Ryzen 9 7950X')
    expect(svg).not.toContain('Microsoft Windows 11 Pro 10.0.26200')

    mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel: 'chooser' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="performance-test"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)

    mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel: 'performance-test' }))
    await flushPromises()
    expect(wrapper.get('.performance-test__results').text()).toContain('1.250 s')
    expect(wrapper.get('.performance-test__workflow-file').text()).toContain('cat-workflow.json')

    const outputCallback = api.onComfyOutput.mock.calls[0]![0] as (data: {
      installationId: string
      text: string
    }) => void
    outputCallback({
      installationId: 'performance-test:workspace-install',
      text: 'ComfyUI is ready\n'
    })
    await flushPromises()
    expect(wrapper.get('.performance-test__logs').text()).toContain('ComfyUI is ready')
    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(api.stopComfyUI).toHaveBeenCalledWith('performance-test:workspace-install')
    expect(api.cancelOperation).toHaveBeenCalledWith('performance-test:workspace-install')

    let resolveDelete!: (result: { ok: true; status: 'preserved'; message: string }) => void
    api.deletePerformanceTestWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveDelete = resolve
        })
    )
    const runActionCalls = api.runAction.mock.calls.length
    await openWorkflowMenu(wrapper)
    workflowMenuItem('.performance-test__delete-workflow')!.click()
    await flushPromises()
    const confirmDelete = await vi.waitFor(() => {
      const action = document.querySelector<HTMLElement>(
        '[role="alertdialog"] [data-testid="base-alert-action"]'
      )
      if (!action) throw new Error('Delete workflow confirm is not open yet')
      return action
    })
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalled()
    expect(confirmDelete.textContent?.trim()).toBe('Delete workflow')
    confirmDelete.click()
    await flushPromises()
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBe('')
    await wrapper.get('.performance-test__run').trigger('click')
    expect(api.runAction).toHaveBeenCalledTimes(runActionCalls)
    resolveDelete({
      ok: true,
      status: 'preserved',
      message: 'This workflow belongs to a completed test and was kept with its results.'
    })
    await flushPromises()
    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(
      'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json'
    )
    expect(wrapper.find('.performance-test__workflow-file').exists()).toBe(false)
    expect(wrapper.get('.performance-test__workflow-trigger').text()).toContain('Choose a workflow')
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
      'This workflow belongs to a completed test and was kept with its results.'
    )

    useDashboardScopeStore().selectWorkspace(PERSONAL_WORKSPACE_ID)
    await flushPromises()

    expect(instanceSelect.text()).toBe('BuildSelect a build')
    await instanceSelect.trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(
      Array.from(document.querySelectorAll('.performance-test__build-option-label')).map(
        (option) => option.textContent
      )
    ).toEqual(['Unmanaged Install'])
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
  })

  it.each([
    ['chooser', 'chooser'],
    ['assets', 'assets'],
    ['benchmarks', 'home'],
    ['', 'home']
  ] as const)('opens a new window asked for %s on the %s page', async (requested, shown) => {
    window.history.replaceState(
      {},
      '',
      `/?panel=chooser&firstUseCompleted=true&dashboardPage=${requested}`
    )
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get(`[data-testid="app-sidebar-${shown}"]`).attributes('aria-current')).toBe(
      'page'
    )
  })

  it('opens a new window asked for Workflows on Home while catalog workflows are turned off', async () => {
    catalogWorkflows.enabled = false
    window.history.replaceState(
      {},
      '',
      '/?panel=chooser&firstUseCompleted=true&dashboardPage=workflows'
    )
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar-home"]').attributes('aria-current')).toBe('page')
    expect(wrapper.find('[data-testid="app-sidebar-workflows"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="workflows-view"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="home-workflows"]').exists()).toBe(false)
    expect(window.api.listHomeWorkflows).not.toHaveBeenCalled()
  })

  it.each([
    [true, 'chooser'],
    [false, 'home']
  ] as const)(
    'with managed builds %s, a build started from New build on Builds lands on %s',
    async (managedBuildsEnabled, landing) => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      const wrapper = mountPanel()
      await flushPromises()
      useManagedBuildsStore(wrapper.vm.$pinia).enabled = managedBuildsEnabled
      vi.spyOn(useProgressStore(wrapper.vm.$pinia), 'startOperation').mockImplementation(() => {})
      await showBuilds(wrapper)
      await wrapper.get('[data-testid="chooser-new-install"]').trigger('click')
      await flushPromises()

      await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('show-progress', {
        installationId: 'new-build',
        title: 'Install',
        opKind: 'install',
        apiCall: () => Promise.resolve()
      })
      await flushPromises()

      expect(wrapper.get(`[data-testid="app-sidebar-${landing}"]`).attributes('aria-current')).toBe(
        'page'
      )
    }
  )

  it('opens the new-install takeover above the chooser body when show-new-install fires', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
    await wrapper.find('[data-testid="chooser-new-install"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(true)
    expect(installWizardOpen).toHaveBeenCalledWith({
      entrypoint: 'chooser',
      workspaceId: 'personal'
    })
    expect(mockState.getSetting).toHaveBeenCalledWith('dashboardWorkspaceId')
  })

  it.each([
    ['track', 'track-modal'],
    ['load-snapshot', 'load-snapshot-modal']
  ] as const)('opens the %s takeover from the Builds page', async (flow, testId) => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)

    wrapper.getComponent({ name: 'ChooserView' }).vm.$emit('show-build-import', flow)
    await flushPromises()

    expect(wrapper.find(`[data-testid="${testId}"]`).exists()).toBe(true)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
  })

  it('opens menu-driven New Instance in the persisted dashboard workspace', async () => {
    mockState.settings.dashboardWorkspaceId = 'workspace-saved'
    mockState.comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'workspace-saved',
      workspaceType: 'team'
    })
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-saved', name: 'Saved', type: 'team', role: 'owner' }
    ])
    mountPanel()
    await flushPromises()
    installWizardOpen.mockClear()

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'new-install' }))
    await flushPromises()

    expect(installWizardOpen).toHaveBeenCalledWith({
      entrypoint: 'titlebar',
      workspaceId: 'workspace-saved'
    })
  })

  it("opens a build's details over the dashboard and returns from the sidebar", async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    const chooser = wrapper.findComponent({ name: 'ChooserView' })

    chooser.vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()

    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('false')

    await wrapper.get('[data-testid="app-sidebar-chooser"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('true')
  })

  it('starts a picked build that this window has not loaded yet, such as a copy made a moment ago', async () => {
    mockState.installations = []
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    mountPanel()
    await flushPromises()

    mockState.installations = [SAMPLE_INSTALL]
    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'picker-pick-install', installationId: 'test-id' })
    )
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
  })

  it('Start on a Home build card starts it there and leaves this window on Home', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    let finishLaunch: (result: { ok: boolean; message?: string }) => void = () => {}
    api.runAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLaunch = resolve
      })
    )
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="home-build"][data-build-id="test-id"]').trigger('click')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.claimAttachHost).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="progress-modal"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="home-build-starting"]').text()).toContain('Starting…')

    finishLaunch({ ok: false, message: 'ComfyUI exited with code 1' })
    await flushPromises()
    const card = wrapper.get('[data-testid="home-build"][data-build-id="test-id"]')
    expect(card.text()).toContain("Didn't start")

    await card.trigger('click')
    await flushPromises()
    const dialog = document.body.querySelector('[data-testid="build-progress-dialog"]')
    expect(dialog?.textContent).toContain("ComfyUI didn't start")
    expect(dialog?.textContent).toContain('ComfyUI exited with code 1')
    document.body.querySelector<HTMLButtonElement>('[data-testid="build-progress-close"]')!.click()
    await flushPromises()
  })

  it('with Open ComfyUI in a new window off, Start on a Home build card hands this window to the build', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    mockState.settings.openComfyInNewWindow = false
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="home-build"][data-build-id="test-id"]').trigger('click')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.claimAttachHost).toHaveBeenCalledWith('test-id')
  })

  it('with Open ComfyUI in a new window off, Start opens a new window while another build is still updating here', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    mockState.settings.openComfyInNewWindow = false
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    useProgressStore(wrapper.vm.$pinia).startOperation({
      installationId: 'updating-build',
      title: 'Updating',
      apiCall: () => new Promise(() => {})
    })

    await wrapper.get('[data-testid="home-build"][data-build-id="test-id"]').trigger('click')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.claimAttachHost).not.toHaveBeenCalled()
  })

  it('with Open ComfyUI in a new window off, Start keeps this window when another build starts working before the handoff', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    mockState.settings.openComfyInNewWindow = false
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    api.getListActions.mockImplementation(async () => {
      useProgressStore(wrapper.vm.$pinia).startOperation({
        installationId: 'updating-build',
        title: 'Updating',
        apiCall: () => new Promise(() => {})
      })
      return [{ id: 'launch', label: 'Start', style: 'primary', showProgress: true }]
    })

    await wrapper.get('[data-testid="home-build"][data-build-id="test-id"]').trigger('click')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.claimAttachHost).not.toHaveBeenCalled()
  })

  it('with Open ComfyUI in a new window off, Start opens a new window while another build is restarting here', async () => {
    const RESTARTING = { ...SAMPLE_INSTALL, id: 'restarting-id', name: 'Restarting Install' }
    mockState.installations = [SAMPLE_INSTALL, RESTARTING]
    mockState.settings.openComfyInNewWindow = false
    mockState.settings.warnBeforeRunningMultipleInstances = false
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    api.getRunningInstances.mockResolvedValueOnce([
      { installationId: 'restarting-id', installationName: 'Restarting Install', mode: 'window' }
    ])
    let failStop!: (err: Error) => void
    api.stopComfyUI.mockReturnValueOnce(
      new Promise((_resolve, reject) => {
        failStop = reject
      })
    )
    mockModal.confirm.mockResolvedValueOnce(true)
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper
      .get(
        '[data-testid="home-build"][data-build-id="restarting-id"] [data-testid="home-build-more"]'
      )
      .trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="build-menu-restart"]')).not.toBeNull()
    )
    document.querySelector<HTMLElement>('[data-testid="build-menu-restart"]')!.click()
    await flushPromises()
    expect(api.stopComfyUI).toHaveBeenCalledWith('restarting-id')

    await wrapper.get('[data-testid="home-build"][data-build-id="test-id"]').trigger('click')
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.claimAttachHost).not.toHaveBeenCalled()
    failStop(new Error('stop failed'))
    await flushPromises()
  })

  it('opens ComfyUI from Create in the sidebar from any page, once its build is ready', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const launching = { installationId: 'test-id', installationName: 'Test Install' }
    api.onInstanceLaunching.mock.calls.forEach(([listener]) => listener(launching))
    await flushPromises()
    expect(wrapper.get('[data-testid="sidebar-create"]').attributes('aria-description')).toBe(
      "Starting… opens when it's ready"
    )
    expect(wrapper.get('[data-testid="sidebar-create"]').attributes('data-build-id')).toBe(
      'test-id'
    )
    await wrapper.get('[data-testid="app-sidebar-assets"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="sidebar-create"]').trigger('click')
    await flushPromises()
    expect(api.focusComfyWindow).not.toHaveBeenCalled()
    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...launching, mode: 'console' })
    )
    await flushPromises()

    expect(api.focusComfyWindow).toHaveBeenCalledTimes(1)
    expect(api.focusComfyWindow).toHaveBeenCalledWith('test-id')
    expect(wrapper.get('[data-testid="app-sidebar-assets"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(wrapper.get('[data-testid="sidebar-create"]').attributes('aria-current')).toBeUndefined()
  })

  it('opens a build pressed on its build page while it starts once it is ready, without a second start', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()
    const launching = { installationId: 'test-id', installationName: 'Test Install' }
    api.onInstanceLaunching.mock.calls.forEach(([listener]) => listener(launching))
    await flushPromises()

    wrapper.findComponent({ name: 'BuildDetailsView' }).vm.$emit('launch', SAMPLE_INSTALL)
    await flushPromises()
    expect(api.runAction).not.toHaveBeenCalled()
    expect(api.focusComfyWindow).not.toHaveBeenCalled()

    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...launching, mode: 'console' })
    )
    await flushPromises()

    expect(api.focusComfyWindow).toHaveBeenCalledTimes(1)
    expect(api.focusComfyWindow).toHaveBeenCalledWith('test-id')
    expect(api.runAction).not.toHaveBeenCalled()
  })

  it('drops a build waiting to start once another build is opened from its build page', async () => {
    const other = { ...SAMPLE_INSTALL, id: 'other-id', name: 'Image Lab' }
    mockState.installations = [SAMPLE_INSTALL, other]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    const otherRunning = { installationId: 'other-id', installationName: 'Image Lab' }
    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...otherRunning, mode: 'console' })
    )
    const launching = { installationId: 'test-id', installationName: 'Test Install' }
    api.onInstanceLaunching.mock.calls.forEach(([listener]) => listener(launching))
    await flushPromises()

    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()
    wrapper.findComponent({ name: 'BuildDetailsView' }).vm.$emit('launch', SAMPLE_INSTALL)
    await flushPromises()
    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', other)
    await flushPromises()
    wrapper.findComponent({ name: 'BuildDetailsView' }).vm.$emit('launch', other)
    await flushPromises()
    api.focusComfyWindow.mockClear()

    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...launching, mode: 'console' })
    )
    await flushPromises()

    expect(api.focusComfyWindow, 'the first build no longer takes focus').not.toHaveBeenCalled()
  })

  it('drops a build waiting to start once another build is opened from its menu', async () => {
    const cloud = {
      ...SAMPLE_INSTALL,
      id: 'cloud-id',
      name: 'Comfy Cloud',
      sourceId: 'cloud',
      sourceCategory: 'cloud'
    }
    mockState.installations = [SAMPLE_INSTALL, cloud]
    const api = vi.mocked(window.api)
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ installationId: 'cloud-id', installationName: 'Comfy Cloud', mode: 'window' })
    )
    const launching = { installationId: 'test-id', installationName: 'Test Install' }
    api.onInstanceLaunching.mock.calls.forEach(([listener]) => listener(launching))
    await flushPromises()

    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()
    wrapper.findComponent({ name: 'BuildDetailsView' }).vm.$emit('launch', SAMPLE_INSTALL)
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()
    await wrapper
      .get('[data-testid="home-build"][data-build-id="cloud-id"] [data-testid="home-build-more"]')
      .trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="build-menu-launch"]')).not.toBeNull()
    )
    document.querySelector<HTMLElement>('[data-testid="build-menu-launch"]')!.click()
    await flushPromises()
    expect(api.focusComfyWindow).toHaveBeenCalledWith('cloud-id')
    api.focusComfyWindow.mockClear()

    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...launching, mode: 'console' })
    )
    await flushPromises()

    expect(api.focusComfyWindow, 'the first build no longer takes focus').not.toHaveBeenCalled()
  })

  it('opens a build pressed on Home while it starts once it is ready, after the person moved on to Apps and Assets', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const launching = { installationId: 'test-id', installationName: 'Test Install' }
    api.onInstanceLaunching.mock.calls.forEach(([listener]) => listener(launching))
    await flushPromises()

    await wrapper.get('[data-testid="home-build"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-assets"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(api.focusComfyWindow).not.toHaveBeenCalled()

    api.onInstanceStarted.mock.calls.forEach(([listener]) =>
      listener({ ...launching, mode: 'console' })
    )
    await flushPromises()

    expect(api.focusComfyWindow).toHaveBeenCalledTimes(1)
    expect(api.focusComfyWindow).toHaveBeenCalledWith('test-id')
    expect(api.runAction).not.toHaveBeenCalled()
  })

  it('Launch in the build menu starts a build that crashed with its window still open', async () => {
    mockState.installations = [SAMPLE_INSTALL]
    const api = (window as unknown as { api: Record<string, ReturnType<typeof vi.fn>> }).api
    api.getListActions.mockResolvedValue([
      { id: 'launch', label: 'Start', style: 'primary', showProgress: true }
    ])
    api.runAction.mockReturnValueOnce(new Promise(() => {}))
    api.focusComfyWindow.mockResolvedValue(true)
    Object.assign(api, { onInstallProgress: vi.fn(() => () => {}) })
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const crashed = api.onInstanceCrashed.mock.calls[0]![0] as (data: {
      installationId: string
      installationName: string
      crashed: boolean
      exitCode: number
    }) => void
    crashed({ installationId: 'test-id', installationName: 'Test', crashed: true, exitCode: 1 })
    await flushPromises()

    await wrapper.get('[data-testid="home-build-more"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[data-testid="build-menu-launch"]')).not.toBeNull()
    )
    document.querySelector<HTMLElement>('[data-testid="build-menu-launch"]')!.click()
    await flushPromises()

    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.focusComfyWindow).not.toHaveBeenCalled()
  })

  it('opens on Home, with the list of builds hidden until Builds is picked', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar-home"]').attributes('aria-current')).toBe('page')
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('false')
  })

  it('opens Apps from the sidebar in place of Home, and leaves it again', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('false')
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')
    expect(window.api.navigatePanel).toHaveBeenCalledWith('apps')

    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
  })

  it('answers a draft app question with the token it came with, once the person says Open', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const mountedPanel = mountPanel()
    await flushPromises()
    const ask = vi.mocked(window.api.onOpenDraftApp).mock.calls[0]?.[0]
    expect(ask).toBeDefined()

    ask!({
      kind: 'ask',
      appId: 'draft-pr683-depth-swap-0a1b2c3d',
      token: 'question-1',
      title: 'Open a draft app from pr-683.drafts.comfy.org?',
      message: '"Depth Swap". It is not published, and it runs with your Comfy Cloud account.'
    })
    const open = await vi.waitFor(() => {
      const action = document.querySelector<HTMLElement>(
        '[role="alertdialog"] [data-testid="base-alert-action"]'
      )
      if (!action) throw new Error('The draft app question is not open yet')
      return action
    })
    expect(window.api.acceptDraftApp).not.toHaveBeenCalled()
    open.click()
    await flushPromises()

    expect(window.api.acceptDraftApp).toHaveBeenCalledExactlyOnceWith('question-1')
    mountedPanel.unmount()
  })

  it('opens Workflows and Apps from their own sidebar entries, marking the one shown', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    const current = () =>
      wrapper
        .findAll('[data-testid="app-sidebar"] nav [aria-current="page"]')
        .map((row) => row.attributes('data-testid'))

    await wrapper.get('[data-testid="app-sidebar-workflows"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="workflows-view"]').isVisible()).toBe(true)
    expect(wrapper.get('h1').text()).toBe('Templates')
    expect(current()).toEqual(['app-sidebar-workflows'])
    expect(window.api.navigatePanel).toHaveBeenLastCalledWith('workflows')

    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
    expect(current()).toEqual(['app-sidebar-apps'])
    expect(window.api.navigatePanel).toHaveBeenLastCalledWith('apps')
  })

  it('opens Apps from See all apps on Home', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="home-see-all-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')
  })

  it("goes back to all apps from the app page's All apps link, with the sidebar open again", async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('gives the sidebar its width back when the person leaves Apps with an app open', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')

    await viewAnOutputInAssets(wrapper)

    expect(wrapper.get('[data-testid="assets-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('keeps the Desktop menu on the folded sidebar while an app is open', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')
    expect(wrapper.find('[data-testid="app-sidebar-home"]').exists()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')
    expect(wrapper.find('[data-testid="app-sidebar-settings"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="app-sidebar-app-cutout"]').exists()).toBe(false)
  })

  it('goes back to the Apps list with the sidebar open when Apps is picked on the folded rail', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')

    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('asks before a switch from the title bar that would stop a run, and stays on Stay', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    vi.mocked(window.api.appSwitchStopsRun).mockResolvedValue({
      appTitle: 'Upscale 4x',
      otherRuns: 3
    })
    const dialogButton = (testId: string) =>
      document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await vi.waitFor(() => expect(dialogButton('base-alert-action')).not.toBeNull())

    expect(document.body.textContent).toContain('Switch to Remove Background?')
    expect(document.body.textContent).toContain(
      'Upscale 4x is still making something. 3 other apps are already running, so switching stops it.'
    )
    expect(dialogButton('base-alert-action')!.textContent?.trim()).toBe('Switch')
    expect(dialogButton('base-alert-cancel')).toBeNull()
    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Upscale 4x')

    dialogButton('base-alert-close-icon')!.click()
    await vi.waitFor(() => expect(dialogButton('base-alert-action')).toBeNull())
    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Upscale 4x')

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await vi.waitFor(() => expect(dialogButton('base-alert-action')).not.toBeNull())
    dialogButton('base-alert-action')!.click()
    await flushPromises()

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe(
        'Remove Background'
      )
    )
  })

  it('asks before opening an app from the Apps list or Home when that would stop a run', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    vi.mocked(window.api.appSwitchStopsRun).mockResolvedValue({
      appTitle: 'Upscale 4x',
      otherRuns: 3
    })
    const dialogButton = (testId: string) =>
      document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-cutout"]').trigger('click')
    await vi.waitFor(() => expect(dialogButton('base-alert-close-icon')).not.toBeNull())
    expect(window.api.appSwitchStopsRun).toHaveBeenLastCalledWith('cutout')
    dialogButton('base-alert-close-icon')!.click()
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)

    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await vi.waitFor(() => expect(dialogButton('base-alert-close-icon')).not.toBeNull())
    dialogButton('base-alert-close-icon')!.click()
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
  })

  it('switches away from a running app from the title bar at once, since it keeps running in the background', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    reportRuns(['upscale'])
    await flushPromises()

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await flushPromises()

    expect(document.querySelector('[data-testid="base-alert-action"]')).toBeNull()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe(
        'Remove Background'
      )
    )
  })

  it('asks before leaving a build view for a running app, and stays on the build view on Stay', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()
    vi.mocked(window.api.appSwitchStopsRun).mockResolvedValue({
      appTitle: 'Upscale 4x',
      otherRuns: 3
    })
    const dialogButton = (testId: string) =>
      document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await vi.waitFor(() => expect(dialogButton('base-alert-close-icon')).not.toBeNull())
    expect(wrapper.find('.panel-comfy-lifecycle').exists()).toBe(true)
    dialogButton('base-alert-close-icon')!.click()
    await flushPromises()

    expect(wrapper.find('.panel-comfy-lifecycle').exists()).toBe(true)
    expect(window.api.navigatePanel).not.toHaveBeenCalledWith('apps')
  })

  it('opens the app already open from the title bar without asking, even when Desktop cannot tell', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-cutout"]').trigger('click')
    await flushPromises()
    vi.mocked(window.api.appSwitchStopsRun).mockRejectedValue(new Error('no answer'))

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await flushPromises()

    expect(document.querySelector('[data-testid="base-alert-action"]')).toBeNull()
    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe(
      'Remove Background'
    )
  })

  it('opens a running app picked from the title bar while a build view shows', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()
    expect(wrapper.find('.panel-comfy-lifecycle').exists()).toBe(true)

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe(
        'Remove Background'
      )
    )
  })

  const NO_STAFF_APP_TAGS = { makes: [], industries: [], runsOn: [], paid: false }

  const RELIGHT_STAFF_APP = {
    id: 'relight',
    title: 'Relight',
    description: 'Change the light in a photo.',
    covers: [],
    reasons: ['off' as const],
    page: 'live' as const,
    stage: 'staging' as const,
    tags: NO_STAFF_APP_TAGS
  }

  function tellPanelTheAppsListChanged(): void {
    for (const [listener] of vi.mocked(window.api.onAppsListChanged).mock.calls as unknown as [
      () => void
    ][]) {
      listener()
    }
  }

  it('shows no Development entry to someone who is not staff', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    expect(window.api.listHiddenApps).toHaveBeenCalled()
    expect(wrapper.find('[data-testid="app-sidebar-staff-apps"]').exists()).toBe(false)
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(false)
  })

  it('shows staff a Development entry that opens a page of the staff apps, apart from Apps', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    const page = wrapper.get('[data-testid="staff-apps-view"]')
    expect(page.get('h1').text()).toBe('Development')
    expect(page.find('[data-testid="staff-app-card-relight"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(window.api.navigatePanel).toHaveBeenCalledWith('staff-apps')
  })

  it('opens a staff app from Development on the app page', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
  })

  it('asks before opening the draft page of a staff app with no page on comfy.org, then opens it', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }]
    })
    vi.mocked(window.api.openHiddenAppDraft).mockResolvedValue({
      kind: 'ask',
      appId: 'draft-pr445-relight-0a1b2c3d',
      token: 'question-7',
      title: 'Open a draft app from comfy-website-preview-pr-445.vercel.app?',
      message: '"Relight". It is not published, and it runs with your Comfy Cloud account.'
    })
    vi.mocked(window.api.acceptDraftApp).mockResolvedValue({
      kind: 'open',
      card: { id: 'draft-pr445-relight-0a1b2c3d', title: 'Relight', description: '', covers: [] }
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    const open = await vi.waitFor(() => {
      const action = document.querySelector<HTMLElement>(
        '[role="alertdialog"] [data-testid="base-alert-action"]'
      )
      if (!action) throw new Error('The draft app question is not open yet')
      return action
    })

    expect(window.api.openHiddenAppDraft).toHaveBeenCalledExactlyOnceWith('relight')
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'Open a draft app from comfy-website-preview-pr-445.vercel.app?'
    )
    expect(window.api.acceptDraftApp).not.toHaveBeenCalled()
    expect(window.api.showAppPage).not.toHaveBeenCalled()
    open.click()
    await flushPromises()

    expect(window.api.acceptDraftApp).toHaveBeenCalledExactlyOnceWith('question-7')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    wrapper.unmount()
  })

  it('keeps Development selected while a draft opened from it is open, and goes back to Development', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }]
    })
    vi.mocked(window.api.openHiddenAppDraft).mockResolvedValue({
      kind: 'ask',
      appId: 'draft-pr445-relight-0a1b2c3d',
      token: 'question-7',
      title: 'Open a draft app from comfy-website-preview-pr-445.vercel.app?',
      message: '"Relight". It is not published, and it runs with your Comfy Cloud account.'
    })
    vi.mocked(window.api.acceptDraftApp).mockResolvedValue({
      kind: 'open',
      card: { id: 'draft-pr445-relight-0a1b2c3d', title: 'Relight', description: '', covers: [] }
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    const open = await vi.waitFor(() => {
      const action = document.querySelector<HTMLElement>(
        '[role="alertdialog"] [data-testid="base-alert-action"]'
      )
      if (!action) throw new Error('The draft app question is not open yet')
      return action
    })
    open.click()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(
      wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')
    ).toBeUndefined()

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
    wrapper.unmount()
  })

  const RELIGHT_DRAFT_CARD = {
    id: 'draft-pr445-relight-0a1b2c3d',
    title: 'Relight',
    description: '',
    covers: []
  }

  async function openTheRelightDraftFromDevelopment({ catalogDown = false } = {}): Promise<
    ReturnType<typeof mountPanel>
  > {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    if (catalogDown) vi.mocked(window.api.listApps).mockRejectedValue(new Error('no catalog'))
    else vi.mocked(window.api.listApps).mockResolvedValue([RELIGHT_DRAFT_CARD])
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }]
    })
    vi.mocked(window.api.openHiddenAppDraft).mockResolvedValue({
      kind: 'ask',
      appId: RELIGHT_DRAFT_CARD.id,
      token: 'question-7',
      title: 'Open a draft app from comfy-website-preview-pr-445.vercel.app?',
      message: '"Relight". It is not published, and it runs with your Comfy Cloud account.'
    })
    vi.mocked(window.api.acceptDraftApp).mockResolvedValue({
      kind: 'open',
      card: { ...RELIGHT_DRAFT_CARD }
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    const open = await vi.waitFor(() => {
      const action = document.querySelector<HTMLElement>(
        '[role="alertdialog"] [data-testid="base-alert-action"]'
      )
      if (!action) throw new Error('The draft app question is not open yet')
      return action
    })
    open.click()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    await flushPromises()
    return wrapper
  }

  function expectAppsSelected(wrapper: ReturnType<typeof mountPanel>): void {
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')
    expect(
      wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')
    ).toBeUndefined()
  }

  async function expectBackGoesToApps(wrapper: ReturnType<typeof mountPanel>): Promise<void> {
    await goBackToAllAppsFromThePage()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(false)
    expectAppsSelected(wrapper)
  }

  it('goes back to Apps when a draft opened from Development is opened again from Home', async () => {
    const wrapper = await openTheRelightDraftFromDevelopment()
    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    await flushPromises()

    expectAppsSelected(wrapper)
    await expectBackGoesToApps(wrapper)
    wrapper.unmount()
  })

  it('goes back to Apps when a draft opened from Development is opened again from Apps', async () => {
    const wrapper = await openTheRelightDraftFromDevelopment()
    await goBackToAllAppsFromThePage()
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get(`[data-testid="app-card-${RELIGHT_DRAFT_CARD.id}"]`).trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    await flushPromises()

    expectAppsSelected(wrapper)
    await expectBackGoesToApps(wrapper)
    wrapper.unmount()
  })

  it('keeps Development when the person returns to a draft opened from it from the run list', async () => {
    const wrapper = await openTheRelightDraftFromDevelopment()
    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    mockState.openRunningAppCallbacks.forEach((cb) => cb(RELIGHT_DRAFT_CARD.id))
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
    await goBackToAllAppsFromThePage()
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('returns to a draft opened from Development from the run list while the app catalog is down', async () => {
    const wrapper = await openTheRelightDraftFromDevelopment({ catalogDown: true })
    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)

    mockState.openRunningAppCallbacks.forEach((cb) => cb(RELIGHT_DRAFT_CARD.id))

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
    wrapper.unmount()
  })

  it('shows why when Desktop refuses to open the draft, and opens nothing', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }]
    })
    vi.mocked(window.api.openHiddenAppDraft).mockResolvedValue({
      kind: 'refused',
      title: 'Draft apps are for Comfy staff',
      message: 'Sign in to Comfy Desktop with your @comfy.org account.'
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'Draft apps are for Comfy staff'
      )
    )

    expect(window.api.acceptDraftApp).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await flushPromises()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    wrapper.unmount()
  })

  it('opens the Hub page of a Hub-only staff app in the browser, and stays on Development', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, reasons: ['hub_only'], page: 'missing', opens: 'hub' }]
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await flushPromises()

    expect(window.api.openHiddenAppHubPage).toHaveBeenCalledExactlyOnceWith('relight')
    expect(window.api.openHiddenAppDraft).not.toHaveBeenCalled()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    wrapper.unmount()
  })

  it('says the Hub page could not open when Desktop could not open it', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, reasons: ['hub_only'], page: 'missing', opens: 'hub' }]
    })
    vi.mocked(window.api.openHiddenAppHubPage).mockResolvedValue(false)
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        "Couldn't open this Hub page"
      )
    )

    expect(window.api.openHiddenAppHubPage).toHaveBeenCalledExactlyOnceWith('relight')
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await flushPromises()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    wrapper.unmount()
  })

  it('says the Hub page could not open when asking Desktop to open it fails', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, reasons: ['hub_only'], page: 'missing', opens: 'hub' }]
    })
    vi.mocked(window.api.openHiddenAppHubPage).mockRejectedValue(new Error('IPC failed'))
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        "Couldn't open this Hub page"
      )
    )

    expect(window.api.openHiddenAppHubPage).toHaveBeenCalledExactlyOnceWith('relight')
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await flushPromises()
    expect(document.querySelector('[role="alertdialog"]')).toBeNull()
    wrapper.unmount()
  })

  it('leaves a newer draft question open when the Hub page fails to open late', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [
        { ...RELIGHT_STAFF_APP, reasons: ['hub_only'], page: 'missing', opens: 'hub' },
        {
          id: 'sketch',
          title: 'Sketch',
          description: 'Turn a photo into a drawing.',
          covers: [],
          reasons: ['off' as const],
          page: 'missing' as const,
          stage: 'test' as const,
          tags: NO_STAFF_APP_TAGS,
          opens: 'draft' as const
        }
      ]
    })
    let finishOpeningHubPage!: (opened: boolean) => void
    vi.mocked(window.api.openHiddenAppHubPage).mockReturnValue(
      new Promise<boolean>((resolve) => {
        finishOpeningHubPage = resolve
      })
    )
    vi.mocked(window.api.openHiddenAppDraft).mockResolvedValue({
      kind: 'ask',
      appId: 'draft-pr450-sketch-4e5f6a7b',
      token: 'question-8',
      title: 'Open a draft app from comfy-website-preview-pr-450.vercel.app?',
      message: '"Sketch". It is not published, and it runs with your Comfy Cloud account.'
    })
    vi.mocked(window.api.acceptDraftApp).mockResolvedValue({
      kind: 'open',
      card: { id: 'draft-pr450-sketch-4e5f6a7b', title: 'Sketch', description: '', covers: [] }
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await wrapper.get('[data-testid="staff-app-card-sketch"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'comfy-website-preview-pr-450.vercel.app'
      )
    )
    finishOpeningHubPage(false)
    await flushPromises()

    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'comfy-website-preview-pr-450.vercel.app'
    )
    expect(document.querySelector('[role="alertdialog"]')?.textContent).not.toContain(
      "Couldn't open this Hub page"
    )
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Sketch')
    )
    expect(window.api.acceptDraftApp).toHaveBeenCalledExactlyOnceWith('question-8')
    wrapper.unmount()
  })

  const SKETCH_STAFF_APP = {
    id: 'sketch',
    title: 'Sketch',
    description: 'Turn a photo into a drawing.',
    covers: [],
    reasons: ['off' as const],
    page: 'missing' as const,
    stage: 'test' as const,
    tags: NO_STAFF_APP_TAGS,
    opens: 'draft' as const
  }

  const RELIGHT_DRAFT_QUESTION = {
    kind: 'ask' as const,
    appId: 'draft-pr445-relight-0a1b2c3d',
    token: 'question-7',
    title: 'Open a draft app from comfy-website-preview-pr-445.vercel.app?',
    message: '"Relight". It is not published, and it runs with your Comfy Cloud account.'
  }

  function holdTheRelightDraftLookup(): (request: typeof RELIGHT_DRAFT_QUESTION) => void {
    let finishRelightLookup!: (request: typeof RELIGHT_DRAFT_QUESTION) => void
    const relightLookup = new Promise<typeof RELIGHT_DRAFT_QUESTION>((resolve) => {
      finishRelightLookup = resolve
    })
    vi.mocked(window.api.openHiddenAppDraft).mockImplementation(async (id: string) => {
      if (id === 'relight') return relightLookup
      return {
        kind: 'ask',
        appId: 'draft-pr450-sketch-4e5f6a7b',
        token: 'question-8',
        title: 'Open a draft app from comfy-website-preview-pr-450.vercel.app?',
        message: '"Sketch". It is not published, and it runs with your Comfy Cloud account.'
      }
    })
    return finishRelightLookup
  }

  it('keeps the newer draft question when an older draft lookup finishes late', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }, SKETCH_STAFF_APP]
    })
    const finishRelightLookup = holdTheRelightDraftLookup()
    vi.mocked(window.api.acceptDraftApp).mockResolvedValue({
      kind: 'open',
      card: { id: 'draft-pr450-sketch-4e5f6a7b', title: 'Sketch', description: '', covers: [] }
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await wrapper.get('[data-testid="staff-app-card-sketch"]').trigger('click')
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'comfy-website-preview-pr-450.vercel.app'
      )
    )
    finishRelightLookup(RELIGHT_DRAFT_QUESTION)
    await flushPromises()

    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'comfy-website-preview-pr-450.vercel.app'
    )
    expect(document.querySelector('[role="alertdialog"]')?.textContent).not.toContain(
      'comfy-website-preview-pr-445.vercel.app'
    )
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Sketch')
    )
    expect(window.api.acceptDraftApp).toHaveBeenCalledExactlyOnceWith('question-8')
    wrapper.unmount()
  })

  it('keeps a draft link question when a staff draft lookup started before it finishes late', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, page: 'missing', opens: 'draft' }]
    })
    const finishRelightLookup = holdTheRelightDraftLookup()
    const wrapper = mountPanel()
    await flushPromises()
    const ask = vi.mocked(window.api.onOpenDraftApp).mock.calls[0]?.[0]
    expect(ask).toBeDefined()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    ask!({
      kind: 'ask',
      appId: 'draft-pr683-depth-swap-0a1b2c3d',
      token: 'question-1',
      title: 'Open a draft app from pr-683.drafts.comfy.org?',
      message: '"Depth Swap". It is not published, and it runs with your Comfy Cloud account.'
    })
    await vi.waitFor(() =>
      expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
        'pr-683.drafts.comfy.org'
      )
    )
    finishRelightLookup(RELIGHT_DRAFT_QUESTION)
    await flushPromises()

    expect(document.querySelectorAll('[role="alertdialog"]')).toHaveLength(1)
    expect(document.querySelector('[role="alertdialog"]')?.textContent).toContain(
      'pr-683.drafts.comfy.org'
    )
    expect(document.querySelector('[role="alertdialog"]')?.textContent).not.toContain(
      'comfy-website-preview-pr-445.vercel.app'
    )
    document
      .querySelector<HTMLElement>('[role="alertdialog"] [data-testid="base-alert-action"]')!
      .click()
    await flushPromises()
    expect(window.api.acceptDraftApp).toHaveBeenCalledExactlyOnceWith('question-1')
    wrapper.unmount()
  })

  async function openRelightFromDevelopment(): Promise<ReturnType<typeof mountPanel>> {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)
    )
    return wrapper
  }

  it('keeps Development, not Apps, in the sidebar while an app opened from it is open', async () => {
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = await openRelightFromDevelopment()
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(
      wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')
    ).toBeUndefined()
  })

  it('opens Development with the sidebar open when Development is picked on the folded rail', async () => {
    const wrapper = await openRelightFromDevelopment()
    await flushPromises()
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')

    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="staff-apps-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('goes back to Development, not Apps, when an app opened from Development goes back', async () => {
    const wrapper = await openRelightFromDevelopment()

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('goes back to Development, not Apps, from an app on the Apps tab opened from Development after a visit to Apps', async () => {
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'relight', title: 'Relight', description: 'Change the light in a photo.', covers: [] }
    ])
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [{ ...RELIGHT_STAFF_APP, reasons: [], stage: 'production' as const }]
    })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-card-relight"]').exists()).toBe(true)
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="staff-app-card-relight"]').trigger('click')
    await vi.waitFor(() =>
      expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)
    )
    await flushPromises()
    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-staff-apps"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('still goes back to the Apps list from an app opened on Apps while staff see Development', async () => {
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')).toBe('page')
  })

  it('sends a person on Development back to Apps, and drops the entry, when a sign-out empties the staff list', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
    await flushPromises()
    vi.mocked(window.api.navigatePanel).mockClear()

    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [] })
    tellPanelTheAppsListChanged()
    await flushPromises()

    expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-sidebar-staff-apps"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(true)
    expect(window.api.navigatePanel).toHaveBeenCalledWith('apps')
  })

  it('keeps a person who is not on Development where they are when the staff list empties', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-assets"]').trigger('click')
    await flushPromises()
    vi.mocked(window.api.navigatePanel).mockClear()

    vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [] })
    tellPanelTheAppsListChanged()
    await flushPromises()

    expect(wrapper.get('[data-testid="app-sidebar-assets"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(window.api.navigatePanel).not.toHaveBeenCalled()
  })

  it.each(['benchmarks', 'performance-test'])(
    'keeps a person who left Development for %s where they are when the staff list empties, and returns them to Apps',
    async (panel) => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [RELIGHT_STAFF_APP] })
      const wrapper = mountPanel()
      await flushPromises()
      await wrapper.get('[data-testid="app-sidebar-staff-apps"]').trigger('click')
      await flushPromises()
      mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel }))
      await flushPromises()
      vi.mocked(window.api.navigatePanel).mockClear()

      vi.mocked(window.api.listHiddenApps).mockResolvedValue({ apps: [] })
      tellPanelTheAppsListChanged()
      await flushPromises()

      expect(wrapper.find(`[data-testid="${panel}"]`).exists()).toBe(true)
      expect(window.api.navigatePanel).not.toHaveBeenCalled()

      mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel: 'chooser' }))
      await flushPromises()

      expect(wrapper.find('[data-testid="staff-apps-view"]').exists()).toBe(false)
      expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(true)
    }
  )

  it('opens a running hidden app picked from the title bar while a build view shows', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [
        {
          id: 'relight',
          title: 'Relight',
          description: '',
          covers: [],
          reasons: ['off'],
          page: 'live' as const,
          stage: 'staging' as const,
          tags: NO_STAFF_APP_TAGS
        }
      ]
    })
    const wrapper = mountPanel()
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()

    mockState.openRunningAppCallbacks.forEach((cb) => cb('relight'))

    await vi.waitFor(() =>
      expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Relight')
    )
  })

  it('ignores a hidden app with no page picked from the title bar', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHiddenApps).mockResolvedValue({
      apps: [
        {
          id: 'relight',
          title: 'Relight',
          description: '',
          covers: [],
          reasons: ['draft'],
          page: 'missing' as const,
          stage: 'off' as const,
          tags: NO_STAFF_APP_TAGS
        }
      ]
    })
    const wrapper = mountPanel()
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()

    mockState.openRunningAppCallbacks.forEach((cb) => cb('relight'))
    await flushPromises()

    expect(wrapper.find('.panel-comfy-lifecycle').exists()).toBe(true)
    expect(window.api.navigatePanel).not.toHaveBeenCalledWith('apps')
  })

  it('drops a title bar switch whose run check answers after the person picked another app or went back to Apps', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] },
      { id: 'hdr', title: 'SDR to HDR', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    const answers: ((stop: null) => void)[] = []
    vi.mocked(window.api.appSwitchStopsRun).mockImplementation(
      () => new Promise<null>((resolve) => answers.push(resolve))
    )
    const hostTitle = () => wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    mockState.openRunningAppCallbacks.forEach((cb) => cb('hdr'))
    await vi.waitFor(() => expect(answers).toHaveLength(2))
    answers[1]?.(null)
    await flushPromises()
    answers[0]?.(null)
    await flushPromises()
    expect(hostTitle()).toBe('SDR to HDR')

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await vi.waitFor(() => expect(answers).toHaveLength(3))
    const appPageWentBackToAllApps = vi.mocked(window.api.onAppPageClosed).mock.calls.at(-1)![0]
    appPageWentBackToAllApps()
    await flushPromises()
    answers[2]?.(null)
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-card-cutout"]').exists()).toBe(true)
  })

  it('shows no switch warning when the person left before a full background answered', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()
    let answer: (stop: { appTitle: string; otherRuns: number }) => void = () => {}
    vi.mocked(window.api.appSwitchStopsRun).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve))
    )

    mockState.openRunningAppCallbacks.forEach((cb) => cb('cutout'))
    await vi.waitFor(() => expect(window.api.appSwitchStopsRun).toHaveBeenCalledWith('cutout'))
    const appPageWentBackToAllApps = vi.mocked(window.api.onAppPageClosed).mock.calls.at(-1)![0]
    appPageWentBackToAllApps()
    await flushPromises()
    answer({ appTitle: 'Upscale 4x', otherRuns: 3 })
    await flushPromises()

    expect(document.querySelector('[data-testid="base-alert-action"]')).toBeNull()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
  })

  it('opens the app picked on Home inside Desktop, on the Apps page beside the folded sidebar', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] },
      { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    expect(
      wrapper
        .findAll('[data-testid="home-apps"] [data-testid="home-row-title"]')
        .map((title) => title.text())
    ).toEqual(['Upscale 4x', 'Remove Background'])

    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-page-host"]').attributes('aria-label')).toBe('Upscale 4x')
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('true')
  })

  it('shows all apps, not the one picked on Home again, when Apps is opened afterwards', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)

    await goBackToAllAppsFromThePage()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)

    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('keeps an app closed after it was opened from Home, closed, and Apps is opened again from Benchmarks', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)
    const appPageWentBackToAllApps = vi.mocked(window.api.onAppPageClosed).mock.calls.at(-1)![0]
    appPageWentBackToAllApps()
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'benchmarks' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'chooser' }))
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar"]').attributes('data-collapsed')).toBe('false')
  })

  it('shows the cards when Apps is opened from Benchmarks after an app from Home was left open', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="home-apps"] [data-testid="home-row-card"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(true)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'benchmarks' }))
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'chooser' }))
    await flushPromises()

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-card-upscale"]').isVisible()).toBe(true)
  })

  it('adds no sidebar row for an app left open once the person leaves Apps', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listApps).mockResolvedValue([
      { id: 'upscale', title: 'Upscale 4x', description: 'Enlarge a picture.', covers: [] }
    ])
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()
    await wrapper.get('[data-testid="app-card-upscale"]').trigger('click')
    await flushPromises()

    await viewAnOutputInAssets(wrapper)

    expect(wrapper.find('[data-testid="app-page-host"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar"]').text()).not.toContain('Upscale 4x')
  })
  it('opens Home from the sidebar and returns to the list of builds', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)

    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('false')
    expect(wrapper.get('[data-testid="app-sidebar-home"]').attributes('aria-current')).toBe('page')

    await wrapper.get('[data-testid="app-sidebar-chooser"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('true')
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('records each sidebar page the person opens, and not a click on the page already shown', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const events = captureTelemetry()
    const opened = () =>
      events.filter(({ actionName }) => actionName === 'comfy.desktop.sidebar.page_opened')

    for (const page of ['home', 'apps', 'apps', 'assets', 'chooser', 'chooser', 'home']) {
      await wrapper.get(`[data-testid="app-sidebar-${page}"]`).trigger('click')
      await flushPromises()
    }

    expect(opened().map(({ context }) => context)).toEqual([
      { page: 'apps', from_page: 'home' },
      { page: 'assets', from_page: 'apps' },
      { page: 'chooser', from_page: 'assets' },
      { page: 'home', from_page: 'chooser' }
    ])
  })

  it('opens Assets on the Cloud file an app asks to see, and passes the file on only once', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
    await flushPromises()

    wrapper.findComponent(AppsView).vm.$emit('view-in-assets', 'cutout.png')
    await flushPromises()

    expect(wrapper.find('[data-testid="apps-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-assets"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(wrapper.get('[data-testid="assets-view"]').attributes('data-focus-name')).toBe(
      'cutout.png'
    )

    wrapper.findComponent({ name: 'AssetsView' }).vm.$emit('focus-used')
    await flushPromises()

    expect(wrapper.get('[data-testid="assets-view"]').attributes('data-focus-name')).toBeUndefined()
  })

  it('does not record a sidebar page open for See all apps on Home', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const events = captureTelemetry()

    await wrapper.get('[data-testid="home-see-all-apps"]').trigger('click')
    await flushPromises()

    expect(wrapper.get('[data-testid="apps-view"]').isVisible()).toBe(true)
    expect(
      events.filter(({ actionName }) => actionName === 'comfy.desktop.sidebar.page_opened')
    ).toEqual([])
  })

  it('opens a catalog workflow from Home and from the Workflows page See all workflows lands on', async () => {
    const workflow: CatalogWorkflow = {
      id: 'upscale-detail',
      title: 'Upscale detail',
      description: 'Restore picture detail.',
      thumbnailUrl: null,
      canOpenLocal: true,
      canOpenCloud: true,
      minComfyUIVersion: null,
      hubUrl: 'https://comfy.org/hub/workflows/upscale-detail',
      longDescription: null,
      author: null,
      generationType: null,
      useCases: [],
      models: [],
      uses: null,
      license: null,
      publishedAt: null,
      media: [],
      tutorialUrl: null
    }
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    vi.mocked(window.api.listHomeWorkflows).mockResolvedValue([workflow])
    vi.mocked(window.api.listCatalogWorkflows).mockResolvedValue([workflow])
    const wrapper = mountPanel()
    await flushPromises()
    const events = captureTelemetry()

    await wrapper
      .get('[data-testid="home-workflows"] [data-testid="home-row-card"]')
      .trigger('click')
    expect(wrapper.get('[data-testid="workflow-dialog"]').text()).toBe(workflow.title)
    expect(wrapper.findComponent({ name: 'CatalogWorkflowDialog' }).props('fromPage')).toBe('home')
    wrapper.findComponent({ name: 'CatalogWorkflowDialog' }).vm.$emit('close')
    await flushPromises()

    await wrapper.get('[data-testid="home-see-all-workflows"]').trigger('click')
    await flushPromises()
    expect(wrapper.get('[data-testid="workflows-view"]').isVisible()).toBe(true)
    expect(wrapper.get('[data-testid="app-sidebar-workflows"]').attributes('aria-current')).toBe(
      'page'
    )
    expect(
      wrapper.get('[data-testid="app-sidebar-apps"]').attributes('aria-current')
    ).toBeUndefined()
    expect(window.api.listCatalogWorkflows).toHaveBeenCalledOnce()

    await wrapper.get('[data-testid="workflow-card-upscale-detail"]').trigger('click')
    expect(wrapper.get('[data-testid="workflow-dialog"]').text()).toBe(workflow.title)
    const dialog = wrapper.findComponent({ name: 'CatalogWorkflowDialog' })
    expect(dialog.props('installations')).toEqual([SAMPLE_INSTALL])
    expect(dialog.props('workspaceId')).toBe('personal')
    expect(dialog.props('fromPage')).toBe('templates')
    expect(
      events.filter(({ actionName }) => actionName === 'comfy.desktop.templates.view')
    ).toEqual([
      {
        actionName: 'comfy.desktop.templates.view',
        context: { template_id: 'upscale-detail', from_page: 'home', position: 0 }
      },
      {
        actionName: 'comfy.desktop.templates.view',
        context: { template_id: 'upscale-detail', from_page: 'templates', position: 0 }
      }
    ])

    useDashboardScopeStore().selectedWorkspaceId = 'another-workspace'
    await flushPromises()

    expect(wrapper.get('[data-testid="workflow-dialog"]').text()).toBe(workflow.title)
    expect(dialog.props('workspaceId')).toBe('another-workspace')
  })

  it('returns to the list of builds from All builds on Home', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    await wrapper.get('[data-testid="home-all-builds"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('true')
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it("leaves a build's details for Home when Home is picked in the sidebar", async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()
    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)

    await wrapper.get('[data-testid="app-sidebar-home"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
  })

  it("returns from a build's details to the list when Builds is picked in the sidebar", async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()
    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)

    await wrapper.get('[data-testid="app-sidebar-chooser"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="chooser-view"]').attributes('data-visible')).toBe('true')
  })

  it('runs a build action on its page instead of the old build popup in the main window', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const api = (window as unknown as { api: { openInstancePicker: ReturnType<typeof vi.fn> } }).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'picker-install-action', installationId: 'test-id', actionId: 'restore-snapshot' })
    )
    await flushPromises()

    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)
    expect(wrapper.findComponent({ name: 'BuildDetailsView' }).props('request')).toMatchObject({
      initialTab: 'snapshots',
      autoAction: null
    })
    expect(api.openInstancePicker).not.toHaveBeenCalled()
  })

  it('keeps the build popup for build actions in a ComfyUI window, which has no build page', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    const api = (window as unknown as { api: { openInstancePicker: ReturnType<typeof vi.fn> } }).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'picker-install-action', installationId: 'test-id', actionId: 'rename' })
    )
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(api.openInstancePicker).toHaveBeenCalledExactlyOnceWith({
      installationId: 'test-id',
      initialTab: 'config',
      autoAction: 'rename'
    })
  })

  it("leaves a build's details when the window switches screens", async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await showBuilds(wrapper)
    wrapper.findComponent({ name: 'ChooserView' }).vm.$emit('open-details', SAMPLE_INSTALL)
    await flushPromises()

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'benchmarks' }))
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'chooser' }))
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
  })

  it('opens a build from the sidebar on Benchmarks without launching it', async () => {
    window.history.replaceState({}, '', '/?panel=benchmarks&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`).trigger('click')
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'chooser' }))
    await flushPromises()

    expect(window.api.navigatePanel).toHaveBeenCalledWith('chooser')
    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)
    expect(
      wrapper
        .get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`)
        .attributes('aria-current')
    ).toBe('page')
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      undefined
    )
    expect(window.api.claimAttachHost).not.toHaveBeenCalled()
  })

  it('opens a build from the sidebar on Home', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`).trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="home-view"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="build-details"]').text()).toBe(SAMPLE_INSTALL.name)
  })

  it('drops the sidebar highlight when the open build is removed', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`).trigger('click')
    await flushPromises()

    mockState.installations = []
    mockState.installationsChangedCallbacks.forEach((cb) => cb())
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid^="app-sidebar-build-"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('keeps a removed build closed when it comes back', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`).trigger('click')
    await flushPromises()

    mockState.installations = []
    mockState.installationsChangedCallbacks.forEach((cb) => cb())
    await flushPromises()
    mockState.installations = [SAMPLE_INSTALL]
    mockState.installationsChangedCallbacks.forEach((cb) => cb())
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(
      wrapper
        .get(`[data-testid="app-sidebar-build-${SAMPLE_INSTALL.id}"]`)
        .attributes('aria-current')
    ).toBe(undefined)
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('closes an open build page when the workspace switches away from it', async () => {
    mockState.installations = [
      { ...SAMPLE_INSTALL, id: 'workspace-1-install', workspaceId: 'workspace-1' },
      { ...SAMPLE_INSTALL, id: 'workspace-2-install', workspaceId: 'workspace-2' }
    ]
    const listWorkspaces = window.api.comfybuilder.listWorkspaces as ReturnType<typeof vi.fn>
    listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' },
      { id: 'workspace-2', name: 'Workspace Two', type: 'team' }
    ])
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const dashboardScope = useDashboardScopeStore()
    dashboardScope.selectWorkspace('workspace-1')
    await flushPromises()

    await wrapper.get('[data-testid="app-sidebar-build-workspace-1-install"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(true)

    dashboardScope.selectWorkspace('workspace-2')
    await flushPromises()

    expect(wrapper.find('[data-testid="build-details"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="app-sidebar-build-workspace-1-install"]').exists()).toBe(
      false
    )
    expect(wrapper.get('[data-testid="app-sidebar-chooser"]').attributes('aria-current')).toBe(
      'page'
    )
  })

  it('opens the new-install takeover from the + on the sidebar Builds title', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('[data-testid="app-sidebar-new-build"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(true)
  })

  it('uses the live dashboard selection for both entry points even when persistence fails', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    mockState.comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'w1',
      workspaceType: 'team'
    })
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'One', type: 'team', role: 'owner' },
      { id: 'w2', name: 'Two', type: 'team', role: 'owner' }
    ])
    const wrapper = mountPanel()
    const scope = useDashboardScopeStore()
    await scope.initialize()
    await flushPromises()
    await showBuilds(wrapper)
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.mocked(window.api.setSetting).mockRejectedValueOnce(new Error('disk unavailable'))
    scope.selectWorkspace('w2')
    await flushPromises()
    expect(mockState.settings.dashboardWorkspaceId).toBe('w1')

    await wrapper.get('[data-testid="chooser-new-install"]').trigger('click')
    await flushPromises()
    expect(installWizardOpen).toHaveBeenLastCalledWith({ entrypoint: 'chooser', workspaceId: 'w2' })
    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('close')
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'new-install' }))
    await flushPromises()
    expect(installWizardOpen).toHaveBeenLastCalledWith({
      entrypoint: 'titlebar',
      workspaceId: 'w2'
    })
    expect(warning).toHaveBeenCalledOnce()
    warning.mockRestore()
  })

  it('opens menu-driven New Instance in the saved scope while membership loads', async () => {
    mockState.settings.dashboardWorkspaceId = 'w1'
    mockState.comfybuilder.getAuthStatus.mockResolvedValue({
      signedIn: true,
      workspaceId: 'w1',
      workspaceType: 'team'
    })
    let resolveMembership!: (value: unknown[]) => void
    mockState.comfybuilder.listWorkspaces.mockReturnValue(
      new Promise((resolve) => {
        resolveMembership = resolve
      })
    )
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(false)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'new-install' }))
    await flushPromises()
    expect(installWizardOpen).toHaveBeenCalledExactlyOnceWith({
      entrypoint: 'titlebar',
      workspaceId: 'w1'
    })
    resolveMembership([{ id: 'w1', name: 'One', type: 'team', role: 'owner' }])
    await flushPromises()
    expect(installWizardOpen).toHaveBeenCalledExactlyOnceWith({
      entrypoint: 'titlebar',
      workspaceId: 'w1'
    })
  })

  it('opens menu-driven New Instance in Personal when the dashboard workspace read fails', async () => {
    mockState.getSetting.mockImplementation(async (key: string) => {
      if (key === 'dashboardWorkspaceId') throw new Error('settings unavailable')
      return mockState.settings[key]
    })
    mountPanel()
    await flushPromises()
    installWizardOpen.mockClear()

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'new-install' }))
    await flushPromises()

    expect(installWizardOpen).toHaveBeenCalledWith({
      entrypoint: 'titlebar',
      workspaceId: 'personal'
    })
  })

  const EXAMPLE_PATH = 'C:\\ComfyUI\\performance-tests\\20260907225500\\image_z_image_int8.json'

  interface ExampleWorkflowApi {
    getPerformanceTestExampleWorkflows: ReturnType<typeof vi.fn>
    preparePerformanceTestExampleWorkflow: ReturnType<typeof vi.fn>
    deletePerformanceTestWorkflow: ReturnType<typeof vi.fn>
  }

  const downloading = {
    status: 'downloading',
    percent: 40,
    message: 'model.safetensors (1 of 2) — 4 / 10 GB at 50.0 MB/s · 2m remaining'
  } satisfies ExampleWorkflowDownload

  async function emitExampleDownload(
    download: ExampleWorkflowDownload,
    filePath = EXAMPLE_PATH
  ): Promise<void> {
    mockState.performanceTestExampleDownloadCallbacks.forEach((callback) =>
      callback({ filePath, download })
    )
    await flushPromises()
  }

  async function mountWithInstance(
    status = 'installed',
    otherInstallations: Array<Record<string, unknown>> = []
  ): Promise<{
    wrapper: ReturnType<typeof mountPanel>
    api: ExampleWorkflowApi
  }> {
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' }
    ])
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'workspace-install',
        name: 'Workspace Install',
        sourceId: 'standalone',
        status,
        workspaceId: 'workspace-1'
      },
      ...otherInstallations
    ]
    const api = (window as unknown as { api: ExampleWorkflowApi }).api
    api.getPerformanceTestExampleWorkflows.mockResolvedValue({
      options: [
        {
          value: 'image_z_image_int8',
          label: 'Z-Image Int8: Text to Image',
          recommended: true,
          data: {
            modality: 'image',
            name: 'Z-Image Int8',
            task: 'Text to Image',
            sizeBytes: 20_000_000_000
          }
        }
      ],
      diskSpace: { free: 500_000_000_000, total: 1_000_000_000_000 }
    })
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: downloading
    })
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    return { wrapper, api }
  }

  async function chooseExampleWorkflow(wrapper: ReturnType<typeof mountPanel>): Promise<void> {
    await chooseWorkflowItem(wrapper, '.performance-test__example-workflow')
    await flushPromises()
    ;(
      document.querySelector('[data-testid="performance-test-use-example"]') as HTMLButtonElement
    ).click()
    await flushPromises()
  }

  it('opens a picked instance in its own window, with or without a test running here', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })
    await chooseExampleWorkflow(wrapper)
    const hostApi = window.api as unknown as {
      claimAttachHost: ReturnType<typeof vi.fn>
      getListActions: ReturnType<typeof vi.fn>
      runAction: ReturnType<typeof vi.fn>
    }
    let finishLaunch: (result: { ok: boolean; cancelled: boolean }) => void = () => {}
    hostApi.runAction.mockReturnValueOnce(
      new Promise((resolve) => {
        finishLaunch = resolve
      })
    )
    const launchAction = { id: 'launch', label: 'Launch', style: 'primary', showProgress: false }
    hostApi.getListActions.mockResolvedValue([launchAction])
    const pick = async (): Promise<void> => {
      mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
        cb({ kind: 'picker-pick-install', installationId: 'workspace-install' })
      )
      await flushPromises()
    }

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    mockState.panelSwitchCallbacks.forEach((callback) => callback({ panel: 'chooser' }))
    await flushPromises()
    await pick()

    expect(hostApi.runAction).toHaveBeenCalledWith('workspace-install', 'launch')
    expect(hostApi.claimAttachHost).not.toHaveBeenCalled()

    finishLaunch({ ok: false, cancelled: true })
    await flushPromises()
    const launches = (): number =>
      hostApi.runAction.mock.calls.filter(
        ([id, action]) => id === 'workspace-install' && action === 'launch'
      ).length
    const before = launches()
    await pick()

    expect(launches()).toBe(before + 1)
    expect(hostApi.claimAttachHost).not.toHaveBeenCalled()
  })

  it('prepares an example workflow and blocks the run until its models are downloaded', async () => {
    const { wrapper, api } = await mountWithInstance()

    await chooseWorkflowItem(wrapper, '.performance-test__example-workflow')
    await flushPromises()
    expect(api.getPerformanceTestExampleWorkflows).toHaveBeenCalledWith('workspace-install')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain('Z-Image Int8')
    expect(document.querySelector('[role="dialog"]')?.textContent).toContain(
      'Missing models will be downloaded automatically.'
    )
    ;(
      document.querySelector('[data-testid="performance-test-use-example"]') as HTMLButtonElement
    ).click()
    await flushPromises()

    expect(api.preparePerformanceTestExampleWorkflow).toHaveBeenCalledWith(
      'workspace-install',
      'image_z_image_int8'
    )
    expect(wrapper.get('.performance-test__workflow-file').text()).toContain(
      'Z-Image Int8: Text to Image'
    )
    const status = wrapper.get('.performance-test__status')
    expect(status.text()).toContain(downloading.message)
    expect(status.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('40')
    await openWorkflowMenu(wrapper)
    expect(workflowMenuItem('.performance-test__delete-workflow')?.textContent).toContain(
      'Cancel download'
    )
    await closeWorkflowMenu(wrapper)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeDefined()

    await emitExampleDownload({ ...downloading, percent: 80 })
    expect(
      wrapper.get('.performance-test__status [role="progressbar"]').attributes('aria-valuenow')
    ).toBe('80')

    await emitExampleDownload({ status: 'done', percent: 100, message: 'Template models ready' })
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('title')).toBe(
      EXAMPLE_PATH
    )
    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)
  })

  it('reports a bundled example workflow by its file name in telemetry', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })
    await chooseExampleWorkflow(wrapper)
    const telemetryEvents = captureTelemetry()

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    expect(
      telemetryEvents.find((event) => event.actionName === 'comfy.desktop.performance_test.started')
        ?.context?.workflow_name
    ).toBe('image_z_image_int8.json')
  })

  it('reports a workflow imported over a bundled example as custom in telemetry', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })
    await chooseExampleWorkflow(wrapper)
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    await flushPromises()
    expect(wrapper.get('.performance-test__workflow-file').text()).toContain('cat-workflow.json')
    const telemetryEvents = captureTelemetry()

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    expect(
      telemetryEvents.find((event) => event.actionName === 'comfy.desktop.performance_test.started')
        ?.context?.workflow_name
    ).toBe('custom')
  })

  it('ignores download progress for a workflow the page no longer shows', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseExampleWorkflow(wrapper)

    await emitExampleDownload(
      { status: 'done', percent: 100, message: 'Template models ready' },
      'C:\\ComfyUI\\performance-tests\\20260907220000\\image_z_image_int8.json'
    )

    expect(wrapper.get('.performance-test__status').text()).toContain(downloading.message)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeDefined()
  })

  it('applies a download that settles before the prepare reply arrives', async () => {
    const { wrapper, api } = await mountWithInstance()
    let resolvePrepare!: (result: unknown) => void
    api.preparePerformanceTestExampleWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrepare = resolve
        })
    )
    await chooseExampleWorkflow(wrapper)

    await emitExampleDownload({ status: 'done', percent: 100, message: 'Template models ready' })
    resolvePrepare({ ok: true, filePath: EXAMPLE_PATH, download: downloading })
    await flushPromises()

    expect(wrapper.find('[role="progressbar"]').exists()).toBe(false)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeUndefined()
  })

  it('shows a translated message instead of the technical detail when preparing fails', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.preparePerformanceTestExampleWorkflow.mockResolvedValueOnce({
      ok: false,
      message: 'HTTP 429 (rate limited)'
    })
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      await chooseExampleWorkflow(wrapper)

      expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
        'Could not import the workflow.'
      )
      expect(warn).toHaveBeenCalledWith(expect.any(String), 'HTTP 429 (rate limited)')
    } finally {
      warn.mockRestore()
    }
  })

  it('abandons an unfinished example when the page closes', async () => {
    const { wrapper, api } = await mountWithInstance()
    await chooseExampleWorkflow(wrapper)
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalled()

    wrapper.unmount()

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
  })

  it('abandons an example whose prepare finishes after the instance changed', async () => {
    const { wrapper, api } = await mountWithInstance('installed', [
      {
        ...SAMPLE_INSTALL,
        id: 'other-install',
        name: 'Other Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ])
    const importedPath = 'C:\\ComfyUI\\performance-tests\\20260907225500\\cat-workflow.json'
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    await flushPromises()
    let resolvePrepare!: (result: unknown) => void
    api.preparePerformanceTestExampleWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolvePrepare = resolve
        })
    )
    await chooseExampleWorkflow(wrapper)
    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;[...document.querySelectorAll<HTMLElement>('.performance-test__build-option')]
      .find((option) => option.textContent?.includes('Other Install'))!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    await waitForBuildMenuFocusReturn()

    resolvePrepare({ ok: true, filePath: EXAMPLE_PATH, download: downloading })
    await flushPromises()

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalledWith(importedPath)
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('title')).toBe(
      importedPath
    )
  })

  it('removes an example prepared for another instance once a launching test releases it', async () => {
    const { wrapper, api } = await mountWithInstance('installed', [
      {
        ...SAMPLE_INSTALL,
        id: 'other-install',
        name: 'Other Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ])
    const runApi = (window as unknown as { api: { runAction: ReturnType<typeof vi.fn> } }).api
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })
    await chooseExampleWorkflow(wrapper)
    let resolveLaunch!: (result: { ok: false; message: string }) => void
    runApi.runAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLaunch = resolve
        })
    )
    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;[...document.querySelectorAll<HTMLElement>('.performance-test__build-option')]
      .find((option) => option.textContent?.includes('Other Install'))!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalled()

    resolveLaunch({ ok: false, message: 'Launch failed' })
    await flushPromises()

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
    expect(wrapper.find('.performance-test__workflow-file').exists()).toBe(false)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeDefined()
  })

  it('keeps the run blocked when an example for another instance cannot be removed', async () => {
    const { wrapper, api } = await mountWithInstance('installed', [
      {
        ...SAMPLE_INSTALL,
        id: 'other-install',
        name: 'Other Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ])
    api.preparePerformanceTestExampleWorkflow.mockResolvedValue({
      ok: true,
      filePath: EXAMPLE_PATH,
      download: { status: 'done', percent: 100, message: 'Template models ready' }
    })
    await chooseExampleWorkflow(wrapper)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeUndefined()
    api.deletePerformanceTestWorkflow.mockResolvedValueOnce({ ok: false, message: 'File in use' })

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;[...document.querySelectorAll<HTMLElement>('.performance-test__build-option')]
      .find((option) => option.textContent?.includes('Other Install'))!
      .dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    await flushPromises()
    await waitForBuildMenuFocusReturn()

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
    expect(wrapper.get('.performance-test__workflow-file').exists()).toBe(true)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeDefined()
  })

  it('explains that example workflows need an installed instance', async () => {
    const { wrapper, api } = await mountWithInstance('installing')
    await chooseWorkflowItem(wrapper, '.performance-test__example-workflow')
    await flushPromises()

    expect(api.getPerformanceTestExampleWorkflows).not.toHaveBeenCalled()
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
      'Finish installing this build to use example workflows.'
    )
  })

  it('explains that an example workflow is not published yet', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.preparePerformanceTestExampleWorkflow.mockResolvedValueOnce({
      ok: false,
      reason: 'unavailable',
      message: 'This example workflow is not available yet.'
    })

    await chooseExampleWorkflow(wrapper)

    expect(wrapper.find('.performance-test__workflow-file').exists()).toBe(false)
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
      "This example workflow isn't available yet. Choose another one."
    )
  })

  it('cancels the model download from the download status line', async () => {
    const { wrapper, api } = await mountWithInstance()
    await chooseExampleWorkflow(wrapper)

    await wrapper.get('.performance-test__cancel-download').trigger('click')
    await flushPromises()

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
    expect(wrapper.find('.performance-test__workflow-file').exists()).toBe(false)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeDefined()
  })

  it('removes the example workflow and explains why when its models cannot be downloaded', async () => {
    const { wrapper, api } = await mountWithInstance()
    await chooseExampleWorkflow(wrapper)
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalled()

    await emitExampleDownload({
      status: 'error',
      percent: 0,
      message: 'Not enough disk space',
      error: 'insufficient-disk'
    })

    expect(api.deletePerformanceTestWorkflow).toHaveBeenCalledWith(EXAMPLE_PATH)
    expect(wrapper.find('.performance-test__workflow-file').exists()).toBe(false)
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
      "There is not enough disk space for this workflow's models."
    )
  })

  it('blocks an example workflow whose models do not fit on disk', async () => {
    const { wrapper, api } = await mountWithInstance()
    api.getPerformanceTestExampleWorkflows.mockResolvedValue({
      options: [
        {
          value: 'image_z_image_int8',
          label: 'Z-Image Int8: Text to Image',
          data: { modality: 'image', sizeBytes: 20_000_000_000 }
        }
      ],
      diskSpace: { free: 1_000_000_000, total: 1_000_000_000_000 }
    })

    await chooseWorkflowItem(wrapper, '.performance-test__example-workflow')
    await flushPromises()

    expect(document.querySelector('.performance-test__example-disk-error')).not.toBeNull()
    expect(
      (document.querySelector('[data-testid="performance-test-use-example"]') as HTMLButtonElement)
        .disabled
    ).toBe(true)
  })

  it('asks the user to connect to the internet when example workflows cannot be downloaded', async () => {
    const { wrapper, api } = await mountWithInstance()
    const offlineMessage = 'You need to be connected to the internet to download example workflows.'

    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    try {
      await chooseWorkflowItem(wrapper, '.performance-test__example-workflow')
      await flushPromises()
      expect(api.getPerformanceTestExampleWorkflows).not.toHaveBeenCalled()
      expect(wrapper.get('.performance-test__workflow-error').text()).toBe(offlineMessage)
    } finally {
      onLine.mockRestore()
    }

    api.preparePerformanceTestExampleWorkflow.mockResolvedValueOnce({
      ok: false,
      reason: 'offline',
      message: 'Connect to the internet to download example workflows.'
    })
    await chooseExampleWorkflow(wrapper)
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(offlineMessage)
  })

  it('locks workflow changes while a separate performance test process runs', async () => {
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' }
    ])
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'workspace-install',
        name: 'Workspace Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ]
    const api = (
      window as unknown as {
        api: {
          getRunningInstances: ReturnType<typeof vi.fn>
          stopComfyUI: ReturnType<typeof vi.fn>
          runAction: ReturnType<typeof vi.fn>
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          importPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          deletePerformanceTestWorkflow: ReturnType<typeof vi.fn>
        }
      }
    ).api
    let resolveLaunch!: (result: { ok: true }) => void
    api.runAction.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveLaunch = resolve
        })
    )
    let resolveSubmission!: (result: RunPerformanceTestWorkflowResult) => void
    api.runPerformanceTestWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveSubmission = resolve
        })
    )
    api.getRunningInstances.mockResolvedValueOnce([
      {
        installationId: 'workspace-install',
        installationName: 'Workspace Install',
        mode: 'window'
      }
    ])
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')

    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runButton = wrapper.get('.performance-test__run')
    expect(runButton.attributes('disabled')).toBeUndefined()

    let resolveImport!: (result: { ok: true; filePath: string }) => void
    api.importPerformanceTestWorkflow.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          resolveImport = resolve
        })
    )
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    expect(runButton.attributes('disabled')).toBe('')
    await runButton.trigger('click')
    expect(api.runAction).not.toHaveBeenCalled()
    resolveImport({
      ok: true,
      filePath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\cat-workflow.json'
    })
    await flushPromises()
    expect(runButton.attributes('disabled')).toBeUndefined()

    await runButton.trigger('click')
    await flushPromises()

    const workflowImportCalls = api.importPerformanceTestWorkflow.mock.calls.length
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('disabled')).toBe('')
    await openWorkflowMenu(wrapper)
    expect(workflowMenuItem('.performance-test__import-workflow')).toBeNull()
    await wrapper.get('.performance-test__drop-zone').trigger('drop', {
      dataTransfer: dataTransferWith(
        new File(['{}'], 'replacement.json', { type: 'application/json' })
      )
    })
    expect(api.importPerformanceTestWorkflow).toHaveBeenCalledTimes(workflowImportCalls)
    expect(api.deletePerformanceTestWorkflow).not.toHaveBeenCalled()
    expect(api.stopComfyUI).not.toHaveBeenCalledWith('workspace-install')
    expect(api.runAction).toHaveBeenCalledWith('workspace-install', 'launch', {
      launchModeOverride: 'console',
      autoPortOnConflict: true,
      sessionIdOverride: 'performance-test:workspace-install'
    })

    resolveLaunch({ ok: true })
    await flushPromises()
    expect(api.runPerformanceTestWorkflow).toHaveBeenCalled()
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('disabled')).toBe('')

    resolveSubmission({
      ok: true,
      submitted: 5,
      preparationRuns: 3,
      totalSubmitted: 8,
      promptIds: [],
      failedRuns: 0,
      resultPath: 'C:\\ComfyUI\\performance-tests\\20260907225600\\jobs.json'
    })
    await flushPromises()
    await openWorkflowMenu(wrapper)
    expect(workflowMenuItem('.performance-test__delete-workflow')).not.toBeNull()
    await closeWorkflowMenu(wrapper)
  })

  it('restarts an already-running performance test session before running', async () => {
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' }
    ])
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'workspace-install',
        name: 'Workspace Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ]
    const api = (
      window as unknown as {
        api: {
          getRunningInstances: ReturnType<typeof vi.fn>
          stopComfyUI: ReturnType<typeof vi.fn>
          runAction: ReturnType<typeof vi.fn>
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
        }
      }
    ).api
    api.getRunningInstances.mockResolvedValueOnce([
      {
        installationId: 'performance-test:workspace-install',
        installationName: 'Workspace Install',
        mode: 'console'
      }
    ])
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')

    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')

    const runButton = wrapper.get('.performance-test__run')
    expect(runButton.attributes('disabled')).toBeUndefined()
    await runButton.trigger('click')
    await flushPromises()

    expect(api.stopComfyUI).toHaveBeenCalledWith('performance-test:workspace-install')
    expect(api.stopComfyUI.mock.invocationCallOrder[0]).toBeLessThan(
      api.runAction.mock.invocationCallOrder[0]!
    )
    expect(api.runAction).toHaveBeenCalledWith('workspace-install', 'launch', {
      launchModeOverride: 'console',
      autoPortOnConflict: true,
      sessionIdOverride: 'performance-test:workspace-install'
    })
    expect(api.runPerformanceTestWorkflow).toHaveBeenCalledWith(
      'performance-test:workspace-install',
      'C:\\ComfyUI\\performance-tests\\20260907225500\\cat-workflow.json',
      5,
      1
    )
  })

  it('stops a crashed performance test without emitting completed for a late result', async () => {
    mockState.comfybuilder.listWorkspaces.mockResolvedValue([
      { id: 'workspace-1', name: 'Workspace One', type: 'team' }
    ])
    mockState.installations = [
      {
        ...SAMPLE_INSTALL,
        id: 'workspace-install',
        name: 'Workspace Install',
        sourceId: 'standalone',
        status: 'installed',
        workspaceId: 'workspace-1'
      }
    ]
    const api = (
      window as unknown as {
        api: {
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          stopComfyUI: ReturnType<typeof vi.fn>
          onComfyExited: ReturnType<typeof vi.fn>
        }
      }
    ).api
    let resolvePerformanceTest!: (result: RunPerformanceTestWorkflowResult) => void
    api.runPerformanceTestWorkflow.mockImplementationOnce(
      () => new Promise((resolve) => (resolvePerformanceTest = resolve))
    )
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()
    await waitForBuildMenuFocusReturn()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const telemetryEvents = captureTelemetry()
    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    expect(wrapper.find('.performance-test__run').exists()).toBe(false)
    expect(wrapper.get('.performance-test__setup .performance-test__stop').text()).toBe('Stop')

    mockState.performanceTestProgressCallbacks.forEach((callback) =>
      callback({ sessionId: 'different-session', completedRuns: 5, totalRuns: 6 })
    )
    mockState.performanceTestProgressCallbacks.forEach((callback) =>
      callback({
        sessionId: 'performance-test:workspace-install',
        completedRuns: 2,
        totalRuns: 6
      })
    )
    await flushPromises()
    expect(wrapper.get('.performance-test__progress').text()).toContain('Run 3 of 6')
    expect(wrapper.get('.performance-test__progress').text()).toContain('measured run 2 of 5')
    const progressBar = wrapper.get('.performance-test__progress-track')
    expect(progressBar.attributes('aria-valuenow')).toBe('2')
    expect(progressBar.attributes('aria-valuemax')).toBe('6')
    expect(progressBar.findAll('i')).toHaveLength(6)

    const exitedCallback = api.onComfyExited.mock.calls[0]![0] as (data: {
      installationId: string
      installationName: string
      crashed: boolean
      exitCode: number
    }) => void
    exitedCallback({
      installationId: 'performance-test:workspace-install',
      installationName: 'Workspace Install',
      crashed: true,
      exitCode: 1
    })
    await flushPromises()

    const stopButton = wrapper.get('.performance-test__stop')
    expect(stopButton.attributes('disabled')).toBeUndefined()
    let resolveStop!: () => void
    api.stopComfyUI.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveStop = resolve
        })
    )
    await stopButton.trigger('click')
    await flushPromises()
    expect(api.stopComfyUI).toHaveBeenCalledWith('performance-test:workspace-install')
    expect(stopButton.attributes('disabled')).toBe('')
    expect(stopButton.text()).toBe('Stopping…')
    expect(
      telemetryEvents.filter(
        (event) => event.actionName === 'comfy.desktop.performance_test.stopped'
      )
    ).toEqual([
      {
        actionName: 'comfy.desktop.performance_test.stopped',
        context: {
          installation_id: 'workspace-install',
          workflow_name: 'custom',
          warmup_runs: 1,
          measured_runs: 5,
          completed_runs: 2,
          total_runs: 6,
          duration_ms: expect.any(Number)
        }
      }
    ])
    resolvePerformanceTest({
      ok: true,
      submitted: 5,
      preparationRuns: 1,
      totalSubmitted: 6,
      failedRuns: 0,
      resultPath: 'C:\\ComfyUI\\performance-tests\\late-result\\jobs.json'
    })
    await flushPromises()
    expect(wrapper.get('.performance-test__workflow-trigger').attributes('disabled')).toBe('')

    resolveStop()
    await flushPromises()
    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(wrapper.find('.performance-test__setup .performance-test__run').exists()).toBe(true)
    expect(
      wrapper.get('.performance-test__workflow-trigger').attributes('disabled')
    ).toBeUndefined()
    await openWorkflowMenu(wrapper)
    expect(workflowMenuItem('.performance-test__delete-workflow')).not.toBeNull()
    await closeWorkflowMenu(wrapper)
    expect(
      telemetryEvents.some(
        (event) => event.actionName === 'comfy.desktop.performance_test.completed'
      )
    ).toBe(false)
  })

  it('reports a test whose measured runs all failed without showing a median', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (
      window as unknown as { api: { runPerformanceTestWorkflow: ReturnType<typeof vi.fn> } }
    ).api
    const successfulRun = runApi.runPerformanceTestWorkflow.getMockImplementation()!
    runApi.runPerformanceTestWorkflow.mockImplementationOnce(async (...args: unknown[]) => {
      const result = (await successfulRun(...args)) as RunPerformanceTestWorkflowResult
      return {
        ...result,
        failedRuns: 5,
        statistics: null,
        resultsSummary: {
          ...result.resultsSummary!,
          fastestJobDurationSeconds: null,
          slowestJobDurationSeconds: null,
          averageJobDurationSeconds: null,
          medianJobDurationSeconds: null,
          measuredJobCount: 0,
          failedRunCount: 5
        }
      }
    })

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    expect(wrapper.get('.performance-test__median-summary').text()).toBe('0 measured · 5 failed')
    expect(wrapper.get('.performance-test__results').text()).not.toContain('Median run')
    expect(wrapper.find('.performance-test__duration-chart').exists()).toBe(false)
  })

  it('returns the results card to its empty state when a run is stopped before results', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (window as unknown as { api: { runAction: ReturnType<typeof vi.fn> } }).api
    let finishLaunch!: (result: { ok: boolean; cancelled: boolean }) => void
    runApi.runAction.mockReturnValueOnce(new Promise((resolve) => (finishLaunch = resolve)))

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    expect(wrapper.get('.performance-test__run-label').text()).toBe(
      'cat-workflow.json on Workspace Install'
    )

    await wrapper.get('.performance-test__stop').trigger('click')
    finishLaunch({ ok: false, cancelled: true })
    await flushPromises()

    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(wrapper.find('.performance-test__run-label').exists()).toBe(false)
    expect(wrapper.get('.performance-test__results').text()).toContain('No results yet')
  })

  it('shows the results as soon as they arrive, while the logs are still being saved', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const logsApi = (
      window as unknown as { api: { savePerformanceTestLogs: ReturnType<typeof vi.fn> } }
    ).api
    let finishSavingLogs!: (result: { ok: boolean; logsPath: string }) => void
    logsApi.savePerformanceTestLogs.mockReturnValueOnce(
      new Promise((resolve) => (finishSavingLogs = resolve))
    )

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    expect(wrapper.find('.performance-test__stop').exists()).toBe(true)
    expect(wrapper.find('.performance-test__progress').exists()).toBe(false)
    expect(wrapper.get('.performance-test__median-summary').text()).toBe(
      'Median run · 5 measured · 0 failed'
    )
    expect(wrapper.find('.performance-test__duration-chart').exists()).toBe(true)
    expect(wrapper.find('.performance-test__open-results').exists()).toBe(true)

    finishSavingLogs({ ok: true, logsPath: 'C:\\ComfyUI\\performance-tests\\logs.txt' })
    await flushPromises()
    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(wrapper.find('.performance-test__duration-chart').exists()).toBe(true)
  })

  it('shows and exports the system information it has when the hardware snapshot is missing', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (
      window as unknown as {
        api: {
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          readPerformanceTestResultsSummary: ReturnType<typeof vi.fn>
        }
      }
    ).api
    const successfulRun = runApi.runPerformanceTestWorkflow.getMockImplementation()!
    runApi.runPerformanceTestWorkflow.mockImplementationOnce(async (...args: unknown[]) => {
      const result = (await successfulRun(...args)) as RunPerformanceTestWorkflowResult
      return {
        ...result,
        hardware: null,
        resultsSummary: { ...result.resultsSummary!, hardware: null }
      }
    })
    const savedSummary = runApi.readPerformanceTestResultsSummary.getMockImplementation()!
    runApi.readPerformanceTestResultsSummary.mockImplementationOnce(async (...args: unknown[]) => ({
      ...(await savedSummary(...args)),
      hardware: null
    }))

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    const system = wrapper.get('.performance-test__system-section .performance-test__system')
    expect(system.findAll('dt').map((label) => label.text())).toEqual([
      'CPU',
      'CPU cores',
      'Operating system',
      'Architecture'
    ])
    expect(system.text()).toContain('AMD Ryzen 9 7950X')

    await wrapper.get('.performance-test__export-results').trigger('click')
    await flushPromises()
    const svg = createResultsPngMock.mock.calls.at(-1)![0]
    expect(svg).toContain('Results JSON CPU')
    expect(svg).not.toContain('Compute device')
    expect(wrapper.find('.performance-test__export-error').exists()).toBe(false)
  })

  it('stops the build and says why when the workflow cannot be submitted', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (
      window as unknown as {
        api: {
          runAction: ReturnType<typeof vi.fn>
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
          stopComfyUI: ReturnType<typeof vi.fn>
        }
      }
    ).api
    runApi.runPerformanceTestWorkflow.mockResolvedValueOnce({
      ok: false,
      submitted: 0,
      preparationRuns: 0,
      totalSubmitted: 0,
      message: 'Performance Test request 1 failed: 400 Bad Request — missing node KSamplerX'
    })

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()

    expect(runApi.stopComfyUI).toHaveBeenCalledWith('performance-test:workspace-install')
    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(wrapper.get('.performance-test__run').attributes('disabled')).toBeUndefined()
    const failure = wrapper.get('.performance-test__failure')
    expect(failure.text()).toContain("The test didn't finish")
    expect(failure.text()).toContain('missing node KSamplerX')
    expect(wrapper.get('.performance-test__run-label').text()).toBe(
      'cat-workflow.json on Workspace Install'
    )
    expect(wrapper.get('.performance-test__logs-section button').attributes('aria-expanded')).toBe(
      'true'
    )

    const launches = runApi.runAction.mock.calls.length
    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    expect(runApi.runAction).toHaveBeenCalledTimes(launches + 1)
    expect(wrapper.find('.performance-test__failure').exists()).toBe(false)
    expect(wrapper.get('.performance-test__median-summary').text()).toBe(
      'Median run · 5 measured · 0 failed'
    )
  })

  it('says the build is starting until it is ready, then counts the runs', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (
      window as unknown as {
        api: {
          runAction: ReturnType<typeof vi.fn>
          runPerformanceTestWorkflow: ReturnType<typeof vi.fn>
        }
      }
    ).api
    let finishLaunch!: (result: { ok: boolean }) => void
    runApi.runAction.mockReturnValueOnce(new Promise((resolve) => (finishLaunch = resolve)))
    runApi.runPerformanceTestWorkflow.mockReturnValueOnce(new Promise(() => {}))

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    expect(wrapper.get('.performance-test__progress-heading').text()).toBe('Starting the build…')
    expect(wrapper.find('.performance-test__progress-detail').exists()).toBe(false)

    finishLaunch({ ok: true })
    await flushPromises()
    expect(wrapper.get('.performance-test__progress-heading').text()).toBe('Run 1 of 6')
    expect(wrapper.get('.performance-test__progress-detail').text()).toBe('warm-up run')
  })

  it('ignores results that arrive after the test was stopped', async () => {
    const { wrapper } = await mountWithInstance()
    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')
    const runApi = (
      window as unknown as { api: { runPerformanceTestWorkflow: ReturnType<typeof vi.fn> } }
    ).api
    const successfulRun = runApi.runPerformanceTestWorkflow.getMockImplementation()!
    let deliverLateResult!: () => Promise<void>
    runApi.runPerformanceTestWorkflow.mockImplementationOnce(
      (...args: unknown[]) =>
        new Promise((resolve) => {
          deliverLateResult = async () => resolve(await successfulRun(...args))
        })
    )
    const telemetryEvents = captureTelemetry()

    await wrapper.get('.performance-test__run').trigger('click')
    await flushPromises()
    await wrapper.get('.performance-test__stop').trigger('click')
    await flushPromises()
    await deliverLateResult()
    await flushPromises()

    expect(wrapper.find('.performance-test__stop').exists()).toBe(false)
    expect(wrapper.find('.performance-test__summary').exists()).toBe(false)
    expect(wrapper.find('.performance-test__open-results').exists()).toBe(false)
    expect(wrapper.get('.performance-test__results').text()).toContain('No results yet')
    expect(
      telemetryEvents
        .map((event) => event.actionName)
        .filter((name) => name.startsWith('comfy.desktop.performance_test.'))
    ).toEqual(['comfy.desktop.performance_test.started', 'comfy.desktop.performance_test.stopped'])
  })

  it('keeps the model download visible when importing another workflow fails', async () => {
    const { wrapper, api } = await mountWithInstance()
    await chooseExampleWorkflow(wrapper)
    const importApi = (
      window as unknown as { api: { importPerformanceTestWorkflow: ReturnType<typeof vi.fn> } }
    ).api
    importApi.importPerformanceTestWorkflow.mockResolvedValueOnce({
      ok: false,
      message: 'This file is not an API workflow.'
    })

    await chooseWorkflowItem(wrapper, '.performance-test__import-workflow')

    expect(api.preparePerformanceTestExampleWorkflow).toHaveBeenCalled()
    expect(wrapper.get('.performance-test__workflow-error').text()).toBe(
      'This file is not an API workflow.'
    )
    const download = wrapper.get('.performance-test__example-download-bar')
    expect(download.attributes('aria-valuenow')).toBe('40')
    expect(wrapper.text()).toContain(downloading.message)
  })

  it('highlights the workflow control only while a file is dragged over it', async () => {
    window.history.replaceState({}, '', '/?panel=performance-test&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    const zone = wrapper.get('.performance-test__drop-zone')
    const trigger = wrapper.get('.performance-test__workflow-trigger').element
    const text = new DataTransfer()
    text.setData('text/plain', 'not a workflow')
    const file = dataTransferWith(new File(['{}'], 'workflow.json', { type: 'application/json' }))
    const drag = (
      type: string,
      dataTransfer: DataTransfer,
      relatedTarget?: EventTarget
    ): Promise<void> => {
      trigger.dispatchEvent(
        new DragEvent(type, { bubbles: true, cancelable: true, dataTransfer, relatedTarget })
      )
      return flushPromises()
    }

    await drag('dragenter', file)
    expect(zone.classes(), 'no drop target before a build is picked').not.toContain(
      'performance-test__drop-zone--dragging'
    )
    await drag('dragleave', file, document.body)

    await wrapper.get('.performance-test__build-trigger').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    ;(document.querySelector('.performance-test__build-option') as HTMLElement).dispatchEvent(
      new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })
    )
    await flushPromises()

    await drag('dragenter', text)
    expect(zone.classes()).not.toContain('performance-test__drop-zone--dragging')

    await drag('dragenter', file)
    expect(zone.classes()).toContain('performance-test__drop-zone--dragging')

    await drag('dragleave', file, zone.element)
    expect(zone.classes()).toContain('performance-test__drop-zone--dragging')

    await drag('dragleave', file, document.body)
    expect(zone.classes()).not.toContain('performance-test__drop-zone--dragging')
  })

  it('returns to the underlying body when a takeover emits close', async () => {
    window.history.replaceState({}, '', '/?panel=new-install&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('close')
    await flushPromises()
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
  })

  it('renders the track takeover when initialised with panel=track', async () => {
    window.history.replaceState({}, '', '/?panel=track&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="track-modal"]').exists()).toBe(true)
  })

  it('renders the load-snapshot takeover when initialised with panel=load-snapshot', async () => {
    window.history.replaceState({}, '', '/?panel=load-snapshot&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="load-snapshot-modal"]').exists()).toBe(true)
  })

  it('no longer knows the removed quick-install panel', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)

    const events = captureTelemetry()
    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'quick-install' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)
    expect(events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')).toHaveLength(
      0
    )
  })

  it.each([
    { panel: 'track', selector: '[data-testid="track-modal"]', name: 'TrackModal' },
    {
      panel: 'load-snapshot',
      selector: '[data-testid="load-snapshot-modal"]',
      name: 'LoadSnapshotModal'
    },
    {
      panel: 'new-install',
      selector: '[data-testid="new-install-modal"]',
      name: 'InstallWizardModal'
    }
  ])(
    "IPCs closeCurrentPanel when the $panel takeover dismisses, so main's activePanel resets and the file menu can re-open it",
    async ({ panel, selector, name }) => {
      window.history.replaceState({}, '', `/?panel=${panel}&firstUseCompleted=true`)
      const wrapper = mountPanel()
      await flushPromises()
      expect(wrapper.find(selector).exists()).toBe(true)

      const closeCurrentPanel = (
        window as unknown as {
          api: { closeCurrentPanel: ReturnType<typeof vi.fn> }
        }
      ).api.closeCurrentPanel
      expect(closeCurrentPanel).not.toHaveBeenCalled()

      await wrapper.findComponent({ name }).vm.$emit('close')
      await flushPromises()

      expect(closeCurrentPanel).toHaveBeenCalledTimes(1)
      expect(wrapper.find(selector).exists()).toBe(false)
    }
  )

  it('does NOT auto-mount the first-use takeover when firstUseCompleted is true', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
  })

  it('auto-mounts the first-use takeover and suppresses the chooser body when firstUseCompleted is false', async () => {
    mockState.settings.firstUseCompleted = false
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(false)
  })

  it('Install on Set up lands on Home with the build installing there, not behind a progress screen', async () => {
    mockState.settings.firstUseCompleted = false
    mockState.installations = [
      { id: 'cloud-id', name: 'Comfy Cloud', sourceLabel: 'Cloud', sourceCategory: 'cloud' }
    ]
    const api = (window as unknown as { api: Record<string, unknown> }).api
    const installInstance = vi.fn(() => {
      mockState.installationsChangedCallbacks.forEach((cb) => cb())
      return new Promise(() => {})
    })
    let reportInstallProgress!: (data: ProgressData) => void
    Object.assign(api, {
      getDiskSpace: vi.fn(async () => ({ free: 400 * 1024 ** 3, total: 1000 * 1024 ** 3 })),
      buildInstallation: vi.fn(async () => ({ sourceId: 'standalone', sourceCategory: 'local' })),
      getUniqueName: vi.fn(async (name: string) => name),
      addInstallation: vi.fn(async (data: Record<string, unknown>) => {
        const entry = { ...data, id: 'inst-new', name: String(data.name), sourceCategory: 'local' }
        mockState.installations = [...mockState.installations, entry as InstallationLike]
        return { ok: true, entry }
      }),
      installInstance,
      onInstallProgress: vi.fn((callback: (data: ProgressData) => void) => {
        reportInstallProgress = callback
        return () => {}
      })
    })
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('[data-testid="first-use-install"]').trigger('click')
    await flushPromises()

    expect(installInstance).toHaveBeenCalledWith('inst-new', true)
    expect(api.setSetting).toHaveBeenCalledWith('firstUseCompleted', true)
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="progress-modal"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="home-view"]').isVisible()).toBe(true)
    const card = wrapper.get('[data-testid="home-build-installing"]')
    expect(card.attributes('data-build-id')).toBe('inst-new')
    expect(wrapper.find('[data-testid="sidebar-create"]').exists()).toBe(false)

    reportInstallProgress({
      installationId: 'inst-new',
      phase: 'steps',
      steps: [
        { phase: 'download', label: 'Download' },
        { phase: 'extract', label: 'Extract' },
        { phase: 'setup', label: 'Set up environment' },
        { phase: 'update', label: 'Get the latest ComfyUI' }
      ]
    })
    reportInstallProgress({ installationId: 'inst-new', phase: 'setup', percent: 100 })
    await flushPromises()
    expect(card.get('[data-testid="home-build-status"]').text()).toBe('Installing ComfyUI · 90%')
    expect(card.text()).not.toContain('Set up environment')
    expect(card.get('[role="progressbar"]').attributes('aria-valuenow')).toBe('90')

    await card.trigger('click')
    await flushPromises()
    const dialog = () => document.body.querySelector('[data-testid="build-progress-dialog"]')
    expect(dialog()).not.toBeNull()
    expect(dialog()?.querySelector('[data-state="active"]')?.textContent).toContain(
      'Set up environment'
    )
    expect(wrapper.find('[data-testid="progress-modal"]').exists()).toBe(false)

    document.body.querySelector<HTMLButtonElement>('[data-testid="build-progress-close"]')!.click()
    await flushPromises()
    expect(dialog()).toBeNull()
    expect(wrapper.find('[data-testid="home-build-installing"]').exists()).toBe(true)
  })

  it('Save changes in Change returns to Set up with the saved setup, and Install there installs it', async () => {
    mockState.settings.firstUseCompleted = false
    mockState.installations = []
    const api = (window as unknown as { api: Record<string, unknown> }).api
    const installInstance = vi.fn(() => new Promise(() => {}))
    const buildInstallation = vi.fn(async () => ({
      sourceId: 'standalone',
      sourceCategory: 'local'
    }))
    const addInstallation = vi.fn(async (data: Record<string, unknown>) => {
      const entry = { ...data, id: 'inst-new', name: String(data.name), sourceCategory: 'local' }
      mockState.installations = [...mockState.installations, entry as InstallationLike]
      return { ok: true, entry }
    })
    Object.assign(api, {
      getDiskSpace: vi.fn(async () => ({ free: 400 * 1024 ** 3, total: 1000 * 1024 ** 3 })),
      buildInstallation,
      getUniqueName: vi.fn(async (name: string) => name),
      addInstallation,
      installInstance,
      onInstallProgress: vi.fn(() => () => {})
    })
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.get('[data-testid="first-use-version"]').text()).toBe('Stable')

    await wrapper.find('[data-testid="first-use-change"]').trigger('click')
    await flushPromises()
    const plan = {
      sourceId: 'standalone',
      selections: { release: { value: 'latest', label: 'Latest on GitHub' } },
      installRoot: '/Volumes/Studio',
      downloadBytes: 1024 ** 3,
      requiredBytes: 2 * 1024 ** 3,
      name: 'Studio'
    }
    const draft = { sourceKey: 'source-standalone', instName: 'Studio' }
    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('save-setup', {
      plan,
      draft
    })
    await flushPromises()

    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(false)
    expect(wrapper.get('[data-testid="first-use-version"]').text()).toBe('Latest on GitHub')
    expect(addInstallation).not.toHaveBeenCalled()
    expect(api.setSetting).not.toHaveBeenCalledWith('firstUseCompleted', true)

    installWizardOpen.mockClear()
    await wrapper.find('[data-testid="first-use-change"]').trigger('click')
    await flushPromises()
    expect(installWizardOpen).toHaveBeenCalledWith(
      expect.objectContaining({ cameFromSetup: true, restore: draft })
    )
    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('back-to-setup')
    await flushPromises()
    expect(wrapper.get('[data-testid="first-use-version"]').text()).toBe('Latest on GitHub')

    await wrapper.find('[data-testid="first-use-install"]').trigger('click')
    await flushPromises()

    expect(buildInstallation).toHaveBeenCalledWith('standalone', {
      release: { value: 'latest', label: 'Latest on GitHub' }
    })
    expect(addInstallation).toHaveBeenCalledWith(
      expect.objectContaining({ name: 'Studio', installPath: '/Volumes/Studio' })
    )
    expect(installInstance).toHaveBeenCalledWith('inst-new', true)
    expect(api.setSetting).toHaveBeenCalledWith('firstUseCompleted', true)
    expect(wrapper.get('[data-testid="home-build-installing"]').attributes('data-build-id')).toBe(
      'inst-new'
    )
  })

  it('marks firstUseCompleted=true on returning-user complete-skip WITHOUT auto-launching cloud', async () => {
    mockState.settings.firstUseCompleted = false
    mockState.installations = [
      { id: 'cloud-id', name: 'Comfy Cloud', sourceLabel: 'Cloud', sourceCategory: 'cloud' },
      SAMPLE_INSTALL
    ]
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()
    const api = (
      window as unknown as {
        api: {
          setSetting: ReturnType<typeof vi.fn>
          getListActions: ReturnType<typeof vi.fn>
        }
      }
    ).api
    expect(api.setSetting).not.toHaveBeenCalledWith('firstUseCompleted', true)

    await wrapper.find('[data-testid="first-use-skip"]').trigger('click')
    await flushPromises()

    expect(api.setSetting).toHaveBeenCalledWith('firstUseCompleted', true)
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
    expect(api.getListActions).not.toHaveBeenCalled()
  })

  it('Change on Set up opens every install option and marks completion when that closes', async () => {
    mockState.settings.firstUseCompleted = false
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('[data-testid="first-use-change"]').trigger('click')
    await flushPromises()

    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(true)

    const setSetting = (
      window as unknown as {
        api: { setSetting: ReturnType<typeof vi.fn> }
      }
    ).api.setSetting
    expect(setSetting).not.toHaveBeenCalledWith('firstUseCompleted', true)

    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('close')
    await flushPromises()
    expect(setSetting).toHaveBeenCalledWith('firstUseCompleted', true)
  })

  it('returns to Set up with onboarding still pending when the install options close before the EULA is accepted', async () => {
    mockState.settings.firstUseCompleted = false
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()

    await wrapper.find('[data-testid="first-use-change-before-eula"]').trigger('click')
    await flushPromises()
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(true)

    await wrapper.findComponent({ name: 'InstallWizardModal' }).vm.$emit('close')
    await flushPromises()

    const setSetting = (
      window as unknown as {
        api: { setSetting: ReturnType<typeof vi.fn> }
      }
    ).api.setSetting
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(true)
    expect(wrapper.find('[data-testid="new-install-modal"]').exists()).toBe(false)
    expect(setSetting).not.toHaveBeenCalledWith('firstUseCompleted', true)
  })

  it('marks firstUseCompleted=true and closes the takeover when main fires the file-menu Skip Onboarding event', async () => {
    mockState.settings.firstUseCompleted = false
    window.history.replaceState({}, '', '/?panel=chooser')
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(true)

    const setSetting = (
      window as unknown as {
        api: { setSetting: ReturnType<typeof vi.fn> }
      }
    ).api.setSetting
    expect(setSetting).not.toHaveBeenCalledWith('firstUseCompleted', true)

    expect(mockState.firstUseSkipCallbacks.length).toBeGreaterThan(0)
    mockState.firstUseSkipCallbacks.forEach((cb) => cb())
    await flushPromises()

    expect(setSetting).toHaveBeenCalledWith('firstUseCompleted', true)
    expect(wrapper.find('[data-testid="first-use-takeover"]').exists()).toBe(false)
    expect(wrapper.find('[data-testid="chooser-view"]').exists()).toBe(true)
  })

  it('emits comfy.desktop.feedback.opened with the originating source and passes feedback metadata to Typeform', async () => {
    mountPanel()
    await flushPromises()

    interface TelemetryEvent {
      actionName: string
      context?: { source?: string }
    }
    const telemetryEvents: TelemetryEvent[] = []
    const listener = (e: Event): void => {
      telemetryEvents.push((e as CustomEvent<TelemetryEvent>).detail)
    }
    window.addEventListener('launcher-telemetry-action', listener)

    expect(mockState.openFeedbackCallbacks.length).toBeGreaterThan(0)
    mockState.openFeedbackCallbacks.forEach((cb) => cb({ source: 'titlebar' }))
    await flushPromises()
    mockState.openFeedbackCallbacks.forEach((cb) => cb({ source: 'menu' }))
    await flushPromises()

    window.removeEventListener('launcher-telemetry-action', listener)

    const feedbackTelemetry = telemetryEvents.filter(
      (e) => e.actionName === 'comfy.desktop.feedback.opened'
    )
    expect(feedbackTelemetry.map((e) => e.context?.source)).toEqual(['titlebar', 'menu'])
    expect(createFeedbackWidget).toHaveBeenCalledWith(
      'VhOXmuaL',
      expect.objectContaining({
        container: document.querySelector('[data-testid="feedback-widget"]'),
        hidden: { ver: '0.5.0', platform: expect.any(String) }
      })
    )
  })

  it('keeps the comfy-lifecycle body when a panel-switch IPC event re-confirms it', async () => {
    const wrapper = mountPanel()
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)

    mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
    await flushPromises()
    expect(wrapper.find('[data-testid="comfy-lifecycle"]').exists()).toBe(true)
  })

  it('opens the instance picker (expanded, Update tab) and auto-fires update when a panel-trigger-overlay install-update event arrives', async () => {
    mountPanel()
    await flushPromises()
    const api = (window as unknown as { api: { openInstancePicker: ReturnType<typeof vi.fn> } }).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'install-update', installationId: 'test-id' })
    )
    await flushPromises()

    expect(api.openInstancePicker).toHaveBeenCalledTimes(1)
    expect(api.openInstancePicker).toHaveBeenCalledWith({
      installationId: 'test-id',
      initialTab: 'update',
      autoAction: 'update-comfyui'
    })
  })

  it('preserves restart intent when a chooser host relaunches a booting instance', async () => {
    window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
    const api = (
      window as unknown as {
        api: {
          getRunningInstances: ReturnType<typeof vi.fn>
          getListActions: ReturnType<typeof vi.fn>
          getSetting: ReturnType<typeof vi.fn>
          runAction: ReturnType<typeof vi.fn>
        }
      }
    ).api
    api.getRunningInstances.mockResolvedValueOnce([
      {
        installationId: 'other-id',
        installationName: 'Other Install',
        mode: 'window'
      }
    ])
    api.getListActions.mockResolvedValueOnce([
      {
        id: 'launch',
        label: 'Launch',
        style: 'primary',
        showProgress: false
      }
    ])
    mountPanel()
    await flushPromises()
    api.getSetting.mockClear()

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'picker-pick-install', installationId: 'test-id', isRestart: true })
    )
    await flushPromises()

    expect(api.getListActions).toHaveBeenCalledWith('test-id')
    expect(api.runAction).toHaveBeenCalledWith('test-id', 'launch')
    expect(api.getSetting).not.toHaveBeenCalledWith('warnBeforeRunningMultipleInstances')
  })

  it('opens the instance picker on the Config tab when a panel-trigger-overlay open-settings event arrives with tab=comfy', async () => {
    mountPanel()
    await flushPromises()
    const api = (
      window as unknown as {
        api: {
          openInstancePicker: ReturnType<typeof vi.fn>
          openGlobalSettings: ReturnType<typeof vi.fn>
        }
      }
    ).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'open-settings', settingsTab: 'comfy' })
    )
    await flushPromises()

    expect(api.openInstancePicker).toHaveBeenCalledTimes(1)
    expect(api.openInstancePicker).toHaveBeenCalledWith({
      installationId: 'test-id',
      initialTab: 'config'
    })
    expect(api.openGlobalSettings).not.toHaveBeenCalled()
  })

  it('opens global settings when a panel-trigger-overlay open-settings event arrives with tab=global', async () => {
    mountPanel()
    await flushPromises()
    const api = (
      window as unknown as {
        api: {
          openInstancePicker: ReturnType<typeof vi.fn>
          openGlobalSettings: ReturnType<typeof vi.fn>
        }
      }
    ).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'open-settings', settingsTab: 'global' })
    )
    await flushPromises()

    expect(api.openGlobalSettings).toHaveBeenCalledTimes(1)
    expect(api.openInstancePicker).not.toHaveBeenCalled()
  })

  it('opens global settings on its Storage tab when open-settings arrives with tab=global-storage', async () => {
    mountPanel()
    await flushPromises()
    const api = (
      window as unknown as {
        api: {
          openInstancePicker: ReturnType<typeof vi.fn>
          openGlobalSettings: ReturnType<typeof vi.fn>
        }
      }
    ).api

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'open-settings', settingsTab: 'global-storage' })
    )
    await flushPromises()

    expect(api.openGlobalSettings).toHaveBeenCalledTimes(1)
    expect(api.openGlobalSettings).toHaveBeenCalledWith('storage')
    expect(api.openInstancePicker).not.toHaveBeenCalled()
  })

  it('shows the "Desktop update ready" confirm modal when a restart-prompt event arrives, and installs on confirm', async () => {
    mockModal.confirm.mockResolvedValueOnce(true)
    mountPanel()
    await flushPromises()

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'app-update-restart-prompt', version: '1.2.3' })
    )
    await flushPromises()

    expect(mockModal.confirm).toHaveBeenCalledTimes(1)
    expect(mockModal.confirm.mock.calls[0]?.[0]).toMatchObject({
      title: 'Comfy Desktop v1.2.3 is ready',
      confirmLabel: 'Update & restart'
    })
    expect(mockState.installUpdate).toHaveBeenCalledTimes(1)
  })

  it('does not install when the restart-prompt confirm modal is cancelled', async () => {
    mockModal.confirm.mockResolvedValueOnce(false)
    mountPanel()
    await flushPromises()

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'app-update-restart-prompt', version: '1.2.3' })
    )
    await flushPromises()

    expect(mockModal.confirm).toHaveBeenCalledTimes(1)
    expect(mockState.installUpdate).not.toHaveBeenCalled()
  })

  it('shows the "Desktop update available" confirm modal when a download-prompt event arrives, and downloads on confirm', async () => {
    mockModal.confirm.mockResolvedValueOnce(true)
    mountPanel()
    await flushPromises()

    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'app-update-download-prompt', version: '1.2.3' })
    )
    await flushPromises()

    expect(mockModal.confirm).toHaveBeenCalledTimes(1)
    expect(mockModal.confirm.mock.calls[0]?.[0]).toMatchObject({
      title: 'Desktop update available',
      confirmLabel: 'Download'
    })
    expect(mockState.downloadUpdate).toHaveBeenCalledTimes(1)
  })

  it('auto-shows the restart prompt when onAppUpdatePromptRestart fires (auto-off post-download)', async () => {
    mockModal.confirm.mockResolvedValueOnce(true)
    mountPanel()
    await flushPromises()

    mockState.appUpdatePromptRestartCallbacks.forEach((cb) => cb({ version: '1.2.3' }))
    await flushPromises()

    expect(mockModal.confirm).toHaveBeenCalledTimes(1)
    expect(mockModal.confirm.mock.calls[0]?.[0]).toMatchObject({
      title: 'Comfy Desktop v1.2.3 is ready'
    })
    expect(mockState.installUpdate).toHaveBeenCalledTimes(1)
  })

  it('shows an alert modal when onAppUpdateUserActionFailed fires', async () => {
    mountPanel()
    await flushPromises()

    mockState.appUpdateUserActionFailedCallbacks.forEach((cb) => cb({ message: 'network down' }))
    await flushPromises()

    expect(mockModal.alert).toHaveBeenCalledTimes(1)
    expect(mockModal.alert.mock.calls[0]?.[0]).toMatchObject({
      title: 'Desktop update error',
      message: 'network down'
    })
  })

  it('ignores install-update events for another known installation', async () => {
    mockState.installations = [
      SAMPLE_INSTALL,
      { ...SAMPLE_INSTALL, id: 'someone-else', name: 'Other Install' }
    ]
    mountPanel()
    await flushPromises()
    const api = (window as unknown as { api: { openInstancePicker: ReturnType<typeof vi.fn> } }).api
    mockState.panelTriggerOverlayCallbacks.forEach((cb) =>
      cb({ kind: 'install-update', installationId: 'someone-else' })
    )
    await flushPromises()
    expect(api.openInstancePicker).not.toHaveBeenCalled()
  })

  describe('telemetry', () => {
    it('fires comfy.desktop.install.flow.opened with entrypoint=chooser when chooser empty-state CTA fires', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      const wrapper = mountPanel()
      await flushPromises()
      await showBuilds(wrapper)
      const events = captureTelemetry()
      await wrapper.find('[data-testid="chooser-new-install"]').trigger('click')
      await flushPromises()
      const flowEvents = events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
      expect(flowEvents).toHaveLength(1)
      expect(flowEvents[0].context).toMatchObject({
        flow: 'new_install',
        entrypoint: 'chooser'
      })
    })

    it('fires comfy.desktop.install.flow.opened with entrypoint=titlebar for a panel-switch IPC', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      mountPanel()
      await flushPromises()
      const events = captureTelemetry()
      mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'track' }))
      await flushPromises()
      const flowEvents = events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
      expect(flowEvents).toHaveLength(1)
      expect(flowEvents[0].context).toMatchObject({
        flow: 'track_existing',
        entrypoint: 'titlebar'
      })
    })

    it('maps each FlowComponent to its legacy flow string', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      mountPanel()
      await flushPromises()
      const events = captureTelemetry()
      const cases: { panel: string; flow: string }[] = [
        { panel: 'new-install', flow: 'new_install' },
        { panel: 'track', flow: 'track_existing' },
        { panel: 'load-snapshot', flow: 'load_snapshot' }
      ]
      for (const { panel } of cases) {
        mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel }))
        await flushPromises()
        const open = events
          .filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
          .pop()
        useOverlay().current.value = null
        await flushPromises()
        expect(open?.context?.flow, `panel=${panel}`).toBe(
          cases.find((c) => c.panel === panel)?.flow
        )
      }
    })

    it('fires comfy.desktop.install.flow.opened with entrypoint=url when the URL initial panel is a flow', async () => {
      const events = captureTelemetry()
      window.history.replaceState({}, '', '/?panel=load-snapshot&firstUseCompleted=true')
      mountPanel()
      await flushPromises()
      const flowEvents = events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
      expect(flowEvents).toHaveLength(1)
      expect(flowEvents[0].context).toMatchObject({
        flow: 'load_snapshot',
        entrypoint: 'url'
      })
    })

    it('fires comfy.desktop.install.flow.opened with entrypoint=first_use when Set up opens Change', async () => {
      mockState.settings.firstUseCompleted = false
      window.history.replaceState({}, '', '/?panel=chooser')
      const wrapper = mountPanel()
      await flushPromises()
      const events = captureTelemetry()
      await wrapper.find('[data-testid="first-use-change"]').trigger('click')
      await flushPromises()
      const flowEvents = events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
      expect(flowEvents).toHaveLength(1)
      expect(flowEvents[0].context).toMatchObject({
        flow: 'new_install',
        entrypoint: 'first_use'
      })
    })

    it('does NOT fire comfy.desktop.view.opened when a panel-switch IPC re-confirms the active body panel', async () => {
      mountPanel()
      await flushPromises()
      const events = captureTelemetry()
      mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'comfy-lifecycle' }))
      await flushPromises()
      expect(events.filter((e) => e.actionName === 'comfy.desktop.view.opened')).toHaveLength(0)
    })

    it('does NOT fire comfy.desktop.install.flow.opened when openFlowTakeover is rejected by an in-flight Tier 2 op', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      mountPanel()
      await flushPromises()
      useOverlay().current.value = {
        kind: 'progress',
        installationId: 'test-id',
        operationName: 'install',
        onCancel: () => {}
      }
      const events = captureTelemetry()
      mockState.panelSwitchCallbacks.forEach((cb) => cb({ panel: 'new-install' }))
      await flushPromises()
      expect(
        events.filter((e) => e.actionName === 'comfy.desktop.install.flow.opened')
      ).toHaveLength(0)
    })
  })

  describe('window close consult', () => {
    it('defers an install-backed ✕ to main when no overlay is open (no renderer modal)', async () => {
      mountPanel()
      await flushPromises()

      mockState.closeRequestCallbacks.forEach((cb) => cb({ requestId: 'req-1' }))
      await flushPromises()

      expect(mockModal.confirm).not.toHaveBeenCalled()
      const api = (window as unknown as { api: { respondCloseRequest: ReturnType<typeof vi.fn> } })
        .api
      expect(api.respondCloseRequest).toHaveBeenCalledWith({ requestId: 'req-1', defer: true })
    })

    it('defers a dashboard ✕ to main as well (no renderer modal)', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      mountPanel()
      await flushPromises()

      mockState.closeRequestCallbacks.forEach((cb) => cb({ requestId: 'req-2' }))
      await flushPromises()

      expect(mockModal.confirm).not.toHaveBeenCalled()
      const api = (window as unknown as { api: { respondCloseRequest: ReturnType<typeof vi.fn> } })
        .api
      expect(api.respondCloseRequest).toHaveBeenCalledWith({ requestId: 'req-2', defer: true })
    })

    it('asks before closing while an app is still making something, and keeps the window on Cancel', async () => {
      window.history.replaceState({}, '', '/?panel=chooser&firstUseCompleted=true')
      vi.mocked(window.api.listApps).mockResolvedValue([
        { id: 'cutout', title: 'Remove Background', description: '', covers: [] }
      ])
      const wrapper = mountPanel()
      await flushPromises()
      await wrapper.get('[data-testid="app-sidebar-apps"]').trigger('click')
      await flushPromises()
      reportRuns(['cutout'])
      const dialogButton = (testId: string) =>
        document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

      mockState.closeRequestCallbacks.forEach((cb) => cb({ requestId: 'req-3' }))
      await vi.waitFor(() => expect(dialogButton('base-alert-action')).not.toBeNull())

      expect(document.body.textContent).toContain('Close anyway?')
      expect(document.body.textContent).toContain('Remove Background is still making something.')
      expect(dialogButton('base-alert-action')!.textContent?.trim()).toBe('Close')
      dialogButton('base-alert-close-icon')!.click()
      await flushPromises()

      expect(window.api.respondCloseRequest).toHaveBeenCalledWith({
        requestId: 'req-3',
        cleared: false
      })
    })

    it('counts the apps still making something, and goes on closing on Close', async () => {
      mountPanel()
      await flushPromises()
      reportRuns(['cutout', 'upscale'], ['hdr'])
      const dialogButton = (testId: string) =>
        document.querySelector<HTMLElement>(`[data-testid="${testId}"]`)

      mockState.closeRequestCallbacks.forEach((cb) => cb({ requestId: 'req-4' }))
      await vi.waitFor(() => expect(dialogButton('base-alert-action')).not.toBeNull())

      expect(document.body.textContent).toContain('2 apps are still making something.')
      dialogButton('base-alert-action')!.click()
      await flushPromises()

      expect(window.api.respondCloseRequest).toHaveBeenCalledWith({
        requestId: 'req-4',
        defer: true
      })
    })
  })
})

describe('PanelApp home tour', () => {
  let replayChanged: (state: { id: number; pending: boolean; finished: boolean }) => void = () => {}
  let showHomePage: () => void = () => {}

  function homeTour(): HTMLElement | null {
    return document.querySelector<HTMLElement>('[data-testid="home-tour"]')
  }

  function mountWithTour(
    settings: Record<string, unknown> = {},
    query = 'panel=chooser&firstUseCompleted=true'
  ) {
    setActivePinia(createPinia())
    __resetLauncherPrefsForTest()
    __resetHomeTourForTest()
    useOverlay().current.value = null
    mockModal.state.visible = false
    const state = installMockApi({
      installations: [SAMPLE_INSTALL],
      settings: { homeTourAudience: 'new', ...settings }
    })
    Object.assign(window.api, {
      onShowHomePage: vi.fn((cb: () => void) => {
        showHomePage = cb
        return () => {}
      }),
      getHomeTourReplay: vi.fn(async () => ({ id: 0, pending: false })),
      finishHomeTour: vi.fn(async () => {}),
      onHomeTourReplayChanged: vi.fn(
        (cb: (state: { id: number; pending: boolean; finished: boolean }) => void) => {
          replayChanged = cb
          return () => {}
        }
      )
    })
    window.history.replaceState({}, '', `/?${query}`)
    const wrapper = mountPanel()
    return { wrapper, state }
  }

  afterEach(() => {
    mockModal.state.visible = false
    useDialogs().cancel()
    closeDeployToCloud()
    __resetHomeTourForTest()
  })

  it('shows the tour on Home when nothing else is open', async () => {
    mountWithTour()
    await expect.poll(homeTour).not.toBeNull()
  })

  it('waits while Send feedback is open', async () => {
    const { state } = mountWithTour()
    await expect.poll(homeTour).not.toBeNull()

    for (const cb of state.openFeedbackCallbacks) cb({ source: 'titlebar' })
    await expect.poll(homeTour).toBeNull()
  })

  it('waits while a confirm dialog is open', async () => {
    mountWithTour()
    await expect.poll(homeTour).not.toBeNull()

    mockModal.state.visible = true
    await expect.poll(homeTour).toBeNull()
    mockModal.state.visible = false
    await expect.poll(homeTour).not.toBeNull()
  })

  it('tells the tour that a dialog, not a highlighted click, took Home away', async () => {
    const { wrapper } = mountWithTour()
    await expect.poll(homeTour).not.toBeNull()
    expect(wrapper.findComponent(HomeTour).props('interrupted')).toBe(false)

    mockModal.state.visible = true
    await flushPromises()

    expect(wrapper.findComponent(HomeTour).props('interrupted')).toBe(true)
  })

  it('steps aside while Deploy to Cloud is open', async () => {
    const { wrapper } = mountWithTour()
    await expect.poll(homeTour).not.toBeNull()

    openDeployToCloud({ id: 'inst-1', name: 'ComfyUI', installPath: '/x' } as Installation)
    await expect.poll(homeTour).toBeNull()
    expect(wrapper.findComponent(HomeTour).props('interrupted')).toBe(true)

    closeDeployToCloud()
    await expect.poll(homeTour).not.toBeNull()
  })

  it('waits while a prompt or alert dialog is open', async () => {
    mountWithTour()
    await expect.poll(homeTour).not.toBeNull()

    void useDialogs().alert({ title: 'Update ready', message: 'Restart to update.' })
    await expect.poll(homeTour).toBeNull()
  })

  it('waits while a takeover is open', async () => {
    mountWithTour()
    await expect.poll(homeTour).not.toBeNull()

    useOverlay().current.value = { kind: 'takeover', component: 'track' }
    await expect.poll(homeTour).toBeNull()
  })

  it('does not show once the tour is done', async () => {
    mountWithTour({ homeTourDone: true })
    await flushPromises()
    await expect.poll(() => useHomeTour().loaded.value).toBe(true)
    await flushPromises()

    expect(homeTour()).toBeNull()
  })

  it('shows the Home page when main brings this dashboard forward for a replay', async () => {
    const { wrapper } = mountWithTour({ homeTourDone: true })
    await expect.poll(() => useHomeTour().loaded.value).toBe(true)
    await wrapper.get('[data-testid="app-sidebar-assets"]').trigger('click')
    await flushPromises()
    replayChanged({ id: 1, pending: true, finished: false })
    await flushPromises()
    expect(homeTour()).toBeNull()

    showHomePage()

    await expect.poll(() => vi.mocked(window.api.navigatePanel).mock.calls).toContainEqual(['home'])
    await expect.poll(homeTour).not.toBeNull()
  })
})
