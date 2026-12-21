import type { ModelReq } from '../../../fit'
import type { SNode } from '../canvasData'
import type { MissingModels } from '../missingModels'
import { manualModels, modelFolder } from '../missingModels'
import { fmtGb } from '../../templateModal/templateData'
import {
  fileRowsOf,
  modelDownloadFor,
  formatTimeLeft,
  percentOf,
  secsLeft,
  type TemplateDownload
} from '../../downloads/templateDownloads'

export type ModelRowStatus =
  | 'idle'
  | 'queued'
  | 'downloading'
  | 'paused'
  | 'failed'
  | 'done'
  | 'manual'
  | 'imported'

export interface ModelIssueRow {
  name: string
  size: string
  gb: number
  folder: string
  nodeId: string
  nodeTitle: string
  status: ModelRowStatus
  progress: number
}

export interface RunErrorRow {
  nodeId: string
  nodeTitle: string
  message: string
}

export interface CanvasIssues {
  models: ModelIssueRow[]
  errors: RunErrorRow[]
}

export type IssueTone = 'missing' | 'error'

export interface NodeIssue {
  tone: IssueTone
  label: string
}

const plural = (n: number, one: string, many = `${one}s`): string => `${n} ${n === 1 ? one : many}`

export const ISSUES_COPY = {
  panelTitle: 'Issues',
  toggle: 'Toggle the right panel',
  toggleWithIssues: (n: number): string => `Toggle the right panel · ${plural(n, 'issue')}`,
  seeIssues: 'See issues',
  showNode: 'Show node',
  dismiss: 'Dismiss',
  downloadAll: (size: string): string => `Download ${size}`,
  downloadAllShort: 'Download all',
  download: 'Download',
  pause: 'Pause',
  resume: 'Resume',
  cancel: 'Cancel',
  retry: 'Retry',
  downloaded: 'Downloaded',
  imported: 'Imported',
  findIt: 'Find it',
  haveIt: 'I have it',
  notOnKnownSite: 'Not on a known download site',
  usedBy: 'Used by',
  missingModelsSection: 'Missing models',
  runErrorsSection: 'Run errors',
  heroSetup: 'Setup required',
  heroBlocking: 'Blocking errors',
  heroNone: 'No issues',
  heroNoneHint: 'This workflow is ready to run.',
  footer: (models: boolean, errors: boolean): string =>
    [
      models ? 'Run unlocks when every missing model is here.' : '',
      errors ? 'Fix the node, then press Run. Run errors clear on the next run.' : ''
    ]
      .filter(Boolean)
      .join(' '),
  modelsTitle: (n: number, size: string): string =>
    size ? `${plural(n, 'model')} missing · ${size}` : `${plural(n, 'model')} missing`,
  oneModelMessage: (node: string, name: string): string =>
    `${node} needs ${name}. Download it to run this workflow.`,
  manyModelsMessage: (n: number, size: string): string =>
    `${plural(n, 'model')} can download now (${size}). Run unlocks when they're here.`,
  mixedMessage: (auto: number, size: string, manual: number): string =>
    `${plural(auto, 'model')} can download now (${size}). ${plural(manual, 'model')} ${manual === 1 ? "isn't" : "aren't"} on a known download site, so ${manual === 1 ? 'it needs' : 'they need'} you.`,
  manualOnlyMessage: (n: number): string =>
    `${plural(n, 'model')} ${n === 1 ? "isn't" : "aren't"} on a known download site. Find ${n === 1 ? 'it' : 'them'} or add ${n === 1 ? 'it' : 'them'} from your computer.`,
  downloadingTitle: (n: number, pct: number): string =>
    `Downloading ${plural(n, 'model')} · ${pct}%`,
  pausedTitle: (pct: number): string => `Download paused at ${pct}%`,
  failedTitle: "The download didn't finish",
  failedMessage: 'Check your connection, then try again. What downloaded so far is kept.',
  downloadingMessage: (eta: string, manual: number): string =>
    manual
      ? `${eta}. ${plural(manual, 'model')} still ${manual === 1 ? 'needs' : 'need'} you.`
      : `${eta}. Run unlocks when it's done.`,
  readyTitle: 'Models ready. You can run it',
  runErrorTitle: (node: string): string => `Run stopped at ${node}`,
  runErrorsTitle: (n: number): string => `Run stopped · ${plural(n, 'error')}`,
  mixedTitle: (n: number): string => `${plural(n, 'issue')} to fix before Run`,
  mixedIssuesMessage: 'Missing models and run errors. See them all in Issues.',
  runBlocked: (n: number): string => `${plural(n, 'model')} missing. Press Run to see what to fix`,
  runWaiting: 'Models are downloading. Press Run to see progress',
  nodeMissing: (n: number): string => (n === 1 ? 'Missing model' : `${n} missing models`),
  nodeDownloading: (pct: number): string => `Downloading model · ${pct}%`,
  nodeError: 'Error'
}

export function issueNodeFor(nodes: SNode[]): SNode | undefined {
  return nodes.find((n) => n.kind.startsWith('generate')) ?? nodes[0]
}

function liveModelDownload(templateId: string, model: string): TemplateDownload | undefined {
  const d = modelDownloadFor(templateId, model)
  return d && d.status !== 'cancelled' ? d : undefined
}

function autoStatus(
  m: ModelReq,
  d: TemplateDownload | undefined
): Pick<ModelIssueRow, 'status' | 'progress'> {
  if (!d || d.status === 'cancelled') return { status: 'idle', progress: 0 }
  if (d.status === 'done') return { status: 'done', progress: 1 }
  const row = fileRowsOf(d).find((r) => r.name === m.name)
  if (!row) return { status: d.status === 'failed' ? 'failed' : 'queued', progress: 0 }
  if (row.status === 'pending') return { status: 'queued', progress: 0 }
  if (row.status === 'cancelled') return { status: 'idle', progress: 0 }
  return { status: row.status, progress: row.progress }
}

export function modelRows(
  source: MissingModels,
  node: SNode | undefined,
  download: TemplateDownload | undefined
): ModelIssueRow[] {
  const base = (m: ModelReq): Omit<ModelIssueRow, 'status' | 'progress'> => ({
    name: m.name,
    size: m.size,
    gb: m.gb,
    folder: modelFolder(m.name),
    nodeId: node?.id ?? '',
    nodeTitle: node?.title ?? 'A node'
  })
  return [
    ...source.models.map((m) => ({
      ...base(m),
      ...autoStatus(m, download ?? liveModelDownload(source.template.id, m.name))
    })),
    ...source.manual.map((m) => ({
      ...base(m),
      status: (manualModels.imported.has(m.name) ? 'imported' : 'manual') as ModelRowStatus,
      progress: manualModels.imported.has(m.name) ? 1 : 0
    }))
  ]
}

export const isResolved = (r: ModelIssueRow): boolean =>
  r.status === 'done' || r.status === 'imported'

export const openModels = (rows: ModelIssueRow[]): ModelIssueRow[] =>
  rows.filter((r) => !isResolved(r))

export const sizeOf = (rows: ModelIssueRow[]): string =>
  rows.length ? fmtGb(rows.reduce((n, r) => n + r.gb, 0)) : ''

export function runErrorsOf(nodes: SNode[]): RunErrorRow[] {
  return nodes
    .filter((n) => n.state === 'error')
    .map((n) => ({ nodeId: n.id, nodeTitle: n.title, message: n.error ?? 'This node failed' }))
}

export function issueCount(issues: CanvasIssues): number {
  return openModels(issues.models).length + issues.errors.length
}

export function nodeIssueOf(
  nodeId: string,
  issues: CanvasIssues,
  download: TemplateDownload | undefined
): NodeIssue | undefined {
  const mine = openModels(issues.models).filter((r) => r.nodeId === nodeId)
  if (!mine.length) return undefined
  const live = mine.some((r) => r.status === 'downloading' || r.status === 'queued')
  if (live && download && !mine.some((r) => r.status === 'manual'))
    return { tone: 'missing', label: ISSUES_COPY.nodeDownloading(percentOf(download)) }
  return { tone: 'missing', label: ISSUES_COPY.nodeMissing(mine.length) }
}

export interface ToastCopy {
  tone: IssueTone | 'live' | 'ready'
  title: string
  message: string
  progress?: number
  canDownload: boolean
  downloadSize: string
  live?: 'downloading' | 'paused' | 'failed'
  errorNode?: string
}

export function toastCopy(
  issues: CanvasIssues,
  download: TemplateDownload | undefined
): ToastCopy | undefined {
  const open = openModels(issues.models)
  const idle = open.filter((r) => r.status === 'idle')
  const manual = open.filter((r) => r.status === 'manual')
  const auto = open.filter((r) => r.status !== 'manual')
  const live = auto.filter((r) => r.status !== 'idle')
  const errors = issues.errors
  const size = sizeOf(idle)
  const base = { canDownload: idle.length > 0, downloadSize: size }
  if (errors.length && open.length)
    return {
      ...base,
      tone: 'error',
      title: ISSUES_COPY.mixedTitle(errors.length + open.length),
      message: ISSUES_COPY.mixedIssuesMessage
    }
  if (errors.length) {
    const [first] = errors
    return {
      ...base,
      tone: 'error',
      title:
        errors.length === 1
          ? ISSUES_COPY.runErrorTitle(first!.nodeTitle)
          : ISSUES_COPY.runErrorsTitle(errors.length),
      message: first!.message,
      errorNode: first!.nodeId
    }
  }
  if (!open.length) return undefined
  if (live.length && download && download.status !== 'cancelled') {
    const pct = percentOf(download)
    const progress = pct / 100
    if (download.status === 'failed')
      return {
        ...base,
        tone: 'error',
        title: ISSUES_COPY.failedTitle,
        message: ISSUES_COPY.failedMessage,
        progress,
        live: 'failed'
      }
    if (download.status === 'paused')
      return {
        ...base,
        tone: 'live',
        title: ISSUES_COPY.pausedTitle(pct),
        message: ISSUES_COPY.downloadingMessage('Resume it when you are ready', manual.length),
        progress,
        live: 'paused'
      }
    const left = secsLeft(download)
    const eta = isFinite(left) ? formatTimeLeft(left) : 'Starting'
    return {
      ...base,
      tone: 'live',
      title: ISSUES_COPY.downloadingTitle(live.length, pct),
      message: ISSUES_COPY.downloadingMessage(eta, manual.length),
      progress,
      live: 'downloading'
    }
  }
  const title = ISSUES_COPY.modelsTitle(open.length, manual.length ? '' : size)
  let message = ISSUES_COPY.manualOnlyMessage(manual.length)
  if (manual.length && idle.length)
    message = ISSUES_COPY.mixedMessage(idle.length, size, manual.length)
  else if (idle.length === 1)
    message = ISSUES_COPY.oneModelMessage(idle[0]!.nodeTitle, idle[0]!.name)
  else if (idle.length) message = ISSUES_COPY.manyModelsMessage(idle.length, size)
  return { ...base, tone: 'missing', title, message }
}
