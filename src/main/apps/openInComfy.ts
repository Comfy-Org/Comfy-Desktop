import type { WebContents } from 'electron'

import type {
  ComfyDesktopLocalBuild,
  ComfyDesktopOpenInComfy
} from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import type { CatalogWorkflowLaunch } from '@comfyorg/desktop-host-contract/src/types/ipc'
import { isInstallationInWorkspace } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { syncCloudWindowWorkspace } from '../lib/cloudWorkspace'
import { navigatorFor } from '../host/buildNavigator'
import { isTrustedCloudUrl } from '../lib/trustedCloudUrl'
import {
  presetCloudDeploymentPick,
  rememberDesktopDeploymentPick,
  restoreCloudDeploymentPick,
  savedCloudDeploymentPick,
  UNREADABLE_PICK,
  type EarlierDeploymentPick
} from '../cloud/deploymentPick'
import { setTitleOverride } from '../host/titleOverride'
import { setActivePanel } from '../host/panelView'
import {
  getEntryByInstallationId,
  maximizeIfPendingReveal,
  unhostedLaunches
} from '../host/registry'
import type { ComfyWindowEntry } from '../host/registry'
import * as installations from '../installations'
import type { InstallationRecord } from '../installations'
import * as i18n from '../lib/i18n'
import { runGateScript, type RunGateState } from '../lib/comfyRunGateScript'
import type { ActionResult } from '../lib/ipc/sessionActions/types'
import {
  _getLaunchingInstallationIds,
  _hasActiveLaunch,
  _onBuildStarting,
  noteStartHadWindow,
  _onLaunch,
  _runningSessions,
  sessionLifecycleEvents
} from '../lib/ipc/shared'
import type { SessionInfo } from '../lib/ipc/shared'
import { titleForListedApp } from './appsCatalog'
import { busyAppOn } from './localAppEvents'
import { catalogBuildRefusal, type CatalogBuildRules } from './catalogBuild'
import { _resetWorkspaceClaimsForTest, claimWindowForWorkspace } from './workspaceClaims'
import {
  chooseLocalBuild,
  runningPortOf,
  usableLocalBuilds,
  usableLocalBuildsInAnyWorkspace
} from './localBuild'
import type { LocalBuild } from './localBuild'
import { launchOnce, launchQuietly, otherLaunchSettled, pageBuildId } from './localComfy'
import type { EmbeddedWorkflow } from '../lib/embeddedWorkflow'
import {
  COMFY_STATE_SCRIPT,
  isComfyPage,
  MARK_PAGE_STALE_SCRIPT,
  openGraphScript,
  openPersistedWorkflowScript,
  openWorkflowScript,
  readOpenRequest,
  REFRESH_MODEL_LISTS_SCRIPT,
  workflowName
} from './openRequest'
import type { ComfyPageState, OpenRefusal, OpenRequest, WorkflowRequest } from './openRequest'

export const WINDOW_TIMEOUT_MS = 20_000
export const NO_WORKFLOW_GRACE_MS = 5_000
export const LOAD_TIMEOUT_MS = 60_000
const READY_TIMEOUT_MS = 180_000
const PAGE_ANSWER_TIMEOUT_MS = 5_000
const WINDOW_POLL_MS = 250
const READY_POLL_MS = 500
const WINDOWLESS_MODES: ReadonlySet<string> = new Set(['console', 'external'])

type Target = { id: string } | { error: string }
type StartWindowClosed = { startWindowClosed: true }

export interface CatalogWorkflowScope extends CatalogBuildRules {
  isCurrent: () => boolean
}

const sessionShownInWindow = new Map<string, number>()
const cloudLaunches = new Map<string, Promise<ActionResult>>()

function pause(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function settledWithin<T>(work: Promise<T>, ms: number, otherwise: T): Promise<T> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(otherwise), ms)
    const finish = (value: T): void => {
      clearTimeout(timer)
      resolve(value)
    }
    work.then(finish, () => finish(otherwise))
  })
}

function refusalText(refusal: OpenRefusal): string {
  switch (refusal) {
    case 'unknown-place':
      return i18n.t('apps.local.openUnknownPlace')
    case 'unknown-build':
      return i18n.t('apps.local.openUnknownBuild')
    case 'carries-keys':
      return i18n.t('apps.local.openCarriesKeys')
    case 'not-a-workflow':
      return i18n.t('apps.local.openNotWorkflow')
  }
}

function describeBuilds(
  builds: LocalBuild[],
  askingAppId: string | null
): ComfyDesktopLocalBuild[] {
  return [...builds]
    .sort((a, b) => b.lastLaunchedAt - a.lastLaunchedAt)
    .map((build) => ({
      id: build.id,
      name: build.name,
      ...(build.version === null ? {} : { version: build.version }),
      ...(build.updateVersion ? { updateVersion: build.updateVersion } : {}),
      running: build.port !== null,
      ...busyWithOf(build.id, askingAppId)
    }))
}

export async function localBuilds(
  askingAppId: string | null = null
): Promise<ComfyDesktopLocalBuild[]> {
  return describeBuilds(await usableLocalBuilds(), askingAppId)
}

export async function localBuildsForEach(
  askingAppIds: readonly (string | null)[]
): Promise<ComfyDesktopLocalBuild[][]> {
  const builds = await usableLocalBuilds()
  return askingAppIds.map((askingAppId) => describeBuilds(builds, askingAppId))
}

function busyWithOf(
  buildId: string,
  askingAppId: string | null
): Pick<ComfyDesktopLocalBuild, 'busyWith'> {
  const appId = busyAppOn(buildId, askingAppId)
  if (appId === null) return {}
  const title = titleForListedApp(appId)
  return { busyWith: title === null ? { appId } : { appId, title } }
}

function pickLocal(builds: LocalBuild[], wanted: string | null): LocalBuild | null {
  const named = wanted === null ? undefined : builds.find((build) => build.id === wanted)
  if (named) return named
  const choice = chooseLocalBuild(builds, null)
  return choice.kind === 'build' ? choice.build : null
}

async function pageBuild(
  page: WebContents | null,
  builds: LocalBuild[]
): Promise<LocalBuild | null> {
  const id = page ? pageBuildId(page) : null
  if (id === null) return null
  const here = builds.find((build) => build.id === id)
  if (here) return here
  return (await usableLocalBuildsInAnyWorkspace()).find((build) => build.id === id) ?? null
}

async function missingBuildText(build: string | undefined): Promise<string> {
  const everywhere = await usableLocalBuildsInAnyWorkspace()
  if (build === undefined) {
    return i18n.t(everywhere.length > 0 ? 'apps.local.noBuildsInWorkspace' : 'apps.local.noBuilds')
  }
  return i18n.t(
    everywhere.some((one) => one.id === build)
      ? 'apps.local.buildInOtherWorkspace'
      : 'apps.local.openUnknownBuild'
  )
}

async function localTarget(page: WebContents | null, build?: string): Promise<Target>
async function localTarget(
  page: WebContents | null,
  build: string | undefined,
  scope: CatalogWorkflowScope
): Promise<Target | StartWindowClosed>
async function localTarget(
  page: WebContents | null,
  build?: string,
  scope?: CatalogWorkflowScope
): Promise<Target | StartWindowClosed> {
  const builds = await usableLocalBuilds()
  const remembered = build === undefined ? await pageBuild(page, builds) : null
  const picked = remembered ?? pickLocal(builds, build ?? null)
  if (build !== undefined && picked?.id !== build) return { error: await missingBuildText(build) }
  if (!picked) return { error: await missingBuildText(undefined) }
  if (scope) {
    const refusal = await catalogBuildRefusal(picked, scope)
    if (refusal) return { error: refusal }
    if (!scope.isCurrent()) return { error: i18n.t('workflowLaunch.openFailed') }
  }
  if (runningPortOf(picked.id) !== null) return { id: picked.id }
  const launching = launchOnce(picked.id)
  const shownWhileStarting = scope
    ? showWindowWhileStarting(picked.id, launching, scope).catch(() => false)
    : Promise.resolve(false)
  const launched = await launching
  if ((await shownWhileStarting) && !liveEntry(picked.id)) return { startWindowClosed: true }
  if (runningPortOf(picked.id) !== null) return { id: picked.id }
  return {
    error: launched.message || i18n.t('apps.local.couldNotStart', { name: picked.name })
  }
}

function isMarkedStarting(installationId: string): boolean {
  return _getLaunchingInstallationIds().includes(installationId)
}

function startsOrSettles(installationId: string, launch: Promise<unknown>): Promise<boolean> {
  return new Promise((resolve) => {
    const check = (): void => {
      if (isMarkedStarting(installationId)) finish(true)
    }
    const finish = (starting: boolean): void => {
      sessionLifecycleEvents.off('changed', check)
      resolve(starting)
    }
    sessionLifecycleEvents.on('changed', check)
    launch.then(
      () => finish(false),
      () => finish(false)
    )
    check()
  })
}

async function showWindowWhileStarting(
  installationId: string,
  launch: Promise<unknown>,
  scope: CatalogWorkflowScope
): Promise<boolean> {
  if (!(await startsOrSettles(installationId, launch))) return false
  const installation = await installations.get(installationId)
  if (!installation || !scope.isCurrent() || !isMarkedStarting(installationId)) return false
  if (!_onBuildStarting || !unhostedLaunches([installationId]).includes(installationId))
    return false
  _onBuildStarting(installation)
  noteStartHadWindow(installationId)
  return true
}

function isUsableCloud(inst: InstallationRecord): boolean {
  return (
    inst.sourceId === installations.CLOUD_SOURCE_ID &&
    (inst.status === undefined || inst.status === 'installed')
  )
}

async function startCloud(inst: InstallationRecord): Promise<ActionResult> {
  if (!_hasActiveLaunch(inst.id)) return launchQuietly(inst)
  await otherLaunchSettled(inst.id)
  return { ok: _runningSessions.has(inst.id) }
}

function startCloudOnce(inst: InstallationRecord): Promise<ActionResult> {
  const pending = cloudLaunches.get(inst.id)
  if (pending) return pending
  const launch = startCloud(inst)
    .catch((err: unknown): ActionResult => ({ ok: false, message: (err as Error)?.message }))
    .finally(() => cloudLaunches.delete(inst.id))
  cloudLaunches.set(inst.id, launch)
  return launch
}

async function cloudTarget(scope?: CatalogWorkflowScope): Promise<Target> {
  const inst = (await installations.list()).find(
    (installation) =>
      isUsableCloud(installation) &&
      (!scope || isInstallationInWorkspace(installation, scope.workspaceId))
  )
  if (!inst) return { error: i18n.t('apps.local.openNoCloud') }
  if (scope && !scope.isCurrent()) return { error: i18n.t('workflowLaunch.openFailed') }
  if (_runningSessions.has(inst.id)) return { id: inst.id }
  const launched = await startCloudOnce(inst)
  if (_runningSessions.has(inst.id)) return { id: inst.id }
  return { error: launched.message || i18n.t('apps.local.openCloudFailed') }
}

function liveEntry(installationId: string): ComfyWindowEntry | null {
  const entry = getEntryByInstallationId(installationId)
  return entry && !entry.window.isDestroyed() ? entry : null
}

function showsSession(installationId: string, session: SessionInfo): boolean {
  if (!WINDOWLESS_MODES.has(session.mode)) return true
  return (
    sessionShownInWindow.has(installationId) &&
    sessionShownInWindow.get(installationId) === session.startedAt
  )
}

async function markPageStale(entry: ComfyWindowEntry): Promise<void> {
  const contents = entry.comfyView.webContents
  if (contents.isDestroyed()) return
  await settledWithin(
    contents.executeJavaScript(MARK_PAGE_STALE_SCRIPT),
    PAGE_ANSWER_TIMEOUT_MS,
    null
  )
}

async function showWindow(installationId: string, openAt?: string): Promise<boolean> {
  const session = _runningSessions.get(installationId)
  if (!session) return false
  const open = liveEntry(installationId)
  if (open && showsSession(installationId, session)) return true
  const installation = await installations.get(installationId)
  if (!installation || !_onLaunch) return false
  if (open?.comfyUrl) await markPageStale(open)
  _onLaunch({
    port: session.port,
    url: openAt ?? session.url,
    process: session.proc,
    installation,
    mode: 'window'
  })
  sessionShownInWindow.set(installationId, session.startedAt)
  return true
}

async function windowFor(
  installationId: string,
  openAt?: string
): Promise<ComfyWindowEntry | null> {
  if (!(await showWindow(installationId, openAt))) return null
  const giveUpAt = Date.now() + WINDOW_TIMEOUT_MS
  for (;;) {
    const entry = liveEntry(installationId)
    if (entry || Date.now() >= giveUpAt) return entry
    await pause(WINDOW_POLL_MS)
  }
}

function bringForward(entry: ComfyWindowEntry): void {
  if (entry.window.isMinimized()) entry.window.restore()
  maximizeIfPendingReveal(entry.window)
  entry.window.show()
  entry.window.focus()
  if (entry.activePanel !== 'progress') setActivePanel(entry.windowKey, 'comfy')
}

async function pageState(entry: ComfyWindowEntry): Promise<ComfyPageState> {
  const contents = entry.comfyView.webContents
  if (contents.isLoading() || !isComfyPage(contents.getURL(), entry.comfyUrl)) return 'starting'
  const state: unknown = await settledWithin<unknown>(
    contents.executeJavaScript(COMFY_STATE_SCRIPT),
    PAGE_ANSWER_TIMEOUT_MS,
    'starting'
  )
  return state === 'ready' || state === 'no-workflow' ? state : 'starting'
}

async function loadWorkflow(entry: ComfyWindowEntry, script: string): Promise<boolean> {
  const opened: unknown = await settledWithin<unknown>(
    entry.comfyView.webContents.executeJavaScript(script, true),
    LOAD_TIMEOUT_MS,
    false
  )
  return opened === true
}

async function loadInto(
  installationId: string,
  script: string,
  scope?: CatalogWorkflowScope
): Promise<boolean> {
  const giveUpAt = Date.now() + READY_TIMEOUT_MS
  let withoutWorkflowSince: number | null = null
  while (Date.now() < giveUpAt && (!scope || scope.isCurrent())) {
    const entry = liveEntry(installationId)
    if (!entry || entry.comfyView.webContents.isDestroyed()) return false
    const state = await pageState(entry)
    withoutWorkflowSince = state === 'no-workflow' ? (withoutWorkflowSince ?? Date.now()) : null
    const waitedForWorkflow =
      withoutWorkflowSince !== null && Date.now() - withoutWorkflowSince >= NO_WORKFLOW_GRACE_MS
    if (state === 'ready' || waitedForWorkflow) {
      if (scope && !scope.isCurrent()) return false
      return loadWorkflow(entry, script)
    }
    await pause(READY_POLL_MS)
  }
  return false
}

interface CatalogPlacement {
  scope: CatalogWorkflowScope
  where: 'local' | 'cloud'
}

async function placeCatalogWindow(
  entry: ComfyWindowEntry,
  installationId: string,
  { scope, where }: CatalogPlacement
): Promise<CatalogWorkflowScope | null> {
  if (where !== 'cloud') return scope
  const stillOwned = claimWindowForWorkspace(installationId)
  const owned = { ...scope, isCurrent: () => scope.isCurrent() && stillOwned() }
  const synced = await syncCloudWindowWorkspace(entry, { pickerWorkspaceId: scope.workspaceId })
  return synced && owned.isCurrent() ? owned : null
}

async function openScriptIn(
  target: Target,
  script: string,
  catalog?: CatalogPlacement
): Promise<ComfyDesktopOpenInComfy> {
  if ('error' in target) return { opened: false, error: target.error }
  const entry = await windowFor(target.id)
  if (!entry) return { opened: false, error: i18n.t('apps.local.openNoWindow') }
  if (catalog && !catalog.scope.isCurrent()) {
    return { opened: false, error: i18n.t('workflowLaunch.openFailed') }
  }
  const scope = catalog ? await placeCatalogWindow(entry, target.id, catalog) : undefined
  if (scope === null) return { opened: false, error: i18n.t('workflowLaunch.openFailed') }
  bringForward(entry)
  if (await loadInto(target.id, script, scope)) return { opened: true }
  if (scope && !scope.isCurrent()) {
    return { opened: false, error: i18n.t('workflowLaunch.openFailed') }
  }
  return { opened: false, error: i18n.t('apps.local.openNotTaken') }
}

async function openIn(
  page: WebContents | null,
  request: OpenRequest
): Promise<ComfyDesktopOpenInComfy> {
  const target =
    request.where === 'local' ? await localTarget(page, request.build) : await cloudTarget()
  return openScriptIn(target, openWorkflowScript(request))
}

export type WorkflowPlace = { where: 'cloud' } | { where: 'local'; build: string }

async function openGraphIn(
  place: WorkflowPlace,
  graph: Record<string, unknown>,
  name: string
): Promise<ComfyDesktopOpenInComfy> {
  const target =
    place.where === 'local' ? await localTarget(null, place.build) : await cloudTarget()
  return openScriptIn(target, openGraphScript(graph, workflowName(name)))
}

export async function openSavedWorkflow(
  place: WorkflowPlace,
  savedPath: string,
  scope: CatalogWorkflowScope
): Promise<CatalogWorkflowLaunch> {
  try {
    const target =
      place.where === 'local'
        ? await localTarget(null, place.build, scope)
        : await cloudTarget(scope)
    if ('startWindowClosed' in target) return { opened: false, error: '', dismissed: true }
    return await openScriptIn(target, openPersistedWorkflowScript(savedPath), {
      scope,
      where: place.where
    })
  } catch {
    return { opened: false, error: i18n.t('apps.local.openNotTaken') }
  }
}

export async function openEmbeddedWorkflow(
  place: WorkflowPlace,
  workflow: EmbeddedWorkflow,
  name: string
): Promise<ComfyDesktopOpenInComfy> {
  try {
    if (workflow.format === 'graph') return await openGraphIn(place, workflow.data, name)
    const request = readOpenRequest({ prompt: workflow.data, name, ...place })
    if (typeof request === 'string') return { opened: false, error: refusalText(request) }
    return await openIn(null, request)
  } catch {
    return { opened: false, error: i18n.t('apps.local.openNotTaken') }
  }
}

function catalogScript(request: WorkflowRequest): string {
  return 'graph' in request
    ? openGraphScript(request.graph, request.name)
    : openWorkflowScript(request)
}

export async function openCatalogInComfy(
  page: WebContents,
  request: WorkflowRequest,
  scope: CatalogWorkflowScope
): Promise<CatalogWorkflowLaunch> {
  try {
    const target =
      request.where === 'local'
        ? await localTarget(page, request.build, scope)
        : await cloudTarget(scope)
    if ('startWindowClosed' in target) return { opened: false, error: '', dismissed: true }
    return await openScriptIn(target, catalogScript(request), { scope, where: request.where })
  } catch {
    return { opened: false, error: i18n.t('workflowLaunch.openFailed') }
  }
}

function deploymentPageUrl(comfyUrl: string, workspaceId: string, deploymentId: string): string {
  const url = new URL(comfyUrl)
  url.searchParams.set('workspace', workspaceId)
  url.searchParams.set('deployment', deploymentId)
  return url.href
}

async function cloudInstallation(workspaceId: string): Promise<InstallationRecord | undefined> {
  return (await installations.list()).find(
    (installation) =>
      isUsableCloud(installation) && isInstallationInWorkspace(installation, workspaceId)
  )
}

type DeploymentLaunch = 'launched' | 'already-running' | 'cancelled' | 'superseded'

const deploymentLaunches = new Map<string, Promise<DeploymentLaunch>>()

async function launchCloudAtOnce(
  inst: InstallationRecord,
  workspaceId: string,
  deploymentId: string
): Promise<DeploymentLaunch> {
  if (_hasActiveLaunch(inst.id)) await otherLaunchSettled(inst.id)
  if (_runningSessions.has(inst.id)) return 'already-running'
  const result = await launchQuietly(inst, {
    pickerWorkspaceId: workspaceId,
    cloudDeploymentId: deploymentId
  })
  if (result.cancelled) return 'cancelled'
  if (!_runningSessions.has(inst.id)) return 'already-running'
  return result.ok && result.cloudDeploymentId !== deploymentId ? 'superseded' : 'launched'
}

async function launchCloudAt(
  inst: InstallationRecord,
  workspaceId: string,
  deploymentId: string
): Promise<DeploymentLaunch> {
  const pending = deploymentLaunches.get(inst.id)
  if (pending) {
    await pending
    return 'already-running'
  }
  const launch = launchCloudAtOnce(inst, workspaceId, deploymentId).finally(() =>
    deploymentLaunches.delete(inst.id)
  )
  deploymentLaunches.set(inst.id, launch)
  return launch
}

function workspaceLaunchUrl(launchUrl: string, workspaceId: string): string {
  const url = new URL(launchUrl)
  url.searchParams.set('workspace', workspaceId)
  return url.href
}

type LeaveOutcome = 'left' | 'stayed' | 'failed' | 'superseded'

function refusedLeaving(entry: ComfyWindowEntry): boolean {
  return entry.leaveConsent === 'refused'
}

export function attachmentOf(entry: ComfyWindowEntry): () => boolean {
  const contents = entry.comfyView.webContents
  const installationId = entry.installationId
  const comfyUrl = entry.comfyUrl
  return () =>
    !entry.window.isDestroyed() &&
    !contents.isDestroyed() &&
    entry.comfyView.webContents === contents &&
    entry.installationId === installationId &&
    entry.comfyUrl === comfyUrl
}

async function leaveForDeployment(
  entry: ComfyWindowEntry,
  deploymentUrl: string
): Promise<LeaveOutcome> {
  const stillAttached = attachmentOf(entry)
  entry.leaveConsent = 'ask'
  try {
    const navigation = await navigatorFor(entry).open(deploymentUrl)
    if (navigation === 'superseded' || !stillAttached()) return 'superseded'
    return 'left'
  } catch {
    if (!stillAttached()) return 'superseded'
    return refusedLeaving(entry) ? 'stayed' : 'failed'
  } finally {
    entry.leaveConsent = null
  }
}

let deploymentOpenQueue: Promise<unknown> = Promise.resolve()

function oneOpenAtATime<T>(task: () => Promise<T>): Promise<T> {
  const next = deploymentOpenQueue.then(task, task)
  deploymentOpenQueue = next.catch(() => undefined)
  return next
}

async function moveOpenWindowToDeployment(
  inst: InstallationRecord,
  entry: ComfyWindowEntry,
  launchUrl: string,
  workspaceId: string,
  deploymentId: string,
  deploymentTitle: string | null,
  savedPick: EarlierDeploymentPick
): Promise<LeaveOutcome> {
  const outcome = await leaveForDeployment(
    entry,
    deploymentPageUrl(launchUrl, workspaceId, deploymentId)
  )
  if (outcome === 'superseded') return outcome
  if (outcome === 'stayed') {
    await restoreCloudDeploymentPick(inst, launchUrl, workspaceId, savedPick)
    return outcome
  }
  entry.comfyUrl = workspaceLaunchUrl(launchUrl, workspaceId)
  setTitleOverride(entry, deploymentTitle, inst.name)
  return outcome
}

type DeploymentWindow = LeaveOutcome | 'opened' | 'no-window'

async function showDeploymentInCloudWindow(
  inst: InstallationRecord,
  launchUrl: string,
  workspaceId: string,
  deploymentId: string,
  deploymentTitle: string | null,
  savedPick: EarlierDeploymentPick
): Promise<DeploymentWindow> {
  const windowWasOpen = liveEntry(inst.id) !== null
  const entry = await windowFor(inst.id, deploymentPageUrl(launchUrl, workspaceId, deploymentId))
  if (!entry) return 'no-window'
  bringForward(entry)
  if (windowWasOpen) {
    return moveOpenWindowToDeployment(
      inst,
      entry,
      launchUrl,
      workspaceId,
      deploymentId,
      deploymentTitle,
      savedPick
    )
  }
  entry.comfyUrl = workspaceLaunchUrl(launchUrl, workspaceId)
  setTitleOverride(entry, deploymentTitle, inst.name)
  return 'opened'
}

async function openDeploymentInCloudWindow(
  inst: InstallationRecord,
  launchUrl: string,
  workspaceId: string,
  deploymentId: string,
  deploymentTitle: string | null
): Promise<boolean> {
  const savedPick = await savedCloudDeploymentPick(inst, launchUrl, workspaceId)
  const picked =
    savedPick !== UNREADABLE_PICK &&
    (await presetCloudDeploymentPick(inst, launchUrl, workspaceId, deploymentId))
  const shown = await showDeploymentInCloudWindow(
    inst,
    launchUrl,
    workspaceId,
    deploymentId,
    deploymentTitle,
    savedPick
  )
  if (picked && shown !== 'stayed') {
    await rememberDesktopDeploymentPick(inst, launchUrl, workspaceId, deploymentId, savedPick)
  }
  return shown !== 'no-window'
}

export function openCloudDeployment(
  workspaceId: string,
  deploymentId: string,
  deploymentTitle: string | null = null
): Promise<boolean> {
  return oneOpenAtATime(() => openCloudDeploymentNow(workspaceId, deploymentId, deploymentTitle))
}

async function openCloudDeploymentNow(
  workspaceId: string,
  deploymentId: string,
  deploymentTitle: string | null
): Promise<boolean> {
  try {
    const inst = await cloudInstallation(workspaceId)
    if (!inst) return false
    const launch = await launchCloudAt(inst, workspaceId, deploymentId)
    if (launch === 'cancelled') return true
    if (launch === 'superseded') {
      const entry = liveEntry(inst.id)
      if (entry) bringForward(entry)
      return true
    }
    const launchedAtDeployment = launch === 'launched'
    const session = _runningSessions.get(inst.id)
    const launchUrl = session?.url
    if (!launchUrl) return false
    if (!isTrustedCloudUrl(launchUrl)) return launchedAtDeployment
    if (!launchedAtDeployment)
      return await openDeploymentInCloudWindow(
        inst,
        launchUrl,
        workspaceId,
        deploymentId,
        deploymentTitle
      )
    const entry = await windowFor(inst.id, deploymentPageUrl(launchUrl, workspaceId, deploymentId))
    if (!entry) return false
    bringForward(entry)
    entry.comfyUrl = launchUrl
    setTitleOverride(entry, deploymentTitle, inst.name)
    return true
  } catch {
    return false
  }
}

export async function refreshModelListsIn(installationId: string): Promise<boolean> {
  const entry = liveEntry(installationId)
  if (!entry) return false
  const contents = entry.comfyView.webContents
  if (contents.isDestroyed() || !isComfyPage(contents.getURL(), entry.comfyUrl)) return false
  const refreshed: unknown = await settledWithin<unknown>(
    contents.executeJavaScript(REFRESH_MODEL_LISTS_SCRIPT, true),
    LOAD_TIMEOUT_MS,
    false
  )
  return refreshed === true
}

export function updateRunGateIn(installationId: string, state: RunGateState): void {
  const entry = liveEntry(installationId)
  if (!entry) return
  const contents = entry.comfyView.webContents
  if (contents.isDestroyed() || !isComfyPage(contents.getURL(), entry.comfyUrl)) return
  contents.executeJavaScript(runGateScript(state)).catch(() => {})
}

export async function openInComfy(
  page: WebContents,
  raw: unknown
): Promise<ComfyDesktopOpenInComfy> {
  const request = readOpenRequest(raw)
  if (typeof request === 'string') return { opened: false, error: refusalText(request) }
  try {
    return await openIn(page, request)
  } catch {
    return { opened: false, error: i18n.t('apps.local.openNotTaken') }
  }
}

export function _resetForTest(): void {
  sessionShownInWindow.clear()
  cloudLaunches.clear()
  deploymentLaunches.clear()
  _resetWorkspaceClaimsForTest()
}
