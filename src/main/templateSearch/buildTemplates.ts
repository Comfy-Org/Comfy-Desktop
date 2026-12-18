import path from 'path'
import { catalogWorkflowModels } from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'
import { thumbnailUrlFor } from '../sources/standalone/curatedTemplates'
import { TEMPLATE_PACKAGE_DIRS } from '../sources/standalone/templateModels'
import { asRecord, readJson } from './json'

export interface TemplateLabel {
  title: string
  thumbnailUrl: string | null
  category: string | null
}

export interface ModelFile {
  tags: string[]
  loader_path: string
}

export interface BuildTemplates {
  templatesDir: string | null
  labels: ReadonlyMap<string, TemplateLabel>
  models: ModelFile[] | null
  missingModelsByTemplate: ReadonlyMap<string, number>
}

export type ModelOnDisk = (directory: string, filename: string) => Promise<boolean>

const CANONICAL_FOLDERS: Readonly<Record<string, string>> = {
  clip: 'text_encoders',
  unet: 'diffusion_models',
  t2i_adapter: 'controlnet'
}

interface IndexedTemplate {
  name: string
  title: string
  mediaSubtype: string
  category: string | null
}

export function indexedTemplates(index: unknown): IndexedTemplate[] {
  const found: IndexedTemplate[] = []
  for (const item of Array.isArray(index) ? index : []) {
    const category = asRecord(item)
    const categoryTitle =
      typeof category?.title === 'string' && category.title ? category.title : null
    const templates = category?.templates
    for (const entry of Array.isArray(templates) ? templates : []) {
      const template = asRecord(entry)
      if (typeof template?.name !== 'string' || !template.name) continue
      found.push({
        name: template.name,
        title:
          typeof template.title === 'string' && template.title ? template.title : template.name,
        mediaSubtype: typeof template.mediaSubtype === 'string' ? template.mediaSubtype : 'webp',
        category: categoryTitle
      })
    }
  }
  return found
}

export function modelFolder(directory: string): string | null {
  const raw = directory.split('/').filter(Boolean)
  const segments = raw[0] === 'models' ? raw.slice(1) : raw
  if (segments.length !== 1) return null
  return CANONICAL_FOLDERS[segments[0]!] ?? segments[0]!
}

async function firstIndex(
  templateDirs: string[]
): Promise<{ dir: string; index: unknown[] } | null> {
  for (const dir of templateDirs) {
    const index = await readJson(path.join(dir, 'index.json'))
    if (Array.isArray(index)) return { dir, index }
  }
  return null
}

async function templateJson(templateDirs: string[], name: string): Promise<unknown> {
  for (const dir of templateDirs) {
    const json = await readJson(path.join(dir, `${name}.json`))
    if (json) return json
  }
  return null
}

async function inspectBuildModels(
  templateDirs: string[],
  templates: IndexedTemplate[],
  checkOnDisk: ModelOnDisk
): Promise<{ models: ModelFile[]; missingByTemplate: Map<string, number> }> {
  const checked = new Map<string, boolean>()
  const models: ModelFile[] = []
  const missingByTemplate = new Map<string, number>()

  for (const template of templates) {
    const rawGraph = asRecord(await templateJson(templateDirs, template.name))
    if (!rawGraph) continue
    const templateModels = catalogWorkflowModels(rawGraph)
    if (templateModels.length === 0) continue
    let missingCount = 0
    for (const model of templateModels) {
      const folder = modelFolder(model.directory)
      const key = `${folder ?? model.directory}/${model.filename}`
      let present = checked.get(key)
      if (present === undefined) {
        present = await checkOnDisk(model.directory, model.filename)
        checked.set(key, present)
        if (present && folder) {
          models.push({ tags: [`model_type:${folder}`], loader_path: model.filename })
        }
      }
      if (!present) missingCount++
    }
    missingByTemplate.set(template.name, missingCount)
  }

  return { models, missingByTemplate }
}

export async function readBuildTemplates(
  sitePackages: string,
  checkOnDisk: ModelOnDisk
): Promise<BuildTemplates> {
  const templateDirs = TEMPLATE_PACKAGE_DIRS.map((pkg) => path.join(sitePackages, pkg, 'templates'))
  const found = await firstIndex(templateDirs)
  const templates = indexedTemplates(found?.index)
  const labels = new Map<string, TemplateLabel>()
  for (const template of templates) {
    labels.set(template.name, {
      title: template.title,
      thumbnailUrl: thumbnailUrlFor(template.name, template.mediaSubtype),
      category: template.category
    })
  }
  const inspected = found
    ? await inspectBuildModels(templateDirs, templates, checkOnDisk)
    : { models: null, missingByTemplate: new Map<string, number>() }
  return {
    templatesDir: found?.dir ?? null,
    labels,
    models: inspected.models,
    missingModelsByTemplate: inspected.missingByTemplate
  }
}
