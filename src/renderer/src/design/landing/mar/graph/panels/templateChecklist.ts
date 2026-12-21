import type { ProtoInstance, Template } from '../../../mock'
import type { ModelReq } from '../../../fit'
import { fmtGb, needsFor, type Target } from '../../templateModal/templateData'
import { worstTone, type CheckTone } from '../../templateModal/checkTone'
import { fileRowsOf, type TemplateDownload } from '../../downloads/templateDownloads'
import { manualForTemplate, manualModels } from '../missingModels'

export type ModelRowState =
  | 'installed'
  | 'cloud'
  | 'toDownload'
  | 'queued'
  | 'downloading'
  | 'failed'
  | 'manual'
  | 'offline'

export interface ModelRow {
  name: string
  folder: string
  size: string
  gb: number
  state: ModelRowState
  progress: number
}

const FOLDERS: [RegExp, string][] = [
  [/vae/i, 'VAE'],
  [/clip|text_encoder|t5|qwen_2|umt5/i, 'Text encoders'],
  [/lora/i, 'LoRAs'],
  [/upscale|seedvr/i, 'Upscale models']
]

const folderOf = (name: string): string =>
  FOLDERS.find(([re]) => re.test(name))?.[1] ?? 'Diffusion models'

const HERE_STATES: Target['state'][] = ['running', 'ready', 'repair', 'media']

export function modelsHere(target: Target | undefined): boolean {
  const s = target?.state
  if (!s) return false
  if (HERE_STATES.includes(s)) return true
  if (s === 'update' || s === 'nodes') return !target.fetch
  return s === 'memory' && target.cost === 'May fail'
}

function fileState(d: TemplateDownload, name: string): Pick<ModelRow, 'state' | 'progress'> {
  const row = fileRowsOf(d).find((r) => r.name === name)
  if (!row) return { state: 'toDownload', progress: 0 }
  if (row.status === 'done') return { state: 'installed', progress: 1 }
  if (row.status === 'failed') return { state: 'failed', progress: row.progress }
  if (row.status === 'pending') return { state: 'queued', progress: 0 }
  return { state: 'downloading', progress: row.progress }
}

const rowOf = (m: ModelReq, at: Pick<ModelRow, 'state' | 'progress'>): ModelRow => ({
  name: m.name,
  folder: folderOf(m.name),
  size: m.size,
  gb: m.gb,
  ...at
})

export function modelRowsFor(
  t: Template,
  inst: ProtoInstance,
  target: Target | undefined,
  download: TemplateDownload | undefined
): ModelRow[] {
  const models = needsFor(t)
  if (inst.kind === 'cloud') return models.map((m) => rowOf(m, { state: 'cloud', progress: 1 }))
  const live = download && download.instId === inst.id ? download : undefined
  const base = models.map((m) => {
    if (live) return rowOf(m, fileState(live, m.name))
    if (modelsHere(target)) return rowOf(m, { state: 'installed', progress: 1 })
    if (target?.state === 'offline') return rowOf(m, { state: 'offline', progress: 0 })
    return rowOf(m, { state: 'toDownload', progress: 0 })
  })
  const manual = manualForTemplate(t.id).map((m) =>
    rowOf(m, {
      state: manualModels.imported.has(m.name) ? 'installed' : 'manual',
      progress: 0
    })
  )
  return [...manual, ...base]
}

interface SummaryPart {
  id: string
  text: string
  tone: CheckTone
}

const plural = (n: number, one: string, many: string): string => `${n} ${n === 1 ? one : many}`

const COUNTED: { state: ModelRowState; tone: CheckTone; text: (n: number) => string }[] = [
  {
    state: 'offline',
    tone: 'block',
    text: (n) => `${n} ${n === 1 ? 'needs' : 'need'} a connection`
  },
  {
    state: 'manual',
    tone: 'warn',
    text: (n) => `${n} ${n === 1 ? 'needs' : 'need'} to be added manually`
  },
  {
    state: 'failed',
    tone: 'warn',
    text: (n) => plural(n, 'download failed', 'downloads failed')
  },
  { state: 'downloading', tone: 'info', text: (n) => `${n} downloading` },
  { state: 'toDownload', tone: 'info', text: (n) => `${n} to download` }
]

const TARGET_PARTS: Partial<Record<Target['state'], SummaryPart>> = {
  disk: { id: 'disk', text: 'not enough space', tone: 'block' },
  gated: { id: 'gated', text: 'licence first', tone: 'warn' }
}

export interface ModelsSummary {
  title: string
  tone: CheckTone
  parts: SummaryPart[]
  attention: boolean
}

export function summarizeModels(rows: ModelRow[], target: Target | undefined): ModelsSummary {
  const total = rows.reduce((n, r) => n + r.gb, 0)
  const title = `${plural(rows.length, 'model', 'models')} · ${fmtGb(total)}`
  const count = (s: ModelRowState): number =>
    rows.filter((r) => r.state === s || (s === 'downloading' && r.state === 'queued')).length
  const counted = COUNTED.filter((c) => count(c.state) > 0).map((c) => ({
    id: c.state,
    text: c.text(count(c.state)),
    tone: c.tone
  }))
  const extra = target && counted.length ? TARGET_PARTS[target.state] : undefined
  const parts = extra ? [extra, ...counted] : counted
  if (!parts.length) {
    const word = rows.every((r) => r.state === 'cloud') ? 'ready on Cloud' : 'installed'
    return { title, tone: 'ok', parts: [{ id: 'ok', text: word, tone: 'ok' }], attention: false }
  }
  const tone = worstTone(
    parts.map((p) => p.tone),
    'info'
  )
  return {
    title,
    tone,
    parts,
    attention: tone === 'warn' || tone === 'block' || count('downloading') > 0
  }
}

export const remainingGb = (rows: ModelRow[]): number =>
  rows
    .filter((r) => ['toDownload', 'failed', 'queued', 'downloading'].includes(r.state))
    .reduce((n, r) => n + r.gb * (1 - r.progress), 0)
