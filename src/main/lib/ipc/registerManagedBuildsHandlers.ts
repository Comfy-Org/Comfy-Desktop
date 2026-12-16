import { ipcMain } from 'electron'
import type { IpcMainInvokeEvent } from 'electron'

import { isPanelSender } from '../../host/registry'
import { t } from '../i18n'
import { openExternalUrl } from '../openExternal'
import { openCloudDeployment } from '../../apps/openInComfy'
import { CLOUD_WEB_BASE_URL, PLATFORM_WEB_BASE_URL } from '../../devplatform/config'
import { getBuilderClient, getCloudSession, getDeployClient } from '../../devplatform/session'
import { listCloudBuilds } from '../../devplatform/cloudBuilds'
import {
  loadCloudBuildContents,
  loadCloudBuildDetails,
  updateCloudBuild,
  type CloudBuildUpdateOutcome
} from '../../devplatform/cloudBuildDetails'
import { ComfyBuilderApiError } from '../../comfybuilder/client'
import { comfyTagOf } from '../../devplatform/comfyTags'
import { productLink } from '@comfyorg/desktop-host-contract/src/shared/productLink'
import type {
  CloudBuildAction,
  CloudBuildActionResult,
  DevPlatformCloudBuild,
  DevPlatformCloudBuildContents,
  DevPlatformCloudBuildDetails,
  PlatformPageTarget
} from '@comfyorg/desktop-host-contract/src/types/ipc'

export const MANAGED_BUILDS_CHANNELS = {
  listCloudBuilds: 'comfybuilder:listCloudBuilds',
  hasWorkspaceBuilds: 'comfybuilder:hasWorkspaceBuilds',
  runCloudBuildAction: 'comfybuilder:runCloudBuildAction',
  openOnPlatform: 'comfybuilder:openOnPlatform',
  openCloudBuild: 'comfybuilder:openCloudBuild',
  cloudBuildLink: 'comfybuilder:cloudBuildLink',
  cloudBuildDetails: 'comfybuilder:cloudBuildDetails',
  cloudBuildContents: 'comfybuilder:cloudBuildContents',
  updateCloudBuild: 'comfybuilder:updateCloudBuild'
} as const

const LINK_CAMPAIGN = 'desktop_managed_builds'
const CLOUD_BUILD_ACTIONS: ReadonlySet<CloudBuildAction> = new Set(['start', 'stop', 'delete'])

function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0 && value.length <= 500
}

const WINDOW_TITLE_MAX_LENGTH = 200

function windowTitleOf(value: unknown): string | null {
  if (typeof value !== 'string') return null
  const title = value.trim()
  return title.length > 0 && title.length <= WINDOW_TITLE_MAX_LENGTH ? title : null
}

function isTopFramePanel(event: IpcMainInvokeEvent): boolean {
  return isPanelSender(event.sender) && event.senderFrame === event.sender.mainFrame
}

function signedInWorkspaceId(): string | null {
  const session = getCloudSession()
  if (!session.isSignedIn()) return null
  return session.status().workspaceId ?? null
}

export function cloudBuildUrl(workspaceId: string, deploymentId: string): string {
  const url = new URL('/', CLOUD_WEB_BASE_URL)
  url.searchParams.set('workspace', workspaceId)
  url.searchParams.set('deployment', deploymentId)
  return url.toString()
}

export function platformPageUrl(workspaceId: string, target: PlatformPageTarget): string {
  const path =
    target.kind === 'build'
      ? `/profile/builds/${encodeURIComponent(target.buildId)}`
      : `/profile/deployments/${encodeURIComponent(target.deploymentId)}`
  const url = new URL(path, PLATFORM_WEB_BASE_URL)
  url.searchParams.set('workspace', workspaceId)
  return url.toString()
}

function parsePlatformTarget(value: unknown): PlatformPageTarget | null {
  if (!value || typeof value !== 'object') return null
  const target = value as Partial<{ kind: string; buildId: unknown; deploymentId: unknown }>
  if (target.kind === 'build' && isOpaqueId(target.buildId)) {
    return { kind: 'build', buildId: target.buildId }
  }
  if (target.kind === 'deployment' && isOpaqueId(target.deploymentId)) {
    return { kind: 'deployment', deploymentId: target.deploymentId }
  }
  return null
}

function updateOutcomeMessage(outcome: Exclude<CloudBuildUpdateOutcome, 'updated'>): string {
  switch (outcome) {
    case 'not-newer':
      return t('devPlatform.errors.notNewer')
    case 'other-build':
      return t('devPlatform.errors.unknownCloudBuild')
    case 'not-deployable':
      return t('devPlatform.errors.notReady')
    case 'unknown-state':
      return t('devPlatform.errors.cloudAction')
    case 'stale-session':
      return t('devPlatform.errors.workspaceChanged')
  }
}

function actionFailureMessage(err: unknown): string {
  if (!(err instanceof ComfyBuilderApiError)) return t('devPlatform.errors.cloudAction')
  if (err.kind === 'network') return t('devPlatform.errors.cloudNetwork')
  if (err.kind === 'forbidden') {
    if (err.code === 'project_frozen') return t('devPlatform.errors.projectFrozen')
    if (err.code === 'permission_denied' || !err.code) return t('devPlatform.errors.permission')
    return err.message || t('devPlatform.errors.permission')
  }
  return err.message || t('devPlatform.errors.cloudAction')
}

function refusalAfterAction(err: unknown, stillCurrent: () => boolean): string {
  const signInRefused = err instanceof ComfyBuilderApiError && err.kind === 'unauthorized'
  if (!signInRefused && !stillCurrent()) return t('devPlatform.errors.workspaceChanged')
  return actionFailureMessage(err)
}

async function runAction(deploymentId: string, action: CloudBuildAction): Promise<void> {
  const deploy = getDeployClient()
  if (action === 'start') await deploy.startDeployment(deploymentId)
  else if (action === 'stop') await deploy.stopDeployment(deploymentId)
  else if (action === 'delete') await deploy.deleteDeployment(deploymentId)
}

function currentWorkspaceSession(): (() => boolean) | null {
  const workspaceId = signedInWorkspaceId()
  if (!workspaceId) return null
  const session = getCloudSession()
  const generation = session.currentAuthGeneration()
  const subject = session.currentSubject()
  return () =>
    signedInWorkspaceId() === workspaceId &&
    getCloudSession().currentAuthGeneration() === generation &&
    getCloudSession().currentSubject() === subject
}

export function registerManagedBuildsHandlers(): void {
  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.listCloudBuilds,
    async (event): Promise<DevPlatformCloudBuild[]> => {
      if (!isTopFramePanel(event)) return []
      const stillCurrent = currentWorkspaceSession()
      if (!stillCurrent) return []
      let rows: DevPlatformCloudBuild[]
      try {
        const builder = getBuilderClient()
        rows = await listCloudBuilds(builder, getDeployClient(), await builder.listBuilds())
      } catch {
        throw new Error('Could not list Comfy Cloud deployments')
      }
      return stillCurrent() ? rows : []
    }
  )

  ipcMain.handle(MANAGED_BUILDS_CHANNELS.hasWorkspaceBuilds, async (event): Promise<boolean> => {
    if (!isTopFramePanel(event)) return false
    const stillCurrent = currentWorkspaceSession()
    if (!stillCurrent) return false
    try {
      const hasBuilds =
        (await getBuilderClient().listBuilds()).length > 0 ||
        (await getDeployClient().listLiveDeployments()).length > 0
      return hasBuilds && stillCurrent()
    } catch {
      return false
    }
  })

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.runCloudBuildAction,
    async (event, deploymentId: unknown, action: unknown): Promise<CloudBuildActionResult> => {
      if (!isTopFramePanel(event)) return { ok: false, message: t('devPlatform.errors.notAllowed') }
      if (!isOpaqueId(deploymentId) || !CLOUD_BUILD_ACTIONS.has(action as CloudBuildAction)) {
        return { ok: false, message: t('devPlatform.errors.unknownCloudBuild') }
      }
      const stillCurrent = currentWorkspaceSession()
      if (!stillCurrent) return { ok: false, message: t('devPlatform.errors.signedOut') }
      try {
        await runAction(deploymentId, action as CloudBuildAction)
        return stillCurrent()
          ? { ok: true }
          : { ok: false, message: t('devPlatform.errors.workspaceChanged') }
      } catch (err) {
        return { ok: false, message: refusalAfterAction(err, stillCurrent) }
      }
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.openOnPlatform,
    async (event, target: unknown): Promise<void> => {
      if (!isTopFramePanel(event)) return
      const parsed = parsePlatformTarget(target)
      const workspaceId = signedInWorkspaceId()
      if (!parsed || !workspaceId) return
      await openExternalUrl(productLink(platformPageUrl(workspaceId, parsed), LINK_CAMPAIGN))
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.openCloudBuild,
    async (event, deploymentId: unknown, title: unknown): Promise<void> => {
      if (!isTopFramePanel(event) || !isOpaqueId(deploymentId)) return
      const workspaceId = signedInWorkspaceId()
      if (!workspaceId) return
      if (await openCloudDeployment(workspaceId, deploymentId, windowTitleOf(title))) return
      await openExternalUrl(productLink(cloudBuildUrl(workspaceId, deploymentId), LINK_CAMPAIGN))
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.cloudBuildLink,
    async (event, deploymentId: unknown): Promise<string | null> => {
      if (!isTopFramePanel(event) || !isOpaqueId(deploymentId)) return null
      const workspaceId = signedInWorkspaceId()
      return workspaceId ? cloudBuildUrl(workspaceId, deploymentId) : null
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.cloudBuildDetails,
    async (event, deploymentId: unknown): Promise<DevPlatformCloudBuildDetails | null> => {
      if (!isTopFramePanel(event) || !isOpaqueId(deploymentId)) return null
      const stillCurrent = currentWorkspaceSession()
      if (!stillCurrent) return null
      try {
        const details = await loadCloudBuildDetails(
          getBuilderClient(),
          getDeployClient(),
          deploymentId,
          new Date(),
          comfyTagOf
        )
        return stillCurrent() ? details : null
      } catch {
        return null
      }
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.cloudBuildContents,
    async (event, deploymentId: unknown): Promise<DevPlatformCloudBuildContents | null> => {
      if (!isTopFramePanel(event) || !isOpaqueId(deploymentId)) return null
      const stillCurrent = currentWorkspaceSession()
      if (!stillCurrent) return null
      try {
        const contents = await loadCloudBuildContents(
          getBuilderClient(),
          getDeployClient(),
          deploymentId
        )
        return stillCurrent() ? contents : null
      } catch {
        return null
      }
    }
  )

  ipcMain.handle(
    MANAGED_BUILDS_CHANNELS.updateCloudBuild,
    async (event, deploymentId: unknown, releaseId: unknown): Promise<CloudBuildActionResult> => {
      if (!isTopFramePanel(event)) return { ok: false, message: t('devPlatform.errors.notAllowed') }
      if (!isOpaqueId(deploymentId) || !isOpaqueId(releaseId)) {
        return { ok: false, message: t('devPlatform.errors.unknownCloudBuild') }
      }
      const stillCurrent = currentWorkspaceSession()
      if (!stillCurrent) return { ok: false, message: t('devPlatform.errors.signedOut') }
      try {
        const outcome = await updateCloudBuild(
          getBuilderClient(),
          getDeployClient(),
          deploymentId,
          releaseId,
          stillCurrent
        )
        if (!stillCurrent()) return { ok: false, message: t('devPlatform.errors.workspaceChanged') }
        if (outcome === 'updated') return { ok: true }
        return { ok: false, message: updateOutcomeMessage(outcome) }
      } catch (err) {
        return { ok: false, message: refusalAfterAction(err, stillCurrent) }
      }
    }
  )
}
