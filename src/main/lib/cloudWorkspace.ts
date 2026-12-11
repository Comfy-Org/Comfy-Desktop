import type { WebContents } from 'electron'
import { get as getInstallation, type InstallationRecord } from '../installations'
import { getCloudSession } from '../devplatform/session'
import {
  reapplyDesktopDeploymentPicks,
  undoDesktopDeploymentPicks,
  type DesktopDeploymentPicks
} from '../cloud/deploymentPick'
import { navigatorFor, type BuildNavigator, type NavigationResult } from '../host/buildNavigator'
import type { ComfyWindowEntry } from '../host/registry'
import { setTitleOverride } from '../host/titleOverride'
import * as settings from '../settings'
import {
  DASHBOARD_WORKSPACE_SETTING,
  PERSONAL_WORKSPACE_ID,
  installationWorkspaceId,
  isPersonalWorkspace,
  workspaceContextId
} from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { isTrustedCloudUrl } from './trustedCloudUrl'

const pendingWorkspaceSyncs = new WeakMap<ComfyWindowEntry, Promise<boolean>>()
const failedWorkspaceLoads = new WeakSet<WebContents>()
const undonePicksOnPage = new WeakMap<WebContents, DesktopDeploymentPicks>()
const DESKTOP_CLOUD_LAUNCH = 'desktop_open_cloud'
const CLOUD_TAB_WORKSPACE_KEY = 'Comfy.Workspace.Current'
const CLOUD_TAB_SWITCH_TARGET_KEY = 'Comfy.Workspace.SwitchTargetId'

export async function cloudWorkspaceUrl(
  installation: InstallationRecord,
  rawUrl: string,
  pickerWorkspaceId?: string,
  confirmAccount = false
): Promise<string> {
  if (installation.sourceId !== 'cloud' || !isTrustedCloudUrl(rawUrl)) return rawUrl

  const session = getCloudSession()
  const status = session.status()
  if (!status.signedIn) return rawUrl

  const selectedWorkspaceId = (): string =>
    installationWorkspaceId(
      installation,
      pickerWorkspaceId ||
        settings.get(DASHBOARD_WORKSPACE_SETTING) ||
        workspaceContextId(session.status())
    )
  const selected = selectedWorkspaceId()
  const subject = session.currentSubject()
  const workspaceId =
    selected !== PERSONAL_WORKSPACE_ID
      ? selected
      : workspaceContextId(status) === PERSONAL_WORKSPACE_ID && status.workspaceId
        ? status.workspaceId
        : (await session.listWorkspaces()).find(isPersonalWorkspace)?.id

  if (!workspaceId) throw new Error('Could not determine the personal workspace for Comfy Cloud.')
  if (session.currentSubject() !== subject || selectedWorkspaceId() !== selected) {
    throw new Error('The selected workspace changed. Open Comfy Cloud again.')
  }

  const url = new URL(rawUrl)
  url.searchParams.set('workspace', workspaceId)
  if (confirmAccount) url.searchParams.set(DESKTOP_CLOUD_LAUNCH, '1')
  return url.href
}

function returnsToWorkspace(page: URL, workspaceId: string): boolean {
  const previousFullPath = page.searchParams.get('previousFullPath')
  if (!previousFullPath) return false

  try {
    const destination = URL.parse(decodeURIComponent(previousFullPath), page.origin)
    return (
      destination?.origin === page.origin &&
      destination.searchParams.get('workspace') === workspaceId
    )
  } catch {
    return false
  }
}

export function cloudReloadUrl(launchUrl: string, pageUrl: string): string {
  if (!isTrustedCloudUrl(launchUrl) || !isTrustedCloudUrl(pageUrl)) return launchUrl
  const launch = new URL(launchUrl)
  const page = new URL(pageUrl)
  if (page.origin !== launch.origin || page.searchParams.has('workspace')) return launchUrl

  const workspaceId = launch.searchParams.get('workspace')
  if (workspaceId && returnsToWorkspace(page, workspaceId)) return launchUrl

  launch.searchParams.delete('workspace')
  launch.searchParams.delete(DESKTOP_CLOUD_LAUNCH)
  return launch.href
}

async function cloudAccountMatches(
  contents: WebContents,
  origin: string,
  subject: string
): Promise<boolean> {
  try {
    const response = await contents.session.fetch(new URL('/api/auth/session', origin).href, {
      credentials: 'include',
      headers: { Origin: origin },
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(5_000)
    })
    if (!response.ok) return false
    const result: unknown = await response.json()
    const { user } = (result ?? {}) as { user?: { id?: unknown } }
    return user?.id === subject
  } catch {
    return false
  }
}

async function canKeepCloudPage(
  contents: WebContents,
  launchUrl: string,
  sameLaunchUrl: boolean,
  confirmAccount: boolean
): Promise<boolean> {
  const session = getCloudSession()
  if (!isTrustedCloudUrl(launchUrl) || !session.status().signedIn) return sameLaunchUrl
  const target = new URL(launchUrl)
  const workspaceId = target.searchParams.get('workspace')
  if (!workspaceId) return sameLaunchUrl

  const pageUrl = contents.getURL()
  if (!isTrustedCloudUrl(pageUrl) || new URL(pageUrl).origin !== target.origin)
    return sameLaunchUrl && !confirmAccount
  const subject = confirmAccount ? session.currentSubject() : null
  if (
    confirmAccount &&
    (!subject || !(await cloudAccountMatches(contents, target.origin, subject)))
  )
    return false

  const currentWorkspaceId: unknown = await contents
    .executeJavaScript(
      `(() => {
      if (location.origin !== ${JSON.stringify(target.origin)}) return null
      const pending = sessionStorage.getItem(${JSON.stringify(CLOUD_TAB_SWITCH_TARGET_KEY)})
      if (pending) return pending
      const workspace = sessionStorage.getItem(${JSON.stringify(CLOUD_TAB_WORKSPACE_KEY)})
      return workspace ? JSON.parse(workspace)?.id : null
    })()`
    )
    .catch(() => null)
  if (confirmAccount && session.currentSubject() !== subject) return false
  if (typeof currentWorkspaceId === 'string') return currentWorkspaceId === workspaceId

  return new URL(pageUrl).searchParams.get('workspace') === workspaceId
}

function noteUndonePicks(contents: WebContents, undone: DesktopDeploymentPicks): void {
  if (Object.keys(undone).length === 0) return
  undonePicksOnPage.set(contents, { ...undonePicksOnPage.get(contents), ...undone })
}

async function openPage(
  entry: ComfyWindowEntry,
  navigator: BuildNavigator,
  url: string,
  askToLeave: boolean
): Promise<NavigationResult | 'stayed'> {
  if (askToLeave) entry.leaveConsent = 'ask'
  try {
    return await navigator.open(url)
  } catch (error) {
    if (askToLeave && entry.leaveConsent === 'refused') return 'stayed'
    throw error
  } finally {
    if (askToLeave) entry.leaveConsent = null
  }
}

interface CloudWindowOpenOptions {
  pickerWorkspaceId?: string
  confirmAccount?: boolean
}

async function navigateToSelectedWorkspace(
  entry: ComfyWindowEntry,
  installationId: string,
  isLatest: () => boolean,
  { pickerWorkspaceId, confirmAccount = false }: CloudWindowOpenOptions
): Promise<boolean> {
  const installation = await getInstallation(installationId)
  if (!installation || !isLatest() || entry.window.isDestroyed()) return false

  const previousUrl = entry.comfyUrl
  const contents = entry.comfyView.webContents
  const stillAttached = (): boolean =>
    !entry.window.isDestroyed() &&
    !contents.isDestroyed() &&
    entry.comfyView.webContents === contents &&
    entry.installationId === installationId &&
    entry.comfyUrl === previousUrl

  noteUndonePicks(contents, await undoDesktopDeploymentPicks(installation))
  const nextUrl = await cloudWorkspaceUrl(
    installation,
    previousUrl,
    pickerWorkspaceId,
    confirmAccount
  )
  if (!isLatest() || !stillAttached()) return false
  const sameLaunchUrl = nextUrl === previousUrl
  const undonePicks = undonePicksOnPage.get(contents)
  const leavesUndonePick = undonePicks !== undefined
  const keepPage =
    !leavesUndonePick &&
    !failedWorkspaceLoads.has(contents) &&
    (await canKeepCloudPage(contents, nextUrl, sameLaunchUrl, confirmAccount))
  if (!isLatest() || !stillAttached()) return false
  if (keepPage && sameLaunchUrl) return true

  const navigator = navigatorFor(entry)
  if (keepPage) {
    navigator.keepCurrentPage()
  } else {
    let navigation: NavigationResult | 'stayed'
    try {
      navigation = await openPage(entry, navigator, nextUrl, leavesUndonePick || confirmAccount)
    } catch (error) {
      if (stillAttached()) failedWorkspaceLoads.add(contents)
      throw error
    }
    if (navigation === 'stayed' && undonePicks && stillAttached()) {
      undonePicksOnPage.delete(contents)
      await reapplyDesktopDeploymentPicks(installation, undonePicks)
      return false
    }
    if (navigation !== 'loaded' || !stillAttached()) return false
  }

  failedWorkspaceLoads.delete(contents)
  undonePicksOnPage.delete(contents)
  entry.comfyUrl = nextUrl
  if ((!sameLaunchUrl || leavesUndonePick) && entry.titleBarOverride) {
    setTitleOverride(entry, null, installation.name)
  }
  return true
}

export async function syncCloudWindowWorkspace(
  entry: ComfyWindowEntry,
  options: CloudWindowOpenOptions = {}
): Promise<boolean> {
  const { installationId } = entry
  if (entry.sourceCategory !== 'cloud' || !installationId) return true

  const previousSync = pendingWorkspaceSyncs.get(entry)
  const isLatest = (): boolean => pendingWorkspaceSyncs.get(entry) === sync
  const sync: Promise<boolean> = Promise.resolve(previousSync)
    .catch(() => false)
    .then(() => isLatest() && navigateToSelectedWorkspace(entry, installationId, isLatest, options))
  pendingWorkspaceSyncs.set(entry, sync)

  try {
    return (await sync) && isLatest()
  } catch (error) {
    if (isLatest()) throw error
    return false
  } finally {
    if (isLatest()) pendingWorkspaceSyncs.delete(entry)
  }
}
