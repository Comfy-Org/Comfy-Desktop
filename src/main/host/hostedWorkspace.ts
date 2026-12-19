import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import { issueBillingHandoff } from '../cloud/billingHandoff'
import { PLATFORM_WEB_BASE_URL } from '../devplatform/config'
import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { app, ipcMain, session } from 'electron'
import type { IpcMainInvokeEvent, Rectangle, WebContentsView } from 'electron'
import path from 'path'
import { get as getInstallation, list as listInstallations } from '../installations'
import { requestWebSessionToken } from '../auth/cloudViewSession/client'
import { keepsTokensInOsKeychain } from '../auth/cloudViewSession/storageStrength'
import { holdsWebSessionScope, isCurrentWebSessionToken } from '../cloud/claims'
import { CLOUD_CONFIG } from '../cloud/config'
import { getCloudSession, rejectAccessToken } from '../devplatform/session'
import sources from '../sources'
import { emit, launchId, stageStartupEvent } from '../lib/telemetry'
import { getFlag, getFlagAsync } from '../lib/experiments'
import { getViewWorkspaceGrants } from '../lib/viewWorkspaceGrants'
import { tryOpenExternalUrl } from '../lib/openExternal'
import { createWebContentsView } from '../lib/webContentsViewLifetime'
import { HOSTED_WORKSPACE_CHANNELS as channels } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import type { HostedWorkspaceBuild } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import {
  allowsHostedSessionToken,
  hostedWorkspaceUrl,
  isHostedWorkspaceOrigin
} from './hostedWorkspacePolicy'
import type { ComfyWindowEntry } from './registry'

const PARTITION = 'persist:pre-comfyui'
const HOSTED_WORKSPACE_FLAG = 'desktop_hosted_workspace'
const READINESS_TIMEOUT_MS = 12_000
const ERR_INTERNET_DISCONNECTED = -106
const ERR_ABORTED = -3
const localSourceIds = new Set(
  sources.filter(({ category }) => category === 'local').map(({ id }) => id)
)

interface HomeState {
  homeSelected: boolean
  nativeDialogOpen: boolean
}

interface HostedWorkspace extends HomeState {
  view: WebContentsView
  origin: string
  ready: boolean
  deadline?: NodeJS.Timeout
  navigation: number
}

let cacheResetFailed = false
const pending = new WeakMap<ComfyWindowEntry, HomeState>()
const workspaces = new Map<ComfyWindowEntry, HostedWorkspace>()

export function attachHostedWorkspace(entry: ComfyWindowEntry): void {
  if (cacheResetFailed || workspaces.has(entry) || pending.has(entry)) return
  const state = { homeSelected: true, nativeDialogOpen: false }
  const flag = getFlag(HOSTED_WORKSPACE_FLAG)
  if (!app.isPackaged || flag !== undefined) {
    const url = hostedWorkspaceUrl(process.env, app.isPackaged, flag)
    if (url) loadHostedWorkspace(entry, url, state)
    return
  }

  pending.set(entry, state)
  void getFlagAsync(HOSTED_WORKSPACE_FLAG)
    .then((value) => {
      if (pending.get(entry) !== state) return
      pending.delete(entry)
      if (entry.window.isDestroyed() || entry.installationId !== null || cacheResetFailed) return
      const url = hostedWorkspaceUrl(process.env, true, value)
      if (url) loadHostedWorkspace(entry, url, state)
    })
    .catch((error) => {
      if (pending.get(entry) === state) pending.delete(entry)
      console.warn('[hosted-workspace] Could not start hosted Home', error)
    })
}

function loadHostedWorkspace(entry: ComfyWindowEntry, url: URL, state: HomeState): void {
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
    ...state,
    navigation: 0
  }
  workspaces.set(entry, workspace)
  const contents = view.webContents
  const allows = (target: string): boolean => isHostedWorkspaceOrigin(target, workspace.origin)

  function fallback(reason: string, offline = false): void {
    if (workspaces.get(entry) !== workspace) return
    stageStartupEvent(
      offline ? EVENTS.WORKSPACE.BUILT_IN_OFFLINE : EVENTS.WORKSPACE.FALLBACK_SHOWN,
      { launch_id: launchId }
    )
    console.warn('[hosted-workspace] Falling back to bundled Home:', reason)
    destroyHostedWorkspace(entry)
  }
  function startDeadline(): void {
    clearTimeout(workspace.deadline)
    workspace.deadline = setTimeout(() => fallback('readiness timeout'), READINESS_TIMEOUT_MS)
  }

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
    if (workspace.ready) startDeadline()
    workspace.ready = false
    entry.layoutViews()
  })
  contents.on('did-fail-load', (_event, code, _description, _target, isMainFrame) => {
    if (isMainFrame && code !== ERR_ABORTED)
      fallback('load failure ' + code, code === ERR_INTERNET_DISCONNECTED)
  })
  contents.on('render-process-gone', (_event, details) => fallback(details.reason))
  entry.window.once('closed', () => destroyHostedWorkspace(entry))
  startDeadline()
  void contents.loadURL(url.href).catch(() => {})
}

export function destroyHostedWorkspace(entry: ComfyWindowEntry): void {
  pending.delete(entry)
  const workspace = workspaces.get(entry)
  if (!workspace) return
  clearTimeout(workspace.deadline)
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
    bounds !== null &&
    entry.previewInstallationId === null &&
    workspace.ready &&
    workspace.homeSelected &&
    !workspace.nativeDialogOpen
  if (show) workspace.view.setBounds(bounds)
  workspace.view.setVisible(show)
  return show
}

export function selectHostedWorkspaceHome(entry: ComfyWindowEntry, selected: boolean): boolean {
  const state = pending.get(entry)
  if (state) state.homeSelected = selected
  const workspace = workspaces.get(entry)
  if (!workspace || workspace.homeSelected === selected) return false
  const wasVisible = workspace.view.getVisible()
  workspace.homeSelected = selected
  entry.layoutViews()
  return wasVisible !== workspace.view.getVisible()
}

export function setHostedWorkspaceNativeDialog(entry: ComfyWindowEntry, open: boolean): boolean {
  const state = pending.get(entry)
  if (state) state.nativeDialogOpen = open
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

function bridgeCaller(event: IpcMainInvokeEvent) {
  let caller
  try {
    caller = requireHostedSender(event)
  } catch (error) {
    const allowlisted = Array.from(workspaces.values()).some(
      (workspace) => workspace.origin === event.senderFrame?.origin
    )
    emit(EVENTS.WORKSPACE.BRIDGE_REFUSED, { allowlisted })
    throw error
  }
  emit(EVENTS.WORKSPACE.BRIDGE_ALLOWED, { allowlisted: true })
  return caller
}

export async function resetHostedWorkspaceCache(): Promise<void> {
  const partition = session.fromPartition(PARTITION)
  try {
    await partition.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] })
    await partition.clearCache()
  } catch (error) {
    cacheResetFailed = true
    console.warn('[hosted-workspace] Cache reset failed. Using bundled Home.', error)
  }
}

async function hostedGrant(event: IpcMainInvokeEvent, workspace: HostedWorkspace) {
  if (
    !allowsHostedSessionToken(
      workspace.origin,
      CLOUD_CONFIG.issuer,
      !app.isPackaged && process.env['E2E'] === '1'
    ) ||
    !keepsTokensInOsKeychain()
  )
    return null
  const cloud = getCloudSession()
  const authGeneration = cloud.currentAuthGeneration()
  const grantGeneration = cloud.currentGrantGeneration()
  const navigation = workspace.navigation
  const current = (): boolean => {
    try {
      if (requireHostedSender(event).workspace !== workspace) return false
    } catch {
      return false
    }
    return (
      workspace.navigation === navigation &&
      cloud.currentAuthGeneration() === authGeneration &&
      cloud.currentGrantGeneration() === grantGeneration
    )
  }
  const grant = await cloud.getGrantAccessToken()
  return current() && grant ? { grant, current } : null
}

export function registerHostedWorkspaceIpc(
  openBuild: (id: string, windowKey: number) => Promise<void>
): void {
  ipcMain.handle(channels.openBilling, async (event, page: unknown, workspaceId: unknown) => {
    const { workspace } = bridgeCaller(event)
    if (
      (page !== 'billing' && page !== 'plans') ||
      typeof workspaceId !== 'string' ||
      !workspaceId.trim()
    )
      return false
    const grants = getViewWorkspaceGrants()
    if (!grants.mayHold(event.sender, workspaceId)) return false
    const caller = await hostedGrant(event, workspace)
    if (!caller) return false
    const authorized = (): boolean =>
      caller.current() &&
      getCloudSession().isCurrentGrant(caller.grant) &&
      grants.mayHold(event.sender, workspaceId)
    if (!authorized()) return false
    const result = await issueBillingHandoff(caller.grant, {
      workspaceId,
      receiver: 'platform',
      clientVersion: app.getVersion()
    })
    if (result.status === 'sign_in_again' && getCloudSession().isCurrentGrant(caller.grant)) {
      rejectAccessToken(caller.grant)
    }
    if (result.status !== 'issued' || !authorized()) return false
    const url = URL.parse(result.entryUrl)
    if (
      !url ||
      url.protocol !== 'https:' ||
      url.origin !== new URL(PLATFORM_WEB_BASE_URL).origin ||
      url.username ||
      url.password
    )
      return false
    if (page === 'plans') url.searchParams.set('view', 'plans')
    return tryOpenExternalUrl(productLink(url.href, 'sidebar_workspace_settings'))
  })
  ipcMain.handle(channels.sessionToken, async (event): Promise<string | null> => {
    const { workspace } = bridgeCaller(event)
    const caller = await hostedGrant(event, workspace)
    if (!caller || !holdsWebSessionScope(caller.grant)) return null
    const { grant, current } = caller
    const result = await requestWebSessionToken(grant)
    if (!current() || result.kind !== 'minted' || !isCurrentWebSessionToken(result.customToken))
      return null
    return result.customToken
  })
  ipcMain.handle(channels.version, (event) => {
    bridgeCaller(event)
    return app.getVersion()
  })
  ipcMain.handle(channels.listBuilds, async (event): Promise<HostedWorkspaceBuild[]> => {
    const { workspace } = bridgeCaller(event)
    const navigation = workspace.navigation
    const builds = await listInstallations()
    requireHostedSender(event)
    if (workspace.navigation !== navigation) throw new Error('Hosted workspace navigated')
    return builds
      .filter(({ sourceId }) => localSourceIds.has(sourceId))
      .map(({ id, name }) => ({ id, name }))
  })
  ipcMain.handle(channels.openBuild, async (event, id: unknown): Promise<boolean> => {
    const { entry, workspace } = bridgeCaller(event)
    if (typeof id !== 'string' || !id || !workspace.ready || !workspace.view.getVisible())
      return false
    const navigation = workspace.navigation
    const build = await getInstallation(id)
    requireHostedSender(event)
    if (
      !build ||
      !localSourceIds.has(build.sourceId) ||
      navigation !== workspace.navigation ||
      !workspace.view.getVisible()
    )
      return false
    await openBuild(id, entry.windowKey)
    return true
  })
  ipcMain.handle(channels.panelReady, (event) => {
    const { entry, workspace } = bridgeCaller(event)
    if (workspace.ready) return
    clearTimeout(workspace.deadline)
    workspace.ready = true
    entry.layoutViews()
    if (entry.window.isFocused() && workspace.view.getVisible()) event.sender.focus()
  })
}
