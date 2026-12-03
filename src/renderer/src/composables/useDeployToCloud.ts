import { readonly, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { deployToCloudPrompt } from '../lib/deployToCloudPrompt'
import { emitTelemetryAction } from '../lib/telemetry'
import { isDeployFailureReason } from '@comfyorg/desktop-host-contract/src/shared/deployFailureReason'
import type { DeployFailureReason } from '@comfyorg/desktop-host-contract/src/shared/deployFailureReason'
import type { AgentApp, DeployHandoff, Installation } from '../types/ipc'

export type HandoffOutcome =
  | { kind: 'done' }
  | { kind: 'not-prepared'; message: string; reason: DeployFailureReason }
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

function allowlistedReason(reason: unknown): DeployFailureReason {
  return isDeployFailureReason(reason) ? reason : 'other'
}

function reportFinished(
  started: { visitId: string | null; startedAt: number },
  path: DeployToCloudPath,
  outcome: DeployToCloudOutcome,
  reason?: DeployFailureReason
): void {
  emitTelemetryAction(DEPLOY_TO_CLOUD_EVENTS.finished, {
    deploy_session_id: started.visitId,
    path,
    outcome,
    duration_ms: Math.round(performance.now() - started.startedAt),
    ...(reason === undefined ? {} : { error_bucket: reason })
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
    let failure: { message: string; reason: DeployFailureReason } | null = null
    setPromotingToWorkspace(inst.id, true)
    try {
      const result = await window.api.comfybuilder.promoteLocalInstance(inst.id)
      if (!result.ok) {
        failure = {
          message: result.message || t('devPlatform.workspace.promoteFailedMessage'),
          reason: allowlistedReason(result.reason)
        }
      }
    } catch (err) {
      failure = { message: (err as Error)?.message || String(err), reason: 'other' }
    } finally {
      setPromotingToWorkspace(inst.id, false)
    }
    if (failure) {
      reportFinished(started, 'manual', 'failed', failure.reason)
      await modal.alert({
        title: t('devPlatform.workspace.promoteFailedTitle'),
        message: failure.message
      })
      return false
    }
    reportFinished(started, 'manual', 'done')
    return true
  }

  type PrepareFailure = { message: string; reason: DeployFailureReason }

  async function prepare(
    inst: Installation
  ): Promise<{ ok: true; handoff: DeployHandoff } | ({ ok: false } & PrepareFailure)> {
    try {
      const result = await window.api.comfybuilder.prepareDeployHandoff(inst.id)
      if (result.ok) {
        return {
          ok: true,
          handoff: { workspace: result.workspace, snapshotPath: result.snapshotPath }
        }
      }
      return {
        ok: false,
        message: result.message || t('devPlatform.deployToCloud.prepareFailedMessage'),
        reason: allowlistedReason(result.reason)
      }
    } catch (err) {
      return {
        ok: false,
        message: (err as Error)?.message || t('devPlatform.deployToCloud.prepareFailedMessage'),
        reason: 'other'
      }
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
      reportFinished(started, path, 'not_prepared', outcome.reason)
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
    const prepared = await prepare(inst)
    if (!stillWanted()) return { kind: 'abandoned' }
    if (!prepared.ok) {
      return { kind: 'not-prepared', message: prepared.message, reason: prepared.reason }
    }
    try {
      return (await deliver(deployToCloudPrompt(inst, prepared.handoff)))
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
