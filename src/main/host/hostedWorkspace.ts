import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import { issueBillingHandoff } from '../cloud/billingHandoff'
import { PLATFORM_WEB_BASE_URL } from '../devplatform/config'
import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import { app, ipcMain, session } from 'electron'
import type { IpcMainInvokeEvent, Rectangle, WebContentsView } from 'electron'
import path from 'path'
import { cloudAuthEvents } from '../lib/cloudAuthEvents'
import {
  _isStartingBuild,
  _isStopping,
  _runningSessions,
  sessionLifecycleEvents
} from '../lib/ipc/shared'
import {
  installationEvents,
  get as getInstallation,
  list as listInstallations
} from '../installations'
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
import type {
  DesktopHomeAction,
  HostedWorkspaceBuild
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'
import {
  getTemplateSearchConfig,
  hasTemplateSearchDecisionPending,
  peekTemplateSearchConfig,
  peekTemplateSearchEnrolled
} from '../templateSearch/templateSearchFlag'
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
  pageReady: boolean
  requiresHomeActions?: boolean
  startDeadline: () => void
  dispose: () => void
  deadline?: NodeJS.Timeout
  navigation: number
}

let cacheResetFailed = false
const pending = new WeakMap<ComfyWindowEntry, HomeState>()
const workspaces = new Map<ComfyWindowEntry, HostedWorkspace>()

function usesNativeHomeForTemplateSearchExperiment(): boolean {
  return peekTemplateSearchEnrolled() || peekTemplateSearchConfig().mode !== 'off'
}

export function attachHostedWorkspace(entry: ComfyWindowEntry): void {
  if (cacheResetFailed || workspaces.has(entry) || pending.has(entry)) return
  if (usesNativeHomeForTemplateSearchExperiment()) {
    void getTemplateSearchConfig().catch(() => {})
    return
  }
  const state = { homeSelected: true, nativeDialogOpen: false }
  const flag = getFlag(HOSTED_WORKSPACE_FLAG)
  const templateSearchPending = hasTemplateSearchDecisionPending()
  if (!templateSearchPending && (!app.isPackaged || flag !== undefined)) {
    const url = hostedWorkspaceUrl(process.env, app.isPackaged, flag)
    if (url) loadHostedWorkspace(entry, url, state)
    return
  }

  pending.set(entry, state)
  if (!templateSearchPending) {
    void getFlagAsync(HOSTED_WORKSPACE_FLAG)
      .then((value) => {
        if (pending.get(entry) !== state) return
        pending.delete(entry)
        if (
          usesNativeHomeForTemplateSearchExperiment() ||
          entry.window.isDestroyed() ||
          entry.installationId !== null ||
          cacheResetFailed
        ) {
          if (usesNativeHomeForTemplateSearchExperiment()) {
            void getTemplateSearchConfig().catch(() => {})
          }
          return
        }
        const url = hostedWorkspaceUrl(process.env, true, value)
        if (url) loadHostedWorkspace(entry, url, state)
      })
      .catch((error) => {
        if (pending.get(entry) === state) pending.delete(entry)
        console.warn('[hosted-workspace] Could not start hosted Home', error)
      })
    return
  }

  const hostedFlagPromise =
    !app.isPackaged || flag !== undefined
      ? Promise.resolve(flag)
      : getFlagAsync(HOSTED_WORKSPACE_FLAG)
  const templateSearchPromise = getTemplateSearchConfig().catch(() => null)
  void Promise.all([hostedFlagPromise, templateSearchPromise])
    .then(([value, config]) => {
      if (pending.get(entry) !== state) return
      pending.delete(entry)
      if (
        config?.enrolled === true ||
        (config !== null && config.mode !== 'off') ||
        usesNativeHomeForTemplateSearchExperiment() ||
        entry.window.isDestroyed() ||
        entry.installationId !== null ||
        cacheResetFailed
      ) {
        return
      }
      const url = hostedWorkspaceUrl(process.env, app.isPackaged, value)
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

  const notify = () => {
    if (workspace.pageReady && !view.webContents.isDestroyed())
      view.webContents.send(channels.buildsChanged)
  }
  const accountChanged = () => {
    if (view.webContents.isDestroyed()) return
    workspace.pageReady = false
    workspace.ready = false
    entry.layoutViews()
    startDeadline()
    view.webContents.reload()
  }
  installationEvents.on('changed', notify)
  sessionLifecycleEvents.on('changed', notify)
  cloudAuthEvents.on('changed', accountChanged)
  const workspace: HostedWorkspace = {
    dispose() {
      installationEvents.off('changed', notify)
      sessionLifecycleEvents.off('changed', notify)
      cloudAuthEvents.off('changed', accountChanged)
    },
    view,
    origin: url.origin,
    ready: false,
    pageReady: false,
    startDeadline,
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
    startDeadline()
    workspace.pageReady = false
    workspace.ready = false
    entry.layoutViews()
  })
  contents.on('ipc-message', (event, channel) => {
    if (channel !== channels.offline || event.senderFrame !== contents.mainFrame) return
    fallback('connection lost', true)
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
  workspace.dispose()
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
  const grant = await cloud.getGrantAccessToken()
  if (!grant) return null
  const currentGrant = (): boolean =>
    cloud.currentAuthGeneration() === authGeneration &&
    cloud.currentGrantGeneration() === grantGeneration &&
    cloud.isCurrentGrant(grant)
  const current = (): boolean => {
    if (!currentGrant() || workspace.navigation !== navigation) return false
    try {
      return requireHostedSender(event).workspace === workspace
    } catch {
      return false
    }
  }
  return { grant, current, currentGrant }
}

function localBuildState(id: string): HostedWorkspaceBuild['state'] {
  if (_isStopping(id)) return 'stopping'
  if (_isStartingBuild(id)) return 'starting'
  return _runningSessions.has(id) ? 'running' : 'ready'
}

function desktopAction(input: unknown): DesktopHomeAction | null {
  if (!input || typeof input !== 'object' || !('page' in input)) return null
  const { page } = input
  switch (page) {
    case 'chooser':
    case 'assets':
    case 'new-install':
    case 'settings':
    case 'search':
    case 'sign-in':
    case 'sign-out':
      return { page }
    case 'template':
    case 'stop':
    case 'build':
      if ('id' in input && typeof input.id === 'string' && input.id && input.id.length <= 512)
        return { page, id: input.id }
  }
  return null
}

export function registerHostedWorkspaceIpc(
  openBuild: (id: string, windowKey: number) => Promise<void>
): void {
  const panelListeners = new WeakMap<Electron.WebContents, Electron.WebFrameMain | null>()
  function isListening(panel: Electron.WebContents) {
    const frame = panelListeners.get(panel)
    return !!frame && !panel.isDestroyed() && frame === panel.mainFrame
  }
  function setPanelListener(panel: Electron.WebContents, frame: Electron.WebFrameMain | null) {
    panelListeners.set(panel, frame)
    for (const [entry, workspace] of workspaces) {
      if (entry.panelView?.webContents === panel) syncReadiness(entry, workspace)
    }
  }
  function syncReadiness(entry: ComfyWindowEntry, workspace: HostedWorkspace) {
    const panel = entry.panelView?.webContents
    const ready =
      workspace.pageReady && (!workspace.requiresHomeActions || (!!panel && isListening(panel)))
    if (workspace.ready === ready) return
    workspace.ready = ready
    if (ready) clearTimeout(workspace.deadline)
    else workspace.startDeadline()
    entry.layoutViews()
    if (ready && entry.window.isFocused() && workspace.view.getVisible())
      workspace.view.webContents.focus()
  }
  ipcMain.on('comfy-panel:desktop-home-listening', (event, enabled: unknown) => {
    const frame = event.senderFrame
    if (!frame || frame !== event.sender.mainFrame) return
    const panel = event.sender
    if (!panelListeners.has(panel)) {
      const reset = () => setPanelListener(panel, null)
      panel.on('render-process-gone', reset)
      panel.on('did-navigate', reset)
    }
    setPanelListener(panel, enabled === true ? frame : null)
  })
  ipcMain.handle(channels.openBilling, async (event, page: unknown, workspaceId: unknown) => {
    const { workspace } = bridgeCaller(event)
    if (
      (page !== 'billing' && page !== 'plans') ||
      typeof workspaceId !== 'string' ||
      !workspaceId.trim()
    )
      return false
    const grants = getViewWorkspaceGrants()
    const approved = () => grants.mayHold(event.sender, workspaceId)
    if (getCloudSession().isAuthTransitionPending() || !approved()) return false
    const caller = await hostedGrant(event, workspace)
    if (!caller || !caller.current() || !approved()) return false
    const result = await issueBillingHandoff(caller.grant, {
      workspaceId,
      receiver: 'platform',
      clientVersion: app.getVersion()
    })
    if (result.status === 'sign_in_again' && caller.currentGrant() && approved()) {
      rejectAccessToken(caller.grant)
    }
    if (result.status !== 'issued' || !caller.current() || !approved()) return false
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
    if (!caller || !caller.current() || !holdsWebSessionScope(caller.grant)) return null
    const { grant, current } = caller
    const result = await requestWebSessionToken(grant)
    if (!current() || result.kind !== 'minted' || !isCurrentWebSessionToken(result.customToken))
      return null
    return result.customToken
  })
  ipcMain.handle(channels.account, (event) => {
    const { entry, workspace } = bridgeCaller(event)
    workspace.requiresHomeActions = true
    syncReadiness(entry, workspace)
    const { signedIn, workspaceId } = getCloudSession().status()
    return { signedIn, workspaceId }
  })
  ipcMain.handle(channels.action, async (event, input: unknown) => {
    const { entry, workspace } = bridgeCaller(event)
    const action = desktopAction(input)
    if (!action || !workspace.ready || !workspace.view.getVisible()) return false
    workspace.requiresHomeActions = true
    syncReadiness(entry, workspace)
    if (!workspace.ready) return false
    const navigation = workspace.navigation
    if (action.page === 'build' || action.page === 'stop') {
      const build = await getInstallation(action.id)
      if (!build || !localSourceIds.has(build.sourceId)) return false
      requireHostedSender(event)
      if (workspace.navigation !== navigation || !workspace.ready || !workspace.view.getVisible())
        return false
    }
    const panel = entry.panelView?.webContents
    if (!panel || panel.isDestroyed() || panel.isLoadingMainFrame()) return false
    if (!isListening(panel)) return false
    const { ipc } = panel.mainFrame
    const reply = 'comfy-panel:desktop-home-result:' + crypto.randomUUID()
    return new Promise<boolean>((resolve) => {
      const timeout = setTimeout(() => finish(false), 5000)
      function finish(accepted: boolean) {
        clearTimeout(timeout)
        ipc.off(reply, receive)
        resolve(accepted)
      }
      function receive(_event: Electron.IpcMainEvent, accepted: unknown) {
        finish(accepted === true)
      }
      ipc.once(reply, receive)
      try {
        panel.send('comfy-panel:desktop-home-action', action, reply)
      } catch {
        finish(false)
      }
    })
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
      .map(({ id, name, workspaceId }) => ({ id, name, workspaceId, state: localBuildState(id) }))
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
    workspace.pageReady = true
    syncReadiness(entry, workspace)
  })
}
