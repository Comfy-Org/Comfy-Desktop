import type { WebContents } from 'electron'
import type { ComfyDesktopOpenInComfy } from '../../types/comfyDesktopBridge'
import type { CatalogWorkflowFile, CatalogWorkflowTarget } from '../../types/ipc'
import { PERSONAL_WORKSPACE_ID } from '../../shared/workspaces'
import { catalogBuildRefusal, type CatalogBuildRules } from '../apps/catalogBuild'
import { usableLocalBuilds } from '../apps/localBuild'
import { openCatalogInComfy, refreshModelListsIn, updateRunGateIn } from '../apps/openInComfy'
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
import {
  catalogWorkflowInputs,
  catalogWorkflowModels,
  knownDownloadBytes,
  modelKey
} from './workflowNeeds'
import { endGateDownload, noteGateDownload } from './runGate'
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

type DownloadStart = { failure: string } | { started: true }

function downloadTaskId(id: string, build: string): string {
  return `catalog-workflow:${id}:${build}`
}

async function refuseModelsInto(build: string, rules: CatalogBuildRules): Promise<string | null> {
  const local = (await usableLocalBuilds()).find((candidate) => candidate.id === build)
  return local ? catalogBuildRefusal(local, rules) : t('apps.local.openUnknownBuild')
}

function failureOf(summary: TemplateDownloadSummary): string {
  return summary.error === DISK_SPACE_ERROR
    ? t('workflowLaunch.noDiskSpace')
    : t('workflowLaunch.downloadFailed')
}

type InputsPlaced = { failure: string } | { downloaded: boolean }

async function downloadInputs(
  installation: InstallationRecord,
  inputs: TemplateInputAsset[]
): Promise<InputsPlaced> {
  if (inputs.length === 0) return { downloaded: false }
  const placed = await downloadInputAssets(installation, inputs, () => {})
  const failed = placed.find(({ result }) => result === 'failed')
  if (failed) return { failure: t('workflowLaunch.inputDownloadFailed', { name: failed.filename }) }
  return { downloaded: placed.some(({ result }) => result === 'downloaded') }
}

async function startMissingModels(
  installation: InstallationRecord,
  { id, build, taskId = downloadTaskId(id, build) }: { id: string; build: string; taskId?: string },
  graph: Record<string, unknown>,
  models: TemplateModelDownload[],
  onEnd: (downloaded: boolean, summary: TemplateDownloadSummary) => void = () => {}
): Promise<DownloadStart> {
  if (models.length === 0) return { started: true }
  startTemplateDownloadTask(
    taskId,
    installation,
    id,
    await knownDownloadBytes(models),
    { sendOutput: () => {}, models, skipInputAssets: true },
    graph
  )
  const files = models.map(({ filename }) => filename)
  return new Promise((resolveStart) => {
    let started = false
    const stop = subscribeTemplateDownload(taskId, (summary) => {
      const transferring = summary.status === 'downloading' && summary.receivedBytes > 0
      if (!started && (transferring || summary.status === 'done')) {
        started = true
        resolveStart({ started: true })
      }
      if (started && !isTerminal(summary.status)) {
        const { receivedBytes, totalBytes } = summary
        updateRunGateIn(
          build,
          noteGateDownload(build, taskId, { files, receivedBytes, totalBytes })
        )
      }
      if (!isTerminal(summary.status)) return
      queueMicrotask(() => {
        stop()
        forgetTemplateDownload(taskId)
      })
      if (!started) resolveStart({ failure: failureOf(summary) })
      const downloaded = summary.status === 'done'
      void endModelDownload(build, taskId, downloaded).finally(() => onEnd(downloaded, summary))
    })
  })
}

async function endModelDownload(build: string, taskId: string, downloaded: boolean): Promise<void> {
  if (downloaded) await refreshModelListsIn(build)
  const gate = endGateDownload(build, taskId, downloaded)
  if (gate) updateRunGateIn(build, gate)
}

type MissingFiles = { failure: string } | { inputsDownloaded: boolean }

async function fetchMissingFiles(
  id: string,
  build: string,
  graph: Record<string, unknown>,
  isCurrent: () => boolean
): Promise<MissingFiles> {
  const installation = await installations.get(build)
  if (!installation) return { failure: t('workflowLaunch.openFailed') }
  const wantedInputs = catalogWorkflowInputs(graph)
  const [models, inputs] = await Promise.all([
    missingModelFiles(build, catalogWorkflowModels(graph)),
    missingInputFiles(build, wantedInputs)
  ])
  const placed = await downloadInputs(installation, inputs ?? wantedInputs)
  if ('failure' in placed) return placed
  if (!isCurrent()) return { failure: t('workflowLaunch.openFailed') }
  const started = await startMissingModels(installation, { id, build }, graph, models)
  if ('failure' in started) return started
  return { inputsDownloaded: placed.downloaded }
}

interface CatalogLaunch {
  workflow: NonNullable<ReturnType<typeof listedWorkflow>>
  target: CatalogWorkflowTarget
  workspaceId: string
  downloadMissing: boolean
}

const launchesUnderWay = new WeakMap<WebContents, Map<string, Promise<ComfyDesktopOpenInComfy>>>()

function launchKey({ workflow, target, workspaceId, downloadMissing }: CatalogLaunch): string {
  return JSON.stringify([
    workflow.card.id,
    target.where === 'local' ? target.build : null,
    workspaceId,
    downloadMissing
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
    if (graph && target.where === 'local' && downloadMissing) {
      const refusal = await refuseModelsInto(target.build, scope)
      if (refusal) return { opened: false, error: refusal }
      const files = await fetchMissingFiles(workflow.card.id, target.build, graph, scope.isCurrent)
      if ('failure' in files) return { opened: false, error: files.failure }
      if (!scope.isCurrent()) return { opened: false, error: t('workflowLaunch.openFailed') }
      if (files.inputsDownloaded) await refreshModelListsIn(target.build)
      return await openCatalogInComfy(page, { ...target, graph, name }, scope)
    }
    if (graph) return await openCatalogInComfy(page, { ...target, graph, name }, scope)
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

type FileDownload =
  | { downloaded: true }
  | { downloaded: false; error: string }
  | { downloaded: false; cancelled: true }

const fileCancels = new Map<string, () => void>()

function fileTaskId(id: string, build: string, model: { directory: string; filename: string }) {
  return `${downloadTaskId(id, build)}:${modelKey(model)}`
}

function readFile(value: unknown): CatalogWorkflowFile | null {
  if (typeof value !== 'object' || value === null) return null
  const { kind, filename, directory } = value as Record<string, unknown>
  if (typeof filename !== 'string' || filename.length === 0) return null
  if (kind === 'input' && directory === undefined) return { kind, filename }
  return kind === 'model' && typeof directory === 'string' && directory.length > 0
    ? { kind, filename, directory }
    : null
}

function downloadModel(
  installation: InstallationRecord,
  id: string,
  build: string,
  graph: Record<string, unknown>,
  model: TemplateModelDownload
): Promise<FileDownload> {
  const taskId = fileTaskId(id, build, model)
  return new Promise((resolveDownload) => {
    const finish = (result: FileDownload): void => {
      fileCancels.delete(taskId)
      resolveDownload(result)
    }
    fileCancels.set(taskId, () => {
      cancelTemplateDownload(taskId)
      void endModelDownload(build, taskId, false).finally(() =>
        finish({ downloaded: false, cancelled: true })
      )
    })
    void startMissingModels(
      installation,
      { id, build, taskId },
      graph,
      [model],
      (downloaded, summary) =>
        finish(downloaded ? { downloaded } : { downloaded, error: failureOf(summary) })
    )
  })
}

export function cancelCatalogWorkflowFile(id: unknown, build: unknown, rawFile: unknown): void {
  const file = readFile(rawFile)
  if (typeof id !== 'string' || !isBuildId(build) || file?.kind !== 'model') return
  fileCancels.get(fileTaskId(id, build, file))?.()
}

async function downloadOneFile(
  build: string,
  workflow: CatalogLaunch['workflow'],
  graph: Record<string, unknown>,
  file: CatalogWorkflowFile
): Promise<FileDownload> {
  const installation = await installations.get(build)
  if (!installation) return { downloaded: false, error: t('workflowLaunch.downloadFailed') }
  if (file.kind === 'input') {
    const inputs = catalogWorkflowInputs(graph).filter(({ filename }) => filename === file.filename)
    if (inputs.length === 0) return { downloaded: false, error: t('workflowLaunch.unavailable') }
    const placed = await downloadInputs(installation, inputs)
    if ('failure' in placed) return { downloaded: false, error: placed.failure }
    if (placed.downloaded) await refreshModelListsIn(build)
    return { downloaded: true }
  }
  const wanted = catalogWorkflowModels(graph).filter((model) => modelKey(model) === modelKey(file))
  if (wanted.length === 0) return { downloaded: false, error: t('workflowLaunch.unavailable') }
  const [missing] = await missingModelFiles(build, wanted)
  return missing
    ? downloadModel(installation, workflow.card.id, build, graph, missing)
    : { downloaded: true }
}

export async function downloadCatalogWorkflowFile(
  id: unknown,
  rawBuild: unknown,
  rawWorkspaceId: unknown,
  rawFile: unknown
): Promise<FileDownload> {
  const workflow = typeof id === 'string' ? listedWorkflow(id) : undefined
  const workspaceId = readWorkspaceId(rawWorkspaceId)
  const file = readFile(rawFile)
  if (!workflow?.card.canOpenLocal || !isBuildId(rawBuild) || !workspaceId || !file) {
    return { downloaded: false, error: t('workflowLaunch.unavailable') }
  }
  const refusal = await refuseModelsInto(rawBuild, {
    workspaceId,
    minComfyUIVersion: workflow.card.minComfyUIVersion
  })
  if (refusal) return { downloaded: false, error: refusal }
  const graph = workflow.editorGraphUrl
    ? await fetchEditorGraph(workflow.editorGraphUrl).catch(() => null)
    : null
  if (!graph) return { downloaded: false, error: t('workflowLaunch.downloadFailed') }
  return downloadOneFile(rawBuild, workflow, graph, file).catch(() => ({
    downloaded: false,
    error: t('workflowLaunch.downloadFailed')
  }))
}
