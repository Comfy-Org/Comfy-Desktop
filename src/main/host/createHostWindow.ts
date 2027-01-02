import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { BrowserWindow, dialog, ipcMain } from 'electron'
import type { WebContentsView } from 'electron'
import path from 'path'
import { titleBarApps, TITLE_BAR_APPS_CHANNEL } from '../apps/appPageView'
import { createWebContentsView } from '../lib/webContentsViewLifetime'
import type { DatadogForwardedError } from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { NewWindowDashboardPage } from '@comfyorg/desktop-host-contract/src/shared/dashboardPages'
import type { InstallationRecord } from '../installations'
import { getAppVersion } from '../lib/ipc'
import { hasBuildsRunningForAppsOnly, stopEveryBuildRunningForAppsOnly } from '../apps/localComfy'
import { removeAppMenu } from '../menu'
import { attachContextMenu } from '../lib/contextMenu'
import * as i18n from '../lib/i18n'
import { passkeyBannerScript } from '../auth/passkeyBanner'
import { LEAVE_PAGE_BUTTON, leavePagePrompt } from './leavePagePrompt'
import { tryOpenExternalUrl } from '../lib/openExternal'
import { guardPermissionRequests } from '../lib/sessionPermissions'
import {
  attachSessionDownloadHandler,
  detachWindowDownloads,
  getDownloadsTrayState
} from '../lib/comfyDownloadManager'
import {
  handleFirebasePopup,
  isFirebaseAuthHandlerUrl,
  type SignInFailureContext
} from '../auth/firebaseBridge'
import {
  isCheckoutUrl,
  isLikelyDownloadUrl,
  shouldOpenInPopup,
  startPopupDownload
} from '../lib/allowedPopups'
import { COMFY_BG, TITLEBAR_BG } from '../lib/theme'
import {
  TITLEBAR_HEIGHT,
  TRAFFIC_LIGHT_POSITION,
  titleBarOverlayForTheme
} from '../lib/titleBarOverlay'
import {
  _hasActiveLocalLaunch,
  _isRestartingLocalBuild,
  _registerExtraBroadcastTarget,
  _runningSessions,
  _unregisterExtraBroadcastTarget,
  hasRunningSessions,
  keepsComfyRunningWhenWindowCloses,
  resolveTheme
} from '../lib/ipc/shared'
import * as mainTelemetry from '../lib/telemetry'
import { getUserTier } from '../lib/userTier'
import { trackFirebaseAuthReporter } from '../lib/firebaseAuthIdentity'
import { forwardDatadogError } from '../lib/processErrorHandlers'
import {
  agreeToStopWork,
  forgetAgreedWork,
  workStoppedBy,
  type InterruptedWork
} from './interruptedWork'
import { modelStagingSignal } from '../sources/comfybuilder/modelStagingTask'
import { recordDashboardSurface, recordInstanceSurface } from '../lib/lastSession'
import * as settings from '../settings'
import * as updater from '../lib/updater'
import {
  getSavedBounds,
  getWindowOptions,
  saveWindowBounds,
  type WindowBounds
} from '../lib/windowState'
import {
  defaultWindowBoundsMatching,
  defaultWindowBoundsUnderCursor,
  fitWindowToDisplay,
  fitWindowToWorkArea,
  type FittedWindow,
  type FreshWindowBounds
} from '../lib/defaultWindowSize'
import { ensureSystemModal } from '../popups/systemModal'
import {
  hideTitlePopupForParent,
  prewarmTitlePopup,
  showPendingDiskSpaceWarning
} from '../popups/titlePopup'
import { showsInstallSite } from './installSite'
import { destroyPanelView, ensurePanelView } from './panelView'
import { layoutHostedWorkspace } from './hostedWorkspace'
import { isHtmlFullscreen, trackHtmlFullscreen } from './htmlFullscreen'
import { expectedPartitionFor } from './partition'
import {
  comfyWindows,
  computeBodyMode,
  dropAttachClaimsForWindow,
  hasRunningSessionForEntry,
  isChooserHost,
  isInstallHost,
  nextWindowKey,
  registerHostEntry,
  revealColdStartHostIfPending,
  setLastFocusedInstallationId,
  shouldConfirmKillForEntry,
  unregisterHostEntry
} from './registry'
import type { ComfyWindowEntry, ComfyPanelKey } from './registry'

export type CloseConsultResult = 'cleared' | 'aborted' | 'defer'

export type CloseWindowChoice = 'close' | 'cancel'

export function buildFirebaseAuthForwardedError(
  failure: SignInFailureContext
): DatadogForwardedError {
  const source =
    failure.flow === 'desktop_login_code'
      ? 'firebase-desktop-login-code-failed'
      : 'firebase-loopback-bridge-failed'
  return {
    source,
    message: 'Firebase sign-in failed',
    level: 'warn',
    context: { origin: 'main-process', ...failure }
  }
}

export function shouldBailAfterConsult(consult: CloseConsultResult, forceClose: boolean): boolean {
  return consult === 'aborted' && !forceClose
}

export function installCloseNeedsConfirm(
  confirmEnabled: boolean,
  killsLocalSession: boolean,
  isLastInstallWindow: boolean
): boolean {
  return confirmEnabled && (killsLocalSession || isLastInstallWindow)
}

export function shouldShowInstallCloseConfirm(
  confirmEnabled: boolean,
  consult: CloseConsultResult,
  killsLocalSession: boolean,
  forceClose: boolean,
  isLastInstallWindow: boolean
): boolean {
  return (
    installCloseNeedsConfirm(confirmEnabled, killsLocalSession, isLastInstallWindow) &&
    consult === 'defer' &&
    !forceClose
  )
}

export function localComfyRunningOrStarting(): boolean {
  return (
    [..._runningSessions.values()].some((session) => !session.url) ||
    _hasActiveLocalLaunch() ||
    _isRestartingLocalBuild()
  )
}

export function desktopStaysWithoutWindows(): boolean {
  return process.platform === 'darwin' && localComfyRunningOrStarting()
}

export function isLastHostWindow(): boolean {
  return Array.from(comfyWindows.values()).filter((e) => !e.window.isDestroyed()).length <= 1
}

export function closeQuitsDesktop(isLastWindow: boolean): boolean {
  if (!keepsComfyRunningWhenWindowCloses()) return isLastWindow
  return isLastWindow && !desktopStaysWithoutWindows()
}

export function quitsOnceEveryWindowClosed(): boolean {
  if (!keepsComfyRunningWhenWindowCloses()) return !hasRunningSessions()
  return !desktopStaysWithoutWindows()
}

export function closeStopsLocalComfy(
  entry: ComfyWindowEntry | null | undefined,
  isLastWindow: boolean
): boolean {
  if (keepsComfyRunningWhenWindowCloses()) {
    return closeQuitsDesktop(isLastWindow) && localComfyRunningOrStarting()
  }
  return shouldConfirmKillForEntry(entry) || (isLastWindow && hasBuildsRunningForAppsOnly())
}

export function shouldBailAfterCloseChoice(
  choice: CloseWindowChoice,
  forceClose: boolean
): boolean {
  return choice === 'cancel' && !forceClose
}

const APP_ICON = path.join(__dirname, '..', '..', 'assets', 'Comfy_Logo_x256.png')
const APP_VERSION = getAppVersion()

export const CHOOSER_HOST_TITLE_TEXT = 'Comfy'
export const CHOOSER_HOST_WINDOW_TITLE = `${CHOOSER_HOST_TITLE_TEXT} · v${APP_VERSION}`

const CHOOSER_HOST_BOUNDS_KEY = 'chooser'
export const CLOUD_DEPLOYMENT_BOUNDS_KEY = 'cloud-deployment'

export interface HostWindowFactories {
  consultPanelRendererClose: (
    panelView: WebContentsView | null | undefined
  ) => Promise<'cleared' | 'aborted' | 'defer'>
  confirmCloseInstanceWindow: (
    window: BrowserWindow,
    quitsDesktop: boolean,
    stopsLocalComfy: boolean,
    theme: { bg: string; text: string },
    work: readonly InterruptedWork[]
  ) => Promise<CloseWindowChoice>
  detachInstallImpl: (entry: ComfyWindowEntry) => void
  quitNeedsInstallAnswer: () => boolean
  confirmQuitStopsInstalls: (askIn?: ComfyWindowEntry) => Promise<boolean>
  preClearedClose: WeakSet<BrowserWindow>
  computeInstallUpdateAvailable: (
    installationId: string
  ) => Promise<{ available: boolean; version?: string }>
}

let factories: HostWindowFactories | null = null

export function setHostWindowFactories(opts: HostWindowFactories): void {
  factories = opts
}

function getFactories(): HostWindowFactories {
  if (!factories) {
    throw new Error('setHostWindowFactories must be called before host construction')
  }
  return factories
}

const PASSKEY_BANNER_PREFIXES = ['https://accounts.google.com/', 'https://github.com/login']

const PASSKEY_BANNER_CSS =
  `#comfy-passkey-banner{position:fixed;top:0;left:0;right:0;z-index:999999;` +
  `background:#eff6ff;color:#1e40af;font:13px/1.4 system-ui,sans-serif;` +
  `padding:8px 12px;text-align:center;border-bottom:1px solid #93c5fd;box-sizing:border-box;}`

function injectMacPasskeyWarning(childWindow: BrowserWindow): void {
  if (process.platform !== 'darwin') return

  const inject = (): void => {
    const url = childWindow.webContents.getURL()
    if (!PASSKEY_BANNER_PREFIXES.some((prefix) => url.startsWith(prefix))) return
    childWindow.webContents
      .insertCSS(PASSKEY_BANNER_CSS)
      .then(() => childWindow.webContents.executeJavaScript(passkeyBannerScript()))
      .catch(() => {})
  }

  childWindow.webContents.on('dom-ready', inject)
  childWindow.webContents.on('did-navigate-in-page', inject)
}

export interface CreateHostWindowOpts {
  windowTitle: string
  boundsKey: string
  initialTheme: { bg: string; text: string }
  titleBarOverlay: Electron.TitleBarOverlay | undefined
  comfyWebPreferences: Electron.WebPreferences
  titleBarBackground: string
  titleBarInstallationIdParam: string
  initialTitleBarText: string
  initialSourceCategory: string | null
  initiallyHidden?: boolean
  nearWindow?: BrowserWindow
}

export interface CreateHostWindowResult {
  windowKey: number
  comfyWindow: BrowserWindow
  titleBarView: WebContentsView
  comfyView: WebContentsView
  entry: ComfyWindowEntry
  layoutViews: () => void
}

const CASCADE_STEP_PX = 30

export function cascadeOffsetForCollisions<
  T extends Partial<Electron.BrowserWindowConstructorOptions>
>(windowOptions: T, existingOrigins: ReadonlyArray<{ x: number; y: number }>): T {
  if (typeof windowOptions.x !== 'number' || typeof windowOptions.y !== 'number') {
    return windowOptions
  }
  let { x, y } = windowOptions
  let bumped = true
  while (bumped) {
    bumped = false
    for (const origin of existingOrigins) {
      if (origin.x === x && origin.y === y) {
        x += CASCADE_STEP_PX
        y += CASCADE_STEP_PX
        bumped = true
        break
      }
    }
  }
  return { ...windowOptions, x, y }
}

function liveHostOrigins(): { x: number; y: number }[] {
  const origins: { x: number; y: number }[] = []
  for (const [, entry] of comfyWindows) {
    if (entry.window.isDestroyed()) continue
    const { x, y } = entry.window.getBounds()
    origins.push({ x, y })
  }
  return origins
}

function liveBoundsKeyFor(entry: ComfyWindowEntry): string {
  if (entry.cloudDeploymentId != null) return CLOUD_DEPLOYMENT_BOUNDS_KEY
  return entry.installationId ?? CHOOSER_HOST_BOUNDS_KEY
}

function liveBoundsOf(win: BrowserWindow | undefined): Electron.Rectangle | null {
  if (!win || win.isDestroyed()) return null
  return win.getBounds()
}

function findLiveSiblingBounds(boundsKey: string): Electron.Rectangle | null {
  for (const [, entry] of comfyWindows) {
    if (entry.window.isDestroyed()) continue
    if (boundsKey !== CHOOSER_HOST_BOUNDS_KEY && liveBoundsKeyFor(entry) !== boundsKey) continue
    return entry.window.getBounds()
  }
  return null
}

export interface HostWindowPlacement {
  bounds: FittedWindow
  maximizeNow: boolean
  maximizeOnReveal: boolean
}

function defaultWhenLargerThanScreen(saved: WindowBounds): FreshWindowBounds | null {
  const fresh = defaultWindowBoundsMatching(saved)
  const fits = saved.width <= fresh.workArea.width && saved.height <= fresh.workArea.height
  return fits ? null : fresh
}

export function placeHostWindow(
  boundsKey: string,
  initiallyHidden: boolean,
  sibling: Electron.Rectangle | null,
  existingOrigins: ReadonlyArray<{ x: number; y: number }>,
  requester: Electron.Rectangle | null = null
): HostWindowPlacement {
  const saved = getSavedBounds(boundsKey)
  const anchor = requester ?? sibling
  const fresh = anchor
    ? defaultWindowBoundsMatching(anchor)
    : saved
      ? defaultWhenLargerThanScreen(saved)
      : defaultWindowBoundsUnderCursor()
  const initialOptions = fresh
    ? {
        x: anchor?.x ?? fresh.x,
        y: anchor?.y ?? fresh.y,
        width: fresh.width,
        height: fresh.height
      }
    : getWindowOptions(boundsKey)
  const cascaded = cascadeOffsetForCollisions(initialOptions, existingOrigins)
  const maximize = fresh ? fresh.maximize : saved?.maximized === true
  return {
    bounds: fresh ? fitWindowToWorkArea(cascaded, fresh.workArea) : fitWindowToDisplay(cascaded),
    maximizeNow: maximize && !initiallyHidden,
    maximizeOnReveal: maximize && initiallyHidden
  }
}

export function isWindowLayoutable(
  win: Pick<BrowserWindow, 'isDestroyed' | 'isMinimized'>
): boolean {
  return !win.isDestroyed() && !win.isMinimized()
}

function closeConsequences(entry: ComfyWindowEntry) {
  const isLastWindow = isLastHostWindow()
  const quitsDesktop = closeQuitsDesktop(isLastWindow)
  const stopsLocalComfy = closeStopsLocalComfy(entry, isLastWindow)
  return {
    isLastWindow,
    quitsDesktop,
    stopsLocalComfy,
    work: workStoppedBy({
      panel: entry.panelView?.webContents,
      quitsDesktop,
      stoppingServer: stopsLocalComfy ? entry.comfyUrl : undefined,
      aborting: modelStagingSignal(entry.installationId)
    })
  }
}

export async function confirmHostWindowClose(
  comfyWindow: BrowserWindow,
  windowKey: number,
  fx: Pick<
    HostWindowFactories,
    | 'consultPanelRendererClose'
    | 'confirmCloseInstanceWindow'
    | 'quitNeedsInstallAnswer'
    | 'confirmQuitStopsInstalls'
    | 'preClearedClose'
  >
): Promise<boolean> {
  const entry = comfyWindows.get(windowKey)
  const skipConsult = fx.preClearedClose.has(comfyWindow)
  if (!skipConsult) hideTitlePopupForParent(comfyWindow)
  const consult: CloseConsultResult = skipConsult
    ? 'cleared'
    : await fx.consultPanelRendererClose(entry?.panelView)
  if (shouldBailAfterConsult(consult, fx.preClearedClose.has(comfyWindow))) return false
  const entryForClose = comfyWindows.get(windowKey)
  if (!entryForClose || comfyWindow.isDestroyed()) return false
  const forceClose = fx.preClearedClose.has(comfyWindow)
  let consequences = closeConsequences(entryForClose)
  const installQuestionCoversClose =
    consequences.quitsDesktop && consequences.work.length === 0 && fx.quitNeedsInstallAnswer()
  const windowQuestion = shouldShowInstallCloseConfirm(
    settings.get('confirmBeforeClosingWindow') === true,
    consult,
    consequences.stopsLocalComfy,
    forceClose,
    consequences.quitsDesktop && isInstallHost(entryForClose)
  )
  let askAboutWindow = windowQuestion && !installQuestionCoversClose
  let agreedToStopBuilds =
    windowQuestion && installQuestionCoversClose && consequences.stopsLocalComfy
  while (askAboutWindow || consequences.work.length > 0) {
    const { quitsDesktop, stopsLocalComfy, work } = consequences
    const choice = await fx.confirmCloseInstanceWindow(
      comfyWindow,
      quitsDesktop,
      stopsLocalComfy,
      entryForClose.lastTheme,
      work
    )
    const forcedWhileAsking = !forceClose && fx.preClearedClose.has(comfyWindow)
    if (
      comfyWindow.isDestroyed() ||
      shouldBailAfterCloseChoice(choice, forcedWhileAsking && work.length === 0)
    ) {
      fx.preClearedClose.delete(comfyWindow)
      forgetAgreedWork()
      return false
    }
    if (askAboutWindow) {
      agreedToStopBuilds = choice === 'close' && quitsDesktop && stopsLocalComfy
    }
    askAboutWindow = false
    consequences = closeConsequences(entryForClose)
    consequences.work = agreeToStopWork(work, consequences.work)
  }
  fx.preClearedClose.delete(comfyWindow)
  if (consequences.quitsDesktop && !(await fx.confirmQuitStopsInstalls(entryForClose))) {
    forgetAgreedWork()
    return false
  }
  if (comfyWindow.isDestroyed()) return false
  if (agreedToStopBuilds && consequences.isLastWindow && !keepsComfyRunningWhenWindowCloses()) {
    void stopEveryBuildRunningForAppsOnly()
  }
  return true
}

export function createHostWindow(opts: CreateHostWindowOpts): CreateHostWindowResult {
  forgetAgreedWork()
  const fx = getFactories()
  const windowKey = nextWindowKey()
  const placement = placeHostWindow(
    opts.boundsKey,
    opts.initiallyHidden === true,
    findLiveSiblingBounds(opts.boundsKey),
    liveHostOrigins(),
    liveBoundsOf(opts.nearWindow)
  )
  const comfyWindow = new BrowserWindow({
    ...placement.bounds,
    show: !opts.initiallyHidden,
    icon: APP_ICON,
    title: opts.windowTitle,
    backgroundColor: COMFY_BG,
    titleBarStyle: 'hidden',
    ...(process.platform === 'darwin'
      ? { trafficLightPosition: TRAFFIC_LIGHT_POSITION }
      : { titleBarOverlay: opts.titleBarOverlay }),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true
    }
  })
  comfyWindow.setMenuBarVisibility(false)

  prewarmTitlePopup(comfyWindow)

  const titleBarView = createWebContentsView({
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: false,
      preload: path.join(__dirname, '../preload/comfyTitleBarPreload.js')
    }
  })
  titleBarView.setBackgroundColor(opts.titleBarBackground)
  loadTitleBarUrl(titleBarView, opts.titleBarInstallationIdParam)
  comfyWindow.contentView.addChildView(titleBarView)
  attachContextMenu(comfyWindow, titleBarView.webContents)
  _registerExtraBroadcastTarget(titleBarView.webContents)
  mainTelemetry.registerTelemetryRelayTarget(titleBarView.webContents)

  const comfyView = buildComfyView(comfyWindow, opts.comfyWebPreferences, windowKey)
  comfyWindow.contentView.addChildView(comfyView)

  const titleBarTotal = TITLEBAR_HEIGHT + 1
  const layoutViews = (): void => {
    if (!isWindowLayoutable(comfyWindow)) return
    const entry = comfyWindows.get(windowKey)
    const [width, height] = comfyWindow.getContentSize() as [number, number]
    const bodyHeight = Math.max(0, height - titleBarTotal)
    const bodyRect = { x: 0, y: titleBarTotal, width, height: bodyHeight }
    titleBarView.setBounds({ x: 0, y: 0, width, height: titleBarTotal })

    const activeComfyView = entry?.comfyView ?? comfyView

    const mode = entry ? computeBodyMode(entry) : 'comfy'
    const isOverlayMode = mode === 'feedback'
    const showPanel = mode !== 'comfy' && !(isOverlayMode && entry?.pendingOverlayReveal)
    const comfyFullscreen =
      (!showPanel || isOverlayMode) &&
      !activeComfyView.webContents.isDestroyed() &&
      isHtmlFullscreen(activeComfyView.webContents)
    titleBarView.setVisible(!comfyFullscreen)
    const comfyRect = comfyFullscreen ? { x: 0, y: 0, width, height } : bodyRect
    const showHosted = entry
      ? layoutHostedWorkspace(
          entry,
          mode === 'chooser' && entry.installationId === null ? bodyRect : null
        )
      : false
    if (showPanel && entry?.panelView) {
      entry.panelView.setBounds(comfyRect)
      entry.panelView.setVisible(!showHosted)
      if (isOverlayMode) {
        activeComfyView.setBounds(comfyRect)
        activeComfyView.setVisible(true)
      } else {
        activeComfyView.setBounds({ x: 0, y: titleBarTotal, width: 0, height: 0 })
        activeComfyView.setVisible(false)
      }
    } else {
      activeComfyView.setBounds(comfyRect)
      activeComfyView.setVisible(true)
      if (entry?.panelView) {
        entry.panelView.setBounds({ x: 0, y: titleBarTotal, width: 0, height: 0 })
        entry.panelView.setVisible(false)
      }
    }
  }
  comfyWindow.on('resize', layoutViews)

  let delayedRelayoutTimer: ReturnType<typeof setTimeout> | null = null
  const relayoutWhenVisible = (): void => {
    setImmediate(() => {
      if (!isWindowLayoutable(comfyWindow)) return
      layoutViews()
    })
    if (delayedRelayoutTimer) clearTimeout(delayedRelayoutTimer)
    delayedRelayoutTimer = setTimeout(() => {
      delayedRelayoutTimer = null
      if (!isWindowLayoutable(comfyWindow)) return
      layoutViews()
    }, 50)
  }
  comfyWindow.on('restore', relayoutWhenVisible)
  comfyWindow.on('show', relayoutWhenVisible)
  comfyWindow.on('closed', () => {
    if (delayedRelayoutTimer) clearTimeout(delayedRelayoutTimer)
  })

  if (placement.maximizeNow) comfyWindow.maximize()

  if (process.platform === 'darwin') {
    const sendFullscreen = (fullscreen: boolean): void => {
      if (titleBarView.webContents.isDestroyed()) return
      titleBarView.webContents.send('comfy-titlebar:fullscreen-changed', fullscreen)
    }
    comfyWindow.on('enter-full-screen', () => sendFullscreen(true))
    comfyWindow.on('leave-full-screen', () => sendFullscreen(false))
  }

  const persistBounds = (): void => {
    const live = comfyWindows.get(windowKey)
    if (!live) return
    if (!isWindowLayoutable(comfyWindow)) return
    const boundsKey = liveBoundsKeyFor(live)
    saveWindowBounds(boundsKey, comfyWindow)
    if (boundsKey !== CHOOSER_HOST_BOUNDS_KEY) {
      saveWindowBounds(CHOOSER_HOST_BOUNDS_KEY, comfyWindow)
    }
  }
  comfyWindow.on('resize', persistBounds)
  comfyWindow.on('move', persistBounds)

  comfyWindow.on('focus', () => {
    const entry = comfyWindows.get(windowKey)
    if (entry) showPendingDiskSpaceWarning(entry)
    if (entry?.installationId && entry.cloudDeploymentId == null) {
      setLastFocusedInstallationId(entry.installationId)
    }
    if (entry && entry.cloudDeploymentId == null) {
      if (hasRunningSessionForEntry(entry)) recordInstanceSurface(entry.installationId)
      else recordDashboardSurface()
    }
  })

  const onTitleBarReadyHandler = (event: Electron.IpcMainEvent): void => {
    if (event.sender !== titleBarView.webContents) return
    if (titleBarView.webContents.isDestroyed()) return
    const entry = comfyWindows.get(windowKey)
    titleBarView.webContents.send('comfy-titlebar:panel-changed', entry?.activePanel ?? 'comfy')
    if (entry) {
      titleBarView.webContents.send('comfy-titlebar:theme-changed', entry.lastTheme)
      titleBarView.webContents.send('comfy-titlebar:title-changed', entry.titleBarText)
      titleBarView.webContents.send('comfy-titlebar:source-category-changed', entry.sourceCategory)
      titleBarView.webContents.send('comfy-titlebar:installation-id-changed', entry.installationId)
      titleBarView.webContents.send(
        'comfy-titlebar:preview-mode-changed',
        entry.previewInstallationId !== null
      )
      if (!entry.comfyView.webContents.isDestroyed()) {
        titleBarView.webContents.send(
          'comfy-titlebar:zoom-changed',
          entry.comfyView.webContents.getZoomLevel()
        )
      }
    }
    titleBarView.webContents.send(
      'comfy-titlebar:app-update-state-changed',
      updater.getCurrentUpdateState()
    )
    titleBarView.webContents.send('comfy-titlebar:downloads-changed', getDownloadsTrayState())
    titleBarView.webContents.send(TITLE_BAR_APPS_CHANNEL, titleBarApps(windowKey))
    const installId = entry?.installationId ?? null
    if (installId !== null) {
      void fx.computeInstallUpdateAvailable(installId).then((state) => {
        if (titleBarView.webContents.isDestroyed()) return
        titleBarView.webContents.send('comfy-titlebar:install-update-changed', state)
      })
    }
    ensureSystemModal(comfyWindow)
  }
  ipcMain.on('comfy-window:title-bar-ready', onTitleBarReadyHandler)

  let closingInFlight = false
  comfyWindow.on('close', (e) => {
    e.preventDefault()
    if (closingInFlight) return
    closingInFlight = true
    void (async () => {
      try {
        const entry = comfyWindows.get(windowKey)
        if (!(await confirmHostWindowClose(comfyWindow, windowKey, fx))) return
        const safeTeardown = (source: string, fn: () => void): void => {
          try {
            fn()
          } catch (err) {
            const message = err instanceof Error ? err.message : String(err)
            const stack = err instanceof Error ? err.stack : undefined
            forwardDatadogError({
              source,
              message,
              stack,
              level: 'error',
              context: { origin: 'main-process', windowKey: String(windowKey) }
            })
          }
        }
        safeTeardown('host-window-close-install-cleanup', () => {
          if (entry?._installCleanup) entry._installCleanup()
        })
        safeTeardown('host-window-close-detach-downloads', () => detachWindowDownloads(comfyWindow))
        safeTeardown('host-window-close-unregister-broadcast-target', () =>
          _unregisterExtraBroadcastTarget(titleBarView.webContents)
        )
        safeTeardown('host-window-close-unregister-telemetry-relay', () =>
          mainTelemetry.unregisterTelemetryRelayTarget(titleBarView.webContents)
        )
        const liveEntry = comfyWindows.get(windowKey)
        const activeComfyView = liveEntry?.comfyView ?? comfyView
        if (liveEntry) {
          safeTeardown('host-window-close-destroy-panel-view', () => destroyPanelView(liveEntry))
        }
        safeTeardown('host-window-close-title-bar-webcontents-close', () =>
          titleBarView.webContents.close()
        )
        safeTeardown('host-window-close-comfy-webcontents-close', () => {
          if (activeComfyView.webContents && !activeComfyView.webContents.isDestroyed()) {
            activeComfyView.webContents.close()
          }
        })
        comfyWindow.destroy()
      } finally {
        closingInFlight = false
      }
    })()
  })

  comfyWindow.on('closed', () => {
    ipcMain.off('comfy-window:title-bar-ready', onTitleBarReadyHandler)
    const closedEntry = comfyWindows.get(windowKey)
    if (closedEntry) unregisterHostEntry(closedEntry)
    dropAttachClaimsForWindow(windowKey)
  })

  const entry: ComfyWindowEntry = {
    windowKey,
    window: comfyWindow,
    comfyView,
    titleBarView,
    panelView: null,
    activePanel: 'comfy',
    lastTheme: opts.initialTheme,
    layoutViews,
    comfyUrl: '',
    installationId: null,
    constructedPartition:
      typeof opts.comfyWebPreferences.partition === 'string'
        ? opts.comfyWebPreferences.partition
        : null,
    firstUseMode: 'none',
    titleBarText: opts.initialTitleBarText,
    sourceCategory: opts.initialSourceCategory,
    previewInstallationId: null,
    coldStartPendingReveal: false,
    maximizeOnReveal: placement.maximizeOnReveal,
    _installCleanup: null,
    detachInstall: () => {}
  }
  entry.detachInstall = () => fx.detachInstallImpl(entry)
  registerHostEntry(entry)

  return { windowKey, comfyWindow, titleBarView, comfyView, entry, layoutViews }
}

export function loadTitleBarUrl(titleBarView: WebContentsView, installationId: string): void {
  const isDev = !!process.env['ELECTRON_RENDERER_URL']
  const tbLoad = isDev
    ? titleBarView.webContents.loadURL(
        `${(process.env['ELECTRON_RENDERER_URL'] as string).replace(/\/$/, '')}/comfyTitleBar.html?installationId=${encodeURIComponent(installationId)}`
      )
    : titleBarView.webContents.loadFile(path.join(__dirname, '../renderer/comfyTitleBar.html'), {
        query: { installationId }
      })
  void tbLoad.catch(() => {})
}

export { expectedPartitionFor }

export function buildComfyView(
  comfyWindow: BrowserWindow,
  webPreferences: Electron.WebPreferences,
  windowKey: number
): WebContentsView {
  const defaultFontFamily: Electron.WebPreferences['defaultFontFamily'] = {
    ...webPreferences.defaultFontFamily,
    monospace:
      process.platform === 'darwin'
        ? 'Menlo'
        : process.platform === 'win32'
          ? 'Consolas'
          : 'monospace'
  }
  const comfyView = createWebContentsView({
    webPreferences: { ...webPreferences, defaultFontFamily }
  })
  comfyView.setBackgroundColor(COMFY_BG)

  const comfyContents = comfyView.webContents
  trackFirebaseAuthReporter(comfyContents)
  trackHtmlFullscreen(comfyContents, () => comfyWindows.get(windowKey)?.layoutViews())
  attachSessionDownloadHandler(comfyContents.session)
  guardPermissionRequests(comfyContents.session)

  comfyContents.on('did-create-window', (childWindow) => {
    childWindow.setIcon(APP_ICON)
    if (process.platform !== 'darwin') removeAppMenu(childWindow)
    injectMacPasskeyWarning(childWindow)
  })
  comfyContents.setWindowOpenHandler(({ url: childUrl }) => {
    if (isFirebaseAuthHandlerUrl(childUrl)) {
      const entry = comfyWindows.get(windowKey)
      if (!entry || !showsInstallSite(entry, comfyContents.getURL())) return { action: 'deny' }
      void handleFirebasePopup(childUrl, comfyContents, {
        parentWindow: comfyWindow,
        onError: (failure) => {
          forwardDatadogError(buildFirebaseAuthForwardedError(failure))
        }
      })
      return { action: 'deny' }
    }
    if (isCheckoutUrl(childUrl)) {
      mainTelemetry.capture(EVENTS.BILLING.CHECKOUT_OPENED, {
        source: 'system_browser',
        user_tier: getUserTier()
      })
      void tryOpenExternalUrl(childUrl)
      return { action: 'deny' }
    }

    if (shouldOpenInPopup(childUrl)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: { webPreferences: { preload: undefined } }
      }
    }
    if (isLikelyDownloadUrl(childUrl)) {
      startPopupDownload(comfyContents.session, childUrl)
      return { action: 'deny' }
    }
    void tryOpenExternalUrl(childUrl)
    return { action: 'deny' }
  })
  comfyContents.on('will-prevent-unload', (e) => {
    const entry = comfyWindows.get(windowKey)
    if (!entry) return
    if (entry.leaveConsent === 'ask' && !confirmsLeavingPage(entry)) {
      entry.leaveConsent = 'refused'
      return
    }
    e.preventDefault()
  })
  attachContextMenu(comfyWindow, comfyContents)
  return comfyView
}

function confirmsLeavingPage(entry: ComfyWindowEntry): boolean {
  if (entry.window.isDestroyed()) return true
  return (
    dialog.showMessageBoxSync(
      entry.window,
      leavePagePrompt((key, params) => i18n.t(key, params))
    ) === LEAVE_PAGE_BUTTON
  )
}

export function rebuildComfyViewIfNeeded(
  entry: ComfyWindowEntry,
  installation: InstallationRecord
): void {
  const expectedPartition = expectedPartitionFor(installation)
  if (entry.constructedPartition === expectedPartition) return
  if (entry.window.isDestroyed()) return

  const oldView = entry.comfyView
  const newView = buildComfyView(
    entry.window,
    {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../preload/comfyPreload.js'),
      partition: expectedPartition
    },
    entry.windowKey
  )
  entry.window.contentView.addChildView(newView)
  oldView.setVisible(false)
  entry.window.contentView.removeChildView(oldView)
  if (!oldView.webContents.isDestroyed()) oldView.webContents.close()
  entry.comfyView = newView
  entry.constructedPartition = expectedPartition
}

export function getChooserHostTheme(): { bg: string; text: string } {
  const overlay = titleBarOverlayForTheme(resolveTheme() === 'dark')
  return { bg: overlay.color ?? TITLEBAR_BG, text: overlay.symbolColor ?? '#dddddd' }
}

export function applyChooserHostTheme(entry: ComfyWindowEntry): void {
  if (isInstallHost(entry)) return
  if (entry.window.isDestroyed()) return
  const theme = getChooserHostTheme()
  entry.lastTheme = theme
  if (!entry.titleBarView.webContents.isDestroyed()) {
    entry.titleBarView.webContents.send('comfy-titlebar:theme-changed', theme)
  }
  if (process.platform !== 'darwin') {
    try {
      entry.window.setTitleBarOverlay({ color: theme.bg, symbolColor: theme.text })
    } catch {}
  }
}

export function applyChooserHostThemeToAll(): void {
  for (const [, entry] of comfyWindows) {
    if (isChooserHost(entry)) {
      applyChooserHostTheme(entry)
    }
  }
}

export interface OpenChooserHostWindowOptions {
  deferColdStartReveal?: boolean
  dashboardPage?: NewWindowDashboardPage
  nearWindow?: BrowserWindow
}

export function openChooserHostWindow(
  initialPanel: ComfyPanelKey = 'comfy',
  opts: OpenChooserHostWindowOptions = {}
): BrowserWindow {
  const initialChooserTheme = getChooserHostTheme()

  const { comfyWindow, entry, titleBarView } = createHostWindow({
    windowTitle: CHOOSER_HOST_WINDOW_TITLE,
    boundsKey: CHOOSER_HOST_BOUNDS_KEY,
    initialTheme: initialChooserTheme,
    titleBarOverlay:
      process.platform === 'darwin'
        ? undefined
        : titleBarOverlayForTheme(resolveTheme() === 'dark'),
    comfyWebPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      preload: path.join(__dirname, '../preload/comfyPreload.js'),
      partition: 'persist:shared'
    },
    titleBarBackground: initialChooserTheme.bg,
    titleBarInstallationIdParam: '',
    initialTitleBarText: CHOOSER_HOST_TITLE_TEXT,
    initialSourceCategory: null,
    initiallyHidden: true,
    nearWindow: opts.nearWindow
  })

  entry.coldStartPendingReveal = !opts.deferColdStartReveal

  entry.activePanel = initialPanel
  ensurePanelView(
    entry.windowKey,
    entry,
    computeBodyMode(entry),
    opts.dashboardPage ?? settings.startPage()
  )

  entry.layoutViews()

  const revealKey = entry.windowKey

  if (opts.deferColdStartReveal) return comfyWindow

  titleBarView.webContents.once('dom-ready', () => revealColdStartHostIfPending(revealKey))

  const backstopTimer = setTimeout(() => revealColdStartHostIfPending(revealKey), 2_000)
  comfyWindow.once('closed', () => clearTimeout(backstopTimer))

  return comfyWindow
}
