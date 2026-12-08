import { app, ipcMain, session } from 'electron'
import type { IpcMainInvokeEvent, Rectangle, WebContentsView } from 'electron'
import path from 'path'
import { list as listInstallations } from '../installations'
import sources from '../sources'
import { getFlag } from '../lib/experiments'
import { tryOpenExternalUrl } from '../lib/openExternal'
import { createWebContentsView } from '../lib/webContentsViewLifetime'
import { HOSTED_WORKSPACE_CHANNELS as channels } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import type { HostedWorkspaceBuild } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import { hostedWorkspaceUrl, isHostedWorkspaceOrigin } from './hostedWorkspacePolicy'
import type { ComfyWindowEntry } from './registry'

const PARTITION = 'persist:pre-comfyui'
const ERR_ABORTED = -3
const localSourceIds = new Set(
  sources.filter(({ category }) => category === 'local').map(({ id }) => id)
)

interface HostedWorkspace {
  view: WebContentsView
  origin: string
  ready: boolean
  homeSelected: boolean
  nativeDialogOpen: boolean
  navigation: number
}

const workspaces = new Map<ComfyWindowEntry, HostedWorkspace>()

export function attachHostedWorkspace(entry: ComfyWindowEntry): void {
  const url = hostedWorkspaceUrl(process.env, app.isPackaged, getFlag('desktop_hosted_workspace'))
  if (!url || workspaces.has(entry)) return

  const hostedSession = session.fromPartition(PARTITION)
  hostedSession.setPermissionCheckHandler(() => false)
  hostedSession.setPermissionRequestHandler((_contents, _permission, respond) => respond(false))

  const view = createWebContentsView({
    webPreferences: {
      session: hostedSession,
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
      preload: path.join(__dirname, '../preload/hostedWorkspacePreload.js')
    }
  })
  view.setVisible(false)
  entry.window.contentView.addChildView(view)

  const workspace: HostedWorkspace = {
    view,
    origin: url.origin,
    ready: false,
    homeSelected: true,
    nativeDialogOpen: false,
    navigation: 0
  }
  workspaces.set(entry, workspace)
  const contents = view.webContents
  const allows = (target: string): boolean => isHostedWorkspaceOrigin(target, workspace.origin)

  contents.on('will-navigate', (event) => {
    if (allows(event.url)) return
    event.preventDefault()
    void tryOpenExternalUrl(event.url)
  })
  contents.on('will-redirect', (event) => {
    if (event.isMainFrame && !allows(event.url)) event.preventDefault()
  })
  contents.setWindowOpenHandler(({ url: target }) => {
    void tryOpenExternalUrl(target)
    return { action: 'deny' }
  })
  contents.on('did-start-navigation', (event) => {
    if (!event.isMainFrame || event.isSameDocument) return
    workspace.navigation += 1
  })
  contents.on('did-navigate', () => {
    if (!workspace.ready) return
    workspace.ready = false
    entry.layoutViews()
  })
  contents.on('did-fail-load', (_event, code, _description, _target, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED) destroyHostedWorkspace(entry)
  })
  contents.on('render-process-gone', () => destroyHostedWorkspace(entry))
  entry.window.once('closed', () => destroyHostedWorkspace(entry))
  void contents.loadURL(url.href).catch(() => {})
}

export function destroyHostedWorkspace(entry: ComfyWindowEntry): void {
  const workspace = workspaces.get(entry)
  if (!workspace) return
  workspaces.delete(entry)
  if (!entry.window.isDestroyed()) entry.window.contentView.removeChildView(workspace.view)
  const contents = workspace.view.webContents
  if (!contents.isDestroyed()) contents.close()
  if (!entry.window.isDestroyed()) entry.layoutViews()
}

export function layoutHostedWorkspace(entry: ComfyWindowEntry, bounds: Rectangle | null): boolean {
  const workspace = workspaces.get(entry)
  if (!workspace || workspace.view.webContents.isDestroyed()) return false
  const show =
    bounds !== null && workspace.ready && workspace.homeSelected && !workspace.nativeDialogOpen
  if (show) workspace.view.setBounds(bounds)
  workspace.view.setVisible(show)
  return show
}

export function selectHostedWorkspaceHome(entry: ComfyWindowEntry, selected: boolean): boolean {
  const workspace = workspaces.get(entry)
  if (!workspace || workspace.homeSelected === selected) return false
  const wasVisible = workspace.view.getVisible()
  workspace.homeSelected = selected
  entry.layoutViews()
  return wasVisible !== workspace.view.getVisible()
}

export function setHostedWorkspaceNativeDialog(entry: ComfyWindowEntry, open: boolean): boolean {
  const workspace = workspaces.get(entry)
  if (!workspace || workspace.nativeDialogOpen === open) return false
  const wasVisible = workspace.view.getVisible()
  workspace.nativeDialogOpen = open
  entry.layoutViews()
  return wasVisible !== workspace.view.getVisible()
}

export function visibleHostedWorkspace(entry: ComfyWindowEntry): WebContentsView | undefined {
  const view = workspaces.get(entry)?.view
  return view && !view.webContents.isDestroyed() && view.getVisible() ? view : undefined
}

function requireHostedSender(event: IpcMainInvokeEvent): {
  entry: ComfyWindowEntry
  workspace: HostedWorkspace
} {
  for (const [entry, workspace] of workspaces) {
    if (workspace.view.webContents !== event.sender || entry.installationId !== null) continue
    const frame = event.senderFrame
    if (
      frame &&
      !frame.detached &&
      frame === event.sender.mainFrame &&
      frame.origin === workspace.origin &&
      isHostedWorkspaceOrigin(frame.url, workspace.origin)
    ) {
      return { entry, workspace }
    }
  }
  throw new Error('Refused hosted workspace sender')
}

export function registerHostedWorkspaceIpc(): void {
  ipcMain.handle(channels.version, (event) => {
    requireHostedSender(event)
    return app.getVersion()
  })
  ipcMain.handle(channels.listBuilds, async (event): Promise<HostedWorkspaceBuild[]> => {
    const { workspace } = requireHostedSender(event)
    const navigation = workspace.navigation
    const builds = await listInstallations()
    requireHostedSender(event)
    if (workspace.navigation !== navigation) throw new Error('Hosted workspace navigated')
    return builds
      .filter(({ sourceId }) => localSourceIds.has(sourceId))
      .map(({ id, name }) => ({ id, name }))
  })
  ipcMain.handle(channels.panelReady, (event) => {
    const { entry, workspace } = requireHostedSender(event)
    if (workspace.ready) return
    workspace.ready = true
    entry.layoutViews()
    if (entry.window.isFocused() && workspace.view.getVisible()) event.sender.focus()
  })
}
