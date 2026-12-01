import path from 'path'
import { thumbnailUrlFor } from '../sources/standalone/curatedTemplates'
import {
  resolveTemplateModelsFromJson,
  TEMPLATE_PACKAGE_DIRS
} from '../sources/standalone/templateModels'
import type { HostContext, ModelFile, TemplateLabel } from './searchApi'
import { asRecord, readJson } from './json'

export interface BuildTemplates extends HostContext {
  labels: ReadonlyMap<string, TemplateLabel>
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
  const segments = directory.split('/').filter(Boolean)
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

async function modelsOnDisk(
  templateDirs: string[],
  templates: IndexedTemplate[],
  modelOnDisk: ModelOnDisk
): Promise<ModelFile[]> {
  const checked = new Set<string>()
  const models: ModelFile[] = []
  for (const template of templates) {
    for (const model of resolveTemplateModelsFromJson(
      await templateJson(templateDirs, template.name)
    )) {
      const folder = modelFolder(model.directory)
      const key = `${folder}/${model.filename}`
      if (!folder || checked.has(key)) continue
      checked.add(key)
      if (await modelOnDisk(model.directory, model.filename))
        models.push({ tags: [`model_type:${folder}`], loader_path: model.filename })
    }
  }
  return models
}

export async function readBuildTemplates(
  sitePackages: string,
  modelOnDisk: ModelOnDisk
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
  return {
    templatesDir: found?.dir ?? null,
    labels,
    models: found ? await modelsOnDisk(templateDirs, templates, modelOnDisk) : null
  }
}
