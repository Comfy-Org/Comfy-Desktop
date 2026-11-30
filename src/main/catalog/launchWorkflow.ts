import type { WebContents } from 'electron'
import type { ComfyDesktopOpenInComfy } from '../../types/comfyDesktopBridge'
import type { CatalogWorkflowDownload, CatalogWorkflowTarget } from '../../types/ipc'
import { PERSONAL_WORKSPACE_ID } from '../../shared/workspaces'
import { catalogBuildRefusal, type CatalogBuildRules } from '../apps/catalogBuild'
import { usableLocalBuilds } from '../apps/localBuild'
import { openCatalogInComfy } from '../apps/openInComfy'
import { isBuildId, workflowNameFromTitle } from '../apps/openRequest'
import { getCloudSession } from '../devplatform/session'
import * as installations from '../installations'
import { t } from '../lib/i18n'
import { missingModelFiles } from '../lib/modelDownloadPaths'
import {
  DISK_SPACE_ERROR,
  isTerminal,
  type TemplateDownloadSummary
} from '../sources/standalone/templateDownloadCore'
import {
  cancelTemplateDownload,
  forgetTemplateDownload,
  startTemplateDownloadTask,
  subscribeTemplateDownload
} from '../sources/standalone/templateDownloadTask'
import {
  downloadInputAssets,
  missingInputFiles,
  type TemplateInputAsset
} from '../sources/standalone/templateInputAssets'
import type { TemplateModelDownload } from '../sources/standalone/templateModels'
import type { InstallationRecord } from '../installations'
import { fetchEditorGraph } from './editorGraph'
import { catalogWorkflowInputs, catalogWorkflowModels, knownDownloadBytes } from './workflowNeeds'
import { listedWorkflow } from './workflows'

function readTarget(value: unknown): CatalogWorkflowTarget | null {
  if (typeof value !== 'object' || value === null) return null
  const { where, build } = value as { where?: unknown; build?: unknown }
  if (where === 'cloud' && build === undefined) return { where }
  return where === 'local' && isBuildId(build) ? { where, build } : null
}

function readWorkspaceId(value: unknown): string | null {
  if (typeof value !== 'string' || value.length > 128) return null
  return value.trim() === value && value.length > 0 ? value : null
}

async function canOpenCloudWorkspace(
  workspaceId: string,
  session: ReturnType<typeof getCloudSession>
): Promise<boolean> {
  if (workspaceId === PERSONAL_WORKSPACE_ID) return true
  const status = session.status()
  if (!status.signedIn) return false
  if (status.workspaceId === workspaceId) return true
  return (await session.listWorkspaces()).some(({ id }) => id === workspaceId)
}

function readOptions(value: unknown): { downloadMissing: boolean } {
  const options = typeof value === 'object' && value !== null ? value : {}
  return { downloadMissing: (options as { downloadMissing?: unknown }).downloadMissing === true }
}

type DownloadOutcome = { failure: string | null; downloaded: boolean } | 'cancelled'

const downloadCancels = new Map<string, Set<() => void>>()

function downloadTaskId(id: string, build: string): string {
  return `catalog-workflow:${id}:${build}`
}

export function cancelCatalogWorkflowDownload(id: unknown, build: unknown): boolean {
  if (typeof id !== 'string' || !isBuildId(build)) return false
  const cancels = downloadCancels.get(downloadTaskId(id, build))
  if (!cancels) return false
  for (const cancel of [...cancels]) cancel()
  return true
}

function cancelWith(taskId: string, cancel: () => void): () => void {
  const cancels = downloadCancels.get(taskId) ?? new Set<() => void>()
  downloadCancels.set(taskId, cancels)
  cancels.add(cancel)
  return () => {
    cancels.delete(cancel)
    if (cancels.size === 0 && downloadCancels.get(taskId) === cancels) {
      downloadCancels.delete(taskId)
    }
  }
}

async function refuseModelsInto(build: string, rules: CatalogBuildRules): Promise<string | null> {
  const local = (await usableLocalBuilds()).find((candidate) => candidate.id === build)
  return local ? catalogBuildRefusal(local, rules) : t('apps.local.openUnknownBuild')
}

type InputOutcome = { failure: string | null; downloaded: boolean; bytes: number } | 'cancelled'

async function downloadInputs(
  installation: InstallationRecord,
  inputs: TemplateInputAsset[],
  signal: AbortSignal,
  report: (receivedBytes: number) => void
): Promise<InputOutcome> {
  if (inputs.length === 0) return { failure: null, downloaded: false, bytes: 0 }
  if (signal.aborted) return 'cancelled'
  let bytes = 0
  report(bytes)
  const placed = await downloadInputAssets(installation, inputs, () => {}, {
    signal,
    onProgress: (receivedBytes) => {
      bytes = receivedBytes
      report(bytes)
    }
  })
  if (signal.aborted) return 'cancelled'
  const failed = placed.find(({ result }) => result === 'failed')
  if (failed) {
    return {
      failure: t('workflowLaunch.inputDownloadFailed', { name: failed.filename }),
      downloaded: false,
      bytes
    }
  }
  return { failure: null, downloaded: placed.some(({ result }) => result === 'downloaded'), bytes }
}

async function downloadModels(
  installation: InstallationRecord,
  taskId: string,
  id: string,
  graph: Record<string, unknown>,
  models: TemplateModelDownload[],
  bytes: number,
  signal: AbortSignal,
  report: (summary: TemplateDownloadSummary) => void
): Promise<DownloadOutcome> {
  if (models.length === 0) return { failure: null, downloaded: false }
  if (signal.aborted) return 'cancelled'
  startTemplateDownloadTask(
    taskId,
    installation,
    id,
    bytes,
    { sendOutput: () => {}, models, skipInputAssets: true },
    graph
  )
  return new Promise((resolve) => {
    const finish = (outcome: DownloadOutcome): void => {
      signal.removeEventListener('abort', cancel)
      queueMicrotask(() => {
        stop()
        forgetTemplateDownload(taskId)
      })
      resolve(outcome)
    }
    const cancel = (): void => {
      cancelTemplateDownload(taskId)
      finish('cancelled')
    }
    signal.addEventListener('abort', cancel, { once: true })
    const stop = subscribeTemplateDownload(taskId, (summary) => {
      const ended = isTerminal(summary.status)
      if (!ended || summary.status === 'done') report(summary)
      if (!ended) return
      if (summary.status === 'done') finish({ failure: null, downloaded: true })
      else if (summary.status === 'cancelled') finish('cancelled')
      else if (summary.error === DISK_SPACE_ERROR) {
        finish({ failure: t('workflowLaunch.noDiskSpace'), downloaded: false })
      } else finish({ failure: t('workflowLaunch.downloadFailed'), downloaded: false })
    })
  })
}

async function downloadMissingFiles(
  page: WebContents,
  id: string,
  build: string,
  graph: Record<string, unknown>
): Promise<DownloadOutcome> {
  const installation = await installations.get(build)
  if (!installation) return { failure: t('workflowLaunch.openFailed'), downloaded: false }
  const [models, inputs] = await Promise.all([
    missingModelFiles(build, catalogWorkflowModels(graph)),
    missingInputFiles(build, catalogWorkflowInputs(graph))
  ])
  if (models.length === 0 && inputs.length === 0) return { failure: null, downloaded: false }
  const taskId = downloadTaskId(id, build)
  const abort = new AbortController()
  const stopCancelling = cancelWith(taskId, () => abort.abort())
  const send = (receivedBytes: number, totalBytes: number): void => {
    if (page.isDestroyed()) return
    const progress: CatalogWorkflowDownload = {
      id,
      build,
      receivedBytes,
      totalBytes: Math.max(totalBytes, receivedBytes)
    }
    page.send('catalog:workflow-download', progress)
  }
  try {
    const [inputBytes, modelBytes] = await Promise.all([
      knownDownloadBytes(inputs),
      knownDownloadBytes(models)
    ])
    const fromInputs = await downloadInputs(installation, inputs, abort.signal, (received) =>
      send(received, inputBytes + modelBytes)
    )
    if (fromInputs === 'cancelled' || fromInputs.failure) return fromInputs
    const fromModels = await downloadModels(
      installation,
      taskId,
      id,
      graph,
      models,
      modelBytes,
      abort.signal,
      (summary) =>
        send(fromInputs.bytes + summary.receivedBytes, fromInputs.bytes + summary.totalBytes)
    )
    if (fromModels === 'cancelled' || fromModels.failure) return fromModels
    return { failure: null, downloaded: fromInputs.downloaded || fromModels.downloaded }
  } finally {
    stopCancelling()
  }
}

interface CatalogLaunch {
  workflow: NonNullable<ReturnType<typeof listedWorkflow>>
  target: CatalogWorkflowTarget
  workspaceId: string
  downloadMissing: boolean
}

const launchesUnderWay = new WeakMap<WebContents, Map<string, Promise<ComfyDesktopOpenInComfy>>>()

function launchKey({ workflow, target, workspaceId }: CatalogLaunch): string {
  return JSON.stringify([
    workflow.card.id,
    target.where === 'local' ? target.build : null,
    workspaceId
  ])
}

export async function launchCatalogWorkflow(
  page: WebContents,
  id: unknown,
  rawTarget: unknown,
  rawWorkspaceId: unknown,
  rawOptions?: unknown
): Promise<ComfyDesktopOpenInComfy> {
  const target = readTarget(rawTarget)
  const { downloadMissing } = readOptions(rawOptions)
  const workspaceId = readWorkspaceId(rawWorkspaceId)
  const workflow = typeof id === 'string' ? listedWorkflow(id) : undefined
  if (
    !target ||
    !workspaceId ||
    !workflow ||
    (target.where === 'local' ? !workflow.card.canOpenLocal : !workflow.card.canOpenCloud)
  ) {
    return { opened: false, error: t('workflowLaunch.unavailable') }
  }

  const launch = { workflow, target, workspaceId, downloadMissing }
  const key = launchKey(launch)
  const underWay = launchesUnderWay.get(page) ?? new Map<string, Promise<ComfyDesktopOpenInComfy>>()
  launchesUnderWay.set(page, underWay)
  const same = underWay.get(key)
  if (same) return same
  const opening = openListedWorkflow(page, launch).finally(() => {
    if (underWay.get(key) === opening) underWay.delete(key)
  })
  underWay.set(key, opening)
  return opening
}

async function openListedWorkflow(
  page: WebContents,
  { workflow, target, workspaceId, downloadMissing }: CatalogLaunch
): Promise<ComfyDesktopOpenInComfy> {
  const session = getCloudSession()
  const subject = session.currentSubject()
  const scope = {
    workspaceId,
    minComfyUIVersion: workflow.card.minComfyUIVersion,
    isCurrent: () => !page.isDestroyed() && subject === session.currentSubject()
  }
  const name = workflowNameFromTitle(workflow.card.title, 'Catalog workflow')
  try {
    if (
      (target.where === 'cloud' && !(await canOpenCloudWorkspace(workspaceId, session))) ||
      !scope.isCurrent()
    ) {
      return { opened: false, error: t('workflowLaunch.openFailed') }
    }
    const graph = workflow.editorGraphUrl
      ? await fetchEditorGraph(workflow.editorGraphUrl).catch(() => null)
      : null
    if (!scope.isCurrent()) return { opened: false, error: t('workflowLaunch.openFailed') }
    let refreshModels = false
    if (graph && target.where === 'local' && downloadMissing) {
      const refusal = await refuseModelsInto(target.build, scope)
      if (refusal) return { opened: false, error: refusal }
      const outcome = await downloadMissingFiles(page, workflow.card.id, target.build, graph)
      if (outcome === 'cancelled') {
        return { opened: false, error: t('workflowLaunch.downloadCancelled') }
      }
      if (outcome.failure) return { opened: false, error: outcome.failure }
      if (!scope.isCurrent()) return { opened: false, error: t('workflowLaunch.openFailed') }
      refreshModels = outcome.downloaded
    }
    if (graph) {
      return await openCatalogInComfy(page, { ...target, graph, name, refreshModels }, scope)
    }
    if (target.where === 'cloud' && workflow.cloudPrompt) {
      return await openCatalogInComfy(
        page,
        { ...target, prompt: workflow.cloudPrompt, name },
        scope
      )
    }
    return { opened: false, error: t('workflowLaunch.openFailed') }
  } catch {
    return { opened: false, error: t('workflowLaunch.openFailed') }
  }
}
