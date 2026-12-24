import { ipcMain } from 'electron'
import type { BrowserWindow, WebContentsView } from 'electron'
import { stopEveryBuildRunningForAppsOnly } from '../apps/localComfy'
import * as ipc from '../lib/ipc'
import { _runningSessions, keepsComfyRunningWhenWindowCloses } from '../lib/ipc/shared'
import { COMFY_BG } from '../lib/theme'
import { destroyPanelView, ensurePanelView } from './panelView'
import { openSystemModalAsync } from '../popups/systemModal'
import type { ModalDetailGroup } from '@comfyorg/desktop-host-contract/src/types/ipc'
import {
  agreeToStopShares,
  forgetAgreedShares,
  sharesStoppedByClosing,
  unfinishedShareLines
} from '../devplatform/unfinishedShares'
import type { NamedShare } from '../devplatform/unfinishedShares'
import { recordDashboardSurface } from '../lib/lastSession'
import * as settings from '../settings'
import { confirmQuitStopsInstalls, quitNeedsInstallAnswer } from './installQuitPrompt'
import { runningInstallIds } from '../lib/ipc/installationVisibility'
import {
  comfyWindows,
  getEntryByInstallationId,
  isChooserHost,
  isInstallHost,
  shouldConfirmKillForEntry
} from './registry'
import type { ComfyWindowEntry } from './registry'
import { navigatorFor } from './buildNavigator'
import {
  applyChooserHostTheme,
  CHOOSER_HOST_TITLE_TEXT,
  CHOOSER_HOST_WINDOW_TITLE,
  closeQuitsDesktop,
  isLastHostWindow,
  closeStopsLocalComfy,
  installCloseNeedsConfirm
} from './createHostWindow'
import type { CloseWindowChoice } from './createHostWindow'
import * as i18n from '../lib/i18n'

export const preClearedClose = new WeakSet<BrowserWindow>()

type PanelConsultResult = 'cleared' | 'aborted' | 'defer'

async function consultPanelRenderer(
  panelView: WebContentsView | null | undefined,
  requestPrefix: 'comfy-window:request-close' | 'comfy-window:request-return-to-dashboard',
  fallback: PanelConsultResult
): Promise<PanelConsultResult> {
  if (!panelView || panelView.webContents.isDestroyed()) return fallback
  return new Promise<PanelConsultResult>((resolve) => {
    const prefix = requestPrefix === 'comfy-window:request-close' ? 'close' : 'rtd'
    const requestId = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2)}`
    const ackChannel = `${requestPrefix}-ack`
    const responseChannel = `${requestPrefix}-response`
    let settled = false
    let acked = false
    const cleanup = (): void => {
      ipcMain.off(ackChannel, onAck)
      ipcMain.off(responseChannel, onResponse)
      if (!panelView.webContents.isDestroyed()) {
        panelView.webContents.off('render-process-gone', onCrash)
        panelView.webContents.off('destroyed', onCrash)
      }
    }
    const onAck = (
      event: Electron.IpcMainEvent,
      payload: { requestId?: string } | undefined
    ): void => {
      if (event.sender !== panelView.webContents) return
      if (payload?.requestId !== requestId) return
      acked = true
    }
    const onResponse = (
      event: Electron.IpcMainEvent,
      payload: { requestId?: string; cleared?: boolean; defer?: boolean } | undefined
    ): void => {
      if (event.sender !== panelView.webContents) return
      if (payload?.requestId !== requestId) return
      if (settled) return
      settled = true
      cleanup()
      resolve(payload?.defer ? 'defer' : payload?.cleared ? 'cleared' : 'aborted')
    }
    const onCrash = (): void => {
      if (settled) return
      settled = true
      cleanup()
      resolve(fallback)
    }
    ipcMain.on(ackChannel, onAck)
    ipcMain.on(responseChannel, onResponse)
    panelView.webContents.on('render-process-gone', onCrash)
    panelView.webContents.on('destroyed', onCrash)
    try {
      panelView.webContents.send(requestPrefix, { requestId })
    } catch {
      settled = true
      cleanup()
      resolve(fallback)
      return
    }
    setTimeout(() => {
      if (settled || acked) return
      settled = true
      cleanup()
      resolve(fallback)
    }, 2000)
  })
}

export async function consultPanelRendererClose(
  panelView: WebContentsView | null | undefined
): Promise<PanelConsultResult> {
  return consultPanelRenderer(panelView, 'comfy-window:request-close', 'defer')
}

export async function consultPanelRendererReturnToDashboard(
  panelView: WebContentsView | null | undefined
): Promise<boolean> {
  return (
    (await consultPanelRenderer(
      panelView,
      'comfy-window:request-return-to-dashboard',
      'cleared'
    )) === 'cleared'
  )
}

export function closeAllHostWindows(): void {
  const entries = Array.from(comfyWindows.values())
  for (const entry of entries) {
    if (!entry.window.isDestroyed()) entry.window.close()
  }
}

export async function returnToDashboard(parentEntryId: number): Promise<void> {
  const entry = comfyWindows.get(parentEntryId)
  if (!entry || isChooserHost(entry) || entry.window.isDestroyed()) return
  const panelAlive = !!entry.panelView && !entry.panelView.webContents.isDestroyed()
  const cleared = panelAlive
    ? await consultPanelRendererReturnToDashboard(entry.panelView)
    : await confirmReturnToDashboardViaSystemModal(entry)
  if (!cleared) return
  if (entry.window.isDestroyed()) return
  entry.detachInstall()
}

async function confirmReturnToDashboardViaSystemModal(entry: ComfyWindowEntry): Promise<boolean> {
  if (keepsComfyRunningWhenWindowCloses()) return true
  if (!shouldConfirmKillForEntry(entry)) return true
  if (!_runningSessions.has(entry.installationId)) return true
  if (entry.window.isDestroyed()) return true
  return openSystemModalAsync({
    parent: entry.window,
    spec: {
      title: i18n.t('dashboard.confirmStopLocal.title'),
      message: i18n.t('dashboard.confirmStopLocal.message'),
      confirmLabel: i18n.t('dashboard.confirmStopLocal.confirmLabel'),
      cancelLabel: i18n.t('common.cancel'),
      confirmStyle: 'primary',
      theme: entry.lastTheme
    }
  })
}

function windowlessComfyNames(): string[] {
  if (!keepsComfyRunningWhenWindowCloses()) return []
  return [..._runningSessions]
    .filter(([id, session]) => !session.url && !getEntryByInstallationId(id))
    .map(([, session]) => session.installationName)
}

export async function confirmAndCloseAllHostWindows(
  parentWindow: BrowserWindow | null,
  performQuit: () => void
): Promise<void> {
  const entries = Array.from(comfyWindows.values()).filter((e) => !e.window.isDestroyed())
  const titles = [
    ...entries
      .filter((e) => shouldConfirmKillForEntry(e))
      .map((e) => e.titleBarText || i18n.t('quitDesktop.untitled')),
    ...windowlessComfyNames()
  ]
  if (titles.length === 0) {
    performQuit()
    return
  }
  const asksAboutInstalls = quitNeedsInstallAnswer()
  const details: ModalDetailGroup[] = [{ label: i18n.t('quitDesktop.openBuilds'), items: titles }]
  if (ipc.hasActiveOperations()) {
    try {
      const items = await ipc.getActiveDetails(asksAboutInstalls ? runningInstallIds() : [])
      const operations = items.filter((i) => i.type === 'operation').map((i) => i.name)
      const downloads = items.filter((i) => i.type === 'download').map((i) => i.name)
      if (operations.length > 0)
        details.push({ label: i18n.t('quitDesktop.operations'), items: operations })
      if (downloads.length > 0)
        details.push({ label: i18n.t('quitDesktop.downloads'), items: downloads })
    } catch {}
  }
  const overlayParentEntry =
    parentWindow && !parentWindow.isDestroyed()
      ? entries.find((e) => e.window === parentWindow)
      : entries[0]
  if (!overlayParentEntry) {
    performQuit()
    return
  }
  if (asksAboutInstalls) {
    if (await confirmQuitStopsInstalls(overlayParentEntry, details)) performQuit()
    return
  }
  const count = titles.length
  const confirmed = await openSystemModalAsync({
    parent: overlayParentEntry.window,
    spec: {
      title: i18n.t('fileMenu.exitAllWindows'),
      message:
        count === 1
          ? i18n.t('quitDesktop.messageOne')
          : i18n.t('quitDesktop.messageMany', { count }),
      details,
      confirmLabel: i18n.t('settings.closeQuitConfirm'),
      cancelLabel: i18n.t('common.cancel'),
      confirmStyle: 'primary',
      theme: overlayParentEntry.lastTheme
    }
  })
  if (confirmed) performQuit()
}

function closeWindowMessage(quitsDesktop: boolean, stopsLocalComfy: boolean): string {
  if (quitsDesktop && stopsLocalComfy) return i18n.t('closeWindow.messageStopsAndQuits')
  if (quitsDesktop) return i18n.t('closeWindow.messageQuits')
  return stopsLocalComfy ? i18n.t('closeWindow.messageStops') : i18n.t('closeWindow.message')
}

function closeWhileSharingMessage(
  shares: readonly NamedShare[],
  quitsDesktop: boolean,
  stopsLocalComfy: boolean
): string {
  const lines = unfinishedShareLines(shares, 'shareClose', i18n.t)
  if (quitsDesktop && stopsLocalComfy) lines.push(i18n.t('shareClose.stopsComfyAndQuits'))
  else if (quitsDesktop) lines.push(i18n.t('shareClose.quits'))
  else if (stopsLocalComfy) lines.push(i18n.t('shareClose.stopsComfy'))
  return lines.join(' ')
}

export async function confirmCloseInstanceWindow(
  window: BrowserWindow,
  quitsDesktop: boolean,
  stopsLocalComfy: boolean,
  theme: { bg: string; text: string },
  shares: readonly NamedShare[]
): Promise<CloseWindowChoice> {
  const question =
    shares.length === 0
      ? {
          title: i18n.t('fileMenu.exitWindow'),
          message: closeWindowMessage(quitsDesktop, stopsLocalComfy),
          confirmLabel: i18n.t('fileMenu.exitWindow')
        }
      : {
          title: i18n.t('apps.closeWhileRunning.title'),
          message: closeWhileSharingMessage(shares, quitsDesktop, stopsLocalComfy),
          confirmLabel: i18n.t('apps.closeWhileRunning.close')
        }
  const confirmed = await openSystemModalAsync({
    parent: window,
    spec: {
      ...question,
      cancelLabel: i18n.t('common.cancel'),
      confirmStyle: 'primary',
      theme
    }
  })
  return confirmed ? 'close' : 'cancel'
}

export async function confirmAndCloseHostWindow(parentWindow: BrowserWindow): Promise<void> {
  if (parentWindow.isDestroyed()) return
  const entry = Array.from(comfyWindows.values()).find((e) => e.window === parentWindow)
  if (!entry) {
    parentWindow.close()
    return
  }
  const isLastWindow = isLastHostWindow()
  const quitsDesktop = closeQuitsDesktop(isLastWindow)
  const stopsLocalComfy = closeStopsLocalComfy(entry, isLastWindow)
  const panel = entry.panelView?.webContents
  const stoppedShares = sharesStoppedByClosing(panel, quitsDesktop)
  const needsConfirm =
    stoppedShares.length > 0 ||
    installCloseNeedsConfirm(
      settings.get('confirmBeforeClosingWindow') === true,
      stopsLocalComfy,
      quitsDesktop && isInstallHost(entry)
    )
  const installQuestionCoversClose =
    quitsDesktop && stoppedShares.length === 0 && quitNeedsInstallAnswer()
  if (needsConfirm && !installQuestionCoversClose) {
    const choice = await confirmCloseInstanceWindow(
      entry.window,
      quitsDesktop,
      stopsLocalComfy,
      entry.lastTheme,
      stoppedShares
    )
    if (choice === 'cancel') return
    agreeToStopShares(stoppedShares, panel, closeQuitsDesktop(isLastHostWindow()))
  }
  if (quitsDesktop && !(await confirmQuitStopsInstalls(entry))) {
    forgetAgreedShares()
    return
  }
  if (entry.window.isDestroyed()) return
  if (needsConfirm && isLastWindow && !keepsComfyRunningWhenWindowCloses()) {
    void stopEveryBuildRunningForAppsOnly()
  }
  preClearedClose.add(entry.window)
  entry.window.close()
}

export function _detachInstallImpl(entry: ComfyWindowEntry): void {
  if (isChooserHost(entry)) return
  if (entry.window.isDestroyed()) return

  recordDashboardSurface()

  entry._installCleanup?.()

  if (!entry.comfyView.webContents.isDestroyed()) {
    navigatorFor(entry).blank()
    entry.comfyView.setBackgroundColor(COMFY_BG)
  }

  entry.titleBarText = CHOOSER_HOST_TITLE_TEXT
  entry.titleBarOverride = null
  entry.sourceCategory = null
  entry.previewInstallationId = null
  entry.activePanel = 'comfy'
  entry.window.setTitle(CHOOSER_HOST_WINDOW_TITLE)
  if (!entry.titleBarView.webContents.isDestroyed()) {
    entry.titleBarView.webContents.send('comfy-titlebar:title-changed', entry.titleBarText)
    entry.titleBarView.webContents.send(
      'comfy-titlebar:source-category-changed',
      entry.sourceCategory
    )
    entry.titleBarView.webContents.send('comfy-titlebar:installation-id-changed', null)
    entry.titleBarView.webContents.send('comfy-titlebar:preview-mode-changed', false)
    entry.titleBarView.webContents.send('comfy-titlebar:install-update-changed', {
      available: false,
      version: null
    })
  }
  applyChooserHostTheme(entry)

  destroyPanelView(entry)
  ensurePanelView(entry.windowKey, entry, 'chooser')
  entry.layoutViews()
}

export function detachOrphanedInstallHosts(liveIds: ReadonlySet<string>): void {
  const entries = Array.from(comfyWindows.values())
  for (const entry of entries) {
    if (entry.window.isDestroyed()) continue
    if (!isInstallHost(entry)) continue
    if (!entry.installationId) continue
    if (liveIds.has(entry.installationId)) continue
    entry.detachInstall()
  }
}
