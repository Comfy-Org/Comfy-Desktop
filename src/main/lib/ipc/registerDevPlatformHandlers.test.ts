import { EventEmitter } from 'node:events'
import path from 'node:path'
import { setImmediate } from 'node:timers/promises'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  getAllWindows: vi.fn(() => [] as unknown[]),
  openExternal: vi.fn(async () => {}),
  notifyShareEnded: vi.fn(),
  notifyShareCloudReady: vi.fn(),
  openSystemModalAsync: vi.fn(async () => false),
  login: vi.fn(),
  currentAuthGeneration: vi.fn(() => 1),
  logout: vi.fn(),
  status: vi.fn(),
  isSignedIn: vi.fn(),
  listWorkspaces: vi.fn(),
  listWorkspaceMembers: vi.fn(),
  switchWorkspace: vi.fn(),
  setUnauthorizedHandler: vi.fn(),
  setReturnedToAnchorHandler: vi.fn(),
  currentSubject: vi.fn(() => 'user-1' as string | null),
  clearVersionCache: vi.fn(),
  getVersionCacheGeneration: vi.fn(() => 3),
  getDeployClient: vi.fn(),
  getBuilderClient: vi.fn(() => ({
    listBuilds: mocks.listBuilds,
    createBuildDraft: mocks.createBuildDraft,
    modelLookups: mocks.modelLookups
  })),
  listBuilds: vi.fn(),
  createBuildDraft: vi.fn(),
  resolveHost: vi.fn(async () => ({ os: 'linux', gpu: 'nvidia' })),
  resolveBuildRows: vi.fn(),
  resolveHostArtifact: vi.fn(),
  resolveSelectedHostArtifact: vi.fn(),
  add: vi.fn(),
  get: vi.fn(),
  update: vi.fn(),
  reassignWorkspace: vi.fn(),
  associateUnownedBuildInstalls: vi.fn(),
  list: vi.fn(async () => [] as Record<string, unknown>[]),
  uniqueName: vi.fn(async (n: string) => n),
  sanitizeDirName: vi.fn((n: string) => n),
  allocateUniqueDir: vi.fn((parent: string, dir: string) => `${parent}/${dir}`),
  findDuplicatePath: vi.fn(async () => null),
  defaultInstallDir: vi.fn(() => '/installs'),
  saveSnapshot: vi.fn(),
  loadSnapshot: vi.fn(),
  getSnapshotCount: vi.fn(),
  buildUploadEnvelope: vi.fn(),
  listInstallModels: vi.fn(),
  inspectShare: vi.fn(),
  modelLookups: vi.fn(),
  captureState: vi.fn(),
  readSnapshotCore: vi.fn(),
  settingsGet: vi.fn((_key: string): unknown => undefined),
  broadcastToRenderer: vi.fn(),
  operationAborts: new Map<string, AbortController>(),
  translate: vi.fn((key: string) => key),
  endViewGrants: vi.fn(),
  allowDesktopWorkspace: vi.fn(),
  creditBalanceAuthChanged: vi.fn(),
  cloudAuthChanged: vi.fn(),
  reconcileCloudViewSession: vi.fn(async () => {}),
  forgetHeldSignIn: vi.fn(),
  forgetHeldWebSessions: vi.fn(async () => {}),
  emitTelemetry: vi.fn()
}))

vi.mock('../../auth/cloudViewSession', () => ({
  reconcileCloudViewSession: mocks.reconcileCloudViewSession,
  forgetHeldSignInNotForDesktopUser: mocks.forgetHeldSignIn
}))

vi.mock('../../cloud/deploymentSignIn', () => ({
  forgetHeldWebSessionsNotForDesktopUser: mocks.forgetHeldWebSessions
}))

vi.mock('../cloudAuthEvents', () => ({
  cloudAuthEvents: { emit: mocks.cloudAuthChanged, on: vi.fn(), off: vi.fn() }
}))

vi.mock('./registerCreditBalanceHandlers', () => ({
  creditBalanceAuthChanged: mocks.creditBalanceAuthChanged
}))

vi.mock('../viewWorkspaceGrants', () => ({
  getViewWorkspaceGrants: () => ({
    endAll: mocks.endViewGrants,
    allowDesktop: mocks.allowDesktopWorkspace
  })
}))

vi.mock(import('../../apps/appsPages'), async (importOriginal) => ({
  ...(await importOriginal()),
  liveAppsPages: () => []
}))

vi.mock('electron', () => ({
  BrowserWindow: { getAllWindows: mocks.getAllWindows },
  ipcMain: { handle: mocks.handle },
  shell: { openExternal: mocks.openExternal }
}))

vi.mock('../../host/shareNotice', () => ({
  notifyShareEnded: mocks.notifyShareEnded,
  notifyShareCloudReady: mocks.notifyShareCloudReady
}))

vi.mock('../../popups/systemModal', () => ({
  openSystemModalAsync: mocks.openSystemModalAsync
}))

vi.mock('../../devplatform/session', () => ({
  getCloudSession: () => ({
    login: mocks.login,
    currentAuthGeneration: mocks.currentAuthGeneration,
    currentSubject: mocks.currentSubject,
    setReturnedToAnchorHandler: mocks.setReturnedToAnchorHandler,
    logout: mocks.logout,
    status: mocks.status,
    isSignedIn: mocks.isSignedIn,
    listWorkspaces: mocks.listWorkspaces,
    listWorkspaceMembers: mocks.listWorkspaceMembers,
    switchWorkspace: mocks.switchWorkspace
  }),
  getBuilderClient: mocks.getBuilderClient,
  getDeployClient: mocks.getDeployClient,
  setUnauthorizedHandler: mocks.setUnauthorizedHandler
}))

vi.mock('../../devplatform/builds', () => ({
  resolveHost: mocks.resolveHost,
  resolveBuildRows: mocks.resolveBuildRows,
  resolveHostArtifact: mocks.resolveHostArtifact,
  resolveSelectedHostArtifact: mocks.resolveSelectedHostArtifact
}))

vi.mock('../../devplatform/versionCache', () => ({
  clearVersionCache: mocks.clearVersionCache,
  getVersionCacheGeneration: mocks.getVersionCacheGeneration
}))

vi.mock('./shared', () => ({
  installations: {
    add: mocks.add,
    get: mocks.get,
    update: mocks.update,
    reassignWorkspace: mocks.reassignWorkspace,
    associateUnownedBuildInstalls: mocks.associateUnownedBuildInstalls,
    list: mocks.list
  },
  uniqueName: mocks.uniqueName,
  sanitizeDirName: mocks.sanitizeDirName,
  allocateUniqueDir: mocks.allocateUniqueDir,
  findDuplicatePath: mocks.findDuplicatePath,
  defaultInstallDir: mocks.defaultInstallDir,
  sourceMap: {
    standalone: { category: 'local', getLaunchCommand: () => null },
    desktop: { category: 'local' },
    comfybuilder: { category: 'local' },
    cloud: { category: 'cloud' }
  },
  saveSnapshot: mocks.saveSnapshot,
  snapshotsDir: (installPath: string) => `${installPath}/.launcher/snapshots`,
  loadSnapshot: mocks.loadSnapshot,
  getSnapshotCount: mocks.getSnapshotCount,
  buildUploadEnvelope: mocks.buildUploadEnvelope,
  _broadcastToRenderer: mocks.broadcastToRenderer,
  _operationAborts: mocks.operationAborts,
  i18n: { t: mocks.translate }
}))

vi.mock(import('../telemetry'), async (importOriginal) => ({
  ...(await importOriginal()),
  emit: mocks.emitTelemetry
}))

vi.mock('../../devplatform/buildContents', () => ({
  inspectShare: mocks.inspectShare,
  localModelName: (model: { folder: string; name: string }) => model.folder + '/' + model.name,
  nodeIdentity: () => 'reviewed'
}))
vi.mock('../../devplatform/savedShares', () => ({
  savedShares: () => ({ has: () => false, list: () => [], save: () => {}, remove: () => {} })
}))
vi.mock('../snapshots/store', () => ({
  captureState: mocks.captureState,
  readSnapshotCore: mocks.readSnapshotCore
}))

vi.mock('../installModelList', () => ({
  listInstallModels: mocks.listInstallModels
}))

vi.mock('../../settings', () => ({
  get: mocks.settingsGet,
  defaults: { modelsDirs: ['/shared/models'] }
}))

import type { WebContents } from 'electron'
import { ComfyBuilderApiError } from '../../comfybuilder/client'
import type {
  LocalPublication,
  LocalShareStartResult
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import type { InstallModelEntry } from '../installModelList'
import { sharesStoppedByClosing, sharesStoppedByQuitting } from '../../devplatform/unfinishedShares'
import { localModelName } from '../../devplatform/buildContents'

import { CLOUD_CONFIG } from '../../cloud/config'
import type * as ViewGrantsModule from '../viewWorkspaceGrants'
import {
  registerDevPlatformHandlers,
  signInToCloud,
  signOutOfCloud,
  switchCloudWorkspace
} from './registerDevPlatformHandlers'
import { comfyWindows, type ComfyWindowEntry } from '../../host/registry'

type IpcHandler = (event: unknown, ...args: unknown[]) => unknown

function handler(channel: string): IpcHandler {
  const call = mocks.handle.mock.calls.find(([name]) => name === channel)
  expect(call, `handler for ${channel} was registered`).toBeDefined()
  return call![1] as IpcHandler
}

function hostedView(destroyed = false) {
  return { webContents: { isDestroyed: () => destroyed, getURL: () => '' } }
}

function registerHostWithPanel(key: number, opts: { destroyed?: boolean; none?: boolean } = {}) {
  const send = vi.fn()
  const panelView = opts.none
    ? null
    : { webContents: { isDestroyed: () => opts.destroyed ?? false, send } }
  comfyWindows.set(key, { panelView, comfyView: hostedView() } as unknown as ComfyWindowEntry)
  return send
}

function panelEvent(key = 1) {
  const mainFrame = {}
  const webContents = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    send: vi.fn(),
    mainFrame
  })
  comfyWindows.set(key, {
    panelView: { webContents },
    comfyView: hostedView()
  } as unknown as ComfyWindowEntry)
  return { sender: webContents, senderFrame: mainFrame }
}

function registerHostWithView(key: number, sourceCategory: string | null, destroyed = false) {
  const comfyView = hostedView(destroyed)
  comfyWindows.set(key, {
    panelView: null,
    comfyView,
    sourceCategory
  } as unknown as ComfyWindowEntry)
  return comfyView.webContents
}

const SNAPSHOT = {
  version: 2,
  createdAt: '2026-08-21T00:00:00.000Z',
  customNodes: [
    { id: 'rgthree-comfy', type: 'cnr', dirName: 'rgthree-comfy' },
    { id: 'comfyui-kjnodes', type: 'cnr', dirName: 'comfyui-kjnodes' }
  ]
}

describe('registerDevPlatformHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    comfyWindows.clear()
    mocks.operationAborts.clear()
    mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w1', workspaceType: 'team' })
    mocks.get.mockResolvedValue({
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      status: 'installed',
      installPath: '/installs/local-1'
    })
    mocks.saveSnapshot.mockResolvedValue('fresh.json')
    mocks.loadSnapshot.mockResolvedValue(SNAPSHOT)
    mocks.getSnapshotCount.mockResolvedValue(3)
    mocks.listInstallModels.mockResolvedValue({
      models: [{ folder: 'loras', name: 'sdxl/detail.safetensors', size: 1024 }],
      truncated: false
    })
    mocks.buildUploadEnvelope.mockReturnValue({ type: 'comfyui-desktop-2-snapshot' })
    mocks.listBuilds.mockResolvedValue([])
    mocks.listWorkspaces.mockResolvedValue([
      { id: 'w1', name: 'Personal', type: 'personal', role: 'owner' }
    ])
    mocks.listWorkspaceMembers.mockResolvedValue([])
    mocks.createBuildDraft.mockResolvedValue({
      buildId: 'build-1',
      workspaceId: 'w1',
      editUrl: '/profile/builds/new?workspace=w1&edit=build-1'
    })
    registerDevPlatformHandlers()
  })

  afterEach(() => {
    comfyWindows.clear()
  })

  it('signIn returns and broadcasts the status', async () => {
    const win = { webContents: { isDestroyed: () => false, send: vi.fn() } }
    mocks.getAllWindows.mockReturnValue([win])
    mocks.login.mockResolvedValue({ signedIn: true, email: 'a@b.c', workspaceId: 'w1' })

    const status = await handler('comfybuilder:signIn')({})
    expect(status).toMatchObject({ signedIn: true, email: 'a@b.c' })
    expect(mocks.clearVersionCache).toHaveBeenCalled()
    expect(win.webContents.send).toHaveBeenCalledWith('comfybuilder:authChanged', status)
  })

  it('signIn ends earlier view grants and lets views hold the consented workspace', async () => {
    mocks.login.mockResolvedValue({ signedIn: true, workspaceId: 'w1' })

    await handler('comfybuilder:signIn')({})

    expect(mocks.endViewGrants).toHaveBeenCalledOnce()
    expect(mocks.allowDesktopWorkspace).toHaveBeenCalledExactlyOnceWith('w1')
    expect(mocks.endViewGrants.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.allowDesktopWorkspace.mock.invocationCallOrder[0]!
    )
  })

  it('signIn leaves view grants alone when a newer switch superseded it', async () => {
    mocks.currentAuthGeneration.mockReturnValueOnce(1).mockReturnValueOnce(2)
    mocks.login.mockResolvedValue({ signedIn: true, workspaceId: 'w2' })

    await handler('comfybuilder:signIn')({})

    expect(mocks.endViewGrants).not.toHaveBeenCalled()
    expect(mocks.allowDesktopWorkspace).not.toHaveBeenCalled()
  })

  it('signIn reaches the dashboard renderer in each host panelView', async () => {
    mocks.getAllWindows.mockReturnValue([])
    const panelA = registerHostWithPanel(1)
    const panelB = registerHostWithPanel(2)
    mocks.login.mockResolvedValue({ signedIn: true, email: 'a@b.c', workspaceId: 'w1' })

    const status = await handler('comfybuilder:signIn')({})

    expect(panelA).toHaveBeenCalledWith('comfybuilder:authChanged', status)
    expect(panelB).toHaveBeenCalledWith('comfybuilder:authChanged', status)
  })

  it('a menu-driven signIn broadcasts the same way as the IPC one', async () => {
    mocks.getAllWindows.mockReturnValue([])
    const panel = registerHostWithPanel(1)
    mocks.login.mockResolvedValue({ signedIn: true, email: 'a@b.c' })

    const status = await signInToCloud()

    expect(panel).toHaveBeenCalledWith('comfybuilder:authChanged', status)
  })

  it('signOut reaches the panelViews too', async () => {
    mocks.getAllWindows.mockReturnValue([])
    const panel = registerHostWithPanel(1)

    await handler('comfybuilder:signOut')({})

    expect(panel).toHaveBeenCalledWith('comfybuilder:authChanged', { signedIn: false })
  })

  it('merges the server Personal workspace into the stable local identity', async () => {
    const workspaces = [
      {
        id: 'server-personal-id',
        name: 'Personal workspace',
        type: 'team',
        role: 'owner'
      },
      { id: 'team-id', name: 'Team', type: 'team', role: 'member' }
    ]
    mocks.listWorkspaces.mockResolvedValue(workspaces)

    await expect(handler('comfybuilder:listWorkspaces')({})).resolves.toEqual(workspaces)
    expect(mocks.reassignWorkspace).toHaveBeenCalledExactlyOnceWith(
      'server-personal-id',
      'personal'
    )
  })

  it('opens the explicitly selected workspace Builds page', async () => {
    await handler('comfybuilder:openBuildsPage')({}, 'w1')

    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://platform.comfy.org/profile/builds?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=install_wizard_builds'
    )
  })

  it('does not let the active session redirect an explicitly selected workspace', async () => {
    await handler('comfybuilder:openBuildsPage')({}, 'w2')

    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://platform.comfy.org/profile/builds?workspace=w2&utm_source=comfy_desktop&utm_medium=product&utm_campaign=install_wizard_builds'
    )
  })

  it.each([
    [
      'general',
      'https://platform.comfy.org/settings/general?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=sidebar_workspace_settings'
    ],
    [
      'people',
      'https://platform.comfy.org/settings/people?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=sidebar_workspace_settings'
    ],
    [
      'billing',
      'https://platform.comfy.org/settings/billing?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=sidebar_workspace_settings'
    ],
    [
      'console',
      'https://platform.comfy.org/profile/home?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=sidebar_comfy_console'
    ],
    [
      'apiKeys',
      'https://platform.comfy.org/profile/api-keys?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=sidebar_api_keys'
    ]
  ])('opens the Platform %s settings page for the workspace', async (page, url) => {
    await handler('comfybuilder:openSettingsPage')({}, page, 'w1')

    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(url)
  })

  it('rejects a missing workspace instead of opening an unscoped settings page', async () => {
    await expect(handler('comfybuilder:openSettingsPage')({}, 'billing', '')).rejects.toThrow(
      'A workspace is required to open Developer Platform settings.'
    )

    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('refuses a settings page Platform does not have', async () => {
    await expect(handler('comfybuilder:openSettingsPage')({}, 'constructor', 'w1')).rejects.toThrow(
      'Unknown Developer Platform settings page.'
    )

    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('rejects a missing workspace instead of opening an unscoped Builds page', async () => {
    await expect(handler('comfybuilder:openBuildsPage')({}, '')).rejects.toThrow(
      'A workspace is required to open Builds.'
    )

    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it.each([
    ['claude', 'claude://code/new?q=Deploy%20my%20build'],
    ['codex', 'codex://new?prompt=Deploy%20my%20build']
  ])('opens %s with the prompt Desktop wrote', async (app, url) => {
    await expect(
      handler('comfybuilder:openAgentApp')(panelEvent(), app, 'Deploy my build')
    ).resolves.toBe(true)

    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(url)
  })

  it.each([
    ['an app Desktop does not know', 'vscode', 'Deploy my build'],
    ['an empty prompt', 'claude', ''],
    ['a prompt that is not text', 'codex', { prompt: 'x' }],
    ['a prompt too long for a link', 'claude', 'x'.repeat(2_049)],
    ['a prompt that grows too long once encoded', 'codex', '名'.repeat(300)]
  ])('opens nothing for %s', async (_label, app, prompt) => {
    await expect(handler('comfybuilder:openAgentApp')(panelEvent(), app, prompt)).resolves.toBe(
      false
    )

    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('reports an agent app the OS could not open', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.openExternal.mockRejectedValueOnce(new Error('no handler'))

    await expect(
      handler('comfybuilder:openAgentApp')(panelEvent(), 'claude', 'Deploy')
    ).resolves.toBe(false)
  })

  it('opens nothing when the ask comes from outside a panel', async () => {
    const stranger = { mainFrame: {} }

    await expect(
      handler('comfybuilder:openAgentApp')(
        { sender: stranger, senderFrame: stranger.mainFrame },
        'claude',
        'Deploy'
      )
    ).resolves.toBe(false)
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('opens nothing when the ask comes from a frame inside the panel', async () => {
    const { sender } = panelEvent()

    await expect(
      handler('comfybuilder:openAgentApp')({ sender, senderFrame: {} }, 'claude', 'Deploy')
    ).resolves.toBe(false)
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('broadcasts when the builder API invalidates the active token', () => {
    mocks.getAllWindows.mockReturnValue([])
    const panel = registerHostWithPanel(1)
    const onUnauthorized = mocks.setUnauthorizedHandler.mock.calls[0]![0] as () => void

    onUnauthorized()

    expect(panel).toHaveBeenCalledWith('comfybuilder:authChanged', { signedIn: false })
    expect(mocks.endViewGrants).toHaveBeenCalledOnce()
  })

  it('skips hosts whose panelView is torn down or absent', async () => {
    mocks.getAllWindows.mockReturnValue([])
    const destroyed = registerHostWithPanel(1, { destroyed: true })
    registerHostWithPanel(2, { none: true })
    const live = registerHostWithPanel(3)
    mocks.login.mockResolvedValue({ signedIn: true })

    await expect(handler('comfybuilder:signIn')({})).resolves.toBeDefined()

    expect(destroyed).not.toHaveBeenCalled()
    expect(live).toHaveBeenCalledOnce()
  })

  it('resets the credit balance on sign-in and on sign-out', async () => {
    mocks.login.mockResolvedValue({ signedIn: true, workspaceId: 'ws-1' })

    await handler('comfybuilder:signIn')({})
    await handler('comfybuilder:signOut')({})

    expect(mocks.creditBalanceAuthChanged).toHaveBeenCalledTimes(2)
  })

  it('tells the rest of main the sign-in changed, on sign-in and on sign-out', async () => {
    mocks.login.mockResolvedValue({ signedIn: true, workspaceId: 'ws-1' })

    await handler('comfybuilder:signIn')({})
    expect(mocks.cloudAuthChanged).toHaveBeenCalledExactlyOnceWith('changed')

    await handler('comfybuilder:signOut')({})
    expect(mocks.cloudAuthChanged).toHaveBeenCalledTimes(2)
  })

  it("drops deployment windows' kept Cloud sign-in when the Desktop account changes", async () => {
    await handler('comfybuilder:signOut')({})

    expect(mocks.forgetHeldSignIn).toHaveBeenCalledTimes(1)
    expect(mocks.forgetHeldWebSessions).toHaveBeenCalledTimes(1)
  })

  it('signOut clears the session and broadcasts signed-out', async () => {
    const win = { webContents: { isDestroyed: () => false, send: vi.fn() } }
    mocks.getAllWindows.mockReturnValue([win])

    const status = await handler('comfybuilder:signOut')({})
    expect(status).toEqual({ signedIn: false })
    expect(mocks.logout).toHaveBeenCalledOnce()
    expect(mocks.endViewGrants).toHaveBeenCalledOnce()
    expect(win.webContents.send).toHaveBeenCalledWith('comfybuilder:authChanged', {
      signedIn: false
    })
  })

  it('syncs the Cloud sign-in of every hosted view when Desktop signs out, whatever source the view came from', async () => {
    const cloud = registerHostWithView(1, 'cloud')
    const remote = registerHostWithView(2, 'remote')
    const local = registerHostWithView(3, 'local')
    registerHostWithView(4, 'cloud', true)

    await handler('comfybuilder:signOut')({})

    expect(mocks.reconcileCloudViewSession.mock.calls).toEqual([[cloud], [remote], [local]])
  })

  it('keeps the session and installation running when sign-out is cancelled', async () => {
    const abort = new AbortController()
    const sender = {}
    const parent = { isDestroyed: () => false }
    comfyWindows.set(1, {
      panelView: { webContents: sender },
      comfyView: hostedView(),
      window: parent
    } as unknown as ComfyWindowEntry)
    mocks.operationAborts.set('install-1', abort)
    mocks.get.mockResolvedValue({ id: 'install-1', status: 'installing' })
    mocks.openSystemModalAsync.mockResolvedValue(false)

    const status = await handler('comfybuilder:signOut')({ sender })

    expect(status).toEqual({ signedIn: true, workspaceId: 'w1', workspaceType: 'team' })
    expect(mocks.openSystemModalAsync).toHaveBeenCalledWith(
      expect.objectContaining({
        parent,
        spec: expect.objectContaining({
          cancelLabel: 'common.close',
          confirmLabel: 'devPlatform.account.cancelInstallationAndSignOut',
          confirmStyle: 'primary'
        })
      })
    )
    expect(abort.signal.aborted).toBe(false)
    expect(mocks.logout).not.toHaveBeenCalled()
  })

  it('cancels active installations before signing out when confirmed', async () => {
    const abort = new AbortController()
    const sender = { isDestroyed: () => false, send: vi.fn() }
    comfyWindows.set(1, {
      panelView: { webContents: sender },
      comfyView: hostedView(),
      window: { isDestroyed: () => false },
      lastTheme: { bg: '#171718', text: '#fff' }
    } as unknown as ComfyWindowEntry)
    mocks.operationAborts.set('install-1', abort)
    mocks.get.mockResolvedValue({ id: 'install-1', status: 'installing' })
    mocks.openSystemModalAsync.mockResolvedValue(true)

    const status = await handler('comfybuilder:signOut')({ sender })

    expect(status).toEqual({ signedIn: false })
    expect(abort.signal.aborted).toBe(true)
    expect(mocks.broadcastToRenderer).toHaveBeenCalledWith('install-progress', {
      installationId: 'install-1',
      phase: 'cancelling',
      cancelRequested: true
    })
    expect(mocks.logout).toHaveBeenCalledOnce()
  })

  it('guards sign-out during an in-place update the same as during an install', async () => {
    const abort = new AbortController()
    const sender = { isDestroyed: () => false, send: vi.fn() }
    comfyWindows.set(1, {
      panelView: { webContents: sender },
      comfyView: hostedView(),
      window: { isDestroyed: () => false },
      lastTheme: { bg: '#171718', text: '#fff' }
    } as unknown as ComfyWindowEntry)
    mocks.operationAborts.set('install-1', abort)
    mocks.get.mockResolvedValue({ id: 'install-1', status: 'updating' })
    mocks.openSystemModalAsync.mockResolvedValue(true)

    const status = await handler('comfybuilder:signOut')({ sender })

    expect(status).toEqual({ signedIn: false })
    expect(mocks.openSystemModalAsync).toHaveBeenCalledOnce()
    expect(abort.signal.aborted).toBe(true)
    expect(mocks.logout).toHaveBeenCalledOnce()
  })

  it('listBuilds is empty (no network) when signed out', async () => {
    mocks.isSignedIn.mockReturnValue(false)
    const rows = await handler('comfybuilder:listBuilds')({})
    expect(rows).toEqual([])
    expect(mocks.resolveBuildRows).not.toHaveBeenCalled()
  })

  it('listBuilds returns rows for the signed-in workspace', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image' }])
    mocks.resolveBuildRows.mockResolvedValue([{ id: 'd1', name: 'Image', state: 'installable' }])
    const rows = await handler('comfybuilder:listBuilds')({})
    expect(rows).toEqual([{ id: 'd1', name: 'Image', state: 'installable' }])
    expect(mocks.associateUnownedBuildInstalls).toHaveBeenCalledOnce()
    expect(mocks.associateUnownedBuildInstalls.mock.calls[0]![0]).toBe('w1')
    expect(mocks.associateUnownedBuildInstalls.mock.calls[0]![1]).toEqual(new Set(['d1']))
    expect(mocks.resolveBuildRows.mock.calls[0]![2]).toEqual([{ id: 'd1', name: 'Image' }])
    expect(mocks.broadcastToRenderer).toHaveBeenCalledWith('installations-changed', {})
  })

  it('resolves Build creator ids to workspace member names', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image', createdBy: 'user-1' }])
    mocks.resolveBuildRows.mockResolvedValue([
      { id: 'd1', name: 'Image', createdBy: 'user-1', state: 'installable' }
    ])
    mocks.listWorkspaceMembers.mockResolvedValue([
      { id: 'user-1', name: 'Builder Person', email: 'person@example.com' }
    ])

    await expect(handler('comfybuilder:listBuilds')({})).resolves.toEqual([
      {
        id: 'd1',
        name: 'Image',
        createdBy: 'user-1',
        creatorName: 'Builder Person',
        state: 'installable'
      }
    ])
  })

  it('keeps Builds usable when workspace member lookup fails', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image', createdBy: 'user-1' }])
    mocks.resolveBuildRows.mockResolvedValue([
      { id: 'd1', name: 'Image', createdBy: 'user-1', state: 'installable' }
    ])
    mocks.listWorkspaceMembers.mockRejectedValue(new Error('members unavailable'))

    await expect(handler('comfybuilder:listBuilds')({})).resolves.toEqual([
      {
        id: 'd1',
        name: 'Image',
        createdBy: 'user-1',
        creatorName: 'user-1',
        state: 'installable'
      }
    ])
  })

  it('does not backfill ownership when the build catalog fails to load', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockRejectedValue(new Error('catalog unavailable'))

    await expect(handler('comfybuilder:listBuilds')({})).rejects.toThrow('catalog unavailable')

    expect(mocks.associateUnownedBuildInstalls).not.toHaveBeenCalled()
    expect(mocks.resolveBuildRows).not.toHaveBeenCalled()
  })

  it('does not backfill ownership if the active workspace changes during the catalog read', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockImplementationOnce(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2', workspaceType: 'team' })
      return [{ id: 'd1', name: 'Image' }]
    })
    mocks.resolveBuildRows.mockResolvedValue([])

    await handler('comfybuilder:listBuilds')({})

    expect(mocks.associateUnownedBuildInstalls).not.toHaveBeenCalled()
  })

  it('switchWorkspace re-scopes and broadcasts the new status', async () => {
    const win = { webContents: { isDestroyed: () => false, send: vi.fn() } }
    mocks.getAllWindows.mockReturnValue([win])
    mocks.switchWorkspace.mockResolvedValue({
      signedIn: true,
      workspaceId: 'w2',
      workspaceType: 'team',
      reached: true
    })

    const status = await handler('comfybuilder:switchWorkspace')({}, 'w2')
    expect(mocks.allowDesktopWorkspace).toHaveBeenCalledWith('w2')
    expect(mocks.switchWorkspace).toHaveBeenCalledWith('w2', 'chosen')
    expect(status).toMatchObject({ workspaceId: 'w2' })
    expect(win.webContents.send).toHaveBeenCalledWith('comfybuilder:authChanged', status)
  })

  it('forces a fresh credit balance read when the workspace switches', async () => {
    mocks.switchWorkspace.mockResolvedValue({ signedIn: true, workspaceId: 'w2' })

    await handler('comfybuilder:switchWorkspace')({}, 'w2')

    expect(mocks.creditBalanceAuthChanged).toHaveBeenCalledOnce()
  })

  it('lets no view hold the target when a newer auth operation superseded the dashboard switch', async () => {
    mocks.currentAuthGeneration.mockReturnValueOnce(1).mockReturnValueOnce(2)
    mocks.switchWorkspace.mockResolvedValue({ signedIn: true, workspaceId: 'w2' })
    mocks.allowDesktopWorkspace.mockClear()

    await handler('comfybuilder:switchWorkspace')({}, 'w2')

    expect(mocks.allowDesktopWorkspace).not.toHaveBeenCalled()
  })

  it('forgets view allowlists when a switch signs in as a different account', async () => {
    mocks.currentSubject.mockReturnValueOnce('user-1').mockReturnValueOnce('user-2')
    mocks.switchWorkspace.mockResolvedValue({ signedIn: true, workspaceId: 'w9' })
    mocks.endViewGrants.mockClear()
    mocks.allowDesktopWorkspace.mockClear()

    await handler('comfybuilder:switchWorkspace')({}, 'w2')

    expect(mocks.endViewGrants).toHaveBeenCalledOnce()
    expect(mocks.allowDesktopWorkspace).toHaveBeenLastCalledWith('w9')
  })

  it('keeps view allowlists when a switch stays on the same account', async () => {
    mocks.switchWorkspace.mockResolvedValue({ signedIn: true, workspaceId: 'w2' })
    mocks.endViewGrants.mockClear()

    await handler('comfybuilder:switchWorkspace')({}, 'w2')

    expect(mocks.endViewGrants).not.toHaveBeenCalled()
  })

  it('announces a token read returning to the anchor and lets views hold it', () => {
    const win = { webContents: { isDestroyed: () => false, send: vi.fn() } }
    mocks.getAllWindows.mockReturnValue([win])
    const status = { signedIn: true, workspaceId: 'w1', workspaceType: 'team' }
    mocks.status.mockReturnValue(status)
    const onReturned = mocks.setReturnedToAnchorHandler.mock.calls.at(-1)![0] as () => void
    mocks.clearVersionCache.mockClear()

    onReturned()

    expect(mocks.allowDesktopWorkspace).toHaveBeenLastCalledWith('w1')
    expect(mocks.clearVersionCache).toHaveBeenCalledOnce()
    expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith('comfybuilder:authChanged', status)
  })

  it('omits sharing from normal releases even with a staging URL in the environment', () => {
    vi.stubEnv(
      'COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN',
      'https://stagingplatformapi.comfy.org'
    )
    try {
      mocks.handle.mockClear()
      registerDevPlatformHandlers()
      expect(mocks.handle.mock.calls.map(([channel]) => channel)).not.toContain(
        'comfybuilder:getBuildContents'
      )
      expect(
        mocks.handle.mock.calls.filter(([name]) => String(name).startsWith('comfybuilder:share'))
      ).toEqual([])
      expect(handler('comfybuilder:listWorkspaces')).toBeDefined()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  describe('reading a local build', () => {
    const reviewedCore = {
      commit: 'reviewed',
      ref: 'main',
      releaseTag: 'v0.17.2',
      variant: 'nvidia',
      baseTag: 'v0.17.1',
      commitsAhead: 2
    }

    beforeEach(() => {
      mocks.readSnapshotCore.mockReturnValue({ ...reviewedCore })
      vi.stubGlobal('__DESKTOP_BUILD_SHARING__', true)
      mocks.handle.mockClear()
      registerDevPlatformHandlers()
    })

    afterEach(() => vi.unstubAllGlobals())

    const channel = 'comfybuilder:getBuildContents'

    it('rejects job commands from subframes, signed-out panels and stale reviews', async () => {
      const event = panelEvent()
      const start = handler('comfybuilder:shareStart')
      expect(() => start({ ...event, senderFrame: {} }, {})).toThrow('Invalid sharing request.')
      expect(() => start(event, { reviewId: 'missing' })).toThrow('Review the local build again.')
      mocks.status.mockReturnValue({ signedIn: false })
      expect(() => handler('comfybuilder:shareList')(event)).toThrow('Invalid sharing request.')
    })

    async function reviewLocalBuild(
      key = 1,
      installationId = 'local-1',
      models: InstallModelEntry[] = []
    ) {
      const event = panelEvent(key)
      mocks.inspectShare.mockResolvedValueOnce({
        contents: {
          nodes: [{ name: 'test.py', type: 'file', sizeBytes: 1 }],
          models: models.map((model) => ({
            name: localModelName(model),
            type: model.folder,
            sizeBytes: model.size
          })),
          baseSizeBytes: 20
        },
        inventory: { models, truncated: false },
        coreDir: '/installs/local-1',
        customNodeRoot: '/adopted',
        nodeIdentities: new Map([['test.py', 'reviewed']])
      })
      const { reviewId } = (await handler(channel)(event, installationId)) as { reviewId: string }
      const tryStart = (removedModels: string[] = [], publication?: LocalPublication) =>
        handler('comfybuilder:shareStart')(event, {
          reviewId,
          name: 'Local',
          installationId,
          removedModels,
          removedNodes: [],
          ...(publication && { publication })
        }) as LocalShareStartResult
      return {
        event,
        reviewId,
        tryStart,
        start(removedModels: string[] = [], publication?: LocalPublication) {
          const result = tryStart(removedModels, publication)
          assert('id' in result)
          return result
        },
        cancel: (id: string) => handler('comfybuilder:shareCancel')(event, id),
        list: () => handler('comfybuilder:shareList')(event)
      }
    }

    it('discards a review after signing back in to the same workspace', async () => {
      const { start } = await reviewLocalBuild()
      mocks.currentAuthGeneration.mockReturnValueOnce(2)
      expect(start).toThrow('Review the local build again.')
      expect(mocks.modelLookups).not.toHaveBeenCalled()
    })

    it('keeps a filename with spaces when the user excludes an unsupported model', async () => {
      const panel = await reviewLocalBuild(1, 'local-1', [
        { folder: 'vae', name: 'video/my model.pt', size: 3 },
        { folder: 'loras', name: 'video/my..model.pt', size: 7 }
      ])
      const name = 'loras/video/my..model.pt'
      expect(panel.tryStart()).toEqual({ error: 'unsupported-model', name })
      expect(panel.list()).toEqual([])
      expect(mocks.modelLookups).not.toHaveBeenCalled()
      const job = panel.start([name])
      expect(job).toMatchObject({ phase: 'find', sizeBytes: 24 })
      panel.cancel(job.id)
    })

    it('allows canceling before the draft is saved', async () => {
      const { start, cancel, list } = await reviewLocalBuild()
      cancel(start().id)
      expect(list()).toEqual([])
      expect(mocks.captureState).not.toHaveBeenCalled()
    })

    it('cancels unfinished checks when the panel reloads', async () => {
      const { event, start } = await reviewLocalBuild()
      start()
      event.sender.emit('did-start-loading')
      await setImmediate()
      expect(handler('comfybuilder:shareList')(panelEvent())).toEqual([])
      expect(mocks.captureState).not.toHaveBeenCalled()
    })

    function stopsWithPanel({ sender }: ReturnType<typeof panelEvent>): string[] {
      return sharesStoppedByClosing(sender as unknown as WebContents, false).map(({ name }) => name)
    }

    it('reports a share as unfinished until it is canceled, and ties early checks to their panel', async () => {
      const first = await reviewLocalBuild()
      const { id } = first.start()
      expect(sharesStoppedByQuitting()).toMatchObject([{ name: 'Local' }])
      expect(stopsWithPanel(first.event)).toEqual(['Local'])
      expect(stopsWithPanel(panelEvent(2))).toEqual([])
      first.cancel(id)
      expect(sharesStoppedByQuitting()).toEqual([])
    })

    it('does not report a failed share as unfinished', async () => {
      const failed = await failBeforeSaving(1)
      expect(sharesStoppedByQuitting()).toEqual([])
      failed.cancel(failed.id)
    })

    async function failBeforeSaving(key: number) {
      const panel = await reviewLocalBuild(key)
      mocks.modelLookups.mockRejectedValueOnce(new Error('Lookup failed'))
      const { id } = panel.start()
      await setImmediate()
      expect(panel.list()).toMatchObject([{ id, phase: 'failed' }])
      return { ...panel, id }
    }

    it('keeps a private failure when another panel shares the same build', async () => {
      const first = await failBeforeSaving(1)
      const next = await reviewLocalBuild(2)
      const third = await reviewLocalBuild(3)
      expect(next.list()).toEqual([])
      first.event.sender.send.mockClear()
      const retry = next.start()
      expect(first.list()).toMatchObject([{ id: first.id, phase: 'failed' }])
      expect(first.event.sender.send).not.toHaveBeenCalled()
      expect(third.start).toThrow('Already sharing this build.')
      next.cancel(retry.id)
    })

    it('refuses to evict private failures from other panels at capacity', async () => {
      const first = await failBeforeSaving(1)
      for (let key = 2; key <= 12; key++) await failBeforeSaving(key)
      mocks.get.mockResolvedValue({
        id: 'local-2',
        name: 'Local Two',
        sourceId: 'standalone',
        status: 'installed',
        installPath: '/installs/local-2'
      })
      const next = await reviewLocalBuild(13, 'local-2')
      expect(next.tryStart()).toEqual({ error: 'queue-full' })
      expect(first.list()).toMatchObject([{ id: first.id, phase: 'failed' }])
      first.cancel(first.id)
      next.cancel(next.start().id)
    })

    async function reviewDestination(name = 'Local') {
      const { event, reviewId, cancel, list } = await reviewLocalBuild()
      const updatedAt = '2026-12-01T01:00:00.123456Z'
      const destination = { buildId: 'saved', workspaceId: 'w1', name, updatedAt }
      const start = (change: Record<string, unknown> = {}) =>
        handler('comfybuilder:shareStart')(event, {
          reviewId,
          name,
          installationId: 'local-1',
          removedModels: [],
          removedNodes: [],
          existingBuild: { ...destination, targets: ['windows'], ...change }
        }) as LocalShareStartResult
      expect(() => start()).toThrow('Review')
      mocks.modelLookups.mockResolvedValueOnce({ publishSnapshot: vi.fn() })
      mocks.listBuilds.mockResolvedValueOnce([{ id: 'saved', name, updatedAt }])
      const listed = await handler('comfybuilder:shareExistingBuilds')(event)
      expect(listed).toEqual([destination])
      return { start, cancel, list }
    }

    it('accepts only a build revision listed for the current workspace and panel', async () => {
      const { start, cancel, list } = await reviewDestination(' Local ')
      expect(() => start({ buildId: 'another' })).toThrow('Review')
      expect(() => start({ workspaceId: 'another' })).toThrow('Review')
      expect(() => start({ name: 'Local' })).toThrow('Review')
      expect(() => start({ updatedAt: '2026-12-01T01:00:00.123Z' })).toThrow('Review')
      expect(() => start({ targets: [] })).toThrow('Review')
      mocks.getBuilderClient.mockReturnValueOnce({
        modelLookups: async () => ({ publishSnapshot: vi.fn() })
      } as never)
      const result = start()
      assert('id' in result)
      expect(list()).toEqual([result])
      cancel(result.id)
      expect(list()).toEqual([])
    })

    it.each([
      ['unchanged', {}, {}, 1],
      ['commit', { commit: 'changed' }, {}, 0],
      ['ref', { ref: 'other' }, {}, 0],
      ['release tag', { releaseTag: 'v0.17.3' }, {}, 0],
      ['variant', { variant: 'cpu' }, {}, 0],
      ['base tag', { baseTag: 'v0.17.0' }, {}, 0],
      ['commits ahead', { commitsAhead: 3 }, {}, 0],
      ['checkout changed during capture', {}, { commit: 'changed' }, 0],
      ['manifest changed during capture', {}, { variant: 'cpu' }, 0]
    ] as const)('checks ComfyUI before publishing (%s)', async (_, captured, current, calls) => {
      const { start, cancel, list } = await reviewDestination()
      const stale = new ComfyBuilderApiError('server', 'stale', 409, 'STALE')
      const publishSnapshot = vi.fn().mockRejectedValue(stale)
      mocks.modelLookups.mockResolvedValueOnce({ publishSnapshot })
      const customNodes = [{ dirName: 'test.py', type: 'file', enabled: true }]
      mocks.captureState.mockImplementationOnce(async () => {
        mocks.readSnapshotCore.mockReturnValue({ ...reviewedCore, ...current })
        return { comfyui: { ...reviewedCore, ...captured }, customNodes }
      })
      mocks.buildUploadEnvelope.mockReturnValue({ snapshots: [{ customNodes }], models: [] })
      const result = start()
      assert('id' in result)
      await vi.waitFor(() => expect(list()).toMatchObject([{ id: result.id, phase: 'failed' }]))
      expect(mocks.captureState).toHaveBeenCalledOnce()
      expect(mocks.buildUploadEnvelope).toHaveBeenCalledTimes(calls)
      expect(publishSnapshot).toHaveBeenCalledTimes(calls)
      cancel(result.id)
    })

    async function startSaving(publication?: LocalPublication) {
      const { event, start, cancel, list } = await reviewLocalBuild()
      const currentToken = async () => 'signed-in'
      if (publication) {
        mocks.modelLookups.mockResolvedValueOnce({ currentToken })
        await handler('comfybuilder:shareOptions')(event)
      }
      const saving = Promise.withResolvers<{ buildId: string; workspaceId: string }>()
      const saveDraft = vi.fn(() => saving.promise)
      mocks.modelLookups.mockResolvedValueOnce({ saveDraft, currentToken })
      const customNodes = [{ dirName: 'test.py', type: 'file', enabled: true }]
      mocks.captureState.mockResolvedValueOnce({ customNodes })
      mocks.buildUploadEnvelope.mockImplementationOnce(
        (_name: string, entries: { snapshot: unknown }[]) => ({
          snapshots: entries.map(({ snapshot }) => snapshot),
          models: []
        })
      )
      const { id } = start([], publication)
      await vi.waitFor(() => expect(saveDraft).toHaveBeenCalledOnce())
      expect(mocks.captureState).toHaveBeenCalledWith(
        '/installs/local-1',
        expect.objectContaining({ id: 'local-1' }),
        { coreDir: '/installs/local-1', customNodeRoot: '/adopted' }
      )
      expect(saveDraft).toHaveBeenCalledWith(
        expect.objectContaining({ snapshots: [expect.objectContaining({ customNodes })] }),
        []
      )
      return { event, id, cancel, list, saving }
    }

    const combinedShare: LocalPublication = {
      kind: 'share',
      windows: true,
      startCloudWhenLinuxReady: true,
      cloud: {
        gpuClass: 'h100',
        region: 'us',
        min: 0,
        max: 1,
        keepWarmSeconds: 60,
        startupArgs: []
      }
    }

    it('keeps Windows active when another panel shares during a Cloud capacity wait', async () => {
      const windows = Promise.withResolvers<Response>()
      let firstRead = true
      const version = (status: string) =>
        Response.json({
          id: 'release',
          buildId: 'draft',
          deployable: true,
          status: status === 'building' ? 'building' : 'complete',
          artifacts: [
            { os: 'linux', gpu: 'nvidia', status: 'ready' },
            { os: 'windows', gpu: 'nvidia', status }
          ]
        })
      vi.stubGlobal('fetch', async (url: string) => {
        if (url.includes('compute-catalog'))
          return Response.json({
            regions: [{ region: 'us', gpus: [{ gpuClass: 'h100', pricePerHourUsd: 3 }] }]
          })
        if (url.endsWith('/releases')) return Response.json({ releaseId: 'release' })
        if (url.includes('/release-labels'))
          return Response.json({ labels: [{ releaseId: 'release' }] })
        if (url.endsWith('/release')) {
          if (!firstRead) return windows.promise
          firstRead = false
          return version('building')
        }
        if (url.endsWith('/deployments'))
          return Response.json({ error: 'CONCURRENCY_LIMIT' }, { status: 429 })
        return Response.json({ maxActiveDeployments: 1, used: { activeDeployments: 1 } })
      })
      const { id, list, cancel, saving } = await startSaving(combinedShare)
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() =>
        expect(list()).toMatchObject([
          { id, limit: 'deployments', destinations: { windows: 'building' } }
        ])
      )
      const next = await reviewLocalBuild(2)
      expect(next.start).toThrow('Already sharing this build.')
      windows.resolve(version('ready'))
      await vi.waitFor(() =>
        expect(next.list()).toMatchObject([
          { id, limit: 'deployments', destinations: { windows: 'ready' } }
        ])
      )
      cancel(id)
    })

    it.each(['/releases', '/release'])('allows cancellation while waiting for %s', async (path) => {
      const pending = Promise.withResolvers<void>()
      const requested = vi.fn()
      const deploy = vi.fn()
      vi.stubGlobal('fetch', async (url: string) => {
        if (url.includes('compute-catalog'))
          return Response.json({
            regions: [{ region: 'us', gpus: [{ gpuClass: 'h100', pricePerHourUsd: 3 }] }]
          })
        if (url.endsWith(path)) {
          requested()
          await pending.promise
        }
        if (url.endsWith('/releases')) return Response.json({ releaseId: 'release' })
        if (url.includes('/release-labels'))
          return Response.json({ labels: [{ releaseId: 'release' }] })
        if (url.endsWith('/release'))
          return Response.json({
            id: 'release',
            buildId: 'draft',
            deployable: true,
            status: 'building',
            artifacts: [{ os: 'linux', gpu: 'nvidia', status: 'ready' }]
          })
        deploy()
        return Response.json({})
      })
      const { id, list, cancel, saving } = await startSaving(combinedShare)
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(requested).toHaveBeenCalledOnce())
      expect(list()).toMatchObject([{ destinations: { cloud: 'building' } }])
      cancel(id)
      pending.resolve()
      await setImmediate()
      expect(list()).toEqual([])
      expect(deploy).not.toHaveBeenCalled()
    })

    it('rejects cancellation while saving and keeps the saved draft visible', async () => {
      const { event, id, cancel, list, saving } = await startSaving()
      expect(sharesStoppedByQuitting()).toMatchObject([{ name: 'Local' }])
      expect(stopsWithPanel(event)).toEqual([])
      expect(() => cancel(id)).toThrow('can no longer be canceled')
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      const completed = [{ id, phase: 'done', buildId: 'draft' }]
      await vi.waitFor(() => expect(list()).toMatchObject(completed))
      expect(() => cancel(id)).toThrow('can no longer be canceled')
      expect(list()).toMatchObject(completed)
    })

    it.each(['did-start-loading', 'destroyed'])('keeps a save across %s', async (reason) => {
      const { event, id, saving } = await startSaving()
      event.sender.emit(reason)
      expect(event.sender.listenerCount('destroyed')).toBe(0)
      expect(event.sender.listenerCount('did-start-loading')).toBe(0)
      const next = await reviewLocalBuild()
      expect(next.list()).toMatchObject([{ id, phase: 'after' }])
      expect(next.start).toThrow('Already sharing this build.')
      expect(() => next.cancel(id)).toThrow('can no longer be canceled')
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(next.list()).toMatchObject([{ id, phase: 'done' }]))
      expect(next.event.sender.send).toHaveBeenCalledWith('comfybuilder:shareChanged')
    })

    it('keeps a failed save visible when it settles without a panel', async () => {
      const { event, id, saving } = await startSaving()
      event.sender.emit('destroyed')
      saving.reject(new Error('Save failed'))
      await setImmediate()
      const list = handler('comfybuilder:shareList')
      expect(list(panelEvent())).toMatchObject([{ id, phase: 'failed' }])
    })

    async function refuseSaving() {
      const { saving, ...panel } = await startSaving()
      saving.reject(new ComfyBuilderApiError('server', 'Refused', 409, 'BUILD_LIMIT'))
      const waiting = [{ id: panel.id, phase: 'failed', limit: 'builds' }]
      await vi.waitFor(() => expect(panel.list()).toMatchObject(waiting))
      return panel
    }

    it('lets another panel finish a share that waited for room', async () => {
      const { event, id, list } = await refuseSaving()
      event.sender.emit('destroyed')
      handler('comfybuilder:shareResume')(panelEvent(2), id)
      expect(list()).toMatchObject([{ id, phase: 'after' }])
      await vi.waitFor(() => expect(list()).toMatchObject([{ id, phase: 'failed' }]))
    })

    it('counts the name of a share in progress as taken, and not of one that failed', async () => {
      mocks.listBuilds.mockResolvedValue([{ id: 'saved', name: 'Saved' }])
      const { event, saving, list } = await startSaving()
      const takenNames = () => handler('comfybuilder:shareTakenNames')(event)
      await expect(takenNames()).resolves.toEqual(['Saved', 'Local'])
      saving.reject(new Error('Save failed'))
      await vi.waitFor(() => expect(list()).toMatchObject([{ phase: 'failed' }]))
      await expect(takenNames()).resolves.toEqual(['Saved'])
    })

    it('keeps the name of a share that finishes while the names are read', async () => {
      const builds = Promise.withResolvers<{ id: string; name: string }[]>()
      const { event, saving, list } = await startSaving()
      mocks.listBuilds.mockReturnValue(builds.promise)
      const names = handler('comfybuilder:shareTakenNames')(event)
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(list()).toMatchObject([{ phase: 'done' }]))
      builds.resolve([])
      await expect(names).resolves.toEqual(['Local'])
    })

    it('says once that a share has ended, whether it was saved or failed', async () => {
      mocks.notifyShareEnded.mockClear()
      const { saving, list } = await startSaving()
      expect(mocks.notifyShareEnded).not.toHaveBeenCalled()
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(list()).toMatchObject([{ phase: 'done' }]))
      expect(mocks.notifyShareEnded.mock.calls).toMatchObject([[{ name: 'Local', phase: 'done' }]])

      await failBeforeSaving(2)
      expect(mocks.notifyShareEnded.mock.calls[1]).toMatchObject([{ phase: 'failed' }])
    })

    it('says once that Cloud is ready while Windows still builds, then that the share ended', async () => {
      mocks.notifyShareEnded.mockClear()
      const windowsReady = Promise.withResolvers<void>()
      let reads = 0
      const version = (status: string, windows: string) =>
        Response.json({
          id: 'release',
          buildId: 'draft',
          deployable: true,
          status,
          artifacts: [
            { os: 'linux', gpu: 'nvidia', status: 'ready' },
            { os: 'windows', gpu: 'nvidia', status: windows }
          ]
        })
      vi.stubGlobal('fetch', async (url: string) => {
        if (url.includes('/compute-catalog'))
          return Response.json({
            regions: [{ region: 'us', gpus: [{ gpuClass: 'h100', pricePerHourUsd: 4 }] }]
          })
        if (url.endsWith('/releases')) return Response.json({ releaseId: 'release' })
        if (url.includes('/release-labels'))
          return Response.json({ labels: [{ releaseId: 'release' }] })
        if (url.endsWith('/release')) {
          reads += 1
          if (reads === 1) return version('building', 'building')
          await windowsReady.promise
          return version('complete', 'ready')
        }
        if (url.endsWith('/deployments')) return Response.json({ id: 'instance' })
        return Response.json({ id: 'instance', releaseId: 'release', status: 'ready' })
      })
      const { list, saving } = await startSaving(combinedShare)
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(list()).toMatchObject([{ destinations: { cloud: 'ready' } }]))
      expect(mocks.notifyShareCloudReady.mock.calls).toMatchObject([
        [{ name: 'Local', destinations: { windows: 'building', cloud: 'ready' } }]
      ])
      expect(mocks.notifyShareEnded).not.toHaveBeenCalled()

      windowsReady.resolve()
      await vi.waitFor(() => expect(list()).toMatchObject([{ phase: 'done' }]))
      expect(mocks.notifyShareCloudReady).toHaveBeenCalledOnce()
      expect(mocks.notifyShareEnded).toHaveBeenCalledOnce()
    })

    it('keeps a share finished when its notification cannot be shown', async () => {
      vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
      mocks.notifyShareEnded.mockImplementationOnce(() => {
        throw new Error('No notifications.')
      })
      const { saving, list } = await startSaving()
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(mocks.notifyShareEnded).toHaveBeenCalled())
      await setImmediate()
      expect(list()).toMatchObject([{ phase: 'done' }])
    })

    it('says nothing when a share stops to wait for room or is canceled', async () => {
      mocks.notifyShareEnded.mockClear()
      const { id, cancel } = await refuseSaving()
      cancel(id)
      await setImmediate()
      expect(mocks.notifyShareEnded).not.toHaveBeenCalled()
    })

    it('drops a share that is waiting for room when it is canceled', async () => {
      const { event, id, cancel, list } = await refuseSaving()
      cancel(id)
      expect(list()).toEqual([])
      expect(() => handler('comfybuilder:shareResume')(event, id)).toThrow('Unknown sharing job.')
    })

    it('drops a share from every panel and says its version was deleted', async () => {
      const replies: Record<string, unknown> = {
        '/deploy/v1/compute-catalog': { regions: [] },
        '/builder/v1/builds/draft/releases': { releaseId: 'release' },
        '/builder/v1/releases/release': {
          id: 'release',
          buildId: 'draft',
          status: 'complete',
          deployable: false,
          artifacts: [{ os: 'windows', gpu: 'nvidia', status: 'ready' }]
        },
        '/builder/v1/release-labels': { labels: [] }
      }
      vi.stubGlobal('fetch', async (url: string) => Response.json(replies[new URL(url).pathname]))
      const { event, id, list, saving } = await startSaving({ kind: 'share', windows: true })
      const other = panelEvent(2)
      expect(handler('comfybuilder:shareList')(other)).toMatchObject([{ id, phase: 'after' }])
      saving.resolve({ workspaceId: 'w1', buildId: 'draft' })
      await vi.waitFor(() => expect(list()).toEqual([]))
      for (const { sender } of [event, other])
        expect(sender.send).toHaveBeenLastCalledWith('comfybuilder:shareChanged', id)
    })

    it('makes room through the panel and refuses unknown limits and ids', async () => {
      const deleteVersion = vi.fn(async () => {})
      mocks.getBuilderClient.mockReturnValueOnce({ deleteVersion } as never)
      const event = panelEvent()
      const remove = handler('comfybuilder:shareRemove')
      await remove(event, 'versions', 'version-1', [])
      expect(deleteVersion).toHaveBeenCalledExactlyOnceWith('version-1')
      expect(() => remove(event, 'models', 'version-1', [])).toThrow('Unknown sharing limit.')
      expect(() => remove(event, 'versions', '../builds', [])).toThrow('Unknown sharing item.')
      expect(() => remove(event, 'versions', 'version-1', 'all')).toThrow('Unknown sharing item.')
      expect(() => remove({ ...event, senderFrame: {} }, 'versions', 'version-1', [])).toThrow(
        'Invalid sharing request.'
      )
      expect(deleteVersion).toHaveBeenCalledOnce()
    })

    it.each(['cancel', 'retry'])(
      'notifies another panel when %s removes a failed save',
      async (action) => {
        const { event, id, list, saving } = await startSaving()
        saving.reject(new Error('Save failed'))
        await vi.waitFor(() => expect(list()).toMatchObject([{ id, phase: 'failed' }]))
        const next = await reviewLocalBuild(2)
        event.sender.send.mockClear()
        const retry = action === 'retry' ? next.start() : null
        if (action === 'cancel') next.cancel(id)
        expect(event.sender.send).toHaveBeenCalledExactlyOnceWith('comfybuilder:shareChanged')
        expect(list()).toEqual([])
        if (retry) next.cancel(retry.id)
      }
    )

    it.each(['workspace', 'sign-in'])(
      'isolates a pending save across a %s change',
      async (kind) => {
        const { event, saving } = await startSaving()
        event.sender.emit('destroyed')
        if (kind === 'workspace')
          mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2' })
        else mocks.currentAuthGeneration.mockReturnValue(2)
        try {
          const next = panelEvent()
          const list = handler('comfybuilder:shareList')
          expect(list(next)).toEqual([])
          saving.resolve({ workspaceId: 'w1', buildId: 'private' })
          await setImmediate()
          expect(next.sender.send).not.toHaveBeenCalled()
          expect(list(next)).toEqual([])
        } finally {
          mocks.currentAuthGeneration.mockReturnValue(1)
        }
      }
    )

    it('reads by installation id without saving or sending a snapshot', async () => {
      const contents = { nodes: [], models: [], baseSizeBytes: 20, comfyuiVersion: 'v1' }
      mocks.inspectShare.mockResolvedValueOnce({ contents })
      await expect(handler(channel)(panelEvent(), 'local-1')).resolves.toEqual({
        ...contents,
        reviewId: expect.any(String)
      })
      expect(mocks.inspectShare).toHaveBeenCalledWith(
        expect.objectContaining({ id: 'local-1' }),
        ['/shared/models'],
        null
      )
      expect(mocks.saveSnapshot).not.toHaveBeenCalled()
      expect(mocks.createBuildDraft).not.toHaveBeenCalled()
    })

    it('rejects subframes, missing selections and managed builds before scanning', async () => {
      await expect(
        handler(channel)({ ...panelEvent(), senderFrame: {} }, 'local-1')
      ).rejects.toThrow()
      await expect(handler(channel)(panelEvent(), null)).rejects.toThrow()
      mocks.get.mockResolvedValueOnce({
        sourceId: 'comfybuilder',
        status: 'installed',
        installPath: '/managed'
      })
      await expect(handler(channel)(panelEvent(), 'managed')).rejects.toThrow()
      expect(mocks.inspectShare).not.toHaveBeenCalled()
    })

    it('discards a scan after a workspace change and keeps local errors private', async () => {
      mocks.inspectShare.mockRejectedValueOnce(new Error('/private/path'))
      await expect(handler(channel)(panelEvent(), 'local-1')).rejects.toThrow(
        'Could not read the local build.'
      )
      mocks.inspectShare.mockImplementationOnce(async () => {
        mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2' })
        return { contents: { nodes: [], models: [] } }
      })
      await expect(handler(channel)(panelEvent(), 'local-1')).rejects.toThrow('unavailable')
    })
  })

  describe('getting a build ready for an agent', () => {
    it('takes a fresh snapshot and names it with the personal workspace', async () => {
      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toEqual({
        ok: true,
        workspace: { id: 'w1', name: 'Personal' },
        snapshotPath: path.join('/installs/local-1/.launcher/snapshots', 'fresh.json')
      })

      expect(mocks.saveSnapshot).toHaveBeenCalledExactlyOnceWith(
        '/installs/local-1',
        expect.objectContaining({ id: 'local-1' }),
        'manual'
      )
      expect(mocks.update).toHaveBeenCalledWith('local-1', {
        lastSnapshot: 'fresh.json',
        snapshotCount: 3
      })
      expect(mocks.switchWorkspace).not.toHaveBeenCalled()
      expect(mocks.createBuildDraft).not.toHaveBeenCalled()
    })

    it('names the team workspace the build belongs to, not the one Desktop is on', async () => {
      mocks.get.mockResolvedValue({
        id: 'local-1',
        name: 'Local One',
        sourceId: 'standalone',
        workspaceId: 'w2',
        status: 'installed',
        installPath: '/installs/local-1'
      })
      mocks.listWorkspaces.mockResolvedValue([
        { id: 'w1', name: 'Personal', type: 'personal', role: 'owner' },
        { id: 'w2', name: 'Studio Team', type: 'team', role: 'member' }
      ])

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toMatchObject({ ok: true, workspace: { id: 'w2', name: 'Studio Team' } })
      expect(mocks.switchWorkspace).not.toHaveBeenCalled()
    })

    it('holds the build while it takes the snapshot, and lets go after', async () => {
      let finishSnapshot: (filename: string) => void = () => {}
      mocks.saveSnapshot.mockReturnValue(
        new Promise<string>((resolve) => {
          finishSnapshot = resolve
        })
      )

      const preparing = handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      expect(mocks.operationAborts.has('local-1')).toBe(true)
      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(2), 'local-1')
      ).resolves.toEqual({ ok: false, message: 'chooser.busyActionGatedReason', reason: 'busy' })

      finishSnapshot('fresh.json')
      await expect(preparing).resolves.toMatchObject({ ok: true })
      expect(mocks.operationAborts.has('local-1')).toBe(false)
    })

    it('takes no snapshot when the ask comes from outside a panel', async () => {
      const stranger = { mainFrame: {} }

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(
          { sender: stranger, senderFrame: stranger.mainFrame },
          'local-1'
        )
      ).resolves.toEqual({ ok: false, message: 'Not allowed.', reason: 'not_allowed' })
      expect(mocks.saveSnapshot).not.toHaveBeenCalled()
    })

    it('takes no snapshot when signed out', async () => {
      mocks.status.mockReturnValue({ signedIn: false })

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toEqual({ ok: false, message: 'Not signed in.', reason: 'auth' })
      expect(mocks.saveSnapshot).not.toHaveBeenCalled()
    })

    it('takes no snapshot while another action holds the build', async () => {
      mocks.operationAborts.set('local-1', new AbortController())

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toEqual({ ok: false, message: 'chooser.busyActionGatedReason', reason: 'busy' })
      expect(mocks.saveSnapshot).not.toHaveBeenCalled()
    })

    it('gives a snapshot write refused under a folder named Build limit a permissions reason', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const message = "EACCES: permission denied, open '/Users/me/Build limit/s.json'"
      mocks.saveSnapshot.mockRejectedValue(Object.assign(new Error(message), { code: 'EACCES' }))

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toEqual({ ok: false, message, reason: 'permissions' })
    })

    it('says why when the snapshot fails', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      mocks.saveSnapshot.mockRejectedValue(new Error('Could not inspect the Python environment.'))

      await expect(
        handler('comfybuilder:prepareDeployHandoff')(panelEvent(), 'local-1')
      ).resolves.toEqual({
        ok: false,
        message: 'Could not inspect the Python environment.',
        reason: 'other'
      })
      expect(mocks.update).not.toHaveBeenCalled()
    })
  })

  describe('promotion that moves to another workspace', () => {
    const inW2 = {
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      workspaceId: 'w2',
      status: 'installed',
      installPath: '/installs/local-1'
    }

    function jwt(claims: Record<string, unknown>): string {
      const b64 = (value: unknown): string =>
        Buffer.from(JSON.stringify(value)).toString('base64url')
      return `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`
    }

    async function realViewGrants(active: () => string) {
      const { ViewWorkspaceGrants } =
        await vi.importActual<typeof ViewGrantsModule>('../viewWorkspaceGrants')
      const grants = new ViewWorkspaceGrants(
        {
          currentWorkspaceId: active,
          currentSubject: () => 'user-1',
          currentGrantFamily: () => null,
          currentAuthGeneration: () => 1,
          getGrantAccessToken: async () =>
            jwt({ sub: 'user-1', workspace_id: 'w1', scope: CLOUD_CONFIG.scope }),
          isWorkspaceMintAllowed: async () => true,
          endGrantFamily: () => {}
        },
        async (_grant, workspaceId) => ({
          kind: 'minted',
          token: jwt({ sub: 'user-1', workspace_id: workspaceId }),
          expiresAt: Date.now() + 900_000
        })
      )
      grants.allowDesktop(active())
      mocks.allowDesktopWorkspace.mockImplementation((workspaceId) =>
        grants.allowDesktop(workspaceId)
      )
      return grants
    }

    afterEach(() => {
      mocks.allowDesktopWorkspace.mockReset()
    })

    it('lets a view hold the workspace it moved to', async () => {
      let active = 'w1'
      const grants = await realViewGrants(() => active)
      const view = { id: 'view' } as unknown as WebContents
      mocks.get.mockResolvedValue(inW2)
      mocks.switchWorkspace.mockImplementation(async (workspaceId: string) => {
        active = workspaceId
        const status = { signedIn: true, workspaceId, workspaceType: 'team' }
        mocks.status.mockReturnValue(status)
        return { ...status, reached: true }
      })
      mocks.createBuildDraft.mockResolvedValue({
        buildId: 'build-2',
        workspaceId: 'w2',
        editUrl: '/profile/builds/new?workspace=w2&edit=build-2'
      })

      await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
        ok: true
      })

      await expect(grants.tokenFor(view, 'w2')).resolves.toBe(
        jwt({ sub: 'user-1', workspace_id: 'w2' })
      )
    })

    it('adds nothing to the allowlist when the switch stayed on the current workspace', async () => {
      mocks.get.mockResolvedValue(inW2)
      mocks.switchWorkspace.mockResolvedValue({
        signedIn: true,
        workspaceId: 'w1',
        workspaceSwitchFailure: 'unavailable'
      })

      await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
        ok: false,
        message: 'Could not activate the instance workspace.',
        reason: 'workspace'
      })

      expect(mocks.allowDesktopWorkspace).not.toHaveBeenCalledWith('w2')
    })
  })

  describe('promotion and a change of account', () => {
    const jwt = (claims: Record<string, unknown>): string => {
      const b64 = (value: unknown): string =>
        Buffer.from(JSON.stringify(value)).toString('base64url')
      return `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`
    }
    const inB = {
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      workspaceId: 'B',
      status: 'installed',
      installPath: '/installs/local-1'
    }
    const auth = { active: 'A' as string | null, subject: 'user-1' as string | null, generation: 1 }

    function statusNow(): Record<string, unknown> {
      return auth.subject
        ? { signedIn: true, workspaceId: auth.active, workspaceType: 'team' }
        : { signedIn: false }
    }

    async function realViewGrants() {
      const { ViewWorkspaceGrants } =
        await vi.importActual<typeof ViewGrantsModule>('../viewWorkspaceGrants')
      const grants = new ViewWorkspaceGrants(
        {
          currentWorkspaceId: () => auth.active,
          currentSubject: () => auth.subject,
          currentGrantFamily: () => null,
          currentAuthGeneration: () => auth.generation,
          getGrantAccessToken: async () =>
            auth.subject
              ? jwt({ sub: auth.subject, workspace_id: 'home', scope: CLOUD_CONFIG.scope })
              : null,
          isWorkspaceMintAllowed: async () => true,
          endGrantFamily: () => {}
        },
        async (_grant, workspaceId) => ({
          kind: 'minted',
          token: jwt({ sub: auth.subject, workspace_id: workspaceId }),
          expiresAt: Date.now() + 900_000
        })
      )
      grants.allowDesktop('A')
      mocks.endViewGrants.mockImplementation(() => grants.endAll())
      mocks.allowDesktopWorkspace.mockImplementation((workspaceId) =>
        grants.allowDesktop(workspaceId)
      )
      return grants
    }

    beforeEach(() => {
      auth.active = 'A'
      auth.subject = 'user-1'
      auth.generation = 1
      mocks.get.mockResolvedValue(inB)
      mocks.status.mockImplementation(statusNow)
      mocks.currentAuthGeneration.mockImplementation(() => auth.generation)
      mocks.currentSubject.mockImplementation(() => auth.subject)
      mocks.logout.mockImplementation(() => {
        auth.generation += 1
        auth.subject = null
        auth.active = null
      })
      mocks.login.mockImplementation(async () => {
        auth.generation += 1
        auth.subject = 'user-2'
        auth.active = 'C'
        return statusNow()
      })
    })

    afterEach(() => {
      mocks.endViewGrants.mockReset()
      mocks.allowDesktopWorkspace.mockReset()
      mocks.currentAuthGeneration.mockReset().mockReturnValue(1)
      mocks.currentSubject.mockReset().mockReturnValue('user-1')
      mocks.status.mockReset()
      mocks.logout.mockReset()
      mocks.login.mockReset()
      mocks.switchWorkspace.mockReset()
    })

    function pendingFirstSwitch(): (status: Record<string, unknown>) => void {
      let finish: (status: Record<string, unknown>) => void = () => {}
      mocks.switchWorkspace.mockImplementationOnce(() => {
        auth.generation += 1
        return new Promise((resolve) => {
          finish = resolve
        })
      })
      return (status) => finish(status)
    }

    function viewSwitchSucceeds(): void {
      mocks.switchWorkspace.mockImplementationOnce(async (workspaceId: string) => {
        auth.generation += 1
        auth.active = workspaceId
        return statusNow()
      })
    }

    it('a superseded switch completes nothing: no permission, no snapshot, no draft for the new account', async () => {
      const grants = await realViewGrants()
      const viewV = { id: 'view-v' } as unknown as WebContents
      const otherView = { id: 'other-view' } as unknown as WebContents
      const finishMint = pendingFirstSwitch()

      const promotion = handler('comfybuilder:promoteLocalInstance')({}, 'local-1')
      await vi.waitFor(() => expect(mocks.switchWorkspace).toHaveBeenCalledOnce())

      await signOutOfCloud(undefined)
      await signInToCloud()
      grants.allowView(viewV, 'B')
      viewSwitchSucceeds()
      await switchCloudWorkspace('B')
      finishMint(statusNow())

      await expect(promotion).resolves.toEqual({
        ok: false,
        message: 'Could not activate the instance workspace.',
        reason: 'workspace'
      })
      await expect(grants.tokenFor(otherView, 'B')).resolves.toBeNull()
      await expect(grants.tokenFor(viewV, 'B')).resolves.toBe(
        jwt({ sub: 'user-2', workspace_id: 'B' })
      )
      expect(mocks.saveSnapshot).not.toHaveBeenCalled()
      expect(mocks.createBuildDraft).not.toHaveBeenCalled()
      expect(mocks.openExternal).not.toHaveBeenCalled()
    })

    it('does not start a switch for the old account after signing out while resolving the workspace', async () => {
      mocks.get.mockResolvedValue({ ...inB, workspaceId: undefined })
      mocks.listWorkspaces.mockImplementation(async () => {
        mocks.logout()
        auth.subject = 'user-2'
        auth.active = 'C'
        return [{ id: 'personal-1', name: 'Personal', type: 'personal', role: 'owner' }]
      })

      await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
        ok: false,
        message: 'Could not activate the instance workspace.',
        reason: 'workspace'
      })

      expect(mocks.switchWorkspace).not.toHaveBeenCalled()
    })

    it.each<[string, 'saveSnapshot' | 'createBuildDraft']>([
      ['capturing the snapshot', 'saveSnapshot'],
      ['creating the draft', 'createBuildDraft']
    ])(
      'does not act for the old account when another signs in to the same workspace while %s',
      async (_step, step) => {
        auth.active = 'B'
        mocks[step].mockImplementationOnce(async () => {
          auth.subject = 'user-2'
          auth.generation += 2
          return step === 'saveSnapshot'
            ? 'fresh.json'
            : {
                buildId: 'build-2',
                workspaceId: 'B',
                editUrl: '/profile/builds/new?workspace=B&edit=build-2'
              }
        })

        await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
          ok: false,
          message: 'The active workspace changed. Try again.',
          reason: 'workspace'
        })

        expect(mocks.openExternal).not.toHaveBeenCalled()
        if (step === 'saveSnapshot') expect(mocks.createBuildDraft).not.toHaveBeenCalled()
      }
    )

    it('a joined switch to the same workspace still completes the promotion', async () => {
      await realViewGrants()
      mocks.switchWorkspace.mockImplementationOnce(async (workspaceId: string) => {
        auth.active = workspaceId
        return { ...statusNow(), reached: true }
      })
      mocks.createBuildDraft.mockResolvedValue({
        buildId: 'build-2',
        workspaceId: 'B',
        editUrl: '/profile/builds/new?workspace=B&edit=build-2'
      })

      await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
        ok: true
      })
    })
  })

  it('T-V27: an old switch finishing after another account took over changes no view permission', async () => {
    const jwt = (claims: Record<string, unknown>): string => {
      const b64 = (value: unknown): string =>
        Buffer.from(JSON.stringify(value)).toString('base64url')
      return `${b64({ alg: 'ES256' })}.${b64(claims)}.sig`
    }
    let active = 'w1'
    let subject = 'user-1'
    let generation = 1
    const { ViewWorkspaceGrants } =
      await vi.importActual<typeof ViewGrantsModule>('../viewWorkspaceGrants')
    const grants = new ViewWorkspaceGrants(
      {
        currentWorkspaceId: () => active,
        currentSubject: () => subject,
        currentGrantFamily: () => null,
        currentAuthGeneration: () => generation,
        getGrantAccessToken: async () =>
          jwt({ sub: subject, workspace_id: 'home', scope: CLOUD_CONFIG.scope }),
        isWorkspaceMintAllowed: async () => true,
        endGrantFamily: () => {}
      },
      async (_grant, workspaceId) => ({
        kind: 'minted',
        token: jwt({ sub: subject, workspace_id: workspaceId }),
        expiresAt: Date.now() + 900_000
      })
    )
    grants.allowDesktop('w1')
    mocks.endViewGrants.mockImplementation(() => grants.endAll())
    mocks.allowDesktopWorkspace.mockImplementation((workspaceId) =>
      grants.allowDesktop(workspaceId)
    )
    mocks.currentAuthGeneration.mockImplementation(() => generation)
    mocks.currentSubject.mockImplementation(() => subject)
    const viewV = { id: 'view-v' } as unknown as WebContents
    const otherView = { id: 'other-view' } as unknown as WebContents
    let finishOldSwitch: (status: Record<string, unknown>) => void = () => {}
    mocks.switchWorkspace.mockImplementationOnce(() => {
      generation += 1
      return new Promise((resolve) => {
        finishOldSwitch = resolve
      })
    })

    const oldSwitch = switchCloudWorkspace('w2')

    mocks.login.mockImplementationOnce(async () => {
      generation += 1
      subject = 'user-2'
      active = 'u2-home'
      return { signedIn: true, workspaceId: 'u2-home' }
    })
    await signInToCloud()

    grants.allowView(viewV, 'X')
    mocks.switchWorkspace.mockImplementationOnce(async () => {
      generation += 1
      active = 'X'
      return { signedIn: true, workspaceId: 'X' }
    })
    await switchCloudWorkspace('X')

    finishOldSwitch({ signedIn: true, workspaceId: 'X' })
    await oldSwitch

    await expect(grants.tokenFor(otherView, 'X')).resolves.toBeNull()
    await expect(grants.tokenFor(viewV, 'X')).resolves.toBe(
      jwt({ sub: 'user-2', workspace_id: 'X' })
    )
    mocks.endViewGrants.mockReset()
    mocks.allowDesktopWorkspace.mockReset()
    mocks.currentAuthGeneration.mockReset().mockReturnValue(1)
    mocks.currentSubject.mockReset().mockReturnValue('user-1')
  })

  it('keeps a switch failure on the reply and off the broadcast', async () => {
    const win = { webContents: { isDestroyed: () => false, send: vi.fn() } }
    mocks.getAllWindows.mockReturnValue([win])
    const status = { signedIn: true, workspaceId: 'w1', workspaceType: 'team' }
    mocks.switchWorkspace.mockResolvedValue({ ...status, workspaceSwitchFailure: 'unavailable' })

    await expect(handler('comfybuilder:switchWorkspace')({}, 'w2')).resolves.toEqual({
      ...status,
      workspaceSwitchFailure: 'unavailable'
    })

    expect(win.webContents.send).toHaveBeenCalledExactlyOnceWith('comfybuilder:authChanged', status)
  })

  it.for([
    ['signed out', { signedIn: false }],
    ['still on another workspace', { signedIn: true, workspaceId: 'w1', workspaceType: 'team' }],
    ['unreached on a session that names the target', { signedIn: true, workspaceId: 'w2' }]
  ] as const)(
    'a dashboard switch that ends %s lets no view hold the target',
    async ([, status]) => {
      mocks.switchWorkspace.mockResolvedValue({ ...status, reached: false })

      await handler('comfybuilder:switchWorkspace')({}, 'w2')

      expect(mocks.allowDesktopWorkspace).not.toHaveBeenCalled()
    }
  )

  it('captures fresh state, creates a draft, and opens the validated Platform URL', async () => {
    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({ ok: true })
    expect(mocks.saveSnapshot).toHaveBeenCalledExactlyOnceWith(
      '/installs/local-1',
      expect.objectContaining({ id: 'local-1', sourceId: 'standalone' }),
      'manual'
    )
    expect(mocks.loadSnapshot).toHaveBeenCalledWith('/installs/local-1', 'fresh.json')
    expect(mocks.update).toHaveBeenCalledExactlyOnceWith('local-1', {
      lastSnapshot: 'fresh.json',
      snapshotCount: 3
    })
    expect(mocks.listInstallModels).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: 'local-1', installPath: '/installs/local-1' }),
      ['/shared/models'],
      expect.any(Function)
    )
    expect(mocks.buildUploadEnvelope).toHaveBeenCalledWith(
      'Local One',
      [
        {
          filename: 'fresh.json',
          snapshot: SNAPSHOT
        }
      ],
      {
        models: [{ folder: 'loras', name: 'sdxl/detail.safetensors', size: 1024 }],
        truncated: false
      }
    )
    expect(mocks.createBuildDraft).toHaveBeenCalledExactlyOnceWith({
      type: 'comfyui-desktop-2-snapshot'
    })
    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://platform.comfy.org/profile/builds/build-1/draft?workspace=w1&utm_source=comfy_desktop&utm_medium=product&utm_campaign=promote_to_workspace'
    )
  })

  it('reports the draft it made by the build id Platform reports, with counts and no names', async () => {
    await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(mocks.emitTelemetry).toHaveBeenCalledExactlyOnceWith(
      'comfy.platform.deploy_to_cloud.draft_created',
      {
        distribution_id: 'build-1',
        custom_node_count: 2,
        model_count: 1,
        models_truncated: false
      }
    )
  })

  it('still opens the draft when the snapshot lists no custom nodes', async () => {
    mocks.loadSnapshot.mockResolvedValue({ version: 2, createdAt: '2026-08-21T00:00:00.000Z' })

    await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
      ok: true
    })

    expect(mocks.emitTelemetry).toHaveBeenCalledWith(
      'comfy.platform.deploy_to_cloud.draft_created',
      expect.objectContaining({ custom_node_count: 0 })
    )
    expect(mocks.openExternal).toHaveBeenCalledOnce()
  })

  it('still opens the draft when the snapshot file holds no object', async () => {
    mocks.loadSnapshot.mockResolvedValue(null)

    await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
      ok: true
    })
    expect(mocks.openExternal).toHaveBeenCalledOnce()
  })

  it('reports no draft when the workspace changed while the builder made it', async () => {
    mocks.createBuildDraft.mockImplementation(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w9', workspaceType: 'team' })
      return { buildId: 'build-1', workspaceId: 'w1', editUrl: '' }
    })

    await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(mocks.emitTelemetry).not.toHaveBeenCalledWith(
      'comfy.platform.deploy_to_cloud.draft_created',
      expect.anything()
    )
  })

  it('reports no draft when the builder refuses one', async () => {
    mocks.createBuildDraft.mockRejectedValueOnce(new Error('Builder unavailable'))

    await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(mocks.emitTelemetry).not.toHaveBeenCalledWith(
      'comfy.platform.deploy_to_cloud.draft_created',
      expect.anything()
    )
  })

  it('lists models from the shared folders the user chose', async () => {
    mocks.settingsGet.mockImplementation((key: string) =>
      key === 'modelsDirs' ? ['/mnt/library/models'] : undefined
    )

    await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(mocks.listInstallModels).toHaveBeenCalledWith(
      expect.anything(),
      ['/mnt/library/models'],
      expect.any(Function)
    )
  })

  it('does not capture a build while another task is changing it', async () => {
    mocks.operationAborts.set('local-1', new AbortController())

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({ ok: false, message: 'chooser.busyActionGatedReason', reason: 'busy' })
    expect(mocks.saveSnapshot).not.toHaveBeenCalled()
  })

  it('holds the build so no task can change it while the promotion captures it', async () => {
    let finishCapture!: (filename: string) => void
    mocks.saveSnapshot.mockReturnValue(
      new Promise<string>((resolve) => {
        finishCapture = resolve
      })
    )

    const promotion = handler('comfybuilder:promoteLocalInstance')({}, 'local-1')
    await vi.waitFor(() => expect(mocks.saveSnapshot).toHaveBeenCalledOnce())

    expect(mocks.operationAborts.has('local-1'), 'the build is held during the capture').toBe(true)
    finishCapture('snapshot-1.json')
    await promotion
    expect(mocks.operationAborts.has('local-1'), 'the build is released afterwards').toBe(false)
  })

  it('does not start two promotions for the same instance', async () => {
    let finishCapture!: (filename: string) => void
    mocks.saveSnapshot.mockReturnValue(
      new Promise<string>((resolve) => {
        finishCapture = resolve
      })
    )

    const first = handler('comfybuilder:promoteLocalInstance')({}, 'local-1') as Promise<unknown>
    await vi.waitFor(() => expect(mocks.saveSnapshot).toHaveBeenCalledOnce())
    const second = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(second).toEqual({
      ok: false,
      message: 'Promotion is already in progress.',
      reason: 'busy'
    })
    finishCapture('fresh.json')
    await expect(first).resolves.toEqual({ ok: true })
    expect(mocks.createBuildDraft).toHaveBeenCalledOnce()
  })

  it.each([
    ['signed out', { signedIn: false }, 'Not signed in.', 'auth'],
    ['missing an active workspace', { signedIn: true }, 'No active workspace.', 'workspace']
  ])('refuses promotion when %s', async (_label, status, message, reason) => {
    mocks.status.mockReturnValue(status)
    if (status.signedIn && !('workspaceId' in status)) mocks.listWorkspaces.mockResolvedValue([])

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({ ok: false, message, reason })
    expect(mocks.saveSnapshot).not.toHaveBeenCalled()
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
  })

  it.each([
    ['a cloud install', { sourceId: 'cloud' }],
    ['an incomplete install', { status: 'installing' }]
  ])('refuses to promote %s', async (_label, overrides) => {
    mocks.get.mockResolvedValue({
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      status: 'installed',
      installPath: '/installs/local-1',
      ...overrides
    })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'This instance cannot be promoted to a workspace.',
      reason: 'not_promotable'
    })
    expect(mocks.saveSnapshot).not.toHaveBeenCalled()
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
  })

  it('creates a Build in the workspace that owns the instance', async () => {
    const inst = {
      id: 'local-1',
      name: 'Workspace Instance',
      sourceId: 'comfybuilder',
      workspaceId: 'w2',
      status: 'installed',
      installPath: '/installs/local-1'
    }
    mocks.get.mockResolvedValue(inst)
    mocks.switchWorkspace.mockImplementationOnce(async () => {
      const status = { signedIn: true, workspaceId: 'w2', workspaceType: 'team' }
      mocks.status.mockReturnValue(status)
      return { ...status, reached: true }
    })
    mocks.createBuildDraft.mockResolvedValue({
      buildId: 'build-2',
      workspaceId: 'w2',
      editUrl: '/profile/builds/new?workspace=w2&edit=build-2'
    })

    await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
      ok: true
    })

    expect(mocks.switchWorkspace).toHaveBeenCalledExactlyOnceWith('w2', 'chosen')
    expect(mocks.allowDesktopWorkspace).toHaveBeenCalledExactlyOnceWith('w2')
    expect(mocks.createBuildDraft).toHaveBeenCalledOnce()
    expect(mocks.openExternal).toHaveBeenCalledExactlyOnceWith(
      'https://platform.comfy.org/profile/builds/build-2/draft?workspace=w2&utm_source=comfy_desktop&utm_medium=product&utm_campaign=promote_to_workspace'
    )
  })

  it('does not let views hold a workspace the promotion failed to activate', async () => {
    mocks.get.mockResolvedValue({
      id: 'local-1',
      name: 'Workspace Instance',
      sourceId: 'comfybuilder',
      workspaceId: 'w2',
      status: 'installed',
      installPath: '/installs/local-1'
    })
    mocks.switchWorkspace.mockResolvedValueOnce({
      signedIn: true,
      workspaceId: 'w1',
      workspaceType: 'team',
      reached: false
    })

    await expect(handler('comfybuilder:promoteLocalInstance')({}, 'local-1')).resolves.toEqual({
      ok: false,
      message: 'Could not activate the instance workspace.',
      reason: 'workspace'
    })
    expect(mocks.allowDesktopWorkspace).not.toHaveBeenCalled()
  })

  it('does not upload if the active workspace changes during capture', async () => {
    const inst = {
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      status: 'installed',
      installPath: '/installs/local-1'
    }
    mocks.get.mockResolvedValueOnce(inst).mockImplementationOnce(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2', workspaceType: 'team' })
      return inst
    })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'The active workspace changed. Try again.',
      reason: 'workspace'
    })
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('does not upload if the active workspace changes while the models are listed', async () => {
    mocks.listInstallModels.mockImplementationOnce(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2', workspaceType: 'team' })
      return { models: [], truncated: false }
    })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'The active workspace changed. Try again.',
      reason: 'workspace'
    })
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
  })

  it('does not upload if the instance gains workspace ownership during capture', async () => {
    const inst = {
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      status: 'installed',
      installPath: '/installs/local-1'
    }
    mocks.get.mockResolvedValueOnce(inst).mockResolvedValueOnce({ ...inst, workspaceId: 'w1' })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'The instance changed. Try again.',
      reason: 'instance_changed'
    })
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('does not open the draft if the active workspace changes during upload', async () => {
    mocks.createBuildDraft.mockImplementationOnce(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2', workspaceType: 'team' })
      return {
        buildId: 'build-1',
        workspaceId: 'w1',
        editUrl: 'https://platform.comfy.org/profile/builds/new?workspace=w1&edit=build-1'
      }
    })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'The active workspace changed. Try again.',
      reason: 'workspace'
    })
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('does not open the draft if the instance gains workspace ownership during upload', async () => {
    const inst = {
      id: 'local-1',
      name: 'Local One',
      sourceId: 'standalone',
      status: 'installed',
      installPath: '/installs/local-1'
    }
    mocks.get
      .mockResolvedValueOnce(inst)
      .mockResolvedValueOnce(inst)
      .mockResolvedValueOnce({ ...inst, workspaceId: 'w1' })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'The instance changed. Try again.',
      reason: 'instance_changed'
    })
    expect(mocks.openExternal).not.toHaveBeenCalled()
  })

  it('refuses to open a draft created for another workspace', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.createBuildDraft.mockResolvedValue({
      buildId: 'build-1',
      workspaceId: 'w2',
      editUrl: 'https://platform.comfy.org/profile/builds/new?workspace=w2&edit=build-1'
    })

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'Comfy Developer Platform created the draft in a different workspace.',
      reason: 'workspace'
    })
    expect(mocks.openExternal).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it.each([
    [
      'a snapshot write refused under a folder named Build limit',
      'saveSnapshot',
      Object.assign(
        new Error("EACCES: permission denied, open '/Users/me/Build limit/.launcher/s.json'"),
        { code: 'EACCES' }
      ),
      'permissions'
    ],
    [
      'a full disk under a folder named Build limit',
      'saveSnapshot',
      Object.assign(new Error("ENOSPC: no space left, write '/Users/me/Build limit/s.json'"), {
        code: 'ENOSPC'
      }),
      'disk'
    ],
    [
      'a missing file under a folder named workspace',
      'saveSnapshot',
      Object.assign(new Error("ENOENT: no such file, open '/Users/me/workspace/s.json'"), {
        code: 'ENOENT'
      }),
      'path'
    ],
    [
      "Builder's build limit refusal",
      'createBuildDraft',
      Object.assign(new Error('/v1/builds/from-snapshot failed: HTTP 409'), {
        name: 'ComfyBuilderApiError',
        kind: 'server',
        code: 'BUILD_LIMIT'
      }),
      'build_limit'
    ]
  ] as const)('gives %s the reason %s', async (_case, step, err, reason) => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks[step].mockRejectedValueOnce(err)

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({ ok: false, message: err.message, reason })
  })

  it('returns a capture error without assigning workspace ownership', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    mocks.saveSnapshot.mockRejectedValue(new Error('Could not inspect the Python environment.'))

    const result = await handler('comfybuilder:promoteLocalInstance')({}, 'local-1')

    expect(result).toEqual({
      ok: false,
      message: 'Could not inspect the Python environment.',
      reason: 'other'
    })
    expect(mocks.update).not.toHaveBeenCalled()
    expect(mocks.createBuildDraft).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('installBuild creates an installing record carrying the resolved artifact', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveHostArtifact.mockResolvedValue({
      version: 7,
      artifact: {
        id: 'art-9',
        os: 'linux',
        gpu: 'nvidia',
        accelVariant: 'cu128',
        status: 'ready',
        archiveSha256: 'deadbeef'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.add.mockResolvedValue({ id: 'inst-1', name: 'Image Baseline' })

    const result = await handler('comfybuilder:installBuild')(
      {},
      {
        buildId: 'd1',
        name: 'Custom Image',
        installRoot: '/custom-root'
      }
    )
    expect(result).toEqual({ ok: true, entry: { id: 'inst-1', name: 'Image Baseline' } })
    expect(mocks.uniqueName).toHaveBeenCalledWith('Custom Image')
    expect(mocks.allocateUniqueDir).toHaveBeenCalledWith('/custom-root', 'Custom Image')
    expect(mocks.add).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Custom Image',
        installPath: '/custom-root/Custom Image',
        sourceId: 'comfybuilder',
        workspaceId: 'w1',
        distributionId: 'd1',
        distributionName: 'Image Baseline',
        version: '7',
        artifactId: 'art-9',
        artifactSha256: 'deadbeef',
        useSharedModels: false,
        status: 'installing'
      })
    )
  })

  it('installBuild revalidates and persists an explicitly selected release target', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveSelectedHostArtifact.mockResolvedValue({
      version: 7,
      artifact: {
        id: 'art-cpu',
        os: 'linux',
        gpu: 'cpu',
        accelVariant: 'cpu',
        status: 'ready',
        archiveSha256: 'deadbeef'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.add.mockResolvedValue({ id: 'inst-1', name: 'Image Baseline' })

    const result = await handler('comfybuilder:installBuild')(
      {},
      { buildId: 'd1', releaseVersion: 7, artifactId: 'art-cpu' }
    )

    expect(result).toMatchObject({ ok: true })
    expect(mocks.resolveSelectedHostArtifact).toHaveBeenCalledWith(
      expect.anything(),
      { os: 'linux', gpu: 'nvidia' },
      'd1',
      7,
      'art-cpu'
    )
    expect(mocks.resolveHostArtifact).not.toHaveBeenCalled()
    expect(mocks.add).toHaveBeenCalledWith(
      expect.objectContaining({
        version: '7',
        artifactId: 'art-cpu',
        artifactGpu: 'cpu',
        artifactAccelVariant: 'cpu'
      })
    )
  })

  it.each([
    [{ buildId: 'd1', artifactId: 'art-cpu' }],
    [{ buildId: 'd1', releaseVersion: 7 }],
    [{ buildId: 'd1', artifactId: '', releaseVersion: 7 }],
    [{ buildId: 'd1', artifactId: 'art-cpu', releaseVersion: 0 }]
  ])('installBuild rejects an invalid release target request', async (request) => {
    mocks.isSignedIn.mockReturnValue(true)

    const result = await handler('comfybuilder:installBuild')({}, request)

    expect(result).toEqual({ ok: false, message: 'Invalid Build release selection.' })
    expect(mocks.listBuilds).not.toHaveBeenCalled()
    expect(mocks.resolveSelectedHostArtifact).not.toHaveBeenCalled()
  })

  it('installBuild rejects a selected target that no longer belongs to the release', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.resolveSelectedHostArtifact.mockResolvedValue(null)

    const result = await handler('comfybuilder:installBuild')(
      {},
      { buildId: 'd1', releaseVersion: 7, artifactId: 'forged' }
    )

    expect(result).toEqual({ ok: false, message: 'No installable build for this machine.' })
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('installBuild marks a bad install location so the alert can offer Change location', async () => {
    mocks.isSignedIn.mockReturnValue(true)

    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1', installRoot: 7 })

    expect(result).toEqual({ ok: false, message: 'Invalid install location.', reason: 'location' })
    expect(mocks.listBuilds).not.toHaveBeenCalled()
  })

  it('installBuild rejects the legacy string request shape', async () => {
    mocks.isSignedIn.mockReturnValue(true)

    const result = await handler('comfybuilder:installBuild')({}, 'd1')

    expect(result).toEqual({ ok: false, message: 'Invalid build install request.' })
    expect(mocks.listBuilds).not.toHaveBeenCalled()
  })

  it('installBuild requires the Build to belong to the active workspace catalog', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.listBuilds.mockResolvedValue([{ id: 'other', name: 'Other Build' }])

    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })

    expect(result).toEqual({ ok: false, message: 'Build not found in the active workspace.' })
    expect(mocks.resolveHostArtifact).not.toHaveBeenCalled()
  })

  it('does not persist ownership if the active workspace changes during resolution', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveHostArtifact.mockResolvedValue({
      version: 7,
      artifact: {
        id: 'art-9',
        os: 'linux',
        gpu: 'nvidia',
        accelVariant: 'cu128',
        status: 'ready',
        archiveSha256: 'deadbeef'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.findDuplicatePath.mockImplementationOnce(async () => {
      mocks.status.mockReturnValue({ signedIn: true, workspaceId: 'w2', workspaceType: 'team' })
      return null
    })

    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })

    expect(result).toEqual({ ok: false, message: 'The active workspace changed. Try again.' })
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('installBuild marks a folder another build already uses as a location problem', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveHostArtifact.mockResolvedValue({
      version: 7,
      artifact: {
        id: 'art-9',
        os: 'linux',
        gpu: 'nvidia',
        accelVariant: 'cu128',
        status: 'ready',
        archiveSha256: 'deadbeef'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.findDuplicatePath.mockResolvedValueOnce({ name: 'Studio' } as never)

    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })

    expect(result).toEqual({
      ok: false,
      message: 'That directory is already used by "Studio".',
      reason: 'location'
    })
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('installBuild refuses an artifact with no integrity value', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveHostArtifact.mockResolvedValue({
      version: 1,
      artifact: {
        id: 'art-nohash',
        os: 'linux',
        gpu: 'nvidia',
        accelVariant: 'cu128',
        status: 'ready'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })
    expect(result).toEqual({ ok: false, message: 'This build has no SHA-256 integrity value.' })
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('installBuild refuses when no host artifact resolves', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.resolveHostArtifact.mockResolvedValue(null)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })
    expect(result).toMatchObject({ ok: false })
    expect(mocks.add).not.toHaveBeenCalled()
  })

  it('installBuild allows another instance of an already-installed Build release', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.list.mockResolvedValue([
      {
        id: 'i1',
        sourceId: 'comfybuilder',
        workspaceId: 'w1',
        distributionId: 'd1',
        name: 'Image Baseline',
        version: '7',
        artifactId: 'art-cpu',
        status: 'installed'
      }
    ])
    mocks.resolveSelectedHostArtifact.mockResolvedValue({
      version: 7,
      artifact: {
        id: 'art-cpu',
        os: 'linux',
        gpu: 'cpu',
        accelVariant: 'cpu',
        status: 'ready',
        archiveSha256: 'deadbeef'
      }
    })
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    mocks.uniqueName.mockResolvedValueOnce('Image Baseline (1)')
    mocks.add.mockResolvedValue({ id: 'inst-2', name: 'Image Baseline (1)' })

    const result = await handler('comfybuilder:installBuild')(
      {},
      { buildId: 'd1', releaseVersion: 7, artifactId: 'art-cpu' }
    )

    expect(result).toEqual({ ok: true, entry: { id: 'inst-2', name: 'Image Baseline (1)' } })
    expect(mocks.add).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'Image Baseline (1)',
        distributionId: 'd1',
        version: '7',
        artifactId: 'art-cpu'
      })
    )
  })

  it('installBuild proceeds when the only prior record for the build failed', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.list.mockResolvedValue([
      {
        id: 'i1',
        sourceId: 'comfybuilder',
        workspaceId: 'w1',
        distributionId: 'd1',
        name: 'Broken',
        status: 'failed'
      }
    ])
    mocks.resolveHostArtifact.mockResolvedValue(null)
    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })
    expect(mocks.resolveHostArtifact).toHaveBeenCalled()
    expect(result).toMatchObject({ ok: false, message: 'No installable build for this machine.' })
  })

  it('installBuild refuses when signed out', async () => {
    mocks.isSignedIn.mockReturnValue(false)
    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })
    expect(result).toMatchObject({ ok: false })
    expect(mocks.resolveHostArtifact).not.toHaveBeenCalled()
  })

  it('installBuild refuses when the session has no active workspace', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.status.mockReturnValue({ signedIn: true })

    const result = await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })

    expect(result).toEqual({ ok: false, message: 'No active workspace.' })
    expect(mocks.resolveHostArtifact).not.toHaveBeenCalled()
  })

  it('does not let another workspace record block the active workspace install', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.list.mockResolvedValue([
      {
        id: 'i1',
        sourceId: 'comfybuilder',
        workspaceId: 'w2',
        distributionId: 'd1',
        name: 'Other Workspace',
        status: 'installed'
      }
    ])
    mocks.resolveHostArtifact.mockResolvedValue(null)

    mocks.listBuilds.mockResolvedValue([{ id: 'd1', name: 'Image Baseline' }])
    await handler('comfybuilder:installBuild')({}, { buildId: 'd1' })

    expect(mocks.resolveHostArtifact).toHaveBeenCalled()
  })

  it('listBuilds passes the installed-version map built from comfybuilder installs', async () => {
    mocks.isSignedIn.mockReturnValue(true)
    mocks.list.mockResolvedValue([
      { id: 'i1', sourceId: 'comfybuilder', workspaceId: 'w1', distributionId: 'd1', version: '3' },
      {
        id: 'failed',
        sourceId: 'comfybuilder',
        workspaceId: 'w1',
        distributionId: 'd1',
        version: '8',
        status: 'failed'
      },
      { id: 'i2', sourceId: 'comfybuilder', workspaceId: 'w2', distributionId: 'd2', version: '9' },
      { id: 'i3', sourceId: 'standalone', distributionId: 'ignored', version: '9' }
    ])
    mocks.resolveBuildRows.mockResolvedValue([])
    await handler('comfybuilder:listBuilds')({})
    const installed = mocks.resolveBuildRows.mock.calls[0]![3] as Map<string, number>
    expect(installed.get('d1')).toBe(3)
    expect(installed.has('d2')).toBe(false)
    expect(installed.has('ignored')).toBe(false)
    expect(mocks.resolveBuildRows.mock.calls[0]![4]).toBe(3)
  })
})
