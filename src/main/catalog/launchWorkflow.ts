import crypto from 'node:crypto'
import type { WebContents } from 'electron'
import type {
  CatalogWorkflowFile,
  CatalogWorkflowFileDownload,
  CatalogWorkflowFileProgress,
  CatalogWorkflowLaunch,
  CatalogWorkflowTarget
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { TemplateSearchPromptPrefill } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'
import { PERSONAL_WORKSPACE_ID } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { catalogBuildRefusal, type CatalogBuildRules } from '../apps/catalogBuild'
import { usableLocalBuilds } from '../apps/localBuild'
import { openCatalogInComfy, refreshModelListsIn, updateRunGateIn } from '../apps/openInComfy'
import {
  isBuildId,
  sanitizePromptPrefill,
  sanitizeWorkflowLoadAttribution,
  workflowNameFromTitle,
  type WorkflowLoadAttribution
} from '../apps/openRequest'
import { getCloudSession } from '../devplatform/session'
import * as installations from '../installations'
import { t } from '../lib/i18n'
import { getDiskSpace } from '../lib/disk'
import { huggingFaceSession } from '../lib/huggingFaceSession'
import {
  getModelsBaseDir,
  missingModelFiles,
  resolveDownloadContextById
} from '../lib/modelDownloadPaths'
import {
  DISK_SPACE_ERROR,
  isTerminal,
  type TemplateDownloadSummary
} from '../sources/standalone/templateDownloadCore'
import {
  DISK_HEADROOM,
  cancelTemplateDownload,
  forgetTemplateDownload,
  startTemplateDownloadTask,
  subscribeTemplateDownload
} from '../sources/standalone/templateDownloadTask'
import { downloadInputAssets, missingInputFiles } from '../sources/standalone/templateInputAssets'
import type { InstallationRecord } from '../installations'
import { fetchEditorGraph, isAuthoritativeGraphDenial } from './editorGraph'
import {
  catalogWorkflowInputs,
  catalogWorkflowModels,
  type TemplateInputAsset,
  type TemplateModelDownload
} from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import { gatedModels, knownDownloadBytes, modelKey } from './workflowNeeds'
import { endGateDownload, noteGateDownload, type GateOutcome } from './runGate'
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

function readOptions(value: unknown): {
  downloadMissing: boolean
  searchId?: string
  searchSessionId?: string
  openSource?: string
  promptPrefill?: TemplateSearchPromptPrefill
} {
  const options =
    typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
  const promptPrefill = sanitizePromptPrefill(options.promptPrefill)
  const sanitized = sanitizeWorkflowLoadAttribution({
    searchId: typeof options.searchId === 'string' ? options.searchId : undefined,
    searchSessionId:
      typeof options.searchSessionId === 'string' ? options.searchSessionId : undefined,
    openSource: typeof options.openSource === 'string' ? options.openSource : undefined,
    ...(promptPrefill && { promptPrefill })
  })
  return {
    downloadMissing: options.downloadMissing === true,
    ...(sanitized?.searchId && { searchId: sanitized.searchId }),
    ...(sanitized?.searchSessionId && { searchSessionId: sanitized.searchSessionId }),
    ...(sanitized?.openSource && { openSource: sanitized.openSource }),
    ...(sanitized?.promptPrefill && { promptPrefill: sanitized.promptPrefill })
  }
}

type DownloadStart = { failure: string } | { started: true }

function downloadTaskId(id: string, build: string): string {
  return `catalog-workflow:${id}:${build}`
}

async function refuseModelsInto(build: string, rules: CatalogBuildRules): Promise<string | null> {
  const local = (await usableLocalBuilds()).find((candidate) => candidate.id === build)
  return local ? catalogBuildRefusal(local, rules) : t('apps.local.openUnknownBuild')
}

function failureOf(
  summary: TemplateDownloadSummary,
  otherwise = t('workflowLaunch.downloadFailed')
): string {
  if (summary.error === DISK_SPACE_ERROR) return t('workflowLaunch.noDiskSpace')
  return summary.gated ? t('workflowLaunch.gatedDownloadFailed') : otherwise
}

function gatedRefusal(count: number): string {
  return count === 1 ? t('workflowLaunch.gatedModel') : t('workflowLaunch.gatedModels', { count })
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
  {
    id,
    build,
    taskId = downloadTaskId(id, build),
    signal,
    onProgress = () => {}
  }: {
    id: string
    build: string
    taskId?: string
    signal?: AbortSignal
    onProgress?: (receivedBytes: number, totalBytes: number) => void
  },
  graph: Record<string, unknown>,
  models: TemplateModelDownload[],
  onEnd: (downloaded: boolean, summary: TemplateDownloadSummary) => void = () => {}
): Promise<DownloadStart> {
  if (models.length === 0) return { started: true }
  const totalBytes = await knownDownloadBytes(models)
  if (signal?.aborted) return { failure: t('workflowLaunch.downloadFailed') }
  startTemplateDownloadTask(
    taskId,
    installation,
    id,
    totalBytes,
    {
      sendOutput: () => {},
      models,
      skipInputAssets: true,
      huggingFaceSession: huggingFaceSession()
    },
    graph
  )
  const files = models.map(({ directory, filename }) => ({ directory, filename }))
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
        onProgress(receivedBytes, totalBytes)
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
      void endModelDownload(build, taskId, outcomeOf(summary)).finally(() =>
        onEnd(downloaded, summary)
      )
    })
  })
}

function outcomeOf(summary: TemplateDownloadSummary): GateOutcome {
  if (summary.status === 'done') return 'downloaded'
  const cancelled =
    summary.status === 'cancelled' || (summary.status === 'error' && summary.cancelledInDownloads)
  return cancelled ? 'cancelled' : 'failed'
}

async function endModelDownload(
  build: string,
  taskId: string,
  outcome: GateOutcome
): Promise<void> {
  if (outcome === 'downloaded') await refreshModelListsIn(build)
  const gate = endGateDownload(build, taskId, outcome)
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
  const gated = await gatedModels(models)
  if (gated.length > 0) return { failure: gatedRefusal(gated.length) }
  if (!isCurrent()) return { failure: t('workflowLaunch.openFailed') }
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
  attribution: WorkflowLoadAttribution | null
}

const launchesUnderWay = new WeakMap<WebContents, Map<string, Promise<CatalogWorkflowLaunch>>>()

function launchKey({
  workflow,
  target,
  workspaceId,
  downloadMissing,
  attribution
}: CatalogLaunch): string {
  const prefillHash = attribution?.promptPrefill
    ? crypto
        .createHash('sha256')
        .update(JSON.stringify(attribution.promptPrefill))
        .digest('hex')
        .slice(0, 16)
    : null
  return JSON.stringify([
    workflow.card.id,
    target.where === 'local' ? target.build : null,
    workspaceId,
    downloadMissing,
    attribution?.searchId ?? null,
    attribution?.searchSessionId ?? null,
    attribution?.openSource ?? null,
    prefillHash
  ])
}

export async function launchCatalogWorkflow(
  page: WebContents,
  id: unknown,
  rawTarget: unknown,
  rawWorkspaceId: unknown,
  rawOptions?: unknown
): Promise<CatalogWorkflowLaunch> {
  const target = readTarget(rawTarget)
  const { downloadMissing, searchId, searchSessionId, openSource, promptPrefill } =
    readOptions(rawOptions)
  const workspaceId = readWorkspaceId(rawWorkspaceId)
  const workflow = typeof id === 'string' ? listedWorkflow(id) : undefined
  if (
    !target ||
    !workspaceId ||
    !workflow ||
    (target.where === 'local' ? !workflow.card.canOpenLocal : !workflow.card.canOpenCloud)
  ) {
    console.warn('[catalog-launch] unknown_or_disallowed_workflow', {
      id: typeof id === 'string' ? id : null,
      where: target?.where ?? null,
      hasTarget: Boolean(target),
      hasWorkspaceId: Boolean(workspaceId),
      foundWorkflow: Boolean(workflow),
      canOpenLocal: workflow?.card.canOpenLocal ?? false,
      canOpenCloud: workflow?.card.canOpenCloud ?? false
    })
    return { opened: false, error: t('workflowLaunch.openFailed') }
  }

  const resolvedTemplateName = workflow.templateName ?? workflow.card.templateName ?? undefined
  const attribution = sanitizeWorkflowLoadAttribution({
    searchId,
    searchSessionId,
    openSource,
    templateName: resolvedTemplateName,
    ...(promptPrefill && { promptPrefill })
  })
  const launch: CatalogLaunch = {
    workflow,
    target,
    workspaceId,
    downloadMissing,
    attribution
  }
  const key = launchKey(launch)
  const underWay = launchesUnderWay.get(page) ?? new Map<string, Promise<CatalogWorkflowLaunch>>()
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
  { workflow, target, workspaceId, downloadMissing, attribution }: CatalogLaunch
): Promise<CatalogWorkflowLaunch> {
  const session = getCloudSession()
  const subject = session.currentSubject()
  const scope = {
    workspaceId,
    minComfyUIVersion: workflow.card.minComfyUIVersion,
    isCurrent: () => !page.isDestroyed() && subject === session.currentSubject()
  }
  const name = workflowNameFromTitle(workflow.card.title, 'Catalog workflow')
  const attributionField = attribution ? { attribution } : {}
  try {
    if (
      (target.where === 'cloud' && !(await canOpenCloudWorkspace(workspaceId, session))) ||
      !scope.isCurrent()
    ) {
      return { opened: false, error: t('workflowLaunch.openFailed') }
    }
    let graphDenied = false
    const graph = workflow.editorGraphUrl
      ? await fetchEditorGraph(workflow.editorGraphUrl).catch((err: unknown) => {
          if (isAuthoritativeGraphDenial(err)) graphDenied = true
          console.warn('[catalog-launch] editor_graph_fetch_failed', {
            id: workflow.card.id,
            editorGraphUrl: workflow.editorGraphUrl,
            error: err instanceof Error ? err.message : String(err)
          })
          return null
        })
      : null
    if (!scope.isCurrent()) return { opened: false, error: t('workflowLaunch.openFailed') }
    if (graph && target.where === 'local' && downloadMissing) {
      const refusal = await refuseModelsInto(target.build, scope)
      if (refusal) return { opened: false, error: refusal }
      const files = await fetchMissingFiles(workflow.card.id, target.build, graph, scope.isCurrent)
      if ('failure' in files) return { opened: false, error: files.failure }
      if (!scope.isCurrent()) return { opened: false, error: t('workflowLaunch.openFailed') }
      if (files.inputsDownloaded) await refreshModelListsIn(target.build)
      return await openCatalogInComfy(page, { ...target, graph, name, ...attributionField }, scope)
    }
    if (graph) {
      return await openCatalogInComfy(page, { ...target, graph, name, ...attributionField }, scope)
    }
    if (!graphDenied && target.where === 'cloud' && workflow.cloudPrompt) {
      return await openCatalogInComfy(
        page,
        { ...target, prompt: workflow.cloudPrompt, name, ...attributionField },
        scope
      )
    }
    console.warn('[catalog-launch] no_graph_or_cloud_prompt', {
      id: workflow.card.id,
      where: target.where,
      editorGraphUrl: workflow.editorGraphUrl,
      ...(graphDenied ? { graphDenied: true } : {})
    })
    return { opened: false, error: t('workflowLaunch.openFailed') }
  } catch (err) {
    console.warn('[catalog-launch] unexpected_error', {
      id: workflow.card.id,
      where: target.where,
      error: err instanceof Error ? err.message : String(err)
    })
    return { opened: false, error: t('workflowLaunch.openFailed') }
  }
}

type FileDownload = CatalogWorkflowFileDownload

const CANCELLED: FileDownload = { downloaded: false, cancelled: true }

const fileCancels = new Map<string, Set<AbortController>>()

const diskReservations = new Map<
  string,
  { baseDir: string; bytesLeft: number; holders: Set<string> }
>()
const reservationOfTask = new Map<string, string>()

function reservationFor(taskId: string) {
  const key = reservationOfTask.get(taskId)
  return key === undefined ? undefined : diskReservations.get(key)
}

function releaseDiskFor(taskId: string): void {
  const key = reservationOfTask.get(taskId)
  if (key === undefined) return
  reservationOfTask.delete(taskId)
  const reservation = diskReservations.get(key)
  reservation?.holders.delete(taskId)
  if (reservation?.holders.size === 0) diskReservations.delete(key)
}

async function reserveDiskFor(
  installation: InstallationRecord,
  taskId: string,
  model: TemplateModelDownload
): Promise<boolean> {
  if (reservationOfTask.has(taskId)) return true
  const context = await resolveDownloadContextById(installation.id)
  const baseDir = context ? context.downloadBaseDir : getModelsBaseDir()
  const key = `${baseDir}\u0000${modelKey(model)}`
  const shared = diskReservations.get(key)
  if (shared) {
    shared.holders.add(taskId)
    reservationOfTask.set(taskId, key)
    return true
  }
  const bytes = await knownDownloadBytes([model])
  if (bytes <= 0) return true
  const free = await getDiskSpace(baseDir).then(
    (space) => space.free,
    () => Number.POSITIVE_INFINITY
  )
  const joined = diskReservations.get(key)
  if (joined) {
    joined.holders.add(taskId)
    reservationOfTask.set(taskId, key)
    return true
  }
  let reserved = 0
  for (const other of diskReservations.values()) {
    if (other.baseDir === baseDir) reserved += other.bytesLeft
  }
  if (free - reserved < bytes * DISK_HEADROOM) return false
  diskReservations.set(key, { baseDir, bytesLeft: bytes, holders: new Set([taskId]) })
  reservationOfTask.set(taskId, key)
  return true
}

function fileTaskId(id: string, build: string, model: CatalogWorkflowFile): string {
  return `${downloadTaskId(id, build)}:${modelKey(model)}`
}

function readFile(value: unknown): CatalogWorkflowFile | null {
  if (typeof value !== 'object' || value === null) return null
  const { filename, directory } = value as Record<string, unknown>
  return typeof filename === 'string' &&
    filename.length > 0 &&
    typeof directory === 'string' &&
    directory.length > 0
    ? { filename, directory }
    : null
}

interface FileTask {
  id: string
  build: string
  taskId: string
  signal: AbortSignal
  onPercent: (percent: number) => void
}

function downloadModel(
  installation: InstallationRecord,
  task: FileTask,
  graph: Record<string, unknown>,
  model: TemplateModelDownload
): Promise<FileDownload> {
  return new Promise((resolveDownload) => {
    let settled = false
    const finish = (result: FileDownload): void => {
      if (settled) return
      settled = true
      resolveDownload(result)
    }
    const { id, build, taskId, signal } = task
    signal.addEventListener('abort', () => {
      cancelTemplateDownload(taskId)
      void endModelDownload(build, taskId, 'cancelled').finally(() => finish(CANCELLED))
    })
    let shownPercent = -1
    const onProgress = (receivedBytes: number, totalBytes: number): void => {
      if (totalBytes <= 0) return
      const reservation = reservationFor(taskId)
      if (reservation) reservation.bytesLeft = Math.max(0, totalBytes - receivedBytes)
      const percent = Math.min(99, Math.floor((receivedBytes / totalBytes) * 100))
      if (percent === shownPercent) return
      shownPercent = percent
      task.onPercent(percent)
    }
    void startMissingModels(
      installation,
      { id, build, taskId, signal, onProgress },
      graph,
      [model],
      (downloaded, summary) =>
        finish(
          downloaded
            ? { downloaded }
            : outcomeOf(summary) === 'cancelled'
              ? CANCELLED
              : { downloaded, error: failureOf(summary, t('workflowLaunch.fileDownloadFailed')) }
        )
    )
  })
}

export function cancelCatalogWorkflowFile(id: unknown, build: unknown, rawFile: unknown): void {
  const file = readFile(rawFile)
  if (typeof id !== 'string' || !isBuildId(build) || !file) return
  for (const controller of fileCancels.get(fileTaskId(id, build, file)) ?? []) controller.abort()
}

async function downloadOneFile(
  workflow: NonNullable<ReturnType<typeof listedWorkflow>>,
  task: FileTask,
  workspaceId: string,
  file: CatalogWorkflowFile
): Promise<FileDownload> {
  const refusal = await refuseModelsInto(task.build, {
    workspaceId,
    minComfyUIVersion: workflow.card.minComfyUIVersion
  })
  if (task.signal.aborted) return CANCELLED
  if (refusal) return { downloaded: false, error: refusal }
  const graph = workflow.editorGraphUrl
    ? await fetchEditorGraph(workflow.editorGraphUrl).catch(() => null)
    : null
  if (task.signal.aborted) return CANCELLED
  if (!graph) return { downloaded: false, error: t('workflowLaunch.fileDownloadFailed') }
  const installation = await installations.get(task.build)
  if (task.signal.aborted) return CANCELLED
  if (!installation) return { downloaded: false, error: t('workflowLaunch.fileDownloadFailed') }
  const wanted = catalogWorkflowModels(graph).filter((model) => modelKey(model) === modelKey(file))
  if (wanted.length === 0)
    return { downloaded: false, error: t('workflowLaunch.fileDownloadFailed') }
  const [missing] = await missingModelFiles(task.build, wanted)
  if (task.signal.aborted) return CANCELLED
  if (!missing) return { downloaded: true }
  const gated = await gatedModels([missing])
  if (task.signal.aborted) return CANCELLED
  if (gated.length > 0) return { downloaded: false, error: t('workflowLaunch.gatedFile') }
  const fits = await reserveDiskFor(installation, task.taskId, missing)
  if (task.signal.aborted) return CANCELLED
  if (!fits) return { downloaded: false, error: t('workflowLaunch.noDiskSpace') }
  return downloadModel(installation, task, graph, missing)
}

export async function downloadCatalogWorkflowFile(
  id: unknown,
  rawBuild: unknown,
  rawWorkspaceId: unknown,
  rawFile: unknown,
  onProgress: (progress: CatalogWorkflowFileProgress) => void = () => {}
): Promise<FileDownload> {
  const workflow = typeof id === 'string' ? listedWorkflow(id) : undefined
  const workspaceId = readWorkspaceId(rawWorkspaceId)
  const file = readFile(rawFile)
  if (!workflow?.card.canOpenLocal || !isBuildId(rawBuild) || !workspaceId || !file) {
    return { downloaded: false, error: t('workflowLaunch.fileDownloadFailed') }
  }
  const taskId = fileTaskId(workflow.card.id, rawBuild, file)
  const controller = new AbortController()
  const controllers = fileCancels.get(taskId) ?? new Set<AbortController>()
  controllers.add(controller)
  fileCancels.set(taskId, controllers)
  const build = rawBuild
  const task: FileTask = {
    id: workflow.card.id,
    build,
    taskId,
    signal: controller.signal,
    onPercent: (percent) => onProgress({ id: workflow.card.id, build, ...file, percent })
  }
  try {
    return await downloadOneFile(workflow, task, workspaceId, file)
  } catch {
    return { downloaded: false, error: t('workflowLaunch.fileDownloadFailed') }
  } finally {
    controllers.delete(controller)
    if (controllers.size === 0 && fileCancels.get(taskId) === controllers) {
      fileCancels.delete(taskId)
      releaseDiskFor(taskId)
    }
  }
}
