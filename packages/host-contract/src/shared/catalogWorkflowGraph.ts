export interface TemplateModelDownload {
  filename: string
  url: string
  directory: string
}

export interface TemplateInputAsset {
  assetId: string
  filename: string
  mediaType: 'image' | 'video' | 'audio'
  previewUrl: string
  url: string
}

type JsonRecord = Record<string, unknown>

interface RawModel {
  name?: unknown
  url?: unknown
  directory?: unknown
}

export const ALLOWED_EXTENSIONS = ['.safetensors', '.sft', '.ckpt', '.pth', '.pt']

export const RAW_TEMPLATES_REPO =
  'https://raw.githubusercontent.com/Comfy-Org/workflow_templates/main'

export const TEMPLATE_INPUT_BASE = `${RAW_TEMPLATES_REPO}/input`

const INACTIVE_NODE_MODES: ReadonlySet<unknown> = new Set([2, 4])

const ALLOWED_HOSTS = ['huggingface.co', 'civitai.com', 'civitai.red']

const LOAD_NODE_TYPES = new Set([
  'LoadImage',
  'LoadImageMask',
  'LoadAudio',
  'LoadVideo',
  'VHS_LoadVideo'
])

const LOAD_3D_NODE_TYPES: ReadonlySet<unknown> = new Set(['Load3D', 'Load3DAdvanced'])

type TemplateInputMediaType = TemplateInputAsset['mediaType']

const MEDIA_TYPE_BY_EXTENSION: Readonly<Record<string, TemplateInputMediaType>> = {
  '.png': 'image',
  '.jpg': 'image',
  '.jpeg': 'image',
  '.webp': 'image',
  '.gif': 'image',
  '.bmp': 'image',
  '.mp4': 'video',
  '.webm': 'video',
  '.mov': 'video',
  '.mp3': 'audio',
  '.wav': 'audio',
  '.flac': 'audio',
  '.ogg': 'audio',
  '.m4a': 'audio'
}

export function stripQueryParams(rawFilename: string): string {
  const qIdx = rawFilename.indexOf('?')
  return qIdx >= 0 ? rawFilename.substring(0, qIdx) : rawFilename
}

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function normalizePosixPath(value: string): string {
  const absolute = value.startsWith('/')
  const parts: string[] = []
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..' && parts.length > 0 && parts[parts.length - 1] !== '..') parts.pop()
    else if (segment !== '..' || !absolute) parts.push(segment)
  }
  const joined = parts.join('/')
  const trailing = value.endsWith('/') && joined !== '' ? '/' : ''
  if (absolute) return `/${joined}${trailing}`
  return joined === '' ? '.' : `${joined}${trailing}`
}

function extensionOf(filename: string): string {
  const name = filename.slice(filename.lastIndexOf('/') + 1)
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot) : ''
}

function isAcceptableModelUrl(url: string): boolean {
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== 'https:') return false
  const host = parsed.hostname.toLowerCase()
  if (!ALLOWED_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return false
  const lowerPath = parsed.pathname.toLowerCase()
  return ALLOWED_EXTENSIONS.some((ext) => lowerPath.endsWith(ext))
}

export function sanitizeModelPath(
  directory: string,
  name: string
): { directory: string; filename: string } | null {
  const normalizedDir = normalizePosixPath(directory.replace(/\\/g, '/'))
  const dirNoTrail = normalizedDir.replace(/\/+$/, '')
  if (
    dirNoTrail === '' ||
    dirNoTrail === '.' ||
    normalizedDir.startsWith('/') ||
    normalizedDir === '..' ||
    normalizedDir.startsWith('../') ||
    normalizedDir.includes('/../')
  ) {
    return null
  }
  const filename = stripQueryParams(name)
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return null
  }
  return { directory: normalizedDir, filename }
}

function collectModels(arr: unknown, out: RawModel[]): void {
  if (Array.isArray(arr)) {
    for (const m of arr) {
      if (m && typeof m === 'object') out.push(m as RawModel)
    }
  }
}

function walkNodes(nodes: unknown, out: RawModel[]): void {
  if (!Array.isArray(nodes)) return
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as { properties?: { models?: unknown }; nodes?: unknown }
    collectModels(n.properties?.models, out)
    if (Array.isArray(n.nodes)) walkNodes(n.nodes, out)
  }
}

export function resolveTemplateModelsFromJson(json: unknown): TemplateModelDownload[] {
  if (!json || typeof json !== 'object') return []

  const doc = json as {
    models?: unknown
    nodes?: unknown
    definitions?: { subgraphs?: unknown }
  }

  const raw: RawModel[] = []
  collectModels(doc.models, raw)
  walkNodes(doc.nodes, raw)
  const subgraphs = doc.definitions?.subgraphs
  if (Array.isArray(subgraphs)) {
    for (const sg of subgraphs) {
      if (sg && typeof sg === 'object') walkNodes((sg as { nodes?: unknown }).nodes, raw)
    }
  }

  const seen = new Set<string>()
  const result: TemplateModelDownload[] = []
  for (const m of raw) {
    if (
      typeof m.name !== 'string' ||
      typeof m.url !== 'string' ||
      typeof m.directory !== 'string'
    ) {
      continue
    }
    if (!isAcceptableModelUrl(m.url)) continue
    const safe = sanitizeModelPath(m.directory, m.name)
    if (!safe) continue
    const key = `${safe.directory}/${safe.filename}`
    if (seen.has(key)) continue
    seen.add(key)
    result.push({ filename: safe.filename, url: m.url, directory: safe.directory })
  }
  return result
}

function mediaTypeForFilename(filename: string): TemplateInputMediaType | undefined {
  return MEDIA_TYPE_BY_EXTENSION[extensionOf(filename).toLowerCase()]
}

export function isSafeInputAsset(name: string): boolean {
  if (!name || name.includes('/') || name.includes('\\') || name.includes('..')) return false
  return mediaTypeForFilename(name) !== undefined
}

function walkLoadNodes(nodes: unknown, out: string[]): void {
  if (!Array.isArray(nodes)) return
  for (const node of nodes) {
    if (!node || typeof node !== 'object') continue
    const n = node as { type?: unknown; mode?: unknown; widgets_values?: unknown; nodes?: unknown }
    if (INACTIVE_NODE_MODES.has(n.mode)) continue
    if (
      typeof n.type === 'string' &&
      LOAD_NODE_TYPES.has(n.type) &&
      Array.isArray(n.widgets_values)
    ) {
      const first = n.widgets_values[0]
      if (typeof first === 'string') out.push(first)
    }
    if (Array.isArray(n.nodes)) walkLoadNodes(n.nodes, out)
  }
}

export function resolveTemplateInputAssetsFromJson(json: unknown): TemplateInputAsset[] {
  if (!json || typeof json !== 'object') return []

  const doc = json as { nodes?: unknown; definitions?: { subgraphs?: unknown } }
  const names: string[] = []
  walkLoadNodes(doc.nodes, names)
  const subgraphs = doc.definitions?.subgraphs
  if (Array.isArray(subgraphs)) {
    for (const sg of subgraphs) {
      if (sg && typeof sg === 'object') walkLoadNodes((sg as { nodes?: unknown }).nodes, names)
    }
  }

  const seen = new Set<string>()
  const result: TemplateInputAsset[] = []
  for (const raw of names) {
    const filename = stripQueryParams(raw)
    const mediaType = mediaTypeForFilename(filename)
    if (!isSafeInputAsset(filename) || !mediaType || seen.has(filename)) continue
    seen.add(filename)
    const url = `${TEMPLATE_INPUT_BASE}/${encodeURIComponent(filename)}`
    result.push({ assetId: filename, filename, mediaType, previewUrl: url, url })
  }
  return result
}

function selectedNames(node: JsonRecord): Set<string> {
  const values = Array.isArray(node.widgets_values)
    ? node.widgets_values
    : isRecord(node.widgets_values)
      ? Object.values(node.widgets_values)
      : []
  return new Set(
    values.filter((value): value is string => typeof value === 'string' && value.trim() !== '')
  )
}

function declaredModels(holder: unknown): (JsonRecord & { name: string })[] {
  const models = isRecord(holder) ? holder.models : undefined
  return Array.isArray(models)
    ? models.filter(
        (model): model is JsonRecord & { name: string } =>
          isRecord(model) && typeof model.name === 'string'
      )
    : []
}

function activeNodes(graph: JsonRecord): JsonRecord[] {
  const subgraphs = isRecord(graph.definitions) ? graph.definitions.subgraphs : undefined
  return [graph, ...(Array.isArray(subgraphs) ? subgraphs : [])]
    .flatMap((holder) => (isRecord(holder) && Array.isArray(holder.nodes) ? holder.nodes : []))
    .filter((node): node is JsonRecord => isRecord(node))
    .filter((node) => !INACTIVE_NODE_MODES.has(node.mode))
}

export function catalogWorkflowModels(graph: JsonRecord): TemplateModelDownload[] {
  const nodes = activeNodes(graph)
  const onNodes = nodes.flatMap((node) => {
    const selected = selectedNames(node)
    return declaredModels(node.properties).filter(({ name }) => selected.has(name))
  })
  const everySelected = new Set(nodes.flatMap((node) => [...selectedNames(node)]))
  const onGraph = declaredModels(graph).filter(({ name }) => everySelected.has(name))
  return resolveTemplateModelsFromJson({ models: [...onNodes, ...onGraph] })
}

export function catalogWorkflowInputs(graph: JsonRecord): TemplateInputAsset[] {
  return resolveTemplateInputAssetsFromJson(graph)
}

export function catalogWorkflow3dInputs(graph: JsonRecord): number {
  return new Set(
    activeNodes(graph)
      .filter((node) => LOAD_3D_NODE_TYPES.has(node.type))
      .flatMap((node) => [...selectedNames(node)].slice(0, 1))
  ).size
}
