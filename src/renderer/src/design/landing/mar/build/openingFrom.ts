import { TEMPLATES, type Template } from '../../mock'
import { HUB_WORKFLOWS, hubTemplate } from '../explore/hubWorkflows'
import { needsFor, tplById } from '../templateModal/templateData'
import { templateDownloads, type TemplateDownload } from '../downloads/templateDownloads'

export const OPENING_COPY = {
  opening: (name: string): string => `Opening ${name}`,
  starting: 'Starting ComfyUI',
  about: (secs: number): string => `about ${secs} s`,
  startStep: 'Start ComfyUI',
  loadStep: 'Load the workflow',
  downloadStep: (n: number, done: string, total: string): string =>
    `Download ${n} ${n === 1 ? 'model' : 'models'} · ${done} of ${total} GB`,
  lookAround: 'You can look around while this finishes',
  paused: 'Paused. Resume it in Downloads',
  details: 'Details',
  hideDetails: 'Hide details',
  downloading: (n: number, pct: number): string =>
    `Downloading ${n} ${n === 1 ? 'model' : 'models'} · ${pct}% · Run unlocks when ${n === 1 ? "it's" : "they're"} done`,
  pausedBanner: (n: number, pct: number): string =>
    `${n === 1 ? 'Model download' : 'Models download'} paused at ${pct}% · Run unlocks when ${n === 1 ? "it's" : "they're"} done`,
  failedBanner: 'Model download failed · Run unlocks once it finishes',
  ready: 'Models ready. You can run it',
  view: 'View',
  waitingRun: 'Waiting for models to download'
} as const

export function templateByTitle(title: string | undefined): Template | undefined {
  if (!title) return undefined
  const hub = HUB_WORKFLOWS.find((w) => w.title === title)
  return hub ? hubTemplate(hub) : TEMPLATES.find((t) => t.title === title)
}

export function modelsDownloadFor(
  workflow: string | undefined,
  instId: string | undefined
): TemplateDownload | undefined {
  if (!workflow || !instId) return undefined
  return templateDownloads.list.find(
    (d) => d.title === workflow && d.instId === instId && d.status !== 'cancelled'
  )
}

export function openingTemplate(
  workflow: string | undefined,
  instId: string | undefined
): Template | undefined {
  const d = modelsDownloadFor(workflow, instId)
  return (d && tplById(d.id)) ?? templateByTitle(workflow)
}

export const holdsRun = (d: TemplateDownload | undefined): boolean =>
  !!d && (d.status === 'downloading' || d.status === 'paused' || d.status === 'failed')

export function modelCountOf(d: TemplateDownload): number {
  const t = tplById(d.id)
  return Math.max(1, t ? needsFor(t).length : 1)
}
