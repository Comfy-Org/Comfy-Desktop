import { reactive } from 'vue'
import type { Template } from '../../mock'
import type { ModelReq } from '../../fit'
import { instanceById } from '../../useProto'
import { isDownloaded, isModelDownloaded } from '../templateOpen/installed'
import { downloadFor, startDownload, startModelDownload } from '../downloads/templateDownloads'
import { SAVED_MISSING_FROM, needsFor, tplById } from '../templateModal/templateData'

export interface MissingModels {
  template: Template
  models: ModelReq[]
  manual: ModelReq[]
}

export const manualModels = reactive({ on: false, imported: new Set<string>() })

const MANUAL: Record<string, ModelReq[]> = {
  'krea-street': [{ name: 'street_grain_lora_v2.safetensors', size: '228 MB', gb: 0.22 }]
}

export const manualFor = (workflow: string): ModelReq[] =>
  manualModels.on ? (MANUAL[workflow] ?? []) : []

export const manualForTemplate = (templateId: string): ModelReq[] =>
  Object.entries(SAVED_MISSING_FROM)
    .filter(([, from]) => from === templateId)
    .flatMap(([workflow]) => manualFor(workflow))

const seen = reactive(new Set<string>())

const openedMissing = reactive<Record<string, string>>({})

export function openedWithMissing(t: Template): void {
  openedMissing[t.title] = t.id
}

const keyOf = (tabId: string, workflow: string): string => `${tabId}:${workflow}`

export function missingModelsOn(
  tabId: string,
  workflow: string,
  instId: string
): MissingModels | undefined {
  const from = SAVED_MISSING_FROM[workflow] ?? openedMissing[workflow]
  const template = from ? tplById(from) : undefined
  if (!template || seen.has(keyOf(tabId, workflow))) return undefined
  if (instanceById(instId)?.kind !== 'local' || isDownloaded(template.id, instId)) return undefined
  const live = downloadFor(template.id)
  if (live && live.status !== 'cancelled') return undefined
  const models = needsFor(template).filter((m) => !isModelDownloaded(template.id, m.name, instId))
  return { template, models, manual: manualFor(workflow) }
}

export function closeMissingModels(tabId: string, workflow: string): void {
  seen.add(keyOf(tabId, workflow))
}

export function downloadMissingModels(
  tabId: string,
  workflow: string,
  instId: string,
  template: Template
): void {
  const inst = instanceById(instId)
  closeMissingModels(tabId, workflow)
  if (!inst) return
  const models = needsFor(template)
  const rest = models.filter((m) => !isModelDownloaded(template.id, m.name, instId))
  if (rest.length === models.length) startDownload(template, inst, { opens: false })
  else for (const m of rest) startModelDownload(template, inst, m)
}

export function modelFolder(name: string): string {
  if (/vae/i.test(name)) return 'VAE'
  if (/clip|text_encoder|t5|qwen_2|umt5/i.test(name)) return 'TEXT ENCODER'
  if (/lora/i.test(name)) return 'LORA'
  return 'DIFFUSION'
}
