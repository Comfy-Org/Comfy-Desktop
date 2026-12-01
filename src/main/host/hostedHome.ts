import { app, ipcMain, MessageChannelMain } from 'electron'
import type { IpcMainEvent, IpcMainInvokeEvent, Rectangle, WebContentsView } from 'electron'
import path from 'path'
import { tryOpenExternalUrl } from '../lib/openExternal'
import { createWebContentsView } from '../lib/webContentsViewLifetime'
import {
  COMFY_DESKTOP_HOST_CHANNELS,
  PRE_COMFYUI_API_VERSION
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import type { ComfyWindowEntry } from './registry'
import {
  HOSTED_HOME_PARTITION,
  HOSTED_HOME_READY_DEADLINE_MS,
  apiVersionSupported,
  hostedHomeUrl,
  isSignInUrl,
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
  signingIn: boolean
  deadline: ReturnType<typeof setTimeout> | undefined
}

const hostedHomes = new Map<ComfyWindowEntry, HostedHome>()

export function configuredHostedHomeUrl(): string | null {
  return hostedHomeUrl(process.env)
}

function markFailed(entry: ComfyWindowEntry, hosted: HostedHome): void {
  if (hosted.failed || hosted.ready) return
  hosted.failed = true
  if (hosted.deadline) clearTimeout(hosted.deadline)
  hosted.deadline = undefined
  if (!entry.window.isDestroyed()) entry.layoutViews()
}

function startDeadline(entry: ComfyWindowEntry, hosted: HostedHome): void {
  if (hosted.deadline) clearTimeout(hosted.deadline)
  startDeadline(entry, hosted)
}

function followSignIn(entry: ComfyWindowEntry, hosted: HostedHome, url: string): void {
  const signingIn = isSignInUrl(url)
  if (signingIn === hosted.signingIn || hosted.failed) return
  hosted.signingIn = signingIn
  if (signingIn) {
    if (hosted.deadline) clearTimeout(hosted.deadline)
    hosted.deadline = undefined
  } else if (!hosted.ready) {
    startDeadline(entry, hosted)
  }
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
    signingIn: false,
    deadline: undefined
  }
  hostedHomes.set(entry, hosted)
  hosted.deadline = setTimeout(() => markFailed(entry, hosted), HOSTED_HOME_READY_DEADLINE_MS)
  view.webContents.on('did-fail-load', (_event, code, _description, _url, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) markFailed(entry, hosted)
  })
  view.webContents.on('render-process-gone', () => {
    hosted.ready = false
    hosted.failed = true
    if (!entry.window.isDestroyed()) entry.layoutViews()
  })
  view.webContents.on('did-finish-load', () => connectRelay(entry, hosted))
  view.webContents.on('did-navigate', (_event, target) => followSignIn(entry, hosted, target))
  view.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://')) void tryOpenExternalUrl(target)
    return { action: 'deny' }
  })
  view.webContents.on('will-navigate', (event, target) => {
    if (originOf(target) !== origin && !isSignInUrl(target)) event.preventDefault()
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
    bodyRect !== null &&
    shouldShowHostedHome({
      ready: hosted.ready,
      failed: hosted.failed,
      signingIn: hosted.signingIn
    })
  if (show && bodyRect) {
    hosted.view.setBounds(bodyRect)
    hosted.view.setVisible(true)
  } else {
    hosted.view.setVisible(false)
  }
}

function admitted(
  event: IpcMainEvent | IpcMainInvokeEvent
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
    return refusal === null ? { entry, hosted } : null
  }
  return null
}

export function registerHostedHomeIpc(): void {
  ipcMain.handle(COMFY_DESKTOP_HOST_CHANNELS.version, (event) => {
    if (!admitted(event)) throw new Error('refused')
    return app.getVersion()
  })

  ipcMain.on(COMFY_DESKTOP_HOST_CHANNELS.panelReady, (event, apiVersion: unknown) => {
    const found = admitted(event)
    if (!found || found.hosted.failed) return
    if (!apiVersionSupported(apiVersion, PRE_COMFYUI_API_VERSION)) {
      markFailed(found.entry, found.hosted)
      return
    }
    found.hosted.signingIn = false
    found.hosted.ready = true
    if (found.hosted.deadline) clearTimeout(found.hosted.deadline)
    found.hosted.deadline = undefined
    if (!found.entry.window.isDestroyed()) found.entry.layoutViews()
  })
}
