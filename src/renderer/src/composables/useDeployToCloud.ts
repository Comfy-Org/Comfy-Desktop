import { readonly, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { deployToCloudPrompt } from '../lib/deployToCloudPrompt'
import { emitTelemetryAction, toErrorBucket } from '../lib/telemetry'
import type { AgentApp, DeployHandoff, Installation } from '../types/ipc'

export type HandoffOutcome =
  | { kind: 'done' }
  | { kind: 'not-prepared'; message: string }
  | { kind: 'failed' }
  | { kind: 'abandoned' }

export type DeployToCloudEntry = 'build_page_button' | 'build_menu'
export type DeployToCloudPath = 'manual' | AgentApp | 'copy_prompt'
type DeployToCloudOutcome = 'done' | 'not_prepared' | 'failed' | 'abandoned'

const DEPLOY_TO_CLOUD_EVENTS = {
  opened: 'comfy.desktop.deploy_to_cloud.opened',
  dismissed: 'comfy.desktop.deploy_to_cloud.dismissed',
  pathChosen: 'comfy.desktop.deploy_to_cloud.path_chosen',
  finished: 'comfy.desktop.deploy_to_cloud.finished'
} as const

interface DeployVisit {
  id: string
  pathChosen: boolean
}

let visit: DeployVisit | null = null

function newVisitId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
  )
}

function choosePath(path: DeployToCloudPath): { visitId: string | null; startedAt: number } {
  if (visit) visit.pathChosen = true
  const visitId = visit?.id ?? null
  emitTelemetryAction(DEPLOY_TO_CLOUD_EVENTS.pathChosen, { deploy_session_id: visitId, path })
  return { visitId, startedAt: performance.now() }
}

const KNOWN_FAILURE_BUCKETS: Readonly<Record<string, string>> = {
  'Not signed in.': 'auth',
  'No active workspace.': 'workspace',
  'Could not activate the instance workspace.': 'workspace',
  'The active workspace changed. Try again.': 'workspace',
  'Comfy Developer Platform created the draft in a different workspace.': 'workspace',
  'This instance cannot be promoted to a workspace.': 'not_promotable',
  'The instance changed. Try again.': 'instance_changed',
  'Instance not found.': 'instance_changed',
  'Promotion is already in progress.': 'busy'
}

const BUILD_LIMIT = /build limit/i
const WORKSPACE = /workspace/gi
const GENERIC_BUCKETS: ReadonlySet<string> = new Set(['other', 'unknown'])

function failureBucket(failure: unknown): string {
  if (typeof failure === 'string' && KNOWN_FAILURE_BUCKETS[failure]) {
    return KNOWN_FAILURE_BUCKETS[failure]
  }
  const text =
    typeof failure === 'string' ? failure : String((failure as Error)?.message ?? failure)
  if (BUILD_LIMIT.test(text)) return 'build_limit'
  const bucket = toErrorBucket(text.replace(WORKSPACE, 'team'))
  if (GENERIC_BUCKETS.has(bucket) && text.toLowerCase().includes('workspace')) return 'workspace'
  return bucket
}

function reportFinished(
  started: { visitId: string | null; startedAt: number },
  path: DeployToCloudPath,
  outcome: DeployToCloudOutcome,
  failure?: unknown
): void {
  emitTelemetryAction(DEPLOY_TO_CLOUD_EVENTS.finished, {
    deploy_session_id: started.visitId,
    path,
    outcome,
    duration_ms: Math.round(performance.now() - started.startedAt),
    ...(failure === undefined ? {} : { error_bucket: failureBucket(failure) })
  })
}

const promotingInstallationIds = ref<ReadonlySet<string>>(new Set())
const deployTarget = ref<Installation | null>(null)

export const deployToCloudTarget = readonly(deployTarget)

export function isPromotingToWorkspace(inst: Installation): boolean {
  return promotingInstallationIds.value.has(inst.id)
}

function setPromotingToWorkspace(installationId: string, promoting: boolean): void {
  const next = new Set(promotingInstallationIds.value)
  if (promoting) next.add(installationId)
  else next.delete(installationId)
  promotingInstallationIds.value = next
}

export function openDeployToCloud(
  inst: Installation,
  entry: DeployToCloudEntry = 'build_menu'
): void {
  if (deployTarget.value?.id === inst.id) return
  if (deployTarget.value) dismissDeployToCloud()
  visit = { id: newVisitId(), pathChosen: false }
  deployTarget.value = inst
  emitTelemetryAction(DEPLOY_TO_CLOUD_EVENTS.opened, { deploy_session_id: visit.id, entry })
}

export function closeDeployToCloud(): void {
  visit = null
  deployTarget.value = null
}

export function dismissDeployToCloud(): void {
  if (deployTarget.value && visit && !visit.pathChosen) {
    emitTelemetryAction(DEPLOY_TO_CLOUD_EVENTS.dismissed, { deploy_session_id: visit.id })
  }
  closeDeployToCloud()
}

export function useDeployToCloud() {
  const { t } = useI18n()
  const modal = useModal()

  async function setUpManually(inst: Installation): Promise<boolean> {
    if (isPromotingToWorkspace(inst)) return false
    const started = choosePath('manual')
    let failureMessage: string | null = null
    setPromotingToWorkspace(inst.id, true)
    try {
      const result = await window.api.comfybuilder.promoteLocalInstance(inst.id)
      if (!result.ok) {
        failureMessage = result.message || t('devPlatform.workspace.promoteFailedMessage')
      }
    } catch (err) {
      failureMessage = (err as Error)?.message || String(err)
    } finally {
      setPromotingToWorkspace(inst.id, false)
    }
    if (failureMessage) {
      reportFinished(started, 'manual', 'failed', failureMessage)
      await modal.alert({
        title: t('devPlatform.workspace.promoteFailedTitle'),
        message: failureMessage
      })
      return false
    }
    reportFinished(started, 'manual', 'done')
    return true
  }

  async function prepare(inst: Installation): Promise<DeployHandoff | string> {
    try {
      const result = await window.api.comfybuilder.prepareDeployHandoff(inst.id)
      if (result.ok) return { workspace: result.workspace, snapshotPath: result.snapshotPath }
      return result.message || t('devPlatform.deployToCloud.prepareFailedMessage')
    } catch (err) {
      return (err as Error)?.message || t('devPlatform.deployToCloud.prepareFailedMessage')
    }
  }

  async function handOff(
    path: DeployToCloudPath,
    inst: Installation,
    stillWanted: () => boolean,
    deliver: (prompt: string) => Promise<boolean>
  ): Promise<HandoffOutcome> {
    const started = choosePath(path)
    const outcome = await deliverHandoff(inst, stillWanted, deliver)
    if (outcome.kind === 'not-prepared') {
      reportFinished(started, path, 'not_prepared', outcome.message)
    } else {
      reportFinished(started, path, outcome.kind)
    }
    return outcome
  }

  async function deliverHandoff(
    inst: Installation,
    stillWanted: () => boolean,
    deliver: (prompt: string) => Promise<boolean>
  ): Promise<HandoffOutcome> {
    const handoff = await prepare(inst)
    if (!stillWanted()) return { kind: 'abandoned' }
    if (typeof handoff === 'string') return { kind: 'not-prepared', message: handoff }
    try {
      return (await deliver(deployToCloudPrompt(inst, handoff)))
        ? { kind: 'done' }
        : { kind: 'failed' }
    } catch {
      return { kind: 'failed' }
    }
  }

  function openAgent(
    app: AgentApp,
    inst: Installation,
    stillWanted: () => boolean = () => true
  ): Promise<HandoffOutcome> {
    return handOff(app, inst, stillWanted, (prompt) =>
      window.api.comfybuilder.openAgentApp(app, prompt)
    )
  }

  function copyPrompt(
    inst: Installation,
    stillWanted: () => boolean = () => true
  ): Promise<HandoffOutcome> {
    return handOff('copy_prompt', inst, stillWanted, async (prompt) => {
      await navigator.clipboard.writeText(prompt)
      return true
    })
  }

  return {
    target: deployToCloudTarget,
    close: closeDeployToCloud,
    dismiss: dismissDeployToCloud,
    setUpManually,
    openAgent,
    copyPrompt
  }
}
