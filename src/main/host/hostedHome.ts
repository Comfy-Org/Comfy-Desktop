import { app, ipcMain, MessageChannelMain } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent, Rectangle, WebContentsView } from 'electron'
import path from 'path'
import { isHostedPreComfyuiEnabled } from '../lib/hostedPreComfyuiFlag'
import { tryOpenExternalUrl } from '../lib/openExternal'
import * as mainTelemetry from '../lib/telemetry'
import { createWebContentsView } from '../lib/webContentsViewLifetime'
import { COMFY_DESKTOP_HOST_CHANNELS } from '../../types/comfyDesktopHost'
import type { ComfyWindowEntry } from './registry'
import {
  HOSTED_HOME_EVENTS,
  HOSTED_HOME_PARTITION,
  HOSTED_HOME_READY_DEADLINE_MS,
  hostedHomeAllowed,
  hostedHomeUrl,
  originOf,
  refusalFor,
  shouldShowHostedHome
} from './hostedHomePolicy'

const ERR_ABORTED = -3

interface HostedHome {
  view: WebContentsView
  origin: string
  ready: boolean
  failed: boolean
  deadline: ReturnType<typeof setTimeout> | undefined
  shownReported: boolean
}

const hostedHomes = new Map<ComfyWindowEntry, HostedHome>()

export function configuredHostedHomeUrl(): string | null {
  return hostedHomeUrl(process.env)
}

function markFailed(entry: ComfyWindowEntry, hosted: HostedHome, reason: string): void {
  if (hosted.failed || hosted.ready) return
  hosted.failed = true
  if (hosted.deadline) clearTimeout(hosted.deadline)
  hosted.deadline = undefined
  mainTelemetry.emit(HOSTED_HOME_EVENTS.fallbackShown, { reason })
  if (!entry.window.isDestroyed()) entry.layoutViews()
}

function connectRelay(entry: ComfyWindowEntry, hosted: HostedHome): void {
  const panel = entry.panelView?.webContents
  const page = hosted.view.webContents
  if (!panel || panel.isDestroyed() || page.isDestroyed()) return
  if (originOf(page.getURL()) !== hosted.origin) return
  const { port1, port2 } = new MessageChannelMain()
  panel.postMessage(COMFY_DESKTOP_HOST_CHANNELS.relay, null, [port1])
  page.postMessage(COMFY_DESKTOP_HOST_CHANNELS.relay, null, [port2])
}

export async function attachHostedHomeWhenAllowed(
  entry: ComfyWindowEntry,
  url: string
): Promise<void> {
  const flagOn = app.isPackaged ? await isHostedPreComfyuiEnabled().catch(() => false) : false
  if (!hostedHomeAllowed({ packaged: app.isPackaged, flagOn })) return
  if (entry.window.isDestroyed() || entry.installationId !== null) return
  attachHostedHome(entry, url)
}

export function attachHostedHome(entry: ComfyWindowEntry, url: string): void {
  const origin = originOf(url)
  if (!origin || hostedHomes.has(entry) || entry.installationId !== null) return
  const view = createWebContentsView({
    webPreferences: {
      partition: HOSTED_HOME_PARTITION,
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, '../preload/hostedHomePreload.js')
    }
  })
  view.setVisible(false)
  view.setBounds({ x: 0, y: 0, width: 0, height: 0 })
  entry.window.contentView.addChildView(view)
  const hosted: HostedHome = {
    view,
    origin,
    ready: false,
    failed: false,
    deadline: undefined,
    shownReported: false
  }
  hostedHomes.set(entry, hosted)
  hosted.deadline = setTimeout(
    () => markFailed(entry, hosted, 'deadline'),
    HOSTED_HOME_READY_DEADLINE_MS
  )
  view.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) markFailed(entry, hosted, 'load-failed')
  })
  view.webContents.on('render-process-gone', () => {
    hosted.ready = false
    hosted.failed = true
    if (!entry.window.isDestroyed()) entry.layoutViews()
  })
  view.webContents.on('did-finish-load', () => connectRelay(entry, hosted))
  view.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) void tryOpenExternalUrl(target)
    return { action: 'deny' }
  })
  view.webContents.on('will-navigate', (event, target) => {
    if (originOf(target) !== origin) event.preventDefault()
  })
  void view.webContents.loadURL(url).catch(() => {})
}

export function destroyHostedHome(entry: ComfyWindowEntry): void {
  const hosted = hostedHomes.get(entry)
  if (!hosted) return
  hostedHomes.delete(entry)
  if (hosted.deadline) clearTimeout(hosted.deadline)
  if (!hosted.view.webContents.isDestroyed()) hosted.view.webContents.close()
  if (!entry.window.isDestroyed()) {
    try {
      entry.window.contentView.removeChildView(hosted.view)
    } catch {}
  }
}

export function layoutHostedHome(entry: ComfyWindowEntry, bodyRect: Rectangle | null): void {
  const hosted = hostedHomes.get(entry)
  if (!hosted || hosted.view.webContents.isDestroyed()) return
  const show =
    bodyRect !== null && shouldShowHostedHome({ ready: hosted.ready, failed: hosted.failed })
  if (show && bodyRect) {
    hosted.view.setBounds(bodyRect)
    hosted.view.setVisible(true)
    if (!hosted.shownReported) {
      hosted.shownReported = true
      mainTelemetry.emit(HOSTED_HOME_EVENTS.shown, { origin: hosted.origin })
    }
  } else {
    hosted.view.setVisible(false)
  }
}

function admitted(
  event: IpcMainEvent | IpcMainInvokeEvent,
  channel: string
): { entry: ComfyWindowEntry; hosted: HostedHome } | null {
  for (const [entry, hosted] of hostedHomes) {
    if (hosted.view.webContents !== event.sender) continue
    const frame = event.senderFrame
    const mainFrame = event.sender.mainFrame
    const refusal = refusalFor({
      isHostedView: true,
      isMainFrame:
        frame !== null &&
        frame.processId === mainFrame.processId &&
        frame.routingId === mainFrame.routingId,
      frameUrl: frame?.url,
      allowedOrigin: hosted.origin
    })
    if (refusal === null) return { entry, hosted }
    mainTelemetry.emit(HOSTED_HOME_EVENTS.bridgeRefused, { channel, reason: refusal })
    return null
  }
  mainTelemetry.emit(HOSTED_HOME_EVENTS.bridgeRefused, { channel, reason: 'unknown-sender' })
  return null
}

export function registerHostedHomeIpc(): void {
  ipcMain.handle(COMFY_DESKTOP_HOST_CHANNELS.version, (event) => {
    if (!admitted(event, COMFY_DESKTOP_HOST_CHANNELS.version)) throw new Error('refused')
    return app.getVersion()
  })

  ipcMain.on(COMFY_DESKTOP_HOST_CHANNELS.panelReady, (event) => {
    const found = admitted(event, COMFY_DESKTOP_HOST_CHANNELS.panelReady)
    if (!found || found.hosted.failed) return
    found.hosted.ready = true
    if (found.hosted.deadline) clearTimeout(found.hosted.deadline)
    found.hosted.deadline = undefined
    if (!found.entry.window.isDestroyed()) found.entry.layoutViews()
  })
}
