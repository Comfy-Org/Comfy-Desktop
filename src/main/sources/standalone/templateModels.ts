import fs from 'fs'
import path from 'path'
import { getActiveVenvDir } from '../../lib/pythonEnv'
import { findSitePackages } from './envPaths'
import { fetchJSON } from '../../lib/fetch'
import { RAW_TEMPLATES_BASE } from './curatedTemplates'
import type { InstallationRecord } from '../../installations'

export {
  resolveTemplateModelsFromJson,
  sanitizeModelPath,
  type TemplateModelDownload
} from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowGraph'

const RAW_TEMPLATES_REMOTE_BASE = RAW_TEMPLATES_BASE

const TEMPLATE_PACKAGE_DIRS = [
  'comfyui_workflow_templates',
  'comfyui_workflow_templates_media_image',
  'comfyui_workflow_templates_media_video',
  'comfyui_workflow_templates_media_audio',
  'comfyui_workflow_templates_media_other',
  'comfyui_workflow_templates_media_api'
]

export async function loadTemplateJson(
  installation: InstallationRecord | null,
  templateId: string
): Promise<unknown | null> {
  const sitePackages = installation ? findSitePackages(getActiveVenvDir(installation)) : null
  if (sitePackages) {
    for (const pkg of TEMPLATE_PACKAGE_DIRS) {
      const local = path.join(sitePackages, pkg, 'templates', `${templateId}.json`)
      try {
        const raw = await fs.promises.readFile(local, 'utf-8')
        return JSON.parse(raw)
      } catch {}
    }
  }
  // global fetch — which can hang in the Electron main process), so it shares
  try {
    return await fetchJSON(`${RAW_TEMPLATES_REMOTE_BASE}/${templateId}.json`, { refresh: true })
  } catch {
    return null
  }
}
