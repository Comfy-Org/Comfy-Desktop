import semver from 'semver'
import {
  isCompatibleLocalWorkflowBuild,
  meetsCatalogWorkflowMinimum,
  type LocalBuildVersions
} from '@comfyorg/desktop-host-contract/src/shared/catalogWorkflowCompatibility'
import type { ComfyDesktopMachine } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopBridge'
import type {
  CatalogWorkflow,
  CatalogWorkflowInput,
  CatalogWorkflowModel,
  CatalogWorkflowNeeds,
  Installation
} from '../types/ipc'
import { isCloudBuild } from './home/homeBuild'

export type TargetState =
  | 'ready'
  | 'missing'
  | 'checking'
  | 'unchecked'
  | 'outdated'
  | 'not-on-cloud'
  | 'signed-out'
  | 'offline'
  | 'cloud-ready'

export interface TargetChoice {
  key: string
  where: 'local' | 'cloud'
  build: Installation
  running: boolean
  state: TargetState
  missing: CatalogWorkflowModel[]
  missingInputs: CatalogWorkflowInput[]
  disabled: boolean
  updateTo: string | null
}

export interface TargetContext {
  workflow: CatalogWorkflow
  installations: readonly Installation[]
  versions: LocalBuildVersions
  needs: CatalogWorkflowNeeds | null | undefined
  isRunning: (id: string) => boolean
  signedIn: boolean
  online: boolean
}

export function modelKey(model: Pick<CatalogWorkflowModel, 'directory' | 'filename'>): string {
  return `${model.directory}/${model.filename}`
}

function lastUsed(build: Installation): number {
  return typeof build.lastLaunchedAt === 'number' ? build.lastLaunchedAt : 0
}

const SOURCE_TAGGING_BUILD_REVISIONS = 'comfybuilder'

function updateReaching(build: Installation, minimum: string | null): string | null {
  const tag = build.statusTag
  if (
    tag?.style !== 'update' ||
    !tag.version ||
    build.sourceId === SOURCE_TAGGING_BUILD_REVISIONS
  ) {
    return null
  }
  const version = semver.valid(tag.version.replace(/^v/, ''))
  return meetsCatalogWorkflowMinimum(version, minimum) ? tag.version : null
}

function localChoice(build: Installation, context: TargetContext): TargetChoice {
  const { workflow, versions, needs } = context
  const running = context.isRunning(build.id)
  const base = {
    key: `local:${build.id}`,
    where: 'local' as const,
    build,
    running,
    missing: [],
    missingInputs: [],
    updateTo: null
  }
  if (!isCompatibleLocalWorkflowBuild(build, versions, workflow.minComfyUIVersion)) {
    return {
      ...base,
      state: 'outdated',
      disabled: true,
      updateTo: updateReaching(build, workflow.minComfyUIVersion)
    }
  }
  if (needs === undefined) return { ...base, state: 'checking', disabled: false }
  const checked = needs?.missingByBuild[build.id]
  const checkedInputs = needs?.missingInputsByBuild[build.id]
  if (
    !needs ||
    (needs.graph !== null && checked === undefined) ||
    (needs.inputs.length > 0 && checkedInputs === undefined)
  ) {
    return { ...base, state: 'unchecked', disabled: false }
  }
  const missingKeys = new Set(checked ?? [])
  const missing = needs.models.filter((model) => missingKeys.has(modelKey(model)))
  const missingInputNames = new Set(checkedInputs ?? [])
  const missingInputs = needs.inputs.filter(({ filename }) => missingInputNames.has(filename))
  const lacksFiles = missing.length > 0 || missingInputs.length > 0
  return {
    ...base,
    state: lacksFiles ? 'missing' : 'ready',
    missing,
    missingInputs,
    disabled: false
  }
}

function cloudChoice(build: Installation, context: TargetContext): TargetChoice {
  const base = {
    key: 'cloud',
    where: 'cloud' as const,
    build,
    running: false,
    missing: [],
    missingInputs: [],
    updateTo: null
  }
  if (!context.workflow.canOpenCloud) return { ...base, state: 'not-on-cloud', disabled: true }
  if (!context.online) return { ...base, state: 'offline', disabled: false }
  if (!context.signedIn) return { ...base, state: 'signed-out', disabled: false }
  return { ...base, state: 'cloud-ready', disabled: false }
}

export function targetChoices(context: TargetContext): TargetChoice[] {
  const locals = context.workflow.canOpenLocal
    ? context.installations
        .filter((build) => build.sourceCategory === 'local' && build.id in context.versions)
        .sort((a, b) => lastUsed(b) - lastUsed(a))
        .map((build) => localChoice(build, context))
    : []
  const cloud = context.installations.find(isCloudBuild)
  return cloud ? [...locals, cloudChoice(cloud, context)] : locals
}

function lacksOnlyInputs(choice: TargetChoice): boolean {
  return choice.state === 'missing' && choice.missing.length === 0
}

export function prefersCloud(machine: ComfyDesktopMachine | null | undefined): boolean {
  return machine?.platform === 'darwin' || machine?.noGpu === true
}

function preference(choice: TargetChoice, cloudFirst: boolean): number {
  if (choice.disabled) return 99
  if (choice.where === 'cloud' && cloudFirst && choice.state !== 'offline') return -1
  if (choice.where === 'local' && choice.state === 'ready') return choice.running ? 0 : 1
  if (choice.where === 'local' && lacksOnlyInputs(choice)) return choice.running ? 2 : 3
  if (choice.where === 'local' && choice.state === 'checking') return choice.running ? 4 : 5
  if (choice.where === 'local' && choice.state === 'missing') return 6
  if (choice.where === 'cloud') return 7
  return choice.running ? 8 : 9
}

function isPreferredOver(choice: TargetChoice, other: TargetChoice, cloudFirst: boolean): boolean {
  const byPreference = preference(choice, cloudFirst) - preference(other, cloudFirst)
  if (byPreference !== 0) return byPreference < 0
  if (lacksOnlyInputs(choice)) return false
  return missingFiles(choice).length < missingFiles(other).length
}

export type RunWhere = TargetChoice['where']

export function isRunWhere(value: unknown): value is RunWhere {
  return value === 'local' || value === 'cloud'
}

function canRunAt(choice: TargetChoice, where: RunWhere): boolean {
  if (choice.disabled || choice.where !== where) return false
  if (where === 'cloud') return choice.state === 'cloud-ready'
  return choice.state !== 'unchecked'
}

function preferred(choices: readonly TargetChoice[], cloudFirst: boolean): TargetChoice | null {
  let best: TargetChoice | null = null
  for (const choice of choices) {
    if (choice.disabled) continue
    if (!best || isPreferredOver(choice, best, cloudFirst)) best = choice
  }
  return best
}

export function bestChoice(
  choices: readonly TargetChoice[],
  lastWhere: RunWhere | null = null,
  cloudFirst = false
): TargetChoice | null {
  const atLastWhere = lastWhere ? choices.filter((choice) => canRunAt(choice, lastWhere)) : []
  return preferred(atLastWhere.length > 0 ? atLastWhere : choices, cloudFirst)
}

export function missingFiles(
  choice: Pick<TargetChoice, 'missing' | 'missingInputs'>
): (CatalogWorkflowModel | CatalogWorkflowInput)[] {
  return [...choice.missing, ...choice.missingInputs]
}

export function knownBytes(files: readonly { sizeBytes: number | null }[]): number | null {
  if (files.length === 0 || files.some((file) => file.sizeBytes === null)) return null
  return files.reduce((total, file) => total + (file.sizeBytes ?? 0), 0)
}
