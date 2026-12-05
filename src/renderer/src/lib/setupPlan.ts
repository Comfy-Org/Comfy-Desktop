import { DEFAULT_INSTALL_NAME } from '@comfyorg/desktop-host-contract/src/shared/defaultInstallName'
import type { FieldOption, Source } from '../types/ipc'
import type { SystemInfo } from '@comfyorg/desktop-host-contract/src/types/ipc'

export const INSTALL_SPACE_FACTOR = 2.25

export interface WorkspaceBuildChoice {
  buildId: string
  buildName: string
  artifactId?: string
  releaseVersion?: number
  targetLabel?: string
}

export interface SetupPlan {
  sourceId: string
  selections: Record<string, FieldOption>
  installRoot: string
  downloadBytes: number
  requiredBytes: number
  name?: string
  workspaceId?: string
  workspaceBuild?: WorkspaceBuildChoice
  hardwareDetected?: boolean
}

export interface NewInstallSetup {
  sourceKey: string | null
  selections: Record<string, FieldOption>
  fieldOptions: Map<string, FieldOption[]>
  fieldLoading: Map<string, boolean>
  fieldErrors: Map<string, string>
  textFieldValues: Map<string, string>
  saveDisabled: boolean
  sourceError: string
  instPath: string
  selectedBuildId: string
  selectedBuildTargetId: string
  hardwarePickedByHand?: boolean
}

export interface ChangeSetupDraft extends NewInstallSetup {
  instName: string
}

export interface SavedSetup {
  plan: SetupPlan
  draft: ChangeSetupDraft
}

export class SetupPlanUnavailable extends Error {}

export function defaultFieldOption(options: FieldOption[]): FieldOption | undefined {
  return options.find((o) => o.recommended) ?? options[0]
}

export function isDefaultPick(picked: FieldOption | undefined, options: FieldOption[]): boolean {
  return !!picked && picked.value === defaultFieldOption(options)?.value
}

export function downloadBytesOf(variant: FieldOption | undefined): number {
  const files = variant?.data?.downloadFiles as Array<{ size: number }> | undefined
  return files ? files.reduce((sum, file) => sum + file.size, 0) : 0
}

export async function resolveSetupPlan(): Promise<SetupPlan> {
  const [installRoot, sources] = await Promise.all([
    window.api.getDefaultInstallDir().catch(() => ''),
    window.api.getSources()
  ])
  const standalone = sources.find((source: Source) => source.id === 'standalone')
  if (!standalone) throw new SetupPlanUnavailable('standalone source missing')

  const selections: Record<string, FieldOption> = {}
  for (const field of standalone.fields) {
    if (field.type === 'text') {
      if (field.defaultValue !== undefined) {
        selections[field.id] = { value: field.defaultValue, label: field.defaultValue }
      }
      continue
    }
    const options = await window.api.getFieldOptions(
      standalone.id,
      field.id,
      selections,
      field.id === 'release' ? { includeLatestStable: true } : undefined
    )
    if (field.id === 'comfyVersion' && options.length === 0) continue
    const pick = defaultFieldOption(options ?? [])
    if (!pick) throw new SetupPlanUnavailable(`no options for ${field.id}`)
    selections[field.id] = pick
  }

  const downloadBytes = downloadBytesOf(selections.variant)
  return {
    sourceId: standalone.id,
    selections,
    installRoot: installRoot ?? '',
    downloadBytes,
    requiredBytes: Math.ceil(downloadBytes * INSTALL_SPACE_FACTOR)
  }
}

export function isCpuVariant(variant: FieldOption | undefined): boolean {
  const id = String(variant?.data?.variantId ?? variant?.value ?? '')
  return /(^|-)cpu($|-)/.test(id)
}

function selectedVersion(selections: Record<string, FieldOption | undefined>): string {
  const picked = selections.comfyVersion?.value
  if (picked) return picked
  const tag = selections.release?.data?.latestStableTag
  return typeof tag === 'string' ? tag : ''
}

export type VersionText =
  | { key: 'setup.versionValue' | 'setup.versionValueNightly'; params: { version: string } }
  | { key: 'standalone.comfyui'; params: Record<string, never> }

export function versionText(selections: Record<string, FieldOption | undefined>): VersionText {
  const version = selectedVersion(selections)
  if (!version) return { key: 'standalone.comfyui', params: {} }
  const nightly = selections.release?.value === 'latest'
  return { key: nightly ? 'setup.versionValueNightly' : 'setup.versionValue', params: { version } }
}

export type HardwareNoteKey = 'setup.unsupported' | 'setup.noGpu' | 'setup.detected'

export function hardwareNoteKey(state: {
  unsupported: boolean
  cpuOnly: boolean
  detected: boolean
}): HardwareNoteKey | null {
  if (state.unsupported) return 'setup.unsupported'
  if (state.cpuOnly) return 'setup.noGpu'
  return state.detected ? 'setup.detected' : null
}

export type SetupPlatform = 'mac' | 'pc' | 'computer'

export function setupPlatform(platform: string | undefined): SetupPlatform {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') return 'pc'
  return 'computer'
}

export function machineName(info: SystemInfo | null, cpuOnly: boolean): string {
  if (!info) return ''
  const gpu = info.gpu_model || info.gpu_label
  return (!cpuOnly && gpu) || info.cpu_model || gpu || ''
}

export function installLocation(root: string, platform: string | undefined): string {
  if (!root) return ''
  const sep = platform === 'win32' ? '\\' : '/'
  return `${root.replace(/[\\/]+$/, '')}${sep}${DEFAULT_INSTALL_NAME}`
}

export function splitPathTail(path: string): { head: string; tail: string } {
  const cut = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'))
  if (cut <= 0) return { head: '', tail: path }
  return { head: path.slice(0, cut), tail: path.slice(cut) }
}

export function displayPath(fullPath: string, platform: string | undefined): string {
  if (platform === 'darwin') return fullPath.replace(/^\/Users\/[^/]+(?=\/|$)/, '~')
  if (platform === 'linux') return fullPath.replace(/^\/home\/[^/]+(?=\/|$)/, '~')
  return fullPath
}
