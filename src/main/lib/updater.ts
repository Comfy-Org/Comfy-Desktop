import { app, ipcMain } from 'electron'
import { randomUUID } from 'node:crypto'
import { homedir, release as osRelease } from 'node:os'
import semver from 'semver'
import todesktop from '@todesktop/runtime'
import { autoUpdater as electronAutoUpdater } from 'electron-updater'
import * as settings from '../settings'
import { getSafeFileDiagnostics } from './safe-file'
import {
  clearStartupAttemptMarker,
  readStartupAttemptMarker,
  recordStartupAttempt,
  recordStartupAttemptOutcome,
  type StartupAttemptMarkerRead
} from './startup-attempt-marker'
import {
  clearInstallAttempt,
  describeAppLocation,
  markInstallAttemptExit,
  readInstallAttempt,
  readMacBundleId,
  readShipItReport,
  rememberUpdateQuit,
  shipItLogPath,
  writeInstallAttempt,
  type InstallAttemptSource
} from './update-install-attempt'
import {
  clearQuitReason,
  getQuitReason,
  isSessionEnding,
  isUpdateInstallQuit,
  setQuitReason
} from './quit-state'
import { _broadcastToRenderer, cancelAll, keepsComfyRunningWhenWindowCloses } from './ipc/shared'
import { deriveAppChannel, emit as emitTelemetry } from './telemetry'
import { endRunCleanly, resumeRun } from './runMarker'
import { knownComfyProcesses } from './comfyProcessRecord'
import { buildErrorFields, errorTail } from '@comfyorg/desktop-host-contract/src/shared/errorEvent'
import { scrubAll } from '@comfyorg/desktop-host-contract/src/shared/piiScrub'

export interface AppUpdateState {
  kind: 'available' | 'downloading' | 'ready' | null
  version: string | null
  autoUpdate: boolean
}

let _appUpdateState: AppUpdateState = { kind: null, version: null, autoUpdate: true }
let _autoDownloadTriggeredFor: string | null = null
const _appUpdateEmittedOnce: Map<string, Set<string>> = new Map()
function _shouldEmitAppUpdateOnce(event: string, version: string | null): boolean {
  if (!version) return true
  let seen = _appUpdateEmittedOnce.get(event)
  if (!seen) {
    seen = new Set()
    _appUpdateEmittedOnce.set(event, seen)
  }
  if (seen.has(version)) return false
  seen.add(version)
  return true
}
let _userInitiatedDownload = false
const _stateChangeCallbacks = new Set<(state: AppUpdateState) => void>()
const _downloadProgressObservers = new Set<() => void>()
let _listenersBound = false

interface UpdateAttempt {
  id: string
  version: string
}

let _updateAttempt: UpdateAttempt | null = null

function updateAttemptId(targetVersion: string | null, create = false): string | null {
  if (_updateAttempt?.version === targetVersion) return _updateAttempt.id
  const existing = settings.get('pendingDesktopUpdateAttemptId')
  const existingVersion = settings.get('pendingDesktopUpdateAttemptVersion')
  if (typeof existing === 'string' && existing && existingVersion === targetVersion) {
    _updateAttempt = { id: existing, version: targetVersion }
    return existing
  }
  if (!create || !targetVersion) return null
  const id = randomUUID()
  _updateAttempt = { id, version: targetVersion }
  try {
    settings.set('pendingDesktopUpdateAttemptId', id)
    settings.set('pendingDesktopUpdateAttemptVersion', targetVersion)
  } catch {}
  return id
}

function clearUpdateAttempt(attemptId: string): void {
  if (_updateAttempt?.id === attemptId) _updateAttempt = null
  if (settings.get('pendingDesktopUpdateAttemptId') !== attemptId) return
  try {
    settings.set('pendingDesktopUpdateAttemptId', undefined)
    settings.set('pendingDesktopUpdateAttemptVersion', undefined)
  } catch {}
}

function emitUpdateTelemetry(
  event: string,
  targetVersion: string | null,
  properties: Record<string, string | number | boolean | null | undefined> = {},
  createAttempt = false
): void {
  emitTelemetry(event, {
    running_version: app.getVersion(),
    target_version: targetVersion,
    update_attempt_id: updateAttemptId(targetVersion, createAttempt),
    platform: process.platform,
    os_version: osRelease(),
    app_channel: deriveAppChannel(app.getVersion()),
    is_packaged: app.isPackaged,
    updater_provider: 'todesktop',
    updater_mode: app.isPackaged ? 'packaged' : 'development',
    ...properties
  })
}

const URL_QUERY = /(https?:\/\/[^\s?#"'<>]+)\?[^\s#"'<>]*/gi

function logUpdate(level: 'info' | 'warn' | 'error', message: string): void {
  console[level](`[app-update] ${scrubAll(message).replace(URL_QUERY, '$1?[query removed]')}`)
}

function currentAppLocation(): ReturnType<typeof describeAppLocation> {
  return describeAppLocation(app.getPath('exe'), process.platform, homedir())
}

function _setUpdateState(next: AppUpdateState): void {
  _appUpdateState = next
  for (const cb of _stateChangeCallbacks) {
    try {
      cb(next)
    } catch {}
  }
  _broadcastToRenderer('app-update:state-changed', next)
}

const NO_UPDATE_AVAILABLE_MESSAGE = 'No update available. Try checking for updates first.'
const UPDATER_UNAVAILABLE_MESSAGE = 'ToDesktop auto-updater is unavailable.'

function isAutoInstallEnabled(): boolean {
  return settings.get('autoInstallUpdates') !== false
}

export function notifyAutoUpdateChanged(): void {
  syncInstallOnQuitPolicy()
  if (_appUpdateState.kind === null) return
  const refreshed = isAutoInstallEnabled()
  if (_appUpdateState.autoUpdate === refreshed) return
  _setUpdateState({ ..._appUpdateState, autoUpdate: refreshed })
}

function isSystemPackageInstall(): boolean {
  if (process.platform !== 'linux' || !app.isPackaged) return false
  if (process.env.APPIMAGE) return false
  const appPath = app.getPath('exe')
  return appPath.startsWith('/opt/') || appPath.startsWith('/usr/')
}

function isWindowsOptOutGate(key: 'installUpdatesOnStartup' | 'showInstallerUI'): boolean {
  if (process.platform !== 'win32') return false
  return settings.get(key) !== false
}

function isStartupInstallEnabled(): boolean {
  return isWindowsOptOutGate('installUpdatesOnStartup')
}

function isInstallerUIEnabled(): boolean {
  return isWindowsOptOutGate('showInstallerUI')
}

let _installOnQuitSuppressedForSession = false
let _installOnQuitHeldForNonNewerBuild = false

export function suppressInstallOnQuit(): void {
  _installOnQuitSuppressedForSession = true
  try {
    electronAutoUpdater.autoInstallOnAppQuit = false
  } catch {}
}

function forbidDowngrade(): void {
  try {
    electronAutoUpdater.allowDowngrade = false
  } catch {}
}

export function syncInstallOnQuitPolicy(): void {
  try {
    electronAutoUpdater.autoInstallOnAppQuit =
      !_installOnQuitSuppressedForSession &&
      !_installOnQuitHeldForNonNewerBuild &&
      !isStartupInstallEnabled() &&
      isAutoInstallEnabled()
  } catch {}
}

function holdInstallOnQuitForNonNewerBuild(): void {
  _installOnQuitHeldForNonNewerBuild = true
  syncInstallOnQuitPolicy()
}

function releaseInstallOnQuitForNewerBuild(): void {
  if (!_installOnQuitHeldForNonNewerBuild) return
  _installOnQuitHeldForNonNewerBuild = false
  syncInstallOnQuitPolicy()
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : null
}

function versionFromPayload(payload: unknown): string | null {
  const topLevel = asRecord(payload)
  if (!topLevel) return null
  const direct = topLevel.version
  if (typeof direct === 'string' && direct) return direct
  const nested = asRecord(topLevel.updateInfo)
  if (!nested) return null
  const nestedVersion = nested.version
  if (typeof nestedVersion === 'string' && nestedVersion) return nestedVersion
  return null
}

function isStrictlyNewerVersion(offered: string | null | undefined, current: string): boolean {
  if (!offered) return false
  const o = semver.valid(offered)
  const c = semver.valid(current)
  if (!o || !c) return false
  return semver.gt(o, c)
}

function shouldIgnoreNonNewerVersion(version: string, stage: string): boolean {
  if (isStrictlyNewerVersion(version, app.getVersion())) return false
  if (_shouldEmitAppUpdateOnce('comfy.platform.app_update.ignored_not_newer', version)) {
    emitUpdateTelemetry('comfy.platform.app_update.ignored_not_newer', version, {
      version,
      current: app.getVersion(),
      stage
    })
  }
  return true
}

function updaterErrorMessage(args: unknown[]): string {
  for (const arg of args) {
    if (arg instanceof Error && arg.message) return arg.message
  }
  for (const arg of args) {
    if (typeof arg === 'string' && arg.trim()) return arg
  }
  return 'Update check failed.'
}

type DesktopUpdateOperation = 'check' | 'download' | 'apply_restart'
let _lastUpdateError: { key: string; at: number } | null = null
const AUTOMATIC_UPDATE_ERROR_REPORT_INTERVAL_MS = 6 * 60 * 60 * 1000
const _automaticUpdateErrorReportedAt = new Map<string, number>()

function shouldReportUpdateError(key: string, userInitiated: boolean, now: number): boolean {
  if (userInitiated) return true
  const reportedAt = _automaticUpdateErrorReportedAt.get(key)
  if (reportedAt !== undefined && now - reportedAt < AUTOMATIC_UPDATE_ERROR_REPORT_INTERVAL_MS) {
    return false
  }
  _automaticUpdateErrorReportedAt.set(key, now)
  return true
}

interface ActiveUpdateOperation {
  operation: DesktopUpdateOperation
  source: string
  targetVersion: string | null
  userInitiated: boolean
  startedAt: number
}
let _activeUpdateOperation: ActiveUpdateOperation | null = null

function currentUpdateOperation(): ActiveUpdateOperation | null {
  if (!_activeUpdateOperation) return null
  return Date.now() - _activeUpdateOperation.startedAt < 60_000 ? _activeUpdateOperation : null
}

function emitDesktopUpdateError(
  operation: DesktopUpdateOperation,
  error: unknown,
  options: { userInitiated: boolean; targetVersion?: string | null; source: string }
): void {
  const message = Array.isArray(error) ? updaterErrorMessage(error) : updaterErrorMessage([error])
  const targetVersion =
    options.targetVersion === undefined ? _appUpdateState.version : options.targetVersion
  const key = `${operation}|${targetVersion}|${message}`
  const now = Date.now()
  if (_lastUpdateError?.key === key && now - _lastUpdateError.at < 1_000) return
  _lastUpdateError = { key, at: now }
  logUpdate(
    'warn',
    `${operation} failed (source=${options.source}, target=${targetVersion ?? 'unknown'}): ${message}`
  )
  if (!shouldReportUpdateError(key, options.userInitiated, now)) return
  const errorObject = Array.isArray(error)
    ? error.find((value): value is Error => value instanceof Error)
    : error instanceof Error
      ? error
      : null
  emitUpdateTelemetry('comfy.platform.app_update.error', targetVersion, {
    component: 'desktop_application',
    operation,
    stage: operation === 'apply_restart' ? 'install' : operation,
    error_source: options.source,
    setting_use_chinese_mirrors: settings.get('useChineseMirrors') === true,
    ...buildErrorFields(errorObject ?? message),
    ...(errorObject?.stack ? { error_stack: errorTail(errorObject.stack) } : {}),
    user_initiated: options.userInitiated
  })
}

function getAutoUpdater() {
  return todesktop.autoUpdater
}

function bindUpdaterEvents(): void {
  if (_listenersBound) return
  const updater = getAutoUpdater()
  if (!updater) return
  _listenersBound = true

  updater.on('checking-for-update', forbidDowngrade)

  updater.on('update-available', (info: unknown) => {
    const version = versionFromPayload(info)
    if (!version) return
    if (shouldIgnoreNonNewerVersion(version, 'available')) {
      holdInstallOnQuitForNonNewerBuild()
      return
    }
    releaseInstallOnQuitForNewerBuild()
    const autoInstall = isAutoInstallEnabled()
    if (_shouldEmitAppUpdateOnce('comfy.platform.app_update.available', version)) {
      logUpdate('info', `update ${version} available (auto install ${autoInstall ? 'on' : 'off'})`)
      emitUpdateTelemetry(
        'comfy.platform.app_update.available',
        version,
        {
          version,
          auto_update_setting: autoInstall ? 'on' : 'off'
        },
        true
      )
    }
    if (autoInstall) {
      const active = currentUpdateOperation()
      if (active?.operation === 'check') {
        active.operation = 'download'
        active.targetVersion = version
        active.startedAt = Date.now()
      }
      if (_autoDownloadTriggeredFor !== version) {
        _autoDownloadTriggeredFor = version
        if (_shouldEmitAppUpdateOnce('comfy.platform.app_update.download_started', version)) {
          emitUpdateTelemetry(
            'comfy.platform.app_update.download_started',
            version,
            { version, initiator: 'auto' },
            true
          )
        }
      }
      return
    }
    _setUpdateState({ kind: 'available', version, autoUpdate: false })
  })

  updater.on('update-downloaded', (event: unknown) => {
    const version = versionFromPayload(event)
    if (!version) return
    if (shouldIgnoreNonNewerVersion(version, 'downloaded')) {
      holdInstallOnQuitForNonNewerBuild()
      return
    }
    releaseInstallOnQuitForNewerBuild()
    _autoDownloadTriggeredFor = null
    if (_shouldEmitAppUpdateOnce('comfy.platform.app_update.download_complete', version)) {
      logUpdate('info', `update ${version} downloaded`)
      emitUpdateTelemetry('comfy.platform.app_update.download_complete', version, { version }, true)
    }
    try {
      settings.set('pendingDownloadedUpdateVersion', version)
    } catch {}
    _setUpdateState({ kind: 'ready', version, autoUpdate: isAutoInstallEnabled() })
    if (_userInitiatedDownload) {
      _userInitiatedDownload = false
      _broadcastToRenderer('app-update:prompt-restart', { version })
    }
  })

  updater.on('error', (...args: unknown[]) => {
    const wasUserInitiated = _userInitiatedDownload
    const active = currentUpdateOperation()
    const operation =
      active?.operation ??
      (_appUpdateState.kind === 'downloading' || _autoDownloadTriggeredFor || wasUserInitiated
        ? 'download'
        : 'check')
    emitDesktopUpdateError(operation, args, {
      userInitiated: active?.userInitiated ?? wasUserInitiated,
      targetVersion:
        active?.targetVersion ??
        (operation === 'download' ? (_autoDownloadTriggeredFor ?? _appUpdateState.version) : null),
      source: active ? `updater_event:${active.source}` : 'updater_event'
    })
    _activeUpdateOperation = null
    clearQuitReason()
    if (operation === 'apply_restart') resumeRun()
    _autoDownloadTriggeredFor = null
    _userInitiatedDownload = false
    if (_appUpdateState.kind === 'downloading') {
      if (_appUpdateState.autoUpdate) {
        _setUpdateState({ kind: null, version: null, autoUpdate: true })
      } else {
        _setUpdateState({
          kind: 'available',
          version: _appUpdateState.version,
          autoUpdate: _appUpdateState.autoUpdate
        })
      }
    }
    if (wasUserInitiated) {
      _broadcastToRenderer('app-update:user-action-failed', { message: updaterErrorMessage(args) })
    }
  })

  updater.on('download-progress', (info: unknown) => {
    for (const cb of _downloadProgressObservers) cb()
    const p = asRecord(info)
    if (!p) return
    const percent = typeof p.percent === 'number' ? p.percent : null
    const transferred = typeof p.transferred === 'number' ? p.transferred : null
    const total = typeof p.total === 'number' ? p.total : null
    const bytesPerSecond = typeof p.bytesPerSecond === 'number' ? p.bytesPerSecond : null
    const targetVersion = _appUpdateState.version ?? _autoDownloadTriggeredFor
    if (!isStrictlyNewerVersion(targetVersion, app.getVersion())) return
    if (_appUpdateState.kind !== 'downloading' && _appUpdateState.kind !== 'ready') {
      _setUpdateState({
        kind: 'downloading',
        version: targetVersion,
        autoUpdate: isAutoInstallEnabled()
      })
    }
    _broadcastToRenderer('app-update:download-progress', {
      percent,
      transferred,
      total,
      bytesPerSecond
    })
  })
}

const USER_INITIATED_CHECK_TRIGGERS = new Set(['manual-check', 'download-button'])

async function checkForUpdate(
  source: string
): Promise<{ available: boolean; version?: string; error?: string }> {
  const operation: DesktopUpdateOperation =
    source === 'download-button' || source === 'auto-download' ? 'download' : 'check'
  const activeOperation: ActiveUpdateOperation = {
    operation,
    source,
    targetVersion: operation === 'download' ? _appUpdateState.version : null,
    userInitiated: USER_INITIATED_CHECK_TRIGGERS.has(source),
    startedAt: Date.now()
  }
  _activeUpdateOperation = activeOperation
  try {
    const updater = getAutoUpdater()
    if (!updater) {
      if (USER_INITIATED_CHECK_TRIGGERS.has(source)) {
        emitUpdateTelemetry('comfy.platform.app_update.checked', null, {
          trigger: source,
          result: 'updater_unavailable'
        })
      }
      return { available: false, error: UPDATER_UNAVAILABLE_MESSAGE }
    }
    bindUpdaterEvents()
    forbidDowngrade()
    const result = await updater.checkForUpdates({
      source,
      disableUpdateReadyAction: true
    })
    const version = versionFromPayload(result)
    if (version && shouldIgnoreNonNewerVersion(version, 'check')) {
      holdInstallOnQuitForNonNewerBuild()
      return { available: false }
    }
    if (
      version &&
      USER_INITIATED_CHECK_TRIGGERS.has(source) &&
      _shouldEmitAppUpdateOnce('comfy.platform.app_update.checked', version)
    ) {
      emitUpdateTelemetry(
        'comfy.platform.app_update.checked',
        version,
        {
          trigger: source,
          result: 'available'
        },
        true
      )
    }
    return version ? { available: true, version } : { available: false }
  } catch (err) {
    emitDesktopUpdateError(activeOperation.operation, err, {
      userInitiated: activeOperation.userInitiated,
      targetVersion: activeOperation.targetVersion,
      source
    })
    throw err
  } finally {
    if (_activeUpdateOperation === activeOperation) _activeUpdateOperation = null
  }
}

export function runCheck(
  source: string
): Promise<{ available: boolean; version?: string; error?: string }> {
  return checkForUpdate(source)
}

export function getCurrentUpdateState(): AppUpdateState {
  return _appUpdateState
}

export function onUpdateStateChanged(cb: (state: AppUpdateState) => void): () => void {
  _stateChangeCallbacks.add(cb)
  return () => {
    _stateChangeCallbacks.delete(cb)
  }
}

export async function downloadUpdate(): Promise<void> {
  _userInitiatedDownload = true
  emitUpdateTelemetry(
    'comfy.platform.app_update.download_started',
    _appUpdateState.version,
    {
      version: _appUpdateState.version,
      initiator: 'user'
    },
    true
  )
  try {
    const result = await runCheck('download-button')
    if (!result.available && _appUpdateState.kind !== 'ready') {
      _userInitiatedDownload = false
      if (result.error) {
        emitDesktopUpdateError('download', result.error, {
          userInitiated: true,
          source: 'download_check'
        })
      }
      _broadcastToRenderer('app-update:user-action-failed', {
        message: result.error || NO_UPDATE_AVAILABLE_MESSAGE
      })
    }
  } catch (err) {
    _userInitiatedDownload = false
    _broadcastToRenderer('app-update:user-action-failed', {
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

export function installUpdate(userInitiated = true): void {
  const updateSource: InstallAttemptSource = userInitiated ? 'install_call' : 'startup_install'
  if (isSessionEnding()) {
    return
  }
  const updater = getAutoUpdater()
  if (!updater) {
    emitDesktopUpdateError('apply_restart', UPDATER_UNAVAILABLE_MESSAGE, {
      userInitiated,
      source: updateSource
    })
    _broadcastToRenderer('app-update:user-action-failed', { message: UPDATER_UNAVAILABLE_MESSAGE })
    return
  }
  const targetVersion = _appUpdateState.version
  const location = currentAppLocation()
  const isSilent = !isInstallerUIEnabled()
  emitUpdateTelemetry('comfy.platform.app_update.install_triggered', targetVersion, {
    version: targetVersion,
    auto_update_setting: isAutoInstallEnabled() ? 'on' : 'off',
    app_location: location.kind,
    app_location_writable: location.writable
  })
  logUpdate(
    'info',
    `installing ${targetVersion ?? 'unknown version'} over ${app.getVersion()} (source=${updateSource}, silent=${isSilent}, location=${location.kind ?? 'n/a'}, writable=${location.writable})`
  )
  if (
    targetVersion &&
    !writeInstallAttempt({
      attemptId: updateAttemptId(targetVersion),
      targetVersion,
      fromVersion: app.getVersion(),
      source: updateSource,
      triggeredAt: new Date().toISOString()
    })
  ) {
    logUpdate('warn', `could not save the install attempt for ${targetVersion}`)
  }
  try {
    _activeUpdateOperation = {
      operation: 'apply_restart',
      source: updateSource,
      targetVersion: _appUpdateState.version,
      userInitiated,
      startedAt: Date.now()
    }
    setQuitReason('update-install')
    endRunCleanly()
    if (process.platform === 'darwin') {
      app.releaseSingleInstanceLock()
    }
    updater.restartAndInstall({ isSilent })
  } catch (err) {
    _activeUpdateOperation = null
    clearQuitReason()
    resumeRun()
    emitDesktopUpdateError('apply_restart', err, {
      userInitiated,
      source: updateSource
    })
    _broadcastToRenderer('app-update:user-action-failed', {
      message: err instanceof Error ? err.message : String(err)
    })
  }
}

export function _test_setUpdateState(next: AppUpdateState): void {
  _setUpdateState(next)
}

export function recordStartupInstallBackstopRecovered(): void {
  emitUpdateTelemetry(
    'comfy.platform.app_update.startup_install_backstop_recovered',
    _appUpdateState.version ?? settings.get('pendingDownloadedUpdateVersion') ?? null
  )
}

let _processExitRecorded = false

export function recordProcessExit(): void {
  const quitReason = getQuitReason()
  markInstallAttemptExit(
    quitReason,
    new Date(),
    quitReason === 'update-install' ? knownComfyProcesses() : []
  )
  if (_processExitRecorded) return
  const targetVersion = _appUpdateState.version ?? _autoDownloadTriggeredFor
  if (!targetVersion && !_activeUpdateOperation) return
  _processExitRecorded = true
  emitUpdateTelemetry('comfy.platform.app_update.process_exit', targetVersion, {
    quit_reason: getQuitReason(),
    download_in_progress:
      _activeUpdateOperation?.operation === 'download' ||
      _autoDownloadTriggeredFor !== null ||
      _userInitiatedDownload
  })
}

const STARTUP_UPDATE_CHECK_TIMEOUT_MS = 5000

const STARTUP_INSTALL_MIN_SPLASH_MS = 5000

const STARTUP_INSTALL_NOT_READY_LIMIT = 3

type StartupInstallDecision =
  | { attempt: true; version: string }
  | {
      attempt: false
      reason:
        | 'disabled'
        | 'auto_install_disabled'
        | 'e2e'
        | 'system_managed'
        | 'session_ending'
        | 'no_pending'
        | 'loop_breaker'
        | 'marker_unavailable'
      loopBreakerSource?: 'settings' | 'sidecar'
    }

function evaluateStartupInstall(sidecar: StartupAttemptMarkerRead): StartupInstallDecision {
  if (!isStartupInstallEnabled()) return { attempt: false, reason: 'disabled' }
  if (!isAutoInstallEnabled()) return { attempt: false, reason: 'auto_install_disabled' }
  if (process.env['E2E'] === '1') return { attempt: false, reason: 'e2e' }
  if (isSystemPackageInstall()) return { attempt: false, reason: 'system_managed' }
  if (isSessionEnding()) return { attempt: false, reason: 'session_ending' }
  const pending = settings.get('pendingDownloadedUpdateVersion')
  if (!pending || !isStrictlyNewerVersion(pending, app.getVersion())) {
    return { attempt: false, reason: 'no_pending' }
  }
  const lastAttempt = settings.get('lastStartupUpdateAttemptVersion')
  if (lastAttempt === pending) {
    return { attempt: false, reason: 'loop_breaker', loopBreakerSource: 'settings' }
  }
  if (sidecar.state === 'present' && sidecar.marker.version === pending) {
    return { attempt: false, reason: 'loop_breaker', loopBreakerSource: 'sidecar' }
  }
  if (sidecar.state === 'unavailable') {
    return { attempt: false, reason: 'marker_unavailable' }
  }
  return { attempt: true, version: pending }
}

export function hasPendingStartupUpdate(): boolean {
  return evaluateStartupInstall(readStartupAttemptMarker()).attempt
}

type StartupUpdateWaitOutcome = 'ready' | 'downloading' | 'check_failed' | 'timeout'

function waitForStartupUpdateOutcome(timeoutMs: number): Promise<StartupUpdateWaitOutcome> {
  if (getCurrentUpdateState().kind === 'ready') return Promise.resolve('ready')
  return new Promise<StartupUpdateWaitOutcome>((resolve) => {
    let done = false
    const finish = (outcome: StartupUpdateWaitOutcome): void => {
      if (done) return
      done = true
      unsub()
      _downloadProgressObservers.delete(onDownloadProgress)
      clearTimeout(timer)
      resolve(outcome)
    }
    const unsub = onUpdateStateChanged((s) => {
      if (s.kind === 'ready') finish('ready')
    })
    const onDownloadProgress = (): void => finish('downloading')
    _downloadProgressObservers.add(onDownloadProgress)
    const timer = setTimeout(() => finish('timeout'), timeoutMs)
    runCheck('startup-install')
      .then((result) => {
        if (getCurrentUpdateState().kind === 'ready') finish('ready')
        else if (!result.available) finish('check_failed')
      })
      .catch(() => finish('check_failed'))
  })
}

export interface StartupInstallHooks {
  onInstallCommitted?: () => void | Promise<void>
}

function secondsBetween(from: Date, to: Date): number | null {
  const ms = to.getTime() - from.getTime()
  return Number.isFinite(ms) ? Math.max(0, Math.round(ms / 1000)) : null
}

function macShipItLogPath(bundlePath: string): string | null {
  const bundleId = readMacBundleId(bundlePath)
  return bundleId ? shipItLogPath(homedir(), bundleId) : null
}

function reportPreviousInstallAttempt(): void {
  const record = readInstallAttempt()
  if (!record) return
  if (record.reportedOutcome) {
    clearInstallAttempt()
    return
  }
  const running = app.getVersion()
  const installed = !isStrictlyNewerVersion(record.targetVersion, running)
  const outcome = installed
    ? 'installed'
    : running === record.fromVersion
      ? 'not_installed'
      : 'other_version'
  rememberUpdateQuit(record, installed)
  if (!clearInstallAttempt() && !writeInstallAttempt({ ...record, reportedOutcome: outcome })) {
    logUpdate(
      'warn',
      `could not clear or mark the install attempt for ${record.targetVersion}, skipping its outcome`
    )
    return
  }
  const triggeredAt = new Date(record.triggeredAt)
  const exitedAt = record.exitedAt ? new Date(record.exitedAt) : null
  const location = currentAppLocation()
  const shipIt =
    process.platform === 'darwin' && !installed
      ? readShipItReport(macShipItLogPath(location.bundlePath), triggeredAt)
      : null
  emitUpdateTelemetry('comfy.platform.app_update.install_outcome', record.targetVersion, {
    update_attempt_id: record.attemptId,
    outcome,
    install_source: record.source,
    from_version: record.fromVersion,
    seconds_since_trigger: secondsBetween(triggeredAt, new Date()),
    exited_after_trigger: exitedAt !== null,
    seconds_trigger_to_exit: exitedAt ? secondsBetween(triggeredAt, exitedAt) : null,
    exit_quit_reason: record.exitQuitReason ?? null,
    app_location: location.kind,
    app_location_writable: location.writable,
    shipit_log_found: shipIt?.logFound ?? null,
    shipit_ran_after_trigger: shipIt?.ranAfterTrigger ?? null,
    shipit_error_tail: shipIt?.errorTail ?? null
  })
  logUpdate(
    installed ? 'info' : 'warn',
    `previous install of ${record.targetVersion} over ${record.fromVersion}: ${outcome} (source=${record.source}, exited=${exitedAt !== null}, quit_reason=${record.exitQuitReason ?? 'none'}, location=${location.kind ?? 'n/a'}, writable=${location.writable}, shipit_ran=${shipIt?.ranAfterTrigger ?? 'n/a'}, shipit_error=${shipIt?.errorTail ?? 'none'})`
  )
}

export async function applyPendingUpdateOnStartup(hooks?: StartupInstallHooks): Promise<boolean> {
  reportPreviousInstallAttempt()
  const running = app.getVersion()
  const lastAttempt = settings.get('lastStartupUpdateAttemptVersion')
  const pendingVersion = settings.get('pendingDownloadedUpdateVersion')
  let sidecar = readStartupAttemptMarker()

  if (sidecar.state === 'present' && sidecar.marker.attemptId) {
    const previousAttemptId = sidecar.marker.attemptId
    const previousAttemptVersion = sidecar.marker.version
    _updateAttempt = { id: previousAttemptId, version: previousAttemptVersion }
    const outcome = !isStrictlyNewerVersion(previousAttemptVersion, running)
      ? 'installed'
      : pendingVersion === previousAttemptVersion
        ? 'still_pending'
        : !pendingVersion
          ? 'staged_marker_missing'
          : 'unknown'
    if (sidecar.marker.reportedOutcome !== outcome) {
      emitUpdateTelemetry(
        'comfy.platform.app_update.previous_attempt_outcome',
        previousAttemptVersion,
        {
          update_attempt_id: previousAttemptId,
          outcome,
          bakFallbacks: getSafeFileDiagnostics().bakFallbacks
        }
      )
      recordStartupAttemptOutcome(sidecar.marker, outcome)
    }
    if (outcome === 'installed') clearUpdateAttempt(previousAttemptId)
  }

  if (lastAttempt && !isStrictlyNewerVersion(lastAttempt, running)) {
    settings.set('lastStartupUpdateAttemptVersion', undefined)
  }
  if (pendingVersion && !isStrictlyNewerVersion(pendingVersion, running)) {
    settings.set('pendingDownloadedUpdateVersion', undefined)
  }
  const notReadyVersion = settings.get('startupInstallNotReadyVersion')
  if (notReadyVersion && !isStrictlyNewerVersion(notReadyVersion, running)) {
    settings.set('startupInstallNotReadyVersion', undefined)
    settings.set('startupInstallNotReadyCount', undefined)
  }
  const pendingAttemptId = settings.get('pendingDesktopUpdateAttemptId')
  const pendingAttemptVersion = settings.get('pendingDesktopUpdateAttemptVersion')
  if (
    typeof pendingAttemptId === 'string' &&
    typeof pendingAttemptVersion === 'string' &&
    !isStrictlyNewerVersion(pendingAttemptVersion, running)
  ) {
    clearUpdateAttempt(pendingAttemptId)
  }
  if (sidecar.state === 'present' && !isStrictlyNewerVersion(sidecar.marker.version, running)) {
    clearStartupAttemptMarker()
    sidecar = { state: 'absent' }
  }

  const decision = evaluateStartupInstall(sidecar)
  if (pendingVersion && isStrictlyNewerVersion(pendingVersion, running)) {
    emitUpdateTelemetry(
      'comfy.platform.app_update.startup_decision',
      pendingVersion,
      {
        decision: decision.attempt ? 'install' : 'skip',
        reason: decision.attempt ? 'ready_check' : decision.reason,
        pending_version: pendingVersion,
        updater_state: getCurrentUpdateState().kind ?? 'unknown',
        marker_state: sidecar.state,
        marker_source: !decision.attempt ? (decision.loopBreakerSource ?? null) : null,
        bakFallbacks: getSafeFileDiagnostics().bakFallbacks
      },
      true
    )
  }
  if (!decision.attempt) {
    if (
      decision.reason === 'loop_breaker' ||
      decision.reason === 'session_ending' ||
      decision.reason === 'marker_unavailable'
    ) {
      emitUpdateTelemetry(
        'comfy.platform.app_update.startup_install_skipped',
        settings.get('pendingDownloadedUpdateVersion') ?? null,
        {
          reason: decision.reason,
          version: settings.get('pendingDownloadedUpdateVersion') ?? null,
          source: decision.loopBreakerSource ?? null,
          bakFallbacks: getSafeFileDiagnostics().bakFallbacks
        }
      )
    }
    return false
  }

  const waitOutcome = await waitForStartupUpdateOutcome(STARTUP_UPDATE_CHECK_TIMEOUT_MS)

  const state = getCurrentUpdateState()
  if (state.kind !== 'ready' || state.version !== decision.version) {
    const seenVersion = settings.get('startupInstallNotReadyVersion')
    const seenCount = settings.get('startupInstallNotReadyCount')
    const consecutive =
      (seenVersion === decision.version && typeof seenCount === 'number' ? seenCount : 0) + 1
    const pendingNow = settings.get('pendingDownloadedUpdateVersion')
    const markerStillOurs = pendingNow === decision.version
    const abandoned = markerStillOurs && consecutive >= STARTUP_INSTALL_NOT_READY_LIMIT
    try {
      if (abandoned) {
        settings.set('pendingDownloadedUpdateVersion', undefined)
        settings.set('startupInstallNotReadyVersion', undefined)
        settings.set('startupInstallNotReadyCount', undefined)
      } else if (markerStillOurs) {
        settings.set('startupInstallNotReadyVersion', decision.version)
        settings.set('startupInstallNotReadyCount', consecutive)
      } else {
        settings.set('startupInstallNotReadyVersion', undefined)
        settings.set('startupInstallNotReadyCount', undefined)
      }
    } catch {}
    emitUpdateTelemetry('comfy.platform.app_update.startup_install_skipped', decision.version, {
      reason: 'not_ready',
      version: decision.version,
      wait_outcome:
        waitOutcome === 'ready' || state.kind === 'ready' ? 'version_mismatch' : waitOutcome,
      consecutive_not_ready: consecutive,
      abandoned
    })
    return false
  }
  try {
    settings.set('startupInstallNotReadyVersion', undefined)
    settings.set('startupInstallNotReadyCount', undefined)
  } catch {}

  if (isSessionEnding()) {
    emitUpdateTelemetry('comfy.platform.app_update.startup_install_skipped', state.version, {
      reason: 'session_ending',
      version: state.version
    })
    return false
  }

  if (hooks) {
    await hooks.onInstallCommitted?.()
    await new Promise<void>((resolve) => setTimeout(resolve, STARTUP_INSTALL_MIN_SPLASH_MS))
  }

  if (isSessionEnding()) {
    emitUpdateTelemetry('comfy.platform.app_update.startup_install_skipped', state.version, {
      reason: 'session_ending',
      version: state.version
    })
    return false
  }

  const attemptId = updateAttemptId(state.version, true)
  if (!attemptId || !recordStartupAttempt(state.version, attemptId)) {
    emitUpdateTelemetry('comfy.platform.app_update.startup_install_skipped', state.version, {
      reason: 'marker_not_durable',
      version: state.version,
      bakFallbacks: getSafeFileDiagnostics().bakFallbacks
    })
    return false
  }
  try {
    settings.set('lastStartupUpdateAttemptVersion', decision.version)
  } catch {}
  emitUpdateTelemetry('comfy.platform.app_update.startup_install', state.version, {
    version: state.version,
    bakFallbacks: getSafeFileDiagnostics().bakFallbacks
  })
  installUpdate(false)
  return true
}

function stopRunningComfyWhenQuittingForUpdate(): void {
  if (isUpdateInstallQuit() && keepsComfyRunningWhenWindowCloses()) cancelAll()
}

export function register(): void {
  bindUpdaterEvents()
  app.on('before-quit', stopRunningComfyWhenQuittingForUpdate)

  syncInstallOnQuitPolicy()

  ipcMain.handle('check-for-update', async () => {
    try {
      return await runCheck('manual-check')
    } catch (err) {
      return { available: false, error: err instanceof Error ? err.message : String(err) }
    }
  })

  ipcMain.handle('download-update', async () => {
    await downloadUpdate()
  })

  ipcMain.handle('install-update', () => {
    installUpdate()
  })

  ipcMain.handle('get-update-capabilities', () => {
    const systemManaged = isSystemPackageInstall()
    return { canAutoUpdate: !systemManaged, systemManaged }
  })

  ipcMain.handle('get-app-update-state', () => getCurrentUpdateState())

  const runAutoCheck = (): void => {
    runCheck('auto-check').catch(() => {})
  }
  setTimeout(runAutoCheck, 2000)
  setInterval(runAutoCheck, 10 * 60 * 1000)
}
