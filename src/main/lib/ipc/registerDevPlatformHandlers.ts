import { EVENTS } from '@comfyorg/desktop-host-contract/src/shared/telemetryEvents'
import path from 'node:path'
import { BrowserWindow, ipcMain } from 'electron'

import {
  forgetHeldSignInNotForDesktopUser,
  reconcileCloudViewSession
} from '../../auth/cloudViewSession'
import { forgetHeldWebSessionsNotForDesktopUser } from '../../cloud/deploymentSignIn'
import { comfyWindows, isPanelSender } from '../../host/registry'
import type { ComfyWindowEntry } from '../../host/registry'
import { broadcastEmbeddedSessionChanged } from '../embeddedSession'
import { cloudAuthEvents } from '../cloudAuthEvents'
import { creditBalanceAuthChanged } from './registerCreditBalanceHandlers'
import { getViewWorkspaceGrants } from '../viewWorkspaceGrants'
import { isAgentApp, openAgentApp, openExternalUrl } from '../openExternal'
import { openSystemModalAsync } from '../../popups/systemModal'
import { normalizeSha256 } from '../../comfybuilder/integrity'
import { PLATFORM_SETTINGS_PATHS, PLATFORM_WEB_BASE_URL } from '../../devplatform/config'
import type { PlatformSettingsPage } from '../../devplatform/config'
import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import * as mainTelemetry from '../telemetry'
import { deployFailureReasonOf } from '@comfyorg/desktop-host-contract/src/shared/deployFailureReason'
import {
  getBuilderClient,
  getCloudSession,
  setUnauthorizedHandler
} from '../../devplatform/session'
import {
  resolveBuildRows,
  resolveHost,
  resolveHostArtifact,
  resolveSelectedHostArtifact
} from '../../devplatform/builds'
import type { BuildRow } from '../../devplatform/builds'
import { clearVersionCache, getVersionCacheGeneration } from '../../devplatform/versionCache'
import type {
  AuthStatus,
  Workspace,
  WorkspaceSwitchIntent,
  WorkspaceSwitchOutcome,
  WorkspaceSwitchStatus
} from '../../cloud'
import {
  installations,
  defaultInstallDir,
  sourceMap,
  saveSnapshot,
  snapshotsDir,
  loadSnapshot,
  getSnapshotCount,
  buildUploadEnvelope,
  _broadcastToRenderer,
  _operationAborts,
  i18n
} from './shared'
import { allocateInstallIdentity } from './installIdentity'
import * as settings from '../../settings'
import { registerLocalSharing } from './registerLocalSharing'
import { inspectShare } from '../../devplatform/buildContents'
import { listInstallModels } from '../installModelList'
import { COMFYBUILDER_INSTALL_DEFAULTS } from '../../sources/comfybuilder/constants'
import type { InstallationRecord } from '../../installations'
import type {
  DeployHandoffResult,
  InstallBuildRequest,
  InstallBuildResult,
  PromoteLocalInstanceResult
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import {
  isPersonalWorkspace,
  PERSONAL_WORKSPACE_ID,
  workspaceContextId
} from '@comfyorg/desktop-host-contract/src/shared/workspaces'

export const DEVPLATFORM_CHANNELS = {
  signIn: 'comfybuilder:signIn',
  signOut: 'comfybuilder:signOut',
  getAuthStatus: 'comfybuilder:getAuthStatus',
  authChanged: 'comfybuilder:authChanged',
  listWorkspaces: 'comfybuilder:listWorkspaces',
  switchWorkspace: 'comfybuilder:switchWorkspace',
  listBuilds: 'comfybuilder:listBuilds',
  openBuildsPage: 'comfybuilder:openBuildsPage',
  openSettingsPage: 'comfybuilder:openSettingsPage',
  installBuild: 'comfybuilder:installBuild',
  promoteLocalInstance: 'comfybuilder:promoteLocalInstance',
  openAgentApp: 'comfybuilder:openAgentApp',
  getBuildContents: 'comfybuilder:getBuildContents',
  prepareDeployHandoff: 'comfybuilder:prepareDeployHandoff'
} as const

const SIGNED_OUT: AuthStatus = { signedIn: false }

const SETTINGS_PAGE_CAMPAIGNS: Partial<Record<PlatformSettingsPage, string>> = {
  console: 'sidebar_comfy_console',
  apiKeys: 'sidebar_api_keys'
}

function settingsPageCampaign(page: PlatformSettingsPage): string {
  return SETTINGS_PAGE_CAMPAIGNS[page] ?? 'sidebar_workspace_settings'
}

const COMFYBUILDER_SOURCE_ID = 'comfybuilder'
const COMFYBUILDER_SOURCE_LABEL = 'ComfyBuilder'

function isPromotableLocalInstallation(inst: InstallationRecord): boolean {
  return (
    inst.status === 'installed' &&
    Boolean(inst.installPath) &&
    sourceMap[inst.sourceId]?.category === 'local'
  )
}

export function broadcastAuthChanged(status: AuthStatus): void {
  for (const win of BrowserWindow.getAllWindows()) {
    if (!win.webContents.isDestroyed())
      win.webContents.send(DEVPLATFORM_CHANNELS.authChanged, status)
  }
  for (const entry of comfyWindows.values()) {
    const panel = entry.panelView
    if (panel && !panel.webContents.isDestroyed())
      panel.webContents.send(DEVPLATFORM_CHANNELS.authChanged, status)
  }
  void broadcastEmbeddedSessionChanged()
  creditBalanceAuthChanged()
  cloudAuthEvents.emit('changed')
  forgetHeldSignInNotForDesktopUser()
  void forgetHeldWebSessionsNotForDesktopUser()
  for (const entry of comfyWindows.values()) {
    const contents = entry.comfyView.webContents
    if (!contents.isDestroyed()) void reconcileCloudViewSession(contents)
  }
}

export async function signInToCloud(): Promise<AuthStatus> {
  const session = getCloudSession()
  clearVersionCache()
  const login = session.login()
  const generation = session.currentAuthGeneration()
  const status = await login
  clearVersionCache()
  if (session.currentAuthGeneration() === generation) {
    getViewWorkspaceGrants().endAll()
    getViewWorkspaceGrants().allowDesktop(status.workspaceId)
  }
  broadcastAuthChanged(status)
  return status
}

async function switchAndAnnounce(
  workspaceId: string,
  intent: WorkspaceSwitchIntent
): Promise<{ reply: WorkspaceSwitchStatus; reached: boolean }> {
  const session = getCloudSession()
  const subjectBefore = session.currentSubject()
  clearVersionCache()
  const switching = session.switchWorkspace(workspaceId, intent)
  const generation = session.currentAuthGeneration()
  const { reachedThroughConsent, reached, ...reply } = await switching
  clearVersionCache()
  const { workspaceSwitchFailure: _failure, ...status } = reply
  const superseded = session.currentAuthGeneration() !== generation
  if (!superseded && session.currentSubject() !== subjectBefore) {
    getViewWorkspaceGrants().endAll()
    getViewWorkspaceGrants().allowDesktop(status.workspaceId)
  } else if (reachedThroughConsent) {
    getViewWorkspaceGrants().allowDesktop(status.workspaceId)
  }
  broadcastAuthChanged(status)
  return { reply, reached: reached && !superseded }
}

export async function switchCloudWorkspace(
  workspaceId: string,
  intent: WorkspaceSwitchIntent = 'chosen'
): Promise<WorkspaceSwitchOutcome> {
  const { reply, reached } = await switchAndAnnounce(workspaceId, intent)
  return { status: reply, reached }
}

export async function signOutOfCloud(host: ComfyWindowEntry | undefined): Promise<AuthStatus> {
  const session = getCloudSession()
  const installingOperations: Array<[string, AbortController]> = []
  for (const [installationId, abort] of _operationAborts) {
    const installation = await installations.get(installationId)
    if (installation?.status === 'installing' || installation?.status === 'updating') {
      installingOperations.push([installationId, abort])
    }
  }
  if (installingOperations.length > 0) {
    if (!host || host.window.isDestroyed()) return session.status()
    const confirmed = await openSystemModalAsync({
      parent: host.window,
      spec: {
        title: i18n.t('signOutWhileInstalling.title'),
        message:
          installingOperations.length === 1
            ? i18n.t('signOutWhileInstalling.messageOne')
            : i18n.t('signOutWhileInstalling.messageMany', { count: installingOperations.length }),
        confirmLabel: i18n.t('signOutWhileInstalling.confirm'),
        cancelLabel: i18n.t('signOutWhileInstalling.stay'),
        confirmStyle: 'primary',
        theme: host.lastTheme
      }
    })
    if (!confirmed) return session.status()
    for (const [installationId, abort] of installingOperations) {
      if (_operationAborts.get(installationId) !== abort) continue
      abort.abort()
      _broadcastToRenderer('install-progress', {
        installationId,
        phase: 'cancelling',
        cancelRequested: true
      })
    }
  }
  session.logout()
  getViewWorkspaceGrants().endAll()
  clearVersionCache()
  broadcastAuthChanged(SIGNED_OUT)
  return SIGNED_OUT
}

function customNodeCount(snapshot: unknown): number {
  if (!snapshot || typeof snapshot !== 'object') return 0
  const nodes = (snapshot as { customNodes?: unknown }).customNodes
  return Array.isArray(nodes) ? nodes.length : 0
}

export function registerDevPlatformHandlers(): void {
  const session = getCloudSession()

  async function destinationWorkspaceId(
    inst: InstallationRecord,
    status: AuthStatus
  ): Promise<string | undefined> {
    if (inst.workspaceId && inst.workspaceId !== PERSONAL_WORKSPACE_ID) return inst.workspaceId
    if (workspaceContextId(status) === PERSONAL_WORKSPACE_ID) return status.workspaceId
    return (await session.listWorkspaces()).find(isPersonalWorkspace)?.id
  }

  setUnauthorizedHandler(() => {
    getViewWorkspaceGrants().endAll()
    clearVersionCache()
    broadcastAuthChanged(SIGNED_OUT)
  })
  session.setReturnedToAnchorHandler(() => {
    const status = session.status()
    getViewWorkspaceGrants().allowDesktop(status.workspaceId)
    clearVersionCache()
    broadcastAuthChanged(status)
  })

  const installing = new Set<string>()
  const promoting = new Set<string>()

  ipcMain.handle(DEVPLATFORM_CHANNELS.signIn, (): Promise<AuthStatus> => signInToCloud())

  ipcMain.handle(DEVPLATFORM_CHANNELS.signOut, (event): Promise<AuthStatus> =>
    signOutOfCloud(
      [...comfyWindows.values()].find((entry) => entry.panelView?.webContents === event.sender)
    )
  )

  ipcMain.handle(DEVPLATFORM_CHANNELS.getAuthStatus, (): AuthStatus => session.status())

  ipcMain.handle(DEVPLATFORM_CHANNELS.listWorkspaces, async (): Promise<Workspace[]> => {
    const workspaces = await session.listWorkspaces()
    const personal = workspaces.find(isPersonalWorkspace)
    if (personal) {
      await installations.reassignWorkspace(personal.id, PERSONAL_WORKSPACE_ID)
    }
    return workspaces
  })

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.openBuildsPage,
    async (_event, workspaceId: string): Promise<void> => {
      if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
        throw new Error('A workspace is required to open Builds.')
      }
      const url = new URL('/profile/builds', PLATFORM_WEB_BASE_URL)
      url.searchParams.set('workspace', workspaceId)
      await openExternalUrl(productLink(url.toString(), 'install_wizard_builds'))
    }
  )

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.openSettingsPage,
    async (_event, page: unknown, workspaceId: unknown): Promise<void> => {
      if (typeof page !== 'string' || !Object.hasOwn(PLATFORM_SETTINGS_PATHS, page)) {
        throw new Error('Unknown Developer Platform settings page.')
      }
      if (typeof workspaceId !== 'string' || workspaceId.trim().length === 0) {
        throw new Error('A workspace is required to open Developer Platform settings.')
      }
      const url = new URL(
        PLATFORM_SETTINGS_PATHS[page as PlatformSettingsPage],
        PLATFORM_WEB_BASE_URL
      )
      url.searchParams.set('workspace', workspaceId)
      await openExternalUrl(
        productLink(url.toString(), settingsPageCampaign(page as PlatformSettingsPage))
      )
    }
  )

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.switchWorkspace,
    async (_event, workspaceId: string, intent?: WorkspaceSwitchIntent) => {
      const { reply: status, reached } = await switchAndAnnounce(
        workspaceId,
        intent === 'restored' ? 'restored' : 'chosen'
      )
      if (reached) getViewWorkspaceGrants().allowDesktop(workspaceId)
      return status
    }
  )

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.openAgentApp,
    async (event, app: unknown, prompt: unknown): Promise<boolean> => {
      if (!isPanelSender(event.sender) || event.senderFrame !== event.sender.mainFrame) return false
      if (!isAgentApp(app)) return false
      if (typeof prompt !== 'string' || prompt.length === 0) return false
      try {
        await openAgentApp(app, prompt)
        return true
      } catch (err) {
        console.warn(`[dev-platform] Could not open ${app}:`, (err as Error)?.name ?? 'Error')
        return false
      }
    }
  )

  if (typeof __DESKTOP_BUILD_SHARING__ !== 'undefined' && __DESKTOP_BUILD_SHARING__) {
    const sharing = registerLocalSharing()
    ipcMain.handle(
      DEVPLATFORM_CHANNELS.getBuildContents,
      async (event, installationId: unknown) => {
        if (
          !isPanelSender(event.sender) ||
          event.senderFrame !== event.sender.mainFrame ||
          typeof installationId !== 'string' ||
          !installationId
        )
          throw new Error('Invalid build request.')

        const generation = session.currentAuthGeneration()
        const workspaceId = session.status().workspaceId
        const load = async () => {
          const inst = await installations.get(installationId)
          if (
            !inst ||
            !isPromotableLocalInstallation(inst) ||
            inst.sourceId === COMFYBUILDER_SOURCE_ID ||
            promoting.has(installationId) ||
            _operationAborts.has(installationId) ||
            generation !== session.currentAuthGeneration() ||
            workspaceId !== session.status().workspaceId
          )
            throw new Error('Local build unavailable.')
          return inst
        }
        const inst = await load()
        const dirs =
          (settings.get('modelsDirs') as string[] | undefined) ?? settings.defaults.modelsDirs
        const panel = sharing(event)
        if ((await destinationWorkspaceId(inst, session.status())) !== workspaceId)
          throw new Error('Switch to the installation workspace.')
        let scan
        try {
          scan = await inspectShare(inst, dirs, sourceMap[inst.sourceId]!.getLaunchCommand(inst))
        } catch {
          throw new Error('Could not read the local build.')
        }
        const currentInstall = async () => {
          const current = await load()
          if (
            current.installPath !== inst.installPath ||
            current.sourceId !== inst.sourceId ||
            current.workspaceId !== inst.workspaceId ||
            current.launchArgs !== inst.launchArgs ||
            !isPanelSender(event.sender) ||
            event.senderFrame !== event.sender.mainFrame
          )
            throw new Error('Local build changed.')
        }
        await currentInstall()
        if (!panel.active()) throw new Error('Local build changed.')
        return { ...scan.contents, reviewId: panel.remember(inst, scan, currentInstall) }
      }
    )
  }

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.prepareDeployHandoff,
    async (event, installationId: unknown): Promise<DeployHandoffResult> => {
      if (!isPanelSender(event.sender) || event.senderFrame !== event.sender.mainFrame) {
        return { ok: false, message: 'Not allowed.', reason: 'not_allowed' }
      }
      if (typeof installationId !== 'string')
        return { ok: false, message: 'Instance not found.', reason: 'not_allowed' }
      if (promoting.has(installationId) || _operationAborts.has(installationId)) {
        return { ok: false, message: i18n.t('chooser.busyActionGatedReason'), reason: 'busy' }
      }
      const captureSlot = new AbortController()
      _operationAborts.set(installationId, captureSlot)
      try {
        const inst = await installations.get(installationId)
        if (!inst) return { ok: false, message: 'Instance not found.', reason: 'instance_changed' }
        if (!isPromotableLocalInstallation(inst)) {
          return {
            ok: false,
            message: 'This instance cannot be promoted to a workspace.',
            reason: 'not_promotable'
          }
        }
        const status = session.status()
        if (!status.signedIn) return { ok: false, message: 'Not signed in.', reason: 'auth' }
        const workspaceId = await destinationWorkspaceId(inst, status)
        if (!workspaceId) return { ok: false, message: 'No active workspace.', reason: 'workspace' }
        const workspace = (await session.listWorkspaces()).find(({ id }) => id === workspaceId)
        const filename = await saveSnapshot(inst.installPath, inst, 'manual')
        const snapshotCount = await getSnapshotCount(inst.installPath)
        await installations.update(inst.id, { lastSnapshot: filename, snapshotCount })
        return {
          ok: true,
          workspace: { id: workspaceId, name: workspace?.name ?? '' },
          snapshotPath: path.join(snapshotsDir(inst.installPath), filename)
        }
      } catch (err) {
        console.warn('[dev-platform] Could not prepare the agent hand-off:', (err as Error)?.name)
        return {
          ok: false,
          message: (err as Error)?.message || String(err),
          reason: deployFailureReasonOf(err)
        }
      } finally {
        if (_operationAborts.get(installationId) === captureSlot) {
          _operationAborts.delete(installationId)
        }
      }
    }
  )

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.promoteLocalInstance,
    async (_event, installationId: string): Promise<PromoteLocalInstanceResult> => {
      if (promoting.has(installationId)) {
        return { ok: false, message: 'Promotion is already in progress.', reason: 'busy' }
      }
      if (_operationAborts.has(installationId)) {
        return { ok: false, message: i18n.t('chooser.busyActionGatedReason'), reason: 'busy' }
      }
      promoting.add(installationId)
      const captureSlot = new AbortController()
      _operationAborts.set(installationId, captureSlot)
      try {
        const inst = await installations.get(installationId)
        if (!inst) return { ok: false, message: 'Instance not found.', reason: 'instance_changed' }
        if (!isPromotableLocalInstallation(inst)) {
          return {
            ok: false,
            message: 'This instance cannot be promoted to a workspace.',
            reason: 'not_promotable'
          }
        }
        const status = session.status()
        if (!status.signedIn) return { ok: false, message: 'Not signed in.', reason: 'auth' }
        const subject = session.currentSubject()
        const workspaceId = await destinationWorkspaceId(inst, status)
        if (!workspaceId) return { ok: false, message: 'No active workspace.', reason: 'workspace' }
        if (status.workspaceId !== workspaceId) {
          if (session.currentSubject() !== subject) {
            return {
              ok: false,
              message: 'Could not activate the instance workspace.',
              reason: 'workspace'
            }
          }
          const { reached } = await switchAndAnnounce(workspaceId, 'chosen')
          if (!reached) {
            return {
              ok: false,
              message: 'Could not activate the instance workspace.',
              reason: 'workspace'
            }
          }
          getViewWorkspaceGrants().allowDesktop(workspaceId)
        }

        const filename = await saveSnapshot(inst.installPath, inst, 'manual')
        const snapshot = await loadSnapshot(inst.installPath, filename)
        const snapshotCount = await getSnapshotCount(inst.installPath)
        await installations.update(inst.id, { lastSnapshot: filename, snapshotCount })

        const sharedModelsDirs =
          (settings.get('modelsDirs') as string[] | undefined) ?? settings.defaults.modelsDirs
        const modelList = await listInstallModels(
          inst,
          sharedModelsDirs,
          () => sourceMap[inst.sourceId]?.getLaunchCommand(inst) ?? null
        )

        const current = await installations.get(installationId)
        if (
          !current ||
          !isPromotableLocalInstallation(current) ||
          current.workspaceId !== inst.workspaceId
        ) {
          return {
            ok: false,
            message: 'The instance changed. Try again.',
            reason: 'instance_changed'
          }
        }
        if (session.status().workspaceId !== workspaceId || session.currentSubject() !== subject) {
          return {
            ok: false,
            message: 'The active workspace changed. Try again.',
            reason: 'workspace'
          }
        }
        const envelope = buildUploadEnvelope(inst.name, [{ filename, snapshot }], modelList)
        const draft = await getBuilderClient().createBuildDraft(envelope)
        if (draft.workspaceId !== workspaceId) {
          console.warn('[dev-platform] Builder created the draft in a different workspace')
          return {
            ok: false,
            message: 'Comfy Developer Platform created the draft in a different workspace.',
            reason: 'workspace'
          }
        }
        const latest = await installations.get(installationId)
        if (
          !latest ||
          !isPromotableLocalInstallation(latest) ||
          latest.workspaceId !== inst.workspaceId
        ) {
          return {
            ok: false,
            message: 'The instance changed. Try again.',
            reason: 'instance_changed'
          }
        }
        if (session.status().workspaceId !== workspaceId || session.currentSubject() !== subject) {
          return {
            ok: false,
            message: 'The active workspace changed. Try again.',
            reason: 'workspace'
          }
        }
        const url = new URL(
          `/profile/builds/${encodeURIComponent(draft.buildId)}/draft`,
          PLATFORM_WEB_BASE_URL
        )
        url.searchParams.set('workspace', workspaceId)
        await openExternalUrl(productLink(url.toString(), 'promote_to_workspace'))
        mainTelemetry.emit(EVENTS.DEPLOY_TO_CLOUD.DRAFT_CREATED, {
          distribution_id: draft.buildId,
          custom_node_count: customNodeCount(snapshot),
          model_count: modelList.models.length,
          models_truncated: modelList.truncated
        })
        return { ok: true }
      } catch (err) {
        console.warn('[dev-platform] Failed to promote local instance:', err)
        return {
          ok: false,
          message: (err as Error)?.message || String(err),
          reason: deployFailureReasonOf(err)
        }
      } finally {
        promoting.delete(installationId)
        if (_operationAborts.get(installationId) === captureSlot) {
          _operationAborts.delete(installationId)
        }
      }
    }
  )

  ipcMain.handle(DEVPLATFORM_CHANNELS.listBuilds, async (): Promise<BuildRow[]> => {
    if (!session.isSignedIn()) return []
    const status = session.status()
    const workspaceId = status.workspaceId
    const localWorkspaceId = workspaceContextId(status)
    if (localWorkspaceId === PERSONAL_WORKSPACE_ID && workspaceId) {
      await installations.reassignWorkspace(workspaceId, PERSONAL_WORKSPACE_ID)
    }
    const cacheGeneration = getVersionCacheGeneration()
    const host = await resolveHost()
    const client = getBuilderClient()
    const builds = await client.listBuilds()
    const membersPromise = builds.some((build) => build.createdBy)
      ? session.listWorkspaceMembers().catch((err) => {
          console.warn('[dev-platform] Failed to resolve Build creators:', err)
          return []
        })
      : Promise.resolve([])
    if (workspaceId && session.status().workspaceId === workspaceId) {
      try {
        await installations.associateUnownedBuildInstalls(
          localWorkspaceId,
          new Set(builds.map((build) => build.id))
        )
      } catch (err) {
        console.warn('[dev-platform] Failed to associate unowned build installs:', err)
      }
    }
    const [rows, members] = await Promise.all([
      resolveBuildRows(
        client,
        host,
        builds,
        await installedBuildVersions(localWorkspaceId),
        cacheGeneration
      ),
      membersPromise
    ])
    const creatorNames = new Map(
      members.map((member) => [member.id, member.name || member.email || member.id])
    )
    _broadcastToRenderer('installations-changed', {})
    return rows.map((row) => ({
      ...row,
      ...(row.createdBy ? { creatorName: creatorNames.get(row.createdBy) || row.createdBy } : {})
    }))
  })

  ipcMain.handle(
    DEVPLATFORM_CHANNELS.installBuild,
    async (_event, request: InstallBuildRequest): Promise<InstallBuildResult> => {
      if (!session.isSignedIn()) return { ok: false, message: 'Not signed in.' }
      const status = session.status()
      const workspaceId = status.workspaceId
      if (!workspaceId) return { ok: false, message: 'No active workspace.' }
      if (!request || typeof request !== 'object') {
        return { ok: false, message: 'Invalid build install request.' }
      }
      const buildId = typeof request.buildId === 'string' ? request.buildId.trim() : ''
      if (!buildId) return { ok: false, message: 'A build is required.' }
      if (request.name !== undefined && typeof request.name !== 'string') {
        return { ok: false, message: 'Invalid instance name.' }
      }
      if (request.installRoot !== undefined && typeof request.installRoot !== 'string') {
        return { ok: false, message: 'Invalid install location.', reason: 'location' }
      }
      const hasArtifactId = request.artifactId !== undefined
      const hasReleaseVersion = request.releaseVersion !== undefined
      if (hasArtifactId !== hasReleaseVersion) {
        return { ok: false, message: 'Invalid Build release selection.' }
      }
      const artifactId = typeof request.artifactId === 'string' ? request.artifactId.trim() : ''
      const releaseVersion = request.releaseVersion
      if (
        hasArtifactId &&
        (!artifactId ||
          typeof releaseVersion !== 'number' ||
          !Number.isInteger(releaseVersion) ||
          releaseVersion < 1)
      ) {
        return { ok: false, message: 'Invalid Build release selection.' }
      }
      const installKey = `${workspaceId}:${buildId}`
      if (installing.has(installKey)) return { ok: false, message: 'Install already starting.' }
      installing.add(installKey)
      try {
        const client = getBuilderClient()
        const builds = await client.listBuilds()
        const build = builds.find((candidate) => candidate.id === buildId)
        if (!build) return { ok: false, message: 'Build not found in the active workspace.' }
        const host = await resolveHost()
        const resolved = hasArtifactId
          ? await resolveSelectedHostArtifact(client, host, buildId, releaseVersion!, artifactId)
          : await resolveHostArtifact(client, host, buildId)
        if (!resolved) return { ok: false, message: 'No installable build for this machine.' }

        const { artifact } = resolved
        if (!normalizeSha256(artifact.archiveSha256)) {
          return { ok: false, message: 'This build has no SHA-256 integrity value.' }
        }

        const identity = await allocateInstallIdentity(
          request.name?.trim() || build.name,
          request.installRoot?.trim() || defaultInstallDir()
        )
        if (!identity.ok) return identity
        if (session.status().workspaceId !== workspaceId) {
          return { ok: false, message: 'The active workspace changed. Try again.' }
        }

        const entry = await installations.add({
          name: identity.name,
          sourceId: COMFYBUILDER_SOURCE_ID,
          sourceLabel: COMFYBUILDER_SOURCE_LABEL,
          installPath: identity.installPath,
          workspaceId: workspaceContextId(status),
          distributionId: buildId,
          distributionName: build.name,
          version: String(resolved.version),
          artifactId: artifact.id,
          artifactOs: artifact.os,
          artifactGpu: artifact.gpu,
          artifactAccelVariant: artifact.accelVariant,
          artifactSha256: artifact.archiveSha256,
          ...COMFYBUILDER_INSTALL_DEFAULTS,
          useSharedModels: false,
          status: 'installing',
          seen: false
        })

        return { ok: true, entry: { id: entry.id, name: entry.name } }
      } finally {
        installing.delete(installKey)
      }
    }
  )
}

async function installedBuildVersions(
  workspaceId: string | undefined
): Promise<Map<string, number>> {
  const map = new Map<string, number>()
  if (!workspaceId) return map
  for (const inst of await installations.list()) {
    if (
      inst.sourceId !== COMFYBUILDER_SOURCE_ID ||
      inst.workspaceId !== workspaceId ||
      inst.status === 'failed'
    ) {
      continue
    }
    const id = inst.distributionId
    const version = Number(inst.version)
    if (typeof id !== 'string' || !id || !Number.isFinite(version)) continue
    map.set(id, Math.max(version, map.get(id) ?? Number.NEGATIVE_INFINITY))
  }
  return map
}
