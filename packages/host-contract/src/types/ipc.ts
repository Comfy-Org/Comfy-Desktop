/// <reference types="node" />
import type { DesktopHomeAction } from './comfyDesktopHost'
import type { LocalSharing } from './localSharing'
import type { FirstUseMode } from '../shared/firstUseMode'
import type { CustomNodeSearchResult } from '../shared/customNodeSearch'
import type { GpuTier } from '../shared/gpuTier'
import type { AppTags } from '../shared/appTags'
import type { NewWindowDashboardPage } from '../shared/dashboardPages'
import type { DeployFailureReason } from '../shared/deployFailureReason'
export type { FirstUseMode }
import type { PlatformSettingsPage } from '../shared/platformSettings'
export type { PlatformSettingsPage }
import type {
  CatalogSearchVisibility,
  CatalogTemplateKind,
  CatalogWorkflowHardware,
  TemplateSearchAgentCreateHit,
  TemplateSearchAnswer,
  TemplateSearchAppHit,
  TemplateSearchArm,
  TemplateSearchAvailability,
  TemplateSearchBadHwFitMode,
  TemplateSearchBadgeId,
  TemplateSearchCandidate,
  TemplateSearchConfig,
  TemplateSearchEngine,
  TemplateSearchEventName,
  TemplateSearchFallbackReason,
  TemplateSearchFilterMode,
  TemplateSearchHardwareBadge,
  TemplateSearchHardwareProvenance,
  TemplateSearchHit,
  TemplateSearchInput,
  TemplateSearchItemHit,
  TemplateSearchLaunchKind,
  TemplateSearchLegalAction,
  TemplateSearchMetrics,
  TemplateSearchMode,
  TemplateSearchOfferReason,
  TemplateSearchPopoverLayout,
  TemplateSearchPromptPrefill,
  TemplateSearchPromptTarget,
  TemplateSearchQueryOptions,
  TemplateSearchResponse,
  TemplateSearchResult,
  TemplateSearchSessionOutcome,
  TemplateSearchSpeedTier,
  TemplateSearchSubgraphPromptTarget,
  TemplateSearchSurface,
  TemplateSearchUnavailableReason,
  TemplateSearchWorkflowHit
} from '../shared/templateSearch'
export type {
  CatalogSearchVisibility,
  CatalogTemplateKind,
  CatalogWorkflowHardware,
  TemplateSearchAgentCreateHit,
  TemplateSearchAnswer,
  TemplateSearchAppHit,
  TemplateSearchArm,
  TemplateSearchAvailability,
  TemplateSearchBadHwFitMode,
  TemplateSearchBadgeId,
  TemplateSearchCandidate,
  TemplateSearchConfig,
  TemplateSearchEngine,
  TemplateSearchEventName,
  TemplateSearchFallbackReason,
  TemplateSearchFilterMode,
  TemplateSearchHardwareBadge,
  TemplateSearchHardwareProvenance,
  TemplateSearchHit,
  TemplateSearchInput,
  TemplateSearchItemHit,
  TemplateSearchLaunchKind,
  TemplateSearchLegalAction,
  TemplateSearchMetrics,
  TemplateSearchMode,
  TemplateSearchOfferReason,
  TemplateSearchPopoverLayout,
  TemplateSearchPromptPrefill,
  TemplateSearchPromptTarget,
  TemplateSearchQueryOptions,
  TemplateSearchResponse,
  TemplateSearchResult,
  TemplateSearchSessionOutcome,
  TemplateSearchSpeedTier,
  TemplateSearchSubgraphPromptTarget,
  TemplateSearchSurface,
  TemplateSearchUnavailableReason,
  TemplateSearchWorkflowHit
}

import type {
  AuthStatus,
  Workspace,
  WorkspaceSwitchFailure,
  WorkspaceSwitchIntent,
  WorkspaceSwitchStatus
} from './cloudAuth'
export type {
  AuthStatus,
  Workspace,
  WorkspaceSwitchFailure,
  WorkspaceSwitchIntent,
  WorkspaceSwitchStatus
}

import type { BetaActivationNotice } from './betaActivationNotice'
export type { BetaActivationNotice }

import type { KnownSettingKey, KnownSettings } from './settings'
import type {
  ComfyDesktopMachine,
  ComfyDesktopOpenInComfy,
  ComfyDesktopRun
} from './comfyDesktopBridge'

export interface CoachmarkBeakPayload {
  beakFraction: number
  cardCentreInView: number | null
}

export type DevPlatformBuildState =
  | 'installable'
  | 'no-build'
  | 'platform-mismatch'
  | 'needs-desktop-update'
  | 'installed'
  | 'update-available'

export interface DevPlatformBuildTarget {
  artifactId: string
  releaseVersion: number
  os: 'linux' | 'windows' | 'mac'
  gpu: 'nvidia' | 'amd' | 'cpu' | 'mps'
  accelVariant: string
  recommended: boolean
}

export interface DevPlatformBuild {
  id: string
  name: string
  description?: string
  createdBy?: string
  creatorName?: string
  version?: string
  comfyuiVersion?: string
  finishedAt?: string
  sizeBytes?: number
  numModels?: number
  numAllowedModels?: number
  numCustomNodes?: number
  updatedAt?: string
  state: DevPlatformBuildState
  blockedReason?: string
  targetOs?: string[]
  runsOnCloud?: boolean
  releaseTargets?: DevPlatformBuildTarget[]
  minDesktopVersion?: string
  installedVersion?: number
}

export type DevPlatformCloudBuildStatus =
  'running' | 'deploying' | 'starting' | 'stopping' | 'stopped' | 'failed'

export interface DevPlatformCloudBuild {
  deploymentId: string
  buildId: string
  name: string
  deploymentName?: string
  version?: number
  status: DevPlatformCloudBuildStatus
  updatedAt: string
}

export interface DevPlatformCloudBuildNode {
  name: string
  version?: string
}

export interface DevPlatformCloudBuildModel {
  type: string
  filename: string
}

export interface DevPlatformCloudBuildContents {
  customNodes: DevPlatformCloudBuildNode[]
  models: DevPlatformCloudBuildModel[]
}

export interface DevPlatformCloudBuildDeploymentSettings {
  gpu?: string
  region?: string
  minWorkers?: number
  maxWorkers?: number
  keepWarmSeconds?: number
  startupArgs?: string[]
  editor?: boolean
}

export interface DevPlatformCloudBuildUpdate {
  releaseId: string
  version: number
}

export interface DevPlatformCloudBuildPendingUpdate {
  releaseId?: string
  version?: number
  failed?: boolean
}

export interface DevPlatformCloudBuildDetails {
  releaseId: string
  updateChecked: boolean
  pendingUpdate?: DevPlatformCloudBuildPendingUpdate
  comfyuiVersion?: string
  comfyuiCommit?: string
  torchVersion?: string
  cudaVersion?: string
  pythonVersion?: string
  spendCredits7d?: number
  canReadSpend?: boolean
  deployment: DevPlatformCloudBuildDeploymentSettings
  update?: DevPlatformCloudBuildUpdate
}

export type CloudBuildAction = 'start' | 'stop' | 'delete'

export type CloudBuildActionResult = { ok: true } | { ok: false; message: string }

export type PlatformPageTarget =
  { kind: 'build'; buildId: string } | { kind: 'deployment'; deploymentId: string }

export type AddFailureReason = 'location'

export interface InstallBuildResult {
  ok: boolean
  message?: string
  reason?: AddFailureReason
  entry?: { id: string; name: string }
}

export interface InstallBuildRequest {
  buildId: string
  artifactId?: string
  releaseVersion?: number
  name?: string
  installRoot?: string
}

export type AgentApp = 'claude' | 'codex'

export interface LocalBuildItem {
  name: string
  sizeBytes: number
  type: string
  lastUsedDaysAgo: number | null
  localChanges?: boolean
}

export type UnsupportedModelReason = 'folder-name' | 'file-name' | 'other'

export interface LocalBuildModel extends LocalBuildItem {
  unsupported?: UnsupportedModelReason
}

export interface LocalBuildContents {
  reviewId?: string
  comfyuiVersion: string
  baseSizeBytes: number
  nodes: LocalBuildItem[]
  models: LocalBuildModel[]
}

export interface DeployHandoff {
  workspace: { id: string; name: string }
  snapshotPath: string
}

export interface DeployFailure {
  ok: false
  message: string
  reason: DeployFailureReason
}

export type DeployHandoffResult = ({ ok: true } & DeployHandoff) | DeployFailure

export type PromoteLocalInstanceResult = { ok: true } | DeployFailure

export type Unsubscribe = () => void

export type Theme = 'system' | 'dark' | 'light'
export type ResolvedTheme = Exclude<Theme, 'system'>

export interface VersionStatRow {
  id: string
  label: string
  value: string
  title?: string
  highlight?: boolean
}

export interface VersionStatsValue {
  headline: string
  headlineHighlight?: boolean
  badge?: string | null
  badgeTone?: 'current' | 'update'
  rows: VersionStatRow[]
}

export type CloudUserTier = 'free' | 'paid' | 'unknown'

export interface PlanCredits {
  tier: string
  cents: number
  poolCredits: number | null
  refillsAt: string | null
  inactive?: boolean
}

export interface FreeRuns {
  left: number
  total: number
}

export interface CreditBreakdown {
  plan: PlanCredits | null
  topUpCents: number
  freeRuns?: FreeRuns
  planTier?: string
}

export type CreditBalanceState =
  | { status: 'signed_out' }
  | { status: 'loading' }
  | { status: 'ready'; cents: number; breakdown?: CreditBreakdown }
  | { status: 'restricted' }
  | { status: 'error' }

export interface Installation {
  id: string
  name: string
  sourceLabel: string
  sourceCategory: string
  workspaceId?: string
  version?: string
  statusTag?: { style: string; label: string; version?: string; detail?: string }
  installFailureSaved?: boolean
  seen?: boolean
  listPreview?: string
  launchMode?: string
  launchArgs?: string
  hasConsole?: boolean
  hasOutputFolder?: boolean
  savesToSharedOutput?: boolean
  installPath?: string
  status?: string
  lastLaunchedAt?: number
  lastLaunchedAtByCategory?: Record<string, number>
  lastStoppedAt?: number
  [key: string]: unknown
}

export type DashboardPage =
  | 'home'
  | 'workflows'
  | 'apps'
  | 'assets'
  | 'chooser'
  | 'staff-apps'
  | 'benchmarks'
  | 'performance-test'

export type AppBadgeStyle = 'crown' | 'chip' | 'label'

export interface AppBadgeWords {
  en: string
  'zh-CN'?: string
}

export interface AppBadge {
  id: string
  style: AppBadgeStyle
  text: AppBadgeWords
  description?: AppBadgeWords
}

export interface AppCover {
  url: string
  stillUrl: string | null
}

export interface AppCard {
  id: string
  title: string
  description: string
  covers: AppCover[]
  badges?: AppBadge[]
  coverPlayback?: 'always'
  resourceUid?: string | null
  workflowUid?: string | null
  openSource?: boolean
  outputType?: string | null
  inputModalities?: string[]
  taskCategory?: string | null
  aliases?: string[]
  sampleSearches?: string[]
  requiresHfAuth?: boolean
  hardware?: CatalogWorkflowHardware | null
}

export type HiddenAppReason = 'off' | 'draft' | 'hub_only' | 'unpublished'

export type HiddenAppPage = 'live' | 'missing' | 'unchecked'

export type HiddenAppOpening = 'draft' | 'hub'

export type HiddenAppStage = 'test' | 'staging' | 'production' | 'off'

export interface HiddenAppCard extends AppCard {
  reasons: HiddenAppReason[]
  page: HiddenAppPage
  stage: HiddenAppStage
  tags: AppTags
  opens?: HiddenAppOpening
}

export interface HiddenAppsList {
  apps: HiddenAppCard[]
  stale?: true
}

export type AppPageStatus = 'loading' | 'ready' | 'failed'

export type DraftAppRequest =
  | { kind: 'ask'; appId: string; token: string; title: string; message: string }
  | { kind: 'refused'; title: string; message: string }
  | { kind: 'open'; card: AppCard }

export type DraftAppPasteAnswer =
  { kind: 'asked' } | { kind: 'refused'; title: string; message: string }

export type AppRequestUsage = 'personal' | 'freelance' | 'inHouse' | 'building' | 'learning'

export type AppRequestTeam = 'aiStudio' | 'brand' | 'agency' | 'film' | 'game' | 'design' | 'other'

export interface AppRequest {
  usage: AppRequestUsage
  team: AppRequestTeam
  teamOther: string
  app: string
}

export interface AppRun {
  appId: string
  running: boolean
  finished: boolean
}

export interface RunningApp {
  id: string
  title: string
}

export interface TitleBarApps {
  running: RunningApp[]
  ready: RunningApp[]
}

export interface DraftClosingStop {
  appTitle: string
  closesDraft: true
}

export type AppSwitchStop = { appTitle: string; otherRuns: number } | DraftClosingStop

export interface AppOpenSearchAttribution {
  searchId?: string
  searchSessionId?: string
  searchArm?: 'control' | 'treatment'
  searchEngine?: string
  openSource?: string
  popoverLayout?: TemplateSearchPopoverLayout
  position?: number
  rank?: number
  resourceUid?: string
  templateId?: string
  recordType?: 'app' | 'workflow'
  fromPage?: string
  inputMethod?: string
  resultsToPickMs?: number
  sessionMs?: number
}

export interface ShowAppPageOptions {
  searchAttribution?: AppOpenSearchAttribution
}

export interface AppPagePlacement {
  x: number
  y: number
  width: number
  height: number
  cornerRadius: number
  justOpened?: boolean
  retry?: boolean
  focus?: boolean
  hidden?: boolean
  searchAttribution?: AppOpenSearchAttribution
}

export interface AppOutput {
  name: string
  mimeType: string
  bytes: Uint8Array<ArrayBuffer>
  tags: string[]
  workflow: boolean
  savedOn?: 'cloud' | 'computer'
  folder?: string
}

export interface AppOutputs {
  items: AppOutput[]
  index: number
}

export interface AppOutputAction {
  action: 'download' | 'open-workflow' | 'show-in-folder'
  index: number
}

export interface CatalogWorkflowMedia {
  url: string
  kind: 'image' | 'video'
  width: number | null
  height: number | null
}

export type CatalogWorkflowLicense = 'open-source' | 'partner'

export type CatalogWorkflowMakes = 'picture' | 'video' | 'sound' | '3d' | 'text'

export type CatalogWorkflowInputKind = 'image' | 'video' | 'audio' | '3d'

export interface CatalogWorkflowCollection {
  title: string
  useCase: boolean
}

export interface CatalogWorkflow {
  id: string
  title: string
  description: string
  thumbnailUrl: string | null
  canOpenLocal: boolean
  canOpenCloud: boolean
  minComfyUIVersion: string | null
  hubUrl: string
  longDescription: string | null
  author: string | null
  generationType: string | null
  useCases: string[]
  models: string[]
  uses: number | null
  license: CatalogWorkflowLicense | null
  publishedAt: string | null
  media: CatalogWorkflowMedia[]
  tutorialUrl: string | null
  badges?: AppBadge[]
  makes?: CatalogWorkflowMakes
  inputKinds?: Partial<Record<CatalogWorkflowInputKind, number>>
  downloadBytes?: number
  curatorRank?: number
  collection?: CatalogWorkflowCollection
  templateName?: string | null
  templateKind?: CatalogTemplateKind | null
  isApp?: boolean
  searchVisibility?: CatalogSearchVisibility | null
  taskCategory?: string | null
  aliases?: string[]
  sampleSearches?: string[]
  requiresHfAuth?: boolean
  reliabilityDemoted?: boolean
  hardware?: CatalogWorkflowHardware | null
}

export interface RecentWorkflow {
  id: string
  title: string
  path: string
  installationId: string
  buildName: string
  where: 'local' | 'cloud'
  modifiedAt: number
  workspaceId: string
  account: string
}

export type RecentWorkflowOpen = Pick<
  RecentWorkflow,
  'installationId' | 'path' | 'workspaceId' | 'account'
>

export interface CatalogWorkflowModel {
  filename: string
  directory: string
  sizeBytes: number | null
  gatedRepoUrl?: string
}

export interface CatalogWorkflowInput {
  filename: string
  mediaType: 'image' | 'video' | 'audio'
  sizeBytes: number | null
  previewUrl: string
}

export interface CatalogWorkflowNeeds {
  graph: Record<string, unknown> | null
  models: CatalogWorkflowModel[]
  inputs: CatalogWorkflowInput[]
  inputs3d: number
  missingByBuild: Record<string, string[]>
  missingInputsByBuild: Record<string, string[]>
  modelsFolderByBuild?: Record<string, ModelsFolder>
}

export interface ModelsFolder {
  path: string
  shared: boolean
}

export type BuildFolder = 'models' | 'input' | 'output' | 'custom-nodes'

export type CatalogWorkflowTarget = { where: 'cloud' } | { where: 'local'; build: string }

export interface CatalogWorkflowLaunchOptions {
  downloadMissing?: boolean
  searchId?: string | null
  searchSessionId?: string | null
  openSource?: string | null
  promptPrefill?: TemplateSearchPromptPrefill | null
}

export interface TemplateSearchElectronApi {
  getTemplateSearchConfig(): Promise<TemplateSearchConfig>
  getTemplateSearchAvailability(): Promise<TemplateSearchAvailability>
  prepareTemplateSearch(): Promise<TemplateSearchAvailability>
  downloadTemplateSearch(): Promise<TemplateSearchAvailability>
  onTemplateSearchAvailability(
    callback: (availability: TemplateSearchAvailability) => void
  ): Unsubscribe
  searchTemplates(
    query: string,
    options?: TemplateSearchQueryOptions | string | null
  ): Promise<TemplateSearchResponse>
}

export type CatalogWorkflowLaunch =
  ComfyDesktopOpenInComfy | { opened: false; error: ''; dismissed: true }

export interface CatalogWorkflowFile {
  directory: string
  filename: string
}

export type CatalogWorkflowFileDownload =
  | { downloaded: true }
  | { downloaded: false; error: string }
  | { downloaded: false; cancelled: true }

export interface CatalogWorkflowFileProgress extends CatalogWorkflowFile {
  id: string
  build: string
  percent: number
}

export type AssetKind = 'image' | 'video' | 'audio' | '3d'

export type CloudAssetLookup =
  { status: 'found'; asset: AssetSummary } | { status: 'absent' } | { status: 'incomplete' }

export interface AssetSummary {
  id: string
  name: string
  kind: AssetKind | null
  sizeBytes: number | null
  createdAt: string | null
  mimeType: string | null
  tags: string[]
  previewUrl: string | null
  thumbnailUrl: string | null
  width: number | null
  height: number | null
  durationSeconds: number | null
}

export type AssetOrder = 'newest' | 'oldest'

export interface CloudAssetPageRequest {
  offset: number
  after?: string
  limit: number
  order: AssetOrder
  kind?: AssetKind
  search?: string
}

export interface CloudAssetPage {
  assets: AssetSummary[]
  total: number | null
  totalIsLowerBound?: true
  nextCursor?: string
  scanLimit?: number
}

export interface LocalAssetPageRequest {
  offset: number
  limit: number
  order: AssetOrder
  kind?: AssetKind
  search?: string
}

export interface OutputFolderPaths {
  home: string
  shared: string | null
  ofBuild: Record<string, string>
}

export interface LocalAssetListing {
  assets: AssetSummary[]
  total: number
  counts: Record<'all' | AssetKind, number>
}

export interface BuildStorageSnapshot {
  sharedDirectoriesFields: Record<string, unknown>[]
  modelsDirs: { path: string; isPrimary: boolean }[]
  modelsSystemDefault: string
}

export interface RunningInstance {
  installationId: string
  installationName: string
  port?: number
  url?: string
  mode: string
  startedAt?: number
  bootTimeMs?: number
  portRetries?: number
  rebootRetries?: number
}

export interface Source {
  id: string
  label: string
  category?: string
  description?: string
  fields: SourceField[]
  hideInstallPath?: boolean
  skipInstall?: boolean
}

export interface SourceField {
  id: string
  label: string
  type: 'text' | 'select'
  defaultValue?: string
  action?: { label: string }
  errorTarget?: string
  renderAs?: 'cards'
}

export interface FieldOption {
  value: string
  label: string
  description?: string
  recommended?: boolean
  data?: Record<string, unknown>
}

export interface DetailSection {
  title?: string
  description?: string
  collapsed?: boolean
  pinBottom?: boolean
  tab?: string
  items?: DetailItem[]
  fields?: DetailField[]
  actions?: ActionDef[]
}

export interface DetailItem {
  label: string
  active?: boolean
  tag?: string
  actions?: ActionDef[]
}

export interface DetailOptionGroup {
  id: string
  label: string
  description?: string
}

export interface DetailFieldOption {
  value: string
  label: string
  description?: string
  recommended?: boolean
  groupPath?: DetailOptionGroup[]
  data?: Record<string, unknown>
}

export interface BetaArgView {
  arg: string
  name: string | null
}

export interface CoreBetaArgs {
  timing: 'session' | 'next-launch'
  args: BetaArgView[]
}

export interface ComfyArgDef {
  name: string
  flag: string
  help: string
  type: 'boolean' | 'value' | 'optional-value' | 'multi-value'
  metavar?: string
  choices?: string[]
  exclusiveGroup?: string
  category: string
  hidden?: boolean
}

export interface DetailField {
  id: string
  label: string
  value: string | boolean | number | string[] | Record<string, string> | VersionStatsValue | null
  editable?: boolean
  editType?:
    | 'select'
    | 'boolean'
    | 'text'
    | 'number'
    | 'path'
    | 'channel-cards'
    | 'version-stats'
    | 'args-builder'
    | 'env-vars'
    | 'model-dirs'
    | 'hidden'
  options?: DetailFieldOption[]
  groupLabels?: string[]
  refreshSection?: boolean
  onChangeAction?: string
  browseOnly?: boolean
  nested?: boolean
  rowGroup?: string
  tooltip?: string
  turnOnDisabled?: boolean
  turnOnDisabledTooltipKey?: string
  requiresRestart?: boolean
  description?: string
  placeholder?: string
  min?: number
  max?: number
}

export interface ActionDef {
  id: string
  label: string
  style?: 'primary' | 'accent' | 'danger'
  enabled?: boolean
  disabledMessage?: string
  tooltip?: string
  confirm?: ConfirmDef
  showProgress?: boolean
  progressTitle?: string
  cancellable?: boolean
  data?: Record<string, unknown>
  fieldSelects?: FieldSelectDef[]
  select?: SelectDef
  prompt?: PromptDef
}

export interface ConfirmDef {
  title?: string
  message?: string
  hint?: string
  note?: string
  confirmLabel?: string
  options?: ConfirmOption[]
  messageDetails?: ModalDetailGroup[]
  restoreDiff?: SnapshotDiffResult | null | Promise<SnapshotDiffResult | null>
}

export interface ConfirmOption {
  id: string
  label: string
  checked?: boolean
}

export interface FieldSelectDef {
  sourceId: string
  fieldId: string
  field: string
  title?: string
  message?: string
  emptyMessage?: string
}

export interface SelectDef {
  source: string
  excludeSelf?: boolean
  filters?: Record<string, string>
  title?: string
  message?: string
  field: string
  emptyMessage?: string
}

export interface PromptDef {
  title?: string
  message?: string
  placeholder?: string
  defaultValue?: string
  confirmLabel?: string
  field: string
  required?: boolean | string
  messageDetails?: ModalDetailGroup[]
  uniquifyDefault?: boolean
}

export interface ModalDetailGroup {
  label: string
  items: string[]
}

export interface SystemModalSpec {
  id: string
  title: string
  message: string
  hint?: string
  note?: string
  details?: ModalDetailGroup[]
  confirmLabel: string
  cancelLabel: string
  confirmStyle?: 'primary' | 'danger'
  secondaryLabel?: string
  secondaryStyle?: 'primary' | 'danger' | 'default'
  theme: { bg: string; text: string }
}

export interface ListAction {
  id: string
  label: string
  style?: 'primary' | 'danger'
  enabled?: boolean
  disabledMessage?: string
  confirm?: { title?: string; message?: string }
  showProgress?: boolean
  progressTitle?: string
  cancellable?: boolean
}

export interface ShowProgressOpts {
  installationId: string
  title: string
  apiCall: () => Promise<unknown>
  cancellable?: boolean
  returnTo?: string
  triggersInstanceStart?: boolean
  autoLaunchOnFinish?: boolean
  opKind?: 'launch' | 'install' | 'update' | 'destructive' | 'snapshot' | 'generic'
  chainSpan?: 'install' | 'launch'
  destroysInstance?: boolean
  actionId?: string
  actionData?: Record<string, unknown>
  successTerminal?: {
    title?: string
    actions: Array<{ id: string; label: string; variant: 'primary' | 'ghost' }>
  }
}

export interface ActionResult {
  ok?: boolean
  navigate?: 'list' | 'detail'
  message?: string
  mode?: 'console' | 'window'
  portConflict?: PortConflictInfo
  cancelled?: boolean
  running?: boolean
  newInstallationId?: string
  blockingSessions?: BlockingSession[]
  nvidiaDriverHint?: NvidiaDriverLaunchHint
}

export interface BlockingSession {
  sessionId: string
  name: string
}

export interface PortConflictInfo {
  port: number
  pids?: number[]
  nextPort?: number
  isComfy?: boolean
  priorBusy?: boolean
  priorUnknown?: boolean
  priorSurvivors?: boolean
}

export interface AddResult {
  ok: boolean
  message?: string
  reason?: AddFailureReason
  entry?: Installation
}

export interface KillResult {
  ok: boolean
}

export interface QuitActiveItem {
  name: string
  type: 'session' | 'operation' | 'download'
}

export interface SettingsSection {
  title?: string
  fields: SettingsField[]
  actions?: SettingsAction[]
}

export interface SettingsAction {
  label: string
  url?: string
  action?: string
}

export interface SettingsField {
  id: string
  label: string
  type: 'text' | 'path' | 'select' | 'boolean' | 'pathList' | 'number'
  value: string | boolean | number | string[] | null
  readonly?: boolean
  options?: { value: string; label: string }[]
  openable?: boolean
  placeholder?: string
  min?: number
  max?: number
  tooltip?: string
  description?: string
}

export interface ModelsResult {
  systemDefault: string
  sections: ModelsSection[]
}

export interface ModelsSection {
  title?: string
  fields: ModelsField[]
}

export interface ModelsField {
  id: string
  label: string
  type: 'pathList'
  value: string[]
  tooltip?: string
}

export interface ProbeResult {
  sourceLabel: string
  version?: string
  repo?: string
  branch?: string
  installPath?: string
  [key: string]: unknown
}

export interface ProgressData {
  installationId: string
  phase: string
  status?: string
  percent?: number
  steps?: ProgressStep[]
  error?: boolean
  cancelRequested?: boolean
}

export interface ProgressStep {
  phase: string
  label: string
  weight?: number
}

export interface InstallFailure {
  message: string
  steps: ProgressStep[]
  failedPhase: string | null
  log: string
  at: number
}

export interface AdoptPromptRequest {
  promptId: string
  type: 'info' | 'warning' | 'error' | 'question'
  title: string
  message: string
  detail?: string
  detailLabel?: string
  buttons: string[]
  defaultId: number
  cancelId: number
}

export interface AdoptPromptAck {
  promptId: string
}

export interface AdoptPromptResponse {
  promptId: string
  buttonIndex: number
}

export interface ComfyOutputData {
  installationId: string
  text: string
}

export interface TerminalRestore {
  buffer: string[]
  size: { cols: number; rows: number }
  exited: boolean
}

export type CrashKind =
  | 'access-violation'
  | 'illegal-instruction'
  | 'stack-buffer-overrun'
  | 'heap-corruption'
  | 'unknown'

export interface ComfyExitedData {
  installationId: string
  installationName: string
  crashed?: boolean
  exitCode?: number
  signal?: string
  lastStderr?: string
  exitCodeHex?: string
  crashKind?: CrashKind
  vcRuntimeMissing?: string[]
  crashedAtMs?: number
  message?: string
  startFailed?: boolean
}

export interface ComfyBootLogData {
  installationId: string
  bootStderr: string
}

export interface GPUInfo {
  id?: string
  label: string
  model?: string | null
}

export type GpuFallback =
  | { kind: 'old-nvidia-driver'; driverVersion: string; minimumVersion: string; gpuName?: string }
  | { kind: 'legacy-gpu'; model: string }

export interface HardwareValidation {
  supported: boolean
  error?: string
  warning?: string
  gpuFallback?: GpuFallback
}

export interface NvidiaDriverTorchSwitch {
  torch: string
  series: string
  label: string
}

export interface NvidiaDriverLaunchHint {
  message: string
  minimumDriverVersion?: string
  torchSwitch?: NvidiaDriverTorchSwitch
}

export interface NvidiaDriverCheck {
  driverVersion: string
  minimumVersion: string
  supported: boolean
}

export type TemplateDownloadStatus = 'resolving' | 'downloading' | 'done' | 'error' | 'cancelled'

export interface ExampleWorkflowDownload {
  status: TemplateDownloadStatus
  percent: number
  message: string
  error?: string
}

export interface DiskSpaceInfo {
  free: number
  total: number
}

export type PathIssue = 'insideAppBundle' | 'oneDrive' | 'insideSharedDir' | 'insideExistingInstall'

export type ModelDownloadStatus =
  'pending' | 'downloading' | 'paused' | 'completed' | 'error' | 'cancelled'

export interface ModelDownloadProgress {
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
  status: ModelDownloadStatus
  error?: string
  createdAt?: number
  isImage?: boolean
}

export interface TrackResult {
  ok: boolean
  message?: string
  reason?: AddFailureReason
}

export interface SystemGpuInfo {
  vendor: string
  model: string
  vram_mb: number | null
  driver_version: string | null
}

export interface SystemInfo {
  gpu_vendor: string | null
  gpu_label: string | null
  gpu_model: string | null
  gpu_vram_mb: number | null
  gpu_vram_gb: number | null
  gpu_tier: GpuTier
  gpus: SystemGpuInfo[]
  nvidia_driver_version: string | null
  nvidia_driver_supported: boolean | null
  amd_driver_version: string | null
  intel_driver_version: string | null
  platform: string
  arch: string
  os_version: string
  os_distro: string | null
  os_release: string | null
  os_arch: string | null
  electron_version: string
  chrome_version: string
  total_memory_gb: number
  cpu_model: string
  cpu_cores: number
  cpu_physical_cores: number | null
  cpu_speed_ghz: number | null
  cpu_manufacturer: string | null
  app_version: string
  auto_update: boolean
  locale: string
  installation_count: number
  installations: Array<{
    source_id: string
    variant: string
    update_channel: string
    status: string
  }>
}

export interface PerformanceTestResultsSummary {
  createdAt: string
  instance: {
    id: string
    name: string
  }
  workspace: {
    id: string | null
    name: string | null
  }
  workflowName: string
  fastestJobDurationSeconds: number | null
  slowestJobDurationSeconds: number | null
  averageJobDurationSeconds: number | null
  medianJobDurationSeconds: number | null
  measuredJobCount: number
  failedRunCount: number
  hardware: {
    deviceType: string
    deviceIndex: number | null
    deviceName: string | null
    backend: string | null
    devices: Array<{
      deviceType: string
      deviceIndex: number | null
      deviceName: string | null
      backend: string | null
    }>
    vramMb: number | null
    ramMb: number | null
    pytorchVersion: string | null
    xformersVersion: string | null
    cudaDeviceSet: number | null
  } | null
  systemInfo: SystemInfo
}

export interface AcceleratorInfo {
  deviceType: string
  deviceIndex: number | null
  deviceName: string | null
  backend: string | null
}

export interface AcceleratorSnapshot extends AcceleratorInfo {
  devices: AcceleratorInfo[]
  vramMb: number | null
  ramMb: number | null
  pytorchVersion: string | null
  xformersVersion: string | null
  cudaDeviceSet: number | null
}

export interface PerformanceTestDurationResult {
  jobId: string
  durationSeconds: number
}

export interface PerformanceTestStatistics {
  fastest: PerformanceTestDurationResult
  slowest: PerformanceTestDurationResult
  averageDurationSeconds: number
  medianDurationSeconds: number
  measuredJobCount: number
}

export interface RunPerformanceTestWorkflowResult {
  ok: boolean
  submitted: number
  preparationRuns: number
  totalSubmitted: number
  promptIds?: string[]
  resultPath?: string
  resultsSummaryPath?: string
  failedRuns?: number
  statistics?: PerformanceTestStatistics | null
  hardware?: AcceleratorSnapshot | null
  systemInfo?: SystemInfo
  resultsSummary?: PerformanceTestResultsSummary
  cancelled?: boolean
  message?: string
}

export type PerformanceTestResultValue =
  | string
  | number
  | boolean
  | null
  | PerformanceTestResultValue[]
  | { [key: string]: PerformanceTestResultValue }

export interface PerformanceTestBenchmark {
  id: string
  createdAt: string | null
  instance: {
    id: string
    name: string
  }
  workspace: {
    id: string | null
    name: string | null
  }
  workflowName: string
  fastestJobDurationSeconds: number | null
  slowestJobDurationSeconds: number | null
  averageJobDurationSeconds: number | null
  medianJobDurationSeconds: number | null
  measuredJobCount: number
  machine: PerformanceTestMachine
  result: Record<string, PerformanceTestResultValue>
}

export interface PerformanceTestMachine {
  gpu: string | null
  cpu: string | null
  memoryGb: number | null
  platform: string | null
}

export interface SnapshotDiffEntry {
  createdAt: string
  trigger: string
  label: string | null
  nodesAdded: Array<{
    id: string
    type: string
    dirName: string
    enabled: boolean
    version?: string
    commit?: string
  }>
  nodesRemoved: Array<{
    id: string
    type: string
    dirName: string
    enabled: boolean
    version?: string
    commit?: string
  }>
  nodesChanged: Array<{
    id: string
    from: { version?: string; commit?: string; enabled: boolean }
    to: { version?: string; commit?: string; enabled: boolean }
  }>
  pipsAdded: Array<{ name: string; version: string }>
  pipsRemoved: Array<{ name: string; version: string }>
  pipsChanged: Array<{ name: string; from: string; to: string }>
  comfyuiChanged: boolean
  comfyui?: {
    from: { ref: string; commit: string | null }
    to: { ref: string; commit: string | null }
  }
  updateChannelChanged: boolean
  updateChannel?: { from: string; to: string }
}

export interface InstallationDdContext {
  installation_id: string
  variant: string
  source_id: string
  update_channel: string
  comfyui_version: string
  copied_from?: string
  copy_reason?: string
  snapshot_count: number
  disk_free_gb: number | null
  disk_total_gb: number | null
  latest_snapshot: {
    createdAt: string
    trigger: string
    label: string | null
    comfyui: {
      ref: string
      commit: string | null
      releaseTag: string
      variant: string
    }
    customNodes: Array<{
      id: string
      type: string
      dirName: string
      enabled: boolean
      version?: string
      commit?: string
    }>
    pipPackages: Record<string, string>
    pythonVersion?: string
    updateChannel?: string
  } | null
  snapshot_diffs: SnapshotDiffEntry[]
}

export interface InstallInventoryEntry {
  installation_id: string
  source_id: string
  variant: string
  update_channel: string
  comfyui_version: string
  snapshot_count: number
  last_launched_at: number | null
  latest_snapshot: {
    createdAt: string
    trigger: string
    has_label: boolean
    comfyui: { ref: string; commit: string | null; releaseTag: string }
    custom_nodes_count: number
    pip_packages_count: number
  } | null
  snapshot_diffs: Array<{
    createdAt: string
    trigger: string
    has_label: boolean
    nodesAdded: number
    nodesRemoved: number
    nodesChanged: number
    pipsAdded: number
    pipsRemoved: number
    pipsChanged: number
    comfyuiChanged: boolean
    updateChannelChanged: boolean
  }>
}

export interface InstallsInventory {
  total_install_count: number
  included_install_count: number
  truncated: boolean
  installs: InstallInventoryEntry[]
}

export interface DatadogForwardedError {
  source: string
  message: string
  stack?: string
  level?: 'debug' | 'info' | 'warn' | 'error' | 'critical'
  context?: Record<string, unknown>
  skipPostHog?: boolean
}

export interface CopyEvent {
  installationId: string
  installationName: string
  copiedAt: string
  copyReason: 'copy' | 'copy-update' | 'copy-pytorch' | 'release-update'
  exists: boolean
  direction: 'in' | 'out'
}

export interface SnapshotDiffSummary {
  nodesAdded: number
  nodesRemoved: number
  nodesChanged: number
  pipsAdded: number
  pipsRemoved: number
  pipsChanged: number
  comfyuiChanged: boolean
  updateChannelChanged: boolean
}

export interface SnapshotSummary {
  filename: string
  createdAt: string
  trigger: 'boot' | 'restart' | 'manual' | 'pre-update' | 'post-update' | 'post-restore'
  label: string | null
  comfyuiVersion: string
  nodeCount: number
  pipPackageCount: number
  diffVsPrevious?: SnapshotDiffSummary
}

export interface SnapshotListData {
  snapshots: SnapshotSummary[]
  copyEvents: CopyEvent[]
  totalCount: number
  context: {
    updateChannel: string
    pythonVersion: string
    variant: string
    variantLabel: string
  }
}

export interface SnapshotNodeInfo {
  id: string
  type: 'cnr' | 'git' | 'file'
  dirName: string
  enabled: boolean
  version?: string
  commit?: string
  url?: string
}

export interface SnapshotDetailData {
  filename: string
  createdAt: string
  trigger: string
  label: string | null
  comfyuiVersion: string
  comfyui: {
    ref: string
    commit: string | null
    releaseTag: string
    variant: string
  }
  pythonVersion?: string
  updateChannel?: string
  customNodes: SnapshotNodeInfo[]
  pipPackageCount: number
  pipPackages: Record<string, string>
}

export interface SnapshotDiffNodeChange {
  id: string
  type: string
  from: { version?: string; commit?: string; enabled: boolean }
  to: { version?: string; commit?: string; enabled: boolean }
}

export interface SnapshotDiffResult {
  comfyuiChanged: boolean
  comfyui?: {
    from: { ref: string; commit: string | null; formattedVersion: string }
    to: { ref: string; commit: string | null; formattedVersion: string }
  }
  updateChannelChanged: boolean
  updateChannel?: { from: string; to: string }
  nodesAdded: SnapshotNodeInfo[]
  nodesRemoved: SnapshotNodeInfo[]
  nodesChanged: SnapshotDiffNodeChange[]
  pipsAdded: Array<{ name: string; version: string }>
  pipsRemoved: Array<{ name: string; version: string }>
  pipsChanged: Array<{ name: string; from: string; to: string }>
}

export interface SnapshotDiffData {
  mode: 'previous' | 'current'
  baseLabel: string
  diff: SnapshotDiffResult
  empty: boolean
}

export interface SnapshotFilePreview {
  filePath: string
  installationName: string
  snapshotCount: number
  snapshots: SnapshotSummary[]
  newestSnapshot: SnapshotDetailData
}

export interface ErrorDetailData {
  installationId: string
  message: string
}

export interface AppUpdateState {
  kind: 'available' | 'downloading' | 'ready' | null
  version: string | null
  autoUpdate: boolean
}

export interface AppUpdateDownloadProgress {
  percent: number | null
  transferred: number | null
  total: number | null
  bytesPerSecond: number | null
}

export interface CloseComfyWindowOptions {
  skipConfirm?: boolean
  keepDesktopOpen?: boolean
}

export interface HomeTourReplayState {
  id: number
  pending: boolean
  finished: boolean
}

export interface ElectronApi {
  platform: NodeJS.Platform

  getSources(): Promise<Source[]>
  getFieldOptions(
    sourceId: string,
    fieldId: string,
    selections: Record<string, FieldOption>,
    context?: Record<string, unknown>
  ): Promise<FieldOption[]>
  buildInstallation(
    sourceId: string,
    selections: Record<string, FieldOption>
  ): Promise<Record<string, unknown>>
  getDefaultInstallDir(): Promise<string>
  searchCustomNodes?(query: string): Promise<CustomNodeSearchResult[]>
  detectGPU(): Promise<GPUInfo | null>
  validateHardware(): Promise<HardwareValidation>
  checkNvidiaDriver(): Promise<NvidiaDriverCheck | null>

  browseFolder(defaultPath?: string): Promise<string | null>
  importPerformanceTestWorkflow(filePath?: string): Promise<{
    ok: boolean
    filePath?: string
    message?: string
    canceled?: boolean
  }>
  getPerformanceTestExampleWorkflows(
    installationId: string
  ): Promise<{ options: FieldOption[]; diskSpace: DiskSpaceInfo | null }>
  preparePerformanceTestExampleWorkflow(
    installationId: string,
    templateId: string
  ): Promise<{
    ok: boolean
    filePath?: string
    download?: ExampleWorkflowDownload
    reason?: 'offline' | 'unavailable'
    message?: string
  }>
  deletePerformanceTestWorkflow(
    filePath: string
  ): Promise<{ ok: boolean; status?: 'deleted' | 'preserved'; message?: string }>
  savePerformanceTestLogs(
    filePath: string,
    logs: string
  ): Promise<{ ok: boolean; logsPath?: string; message?: string }>
  listPerformanceTestBenchmarks(folderPath?: string): Promise<{
    folderPath: string
    benchmarks: PerformanceTestBenchmark[]
  }>
  deletePerformanceTestBenchmark(
    folderPath: string,
    sessionId: string
  ): Promise<{ ok: boolean; message?: string }>
  renamePerformanceTestBenchmark(
    folderPath: string,
    sessionId: string,
    newSessionId: string
  ): Promise<{ ok: boolean; sessionId?: string; message?: string }>
  runPerformanceTestWorkflow(
    sessionId: string,
    filePath: string,
    measuredRuns: number,
    warmupRuns: number
  ): Promise<RunPerformanceTestWorkflowResult>
  readPerformanceTestResultsSummary(filePath: string): Promise<PerformanceTestResultsSummary>
  exportResultsImage(
    png: ArrayBuffer,
    imageType: 'performance-test' | 'benchmark-comparison',
    defaultPath?: string
  ): Promise<{ ok: boolean; canceled?: boolean; filePath?: string; message?: string }>
  openPath(targetPath: string): Promise<void>
  revealPath(targetPath: string): void
  openExternal(url: string): Promise<void>
  getDiskSpace(targetPath: string): Promise<DiskSpaceInfo>
  logsSnapshot(installationId: string): Promise<string>
  openLogsWindow(installationId: string): Promise<void>
  validateInstallPath(targetPath: string): Promise<PathIssue[]>
  getInstallationSize(installationId: string): Promise<{ sizeBytes: number }>
  cancelInstallationSize(): Promise<void>

  getLocaleMessages(): Promise<Record<string, unknown>>
  getAvailableLocales(): Promise<{ value: string; label: string }[]>
  getLocale(): Promise<string>

  getFirstUseState(): Promise<{ skipPick: boolean; hasLegacyDesktop: boolean }>

  getInstallations(): Promise<Installation[]>
  getInstallationsSummary(): Promise<{
    localCount: number
    hasLaunchedCloud: boolean
    hasLegacyDesktop: boolean
  }>
  addInstallation(data: Record<string, unknown>): Promise<AddResult>
  reorderInstallations(orderedIds: string[]): Promise<void>
  probeInstallation(dirPath: string): Promise<ProbeResult[]>
  trackInstallation(data: Record<string, unknown>): Promise<TrackResult>
  installInstance(installationId: string, express?: boolean): Promise<void>
  reinstallBuild(installationId: string): Promise<ActionResult>
  getInstallFailure(installationId: string): Promise<InstallFailure | null>
  updateInstallation(
    installationId: string,
    data: Record<string, unknown>
  ): Promise<ActionResult | void>

  stopComfyUI(installationId: string): Promise<void>
  focusComfyWindow(installationId: string, pickerWorkspaceId?: string): Promise<boolean>

  terminalSubscribe(installationId: string): Promise<TerminalRestore>
  terminalUnsubscribe(installationId: string): Promise<void>
  terminalWrite(installationId: string, data: string): Promise<void>
  terminalResize(installationId: string, cols: number, rows: number): Promise<void>
  terminalRestart(installationId: string): Promise<TerminalRestore>
  openInstallWindow(installationId: string): Promise<boolean>
  closeComfyWindow(installationId: string, opts?: CloseComfyWindowOptions): Promise<boolean>
  closeHostWindow(): Promise<boolean>
  returnToDashboard(): Promise<boolean>
  closeCurrentPanel(): void
  setNativeDialogOpen(open: boolean): void
  signalOverlayReady(): void
  navigatePanel(page: DashboardPage): void
  openPageInNewWindow(page: NewWindowDashboardPage): void
  listAssets(installationId: string, page: CloudAssetPageRequest): Promise<CloudAssetPage | null>
  listLocalAssets(installationId?: string, page?: LocalAssetPageRequest): Promise<LocalAssetListing>
  listOutputFolders(): Promise<OutputFolderPaths>
  openOutputFolder(installationId?: string): Promise<boolean>
  downloadAsset(source: string, assetId: string, fileName: string): Promise<boolean>
  revealAsset(source: string, assetId: string): Promise<boolean>
  openAsset(source: string, assetId: string): Promise<boolean>
  findCloudAsset(installationId: string, name: string): Promise<CloudAssetLookup>
  copyAsset(source: string, assetId: string): Promise<boolean>
  readAssetModel(source: string, assetId: string): Promise<Uint8Array | null>
  hasAssetWorkflow(source: string, assetId: string): Promise<boolean | null>
  openAssetWorkflow(
    source: string,
    assetId: string,
    name: string,
    build?: string
  ): Promise<ComfyDesktopOpenInComfy>
  trashAsset(source: string, assetId: string): Promise<boolean>
  listHomeWorkflows(): Promise<CatalogWorkflow[]>
  listCatalogWorkflows(): Promise<CatalogWorkflow[]>
  savedCatalogWorkflows(): Promise<CatalogWorkflow[] | null>
  onCatalogWorkflowsArriving(callback: (cards: CatalogWorkflow[]) => void): () => void
  openCatalogWorkflow(id: string): Promise<boolean>
  listRecentWorkflows(buildIds: string[], workspaceId: string): Promise<RecentWorkflow[]>
  openRecentWorkflow(workflow: RecentWorkflowOpen): Promise<CatalogWorkflowLaunch>
  catalogLocalBuildVersions(): Promise<Record<string, string | null>>
  catalogWorkflowNeeds(id: string): Promise<CatalogWorkflowNeeds | null>
  catalogMachine(): Promise<ComfyDesktopMachine>
  launchCatalogWorkflow(
    id: string,
    target: CatalogWorkflowTarget,
    workspaceId: string,
    options?: CatalogWorkflowLaunchOptions
  ): Promise<CatalogWorkflowLaunch>
  getTemplateSearchConfig?(): Promise<TemplateSearchConfig>
  getTemplateSearchAvailability?(): Promise<TemplateSearchAvailability>
  prepareTemplateSearch?(): Promise<TemplateSearchAvailability>
  downloadTemplateSearch?(): Promise<TemplateSearchAvailability>
  onTemplateSearchAvailability?(
    callback: (availability: TemplateSearchAvailability) => void
  ): Unsubscribe
  searchTemplates?(
    query: string,
    options?: TemplateSearchQueryOptions | string | null
  ): Promise<TemplateSearchResponse>
  downloadCatalogWorkflowFile(
    id: string,
    build: string,
    workspaceId: string,
    file: CatalogWorkflowFile
  ): Promise<CatalogWorkflowFileDownload>
  cancelCatalogWorkflowFile(id: string, build: string, file: CatalogWorkflowFile): Promise<void>
  openCatalogModelAccess(url: string): Promise<boolean>
  onCatalogWorkflowFileProgress(
    callback: (progress: CatalogWorkflowFileProgress) => void
  ): () => void
  listApps(): Promise<AppCard[]>
  listHiddenApps(): Promise<HiddenAppsList>
  openHiddenAppDraft(appId: string): Promise<DraftAppRequest | null>
  openHiddenAppHubPage(appId: string): Promise<boolean>
  showAppPage(
    appId: string,
    placement: AppPagePlacement,
    options?: ShowAppPageOptions
  ): Promise<AppPageStatus>
  captureAppPage(): Promise<string | null>
  getAppRuns(): Promise<AppRun[]>
  appSwitchStopsRun(appId: string): Promise<AppSwitchStop | null>
  onAppRunsChanged(callback: (runs: AppRun[]) => void): () => void
  onOpenRunningApp(callback: (appId: string) => void): () => void
  hideAppPage(): void
  onAppPageStatusChanged(
    callback: (appId: string | null, status: AppPageStatus) => void
  ): () => void
  onAppPageClosed(callback: () => void): () => void
  onAppBackToListAsked(callback: (appId: string, stop: DraftClosingStop) => void): () => void
  closeAppPage(appId: string): void
  onAppsListChanged(callback: () => void): () => void
  onOpenDraftApp(callback: (request: DraftAppRequest) => void): () => void
  acceptDraftApp(token: string): Promise<DraftAppRequest | null>
  onAppOutputs(callback: (appId: string, outputs: AppOutputs | null) => void): () => void
  sendAppOutputAction(action: AppOutputAction): void
  sendAppRequest(request: AppRequest | string): Promise<boolean>
  getBuildStorageSnapshot(): Promise<BuildStorageSnapshot>
  openGlobalSettings(
    tab?: 'general' | 'updates' | 'storage' | 'advanced' | 'logs',
    opts?: {
      highlightField?: string
    }
  ): void
  openInstancePicker(opts?: {
    installationId?: string | null
    initialTab?: 'config' | 'status' | 'update' | 'snapshots' | 'storage' | 'console'
    autoAction?: string | null
  }): void
  setFirstUseMode(mode: FirstUseMode): void
  onFirstUseSkip(callback: () => void): Unsubscribe
  onOpenFeedback(callback: (data: { source: 'titlebar' | 'menu' }) => void): Unsubscribe
  onCloseRequest(callback: (data: { requestId: string }) => void): Unsubscribe
  respondCloseRequest(payload: { requestId: string; cleared?: boolean; defer?: boolean }): void
  ackCloseRequest(payload: { requestId: string }): void
  onReturnToDashboardRequest(callback: (data: { requestId: string }) => void): Unsubscribe
  respondReturnToDashboardRequest(payload: { requestId: string; cleared: boolean }): void
  ackReturnToDashboardRequest(payload: { requestId: string }): void
  transferHostBoundsToInstall(installationId: string): Promise<boolean>
  claimAttachHost(installationId: string): Promise<boolean>
  releaseAttachHostPreview(): Promise<boolean>
  getRunningInstances(): Promise<RunningInstance[]>
  getLaunchingInstances(): Promise<{ installationId: string; installationName: string }[]>
  getStoppingInstances(): Promise<string[]>
  getActiveOperations(): Promise<{ installationId: string; actionId: string; sessionId?: string }[]>
  isInstallRunning(): Promise<boolean>
  getLastCrashError(installationId: string): Promise<ComfyExitedData | null>
  getCrashInstances(): Promise<ComfyExitedData[]>
  cancelLaunch(): Promise<void>
  cancelOperation(installationId: string): Promise<void>
  killPortProcess(port: number): Promise<KillResult>

  getListActions(installationId: string): Promise<ListAction[]>
  getDetailSections(installationId: string): Promise<DetailSection[]>
  getComfyArgs(installationId: string): Promise<{ args: ComfyArgDef[]; error?: string } | null>
  getCoreBetaArgs(installationId: string, launchArgs?: string): Promise<CoreBetaArgs>
  runAction(
    installationId: string,
    actionId: string,
    actionData?: Record<string, unknown>
  ): Promise<ActionResult>

  getSnapshots(installationId: string): Promise<SnapshotListData>
  getSnapshotDetail(installationId: string, filename: string): Promise<SnapshotDetailData>
  getSnapshotDiff(
    installationId: string,
    filename: string,
    mode: 'previous' | 'current'
  ): Promise<SnapshotDiffData>
  exportSnapshot(
    installationId: string,
    filename: string
  ): Promise<{ ok: boolean; message?: string }>
  exportAllSnapshots(installationId: string): Promise<{ ok: boolean; message?: string }>
  importSnapshotsPreview(): Promise<{
    ok: boolean
    preview?: SnapshotFilePreview
    message?: string
  }>
  importSnapshotsDiff(
    installationId: string
  ): Promise<{ ok: boolean; diff?: SnapshotDiffData; message?: string }>
  importSnapshotsConfirm(installationId: string): Promise<{
    ok: boolean
    imported?: number
    restoreToken?: string
    torchStackNotice?: string | null
    message?: string
  }>
  previewSnapshotFile(): Promise<{ ok: boolean; preview?: SnapshotFilePreview; message?: string }>
  previewLocalMigration(installationId: string): Promise<{
    ok: boolean
    message?: string
    preview?: SnapshotFilePreview
    snapshotPath?: string
  }>
  previewSnapshotPath(
    filePath: string
  ): Promise<{ ok: boolean; preview?: SnapshotFilePreview; message?: string }>
  createFromSnapshot(
    filePath: string,
    name?: string,
    releaseTag?: string,
    variantId?: string
  ): Promise<{ ok: boolean; entry?: { id: string; name: string }; message?: string }>
  getPathForFile(file: File): string

  getSettingsSections(): Promise<SettingsSection[]>
  getModelsSections(): Promise<ModelsResult>
  getMediaSections(): Promise<SettingsSection[]>
  getUniqueName(baseName: string): Promise<string>
  setSetting<K extends KnownSettingKey>(key: K, value: KnownSettings[K]): Promise<void>
  getSetting<K extends KnownSettingKey>(key: K): Promise<KnownSettings[K]>
  getHomeTourReplay(): Promise<{ id: number; pending: boolean }>
  finishHomeTour(shownReplayId: number | null): Promise<void>

  getPendingBetaNotice(installationId: string): Promise<BetaActivationNotice | null>
  acknowledgeBetaNotice(installationId: string, shownArgs?: string[]): Promise<void>

  getResolvedTheme(): Promise<ResolvedTheme>

  getAppVersion(): Promise<string>
  getStableTags(): Promise<string[]>
  getCloudUserTier(): Promise<CloudUserTier>
  refreshCreditBalance(): Promise<CreditBalanceState>
  onCreditBalanceChanged(callback: (state: CreditBalanceState) => void): Unsubscribe
  getCloudFreeRunsEnabled(): Promise<boolean>
  getManagedBuildsEnabled?(): Promise<boolean>
  quitApp(): Promise<void>
  relaunchApp(): Promise<void>
  resetZoom(): Promise<void>
  getSystemInfo(): Promise<SystemInfo>
  getChassisType(): Promise<string | null>
  getInstallationDdContext(installationId: string): Promise<InstallationDdContext | null>
  getInstallsInventory(): Promise<InstallsInventory>
  getDeviceId(): Promise<string>

  comfybuilder: {
    signIn(): Promise<AuthStatus>
    signOut(): Promise<AuthStatus>
    getAuthStatus(): Promise<AuthStatus>
    onAuthChanged(callback: (status: AuthStatus) => void): Unsubscribe
    listWorkspaces(): Promise<Workspace[]>
    switchWorkspace(
      workspaceId: string,
      intent?: WorkspaceSwitchIntent
    ): Promise<WorkspaceSwitchStatus>
    listBuilds(): Promise<DevPlatformBuild[]>
    openBuildsPage(workspaceId: string): Promise<void>
    openSettingsPage(page: PlatformSettingsPage, workspaceId: string): Promise<void>
    installBuild(request: InstallBuildRequest): Promise<InstallBuildResult>
    promoteLocalInstance(installationId: string): Promise<PromoteLocalInstanceResult>
    openAgentApp(app: AgentApp, prompt: string): Promise<boolean>
    localSharing?: LocalSharing
    getBuildContents?(installationId: string | null): Promise<LocalBuildContents>
    prepareDeployHandoff(installationId: string): Promise<DeployHandoffResult>
    listCloudBuilds?(): Promise<DevPlatformCloudBuild[]>
    runCloudBuildAction?(
      deploymentId: string,
      action: CloudBuildAction
    ): Promise<CloudBuildActionResult>
    openOnPlatform?(target: PlatformPageTarget): Promise<void>
    openCloudBuild?(deploymentId: string, title?: string): Promise<void>
    cloudBuildLink?(deploymentId: string): Promise<string | null>
    cloudBuildDetails?(deploymentId: string): Promise<DevPlatformCloudBuildDetails | null>
    cloudBuildContents?(deploymentId: string): Promise<DevPlatformCloudBuildContents | null>
    updateCloudBuild?(deploymentId: string, releaseId: string): Promise<CloudBuildActionResult>
    hasWorkspaceBuilds?(): Promise<boolean>
  }

  checkForUpdate(): Promise<{ available: boolean; version?: string; error?: string }>
  downloadUpdate(): Promise<void>
  installUpdate(): Promise<void>
  getUpdateCapabilities(): Promise<{ canAutoUpdate: boolean; systemManaged: boolean }>
  getAppUpdateState(): Promise<AppUpdateState>

  listModelDownloads(): Promise<ModelDownloadProgress[]>
  pauseModelDownload(ref: string): Promise<boolean>
  resumeModelDownload(ref: string): Promise<boolean>
  cancelModelDownload(ref: string): Promise<boolean>
  dismissModelDownload(ref: string): Promise<boolean>
  clearFinishedModelDownloads(): Promise<number>
  retryModelDownload(ref: string): Promise<boolean>
  showDownloadInFolder(savePath: string): Promise<void>
  getDownloadThumbnail(savePath: string): Promise<string | null>

  onAdoptPrompt(callback: (request: AdoptPromptRequest) => void): Unsubscribe
  ackAdoptPrompt(payload: AdoptPromptAck): void
  respondAdoptPrompt(payload: AdoptPromptResponse): void

  onInstallProgress(callback: (data: ProgressData) => void): Unsubscribe
  onComfyOutput(callback: (data: ComfyOutputData) => void): Unsubscribe
  onPerformanceTestProgress(
    callback: (data: { sessionId: string; completedRuns: number; totalRuns: number }) => void
  ): Unsubscribe
  onPerformanceTestExampleDownload(
    callback: (data: { filePath: string; download: ExampleWorkflowDownload }) => void
  ): Unsubscribe
  onComfyExited(callback: (data: ComfyExitedData) => void): Unsubscribe
  onInstanceCrashed(callback: (data: ComfyExitedData) => void): Unsubscribe
  onTerminalOutput(callback: (data: { installationId: string; data: string }) => void): Unsubscribe
  onTerminalExited(callback: (data: { installationId: string }) => void): Unsubscribe
  onComfyBootLog(callback: (data: ComfyBootLogData) => void): Unsubscribe
  onInstanceLaunching(
    callback: (data: { installationId: string; installationName: string }) => void
  ): Unsubscribe
  onInstanceLaunchFailed(callback: (data: { installationId: string }) => void): Unsubscribe
  onInstanceStarted(callback: (data: RunningInstance) => void): Unsubscribe
  onInstanceStopping(callback: (data: { installationId: string }) => void): Unsubscribe
  onInstanceStopped(callback: (data: { installationId: string }) => void): Unsubscribe
  onOperationChanged(
    callback: (data: {
      installationId: string
      actionId: string
      sessionId?: string
      active: boolean
    }) => void
  ): Unsubscribe
  onThemeChanged(callback: (theme: ResolvedTheme) => void): Unsubscribe
  onLocaleChanged(
    callback: (payload: { locale: string; messages: Record<string, unknown> }) => void
  ): Unsubscribe
  onConfirmQuit(callback: (details: QuitActiveItem[]) => void): Unsubscribe
  onInstallationsChanged(callback: () => void): Unsubscribe
  onInstallationsVersionsUpdated(
    callback: (updates: { id: string; version: string }[]) => void
  ): Unsubscribe
  onReleaseCacheEnriched(callback: (data: { repo: string }) => void): Unsubscribe
  onAppUpdatePromptRestart(callback: (data: { version: string }) => void): Unsubscribe
  onAppUpdateStateChanged(callback: (state: AppUpdateState) => void): Unsubscribe
  onAppUpdateDownloadProgress(callback: (progress: AppUpdateDownloadProgress) => void): Unsubscribe
  onAppUpdateUserActionFailed(callback: (err: { message: string }) => void): Unsubscribe
  onZoomChanged(callback: (level: number) => void): Unsubscribe
  onModelDownloadProgress(callback: (progress: ModelDownloadProgress) => void): Unsubscribe
  onModelDownloadRemoved(callback: (data: { url: string; id?: string }) => void): Unsubscribe
  onModelDownloadsClearedFinished(
    callback: (data: { urls: string[]; refs?: string[] }) => void
  ): Unsubscribe
  captureTelemetry(event: string, properties: Record<string, unknown>): void
  captureExceptionTelemetry(payload: {
    message: string
    stack?: string
    properties?: Record<string, unknown>
  }): void
  registerTelemetryProperties(properties: Record<string, unknown>): void
  telemetryRelayReady?(): void
  telemetryGetExperimentFlag(key: string): Promise<string | boolean | null>
  telemetryRecordExposure(payload: {
    experimentKey: string
    variant: string
    source?: 'cache' | 'remote' | 'fallback'
  }): void
  onTelemetrySettingChanged(callback: (enabled: boolean | undefined) => void): Unsubscribe
  onDatadogError(callback: (payload: DatadogForwardedError) => void): Unsubscribe
  onTelemetryActionFromMain(
    callback: (data: {
      event: string
      context: Record<string, unknown>
      mainAlreadyCaptured?: boolean
    }) => void
  ): Unsubscribe
  onErrorDetail(callback: (data: ErrorDetailData) => void): Unsubscribe
  onSuggestChineseMirrors(callback: () => void): Unsubscribe
  onSettingsChanged(callback: (data: { key: string }) => void): Unsubscribe
  onHomeTourReplayChanged(callback: (state: HomeTourReplayState) => void): Unsubscribe
  onDesktopHomeAction?(callback: (action: DesktopHomeAction) => void | Promise<void>): Unsubscribe
  onShowHomePage(callback: () => void): Unsubscribe
  onPanelSwitch(callback: (data: { panel: string; installationId?: string }) => void): Unsubscribe
  onPanelTriggerOverlay(
    callback: (data: {
      kind:
        | 'install-update'
        | 'app-update-restart-prompt'
        | 'app-update-download-prompt'
        | 'open-settings'
        | 'picker-pick-install'
        | 'picker-install-action'
        | 'picker-show-progress'
      installationId?: string
      actionId?: string
      actionData?: Record<string, unknown>
      version?: string | null
      settingsTab?: 'comfy' | 'directories' | 'downloads' | 'global' | 'global-storage'
      title?: string
      cancellable?: boolean
      triggersInstanceStart?: boolean
      opKind?: 'launch' | 'install' | 'update' | 'destructive' | 'snapshot' | 'generic'
      isRestart?: boolean
      successChoice?: boolean
    }) => void
  ): Unsubscribe
}

export const LOCAL_ASSETS_SOURCE = 'local'

export const IN_PLACE_RELAUNCH = new Set(['update-comfyui', 'snapshot-restore', 'change-pytorch'])

export const REQUIRES_STOPPED = new Set([
  'delete',
  'copy',
  'copy-update',
  'copy-pytorch',
  'release-update',
  'migrate-to-standalone',
  'snapshot-restore',
  'update-comfyui',
  'migrate-from',
  'change-pytorch'
])

export const POPUP_KIND = {
  menu: 'menu',
  downloads: 'downloads',
  downloadsFull: 'downloads-full',
  instancePicker: 'instance-picker',
  globalSettings: 'global-settings',
  runs: 'runs'
} as const

export type TitlePopupKind = (typeof POPUP_KIND)[keyof typeof POPUP_KIND]

export type TitlePopupMenuIcon = 'performance-test' | 'benchmarks'

export interface TitlePopupMenuApp {
  picture: string | null
  state: 'running' | 'ready'
}

export interface TitlePopupMenuItem {
  id?: string
  label?: string
  labelKey?: string
  labelParams?: Record<string, string | number>
  icon?: TitlePopupMenuIcon
  app?: TitlePopupMenuApp
  kind?: 'separator'
}

export const OPEN_RUNNING_APP_CHANNEL = 'apps:open-running-app'

export const RUNNING_APP_ITEM = 'running-app:'

export interface TitleBarRun extends ComfyDesktopRun {
  appId: string
  lifeId: number
  appTitle: string
  picture: string | null
  buildId: string | null
  buildName: string | null
}

export interface TitleBarOpenApp extends RunningApp, TitlePopupMenuApp {}

export interface TitleBarRunOverview {
  runs: TitleBarRun[]
  apps: TitleBarOpenApp[]
}

export interface PopupTheme {
  bg: string
  text: string
}

export const PICKER_SETTINGS_CHANNELS = {
  getDetailSections: 'comfy-titlepopup:picker-settings-get-detail-sections',
  getDiskSpace: 'comfy-titlepopup:picker-settings-get-disk-space',
  getInstallationSize: 'comfy-titlepopup:picker-settings-get-installation-size',
  updateInstallation: 'comfy-titlepopup:picker-settings-update-installation',
  runAction: 'comfy-titlepopup:picker-settings-run-action',
  getFieldOptions: 'comfy-titlepopup:picker-settings-get-field-options',
  getInstallations: 'comfy-titlepopup:picker-settings-get-installations',
  stopComfyUI: 'comfy-titlepopup:picker-settings-stop-comfyui',
  closeComfyWindow: 'comfy-titlepopup:picker-settings-close-comfy-window',
  cancelOperation: 'comfy-titlepopup:picker-settings-cancel-operation',
  getSnapshots: 'comfy-titlepopup:picker-settings-get-snapshots',
  getSnapshotDetail: 'comfy-titlepopup:picker-settings-get-snapshot-detail',
  getSnapshotDiff: 'comfy-titlepopup:picker-settings-get-snapshot-diff',
  exportSnapshot: 'comfy-titlepopup:picker-settings-export-snapshot',
  exportAllSnapshots: 'comfy-titlepopup:picker-settings-export-all-snapshots',
  importSnapshotsPreview: 'comfy-titlepopup:picker-settings-import-snapshots-preview',
  importSnapshotsDiff: 'comfy-titlepopup:picker-settings-import-snapshots-diff',
  importSnapshotsConfirm: 'comfy-titlepopup:picker-settings-import-snapshots-confirm',
  previewSnapshotFile: 'comfy-titlepopup:picker-settings-preview-snapshot-file',
  getComfyArgs: 'comfy-titlepopup:picker-settings-get-comfy-args',
  getCoreBetaArgs: 'comfy-titlepopup:picker-settings-get-core-beta-args',
  browseFolder: 'comfy-titlepopup:picker-settings-browse-folder',
  previewLocalMigration: 'comfy-titlepopup:picker-settings-preview-local-migration',
  relaunchApp: 'comfy-titlepopup:picker-settings-relaunch-app',
  getLocaleMessages: 'comfy-titlepopup:picker-settings-get-locale-messages',
  getLocale: 'comfy-titlepopup:picker-settings-get-locale',
  getStableTags: 'comfy-titlepopup:picker-settings-get-stable-tags',
  getUniqueName: 'comfy-titlepopup:picker-settings-get-unique-name',
  openGlobalSettings: 'comfy-titlepopup:picker-settings-open-global-settings'
} as const
