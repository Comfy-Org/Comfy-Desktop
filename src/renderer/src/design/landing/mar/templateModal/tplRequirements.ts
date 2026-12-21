import type { Template } from '../../mock'
import type { ModelReq } from '../../fit'
import {
  fileRowsOf,
  modelDownloadFor,
  progressOf,
  type TemplateDownload
} from '../downloads/templateDownloads'
import { isModelDownloaded } from '../templateOpen/installed'
import { inputsFor, type InputKind } from './tplInputs'
import type { TplMedia } from './templateData'

export type ModelMark =
  | 'installed'
  | 'missing'
  | 'downloading'
  | 'paused'
  | 'stopped'
  | 'cloud'
  | 'none'

export interface ModelRow {
  name: string
  size: string
  type: string
  usedBy: string
  mark: ModelMark
  progress: number
}

export interface InputRow {
  key: string
  kind: InputKind
  label: string
  detail: string
  pic?: string
  optional: boolean
}

interface ModelRole {
  type: string
  node: string
}

const ROLES: { test: RegExp; role: ModelRole }[] = [
  { test: /vae|^ae\./i, role: { type: 'VAE', node: 'Load VAE' } },
  {
    test: /clip|text_encoder|t5|qwen_2|qwen_3|umt5|gemma|llava/i,
    role: { type: 'Text encoder', node: 'Load CLIP' }
  },
  { test: /lora/i, role: { type: 'LoRA', node: 'Load LoRA' } },
  { test: /upscale|esrgan/i, role: { type: 'Upscale model', node: 'Load Upscale Model' } }
]
const DIFFUSION: ModelRole = { type: 'Diffusion model', node: 'Load Diffusion Model' }

export const modelRole = (name: string): ModelRole =>
  ROLES.find((r) => r.test.test(name))?.role ?? DIFFUSION

const rowBase = (m: ModelReq): Pick<ModelRow, 'name' | 'size' | 'type' | 'usedBy'> => {
  const role = modelRole(m.name)
  return { name: m.name, size: m.size, type: role.type, usedBy: role.node }
}

export interface ModelPlace {
  templateId: string
  instId: string
}

type LiveMark = 'downloading' | 'paused' | 'stopped'

const liveMark = (status: TemplateDownload['status']): LiveMark =>
  status === 'downloading' ? 'downloading' : status === 'paused' ? 'paused' : 'stopped'

function ownRow(m: ModelReq, mark: ModelMark, at: ModelPlace): ModelRow {
  const base = rowBase(m)
  if (mark !== 'missing') return { ...base, mark, progress: 0 }
  if (isModelDownloaded(at.templateId, m.name, at.instId))
    return { ...base, mark: 'installed', progress: 1 }
  const d = modelDownloadFor(at.templateId, m.name)
  if (!d || d.status === 'cancelled' || d.instId !== at.instId)
    return { ...base, mark, progress: 0 }
  if (d.status === 'done') return { ...base, mark: 'installed', progress: 1 }
  return { ...base, mark: liveMark(d.status), progress: progressOf(d) }
}

export function modelRowsFor(
  needs: ModelReq[],
  mark: Exclude<ModelMark, LiveMark>,
  download?: TemplateDownload,
  at?: ModelPlace
): ModelRow[] {
  const live = download && download.status !== 'cancelled' ? download : undefined
  const files = live ? fileRowsOf(live) : []
  return needs.map((m) => {
    const base = rowBase(m)
    const file = files.find((f) => f.name === m.name)
    if (!live && at) return ownRow(m, mark, at)
    if (!live || mark === 'cloud') return { ...base, mark, progress: 0 }
    if (live.status === 'done' || file?.status === 'done')
      return { ...base, mark: 'installed', progress: 1 }
    return { ...base, mark: liveMark(live.status), progress: file?.progress ?? 0 }
  })
}

const KIND_LABEL: Record<InputKind, string> = {
  image: 'Image',
  video: 'Video',
  audio: 'Audio',
  text: 'Prompt'
}

const fileOf = (src: string): string => {
  const base = src.split('/').pop()?.split('?')[0] ?? ''
  return base.replace(/-[\w-]{8}(\.\w+)$/, '$1')
}

export function inputRowsFor(t: Template, media: TplMedia | undefined): InputRow[] {
  let examplePic = media?.input
  return inputsFor(t).map((x, i) => {
    const pic = x.kind === 'image' ? examplePic : undefined
    if (pic) examplePic = undefined
    return {
      key: `${i}-${x.label}`,
      kind: x.kind,
      label: KIND_LABEL[x.kind],
      detail: pic ? fileOf(pic) : x.label,
      pic,
      optional: Boolean(x.optional)
    }
  })
}
