import { readonly, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useModal } from './useModal'
import { deployToCloudPrompt } from '../lib/deployToCloudPrompt'
import type { AgentApp, DeployHandoff, Installation } from '../types/ipc'

export type HandoffOutcome =
  | { kind: 'done' }
  | { kind: 'not-prepared'; message: string }
  | { kind: 'failed' }
  | { kind: 'abandoned' }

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

export function openDeployToCloud(inst: Installation): void {
  deployTarget.value = inst
}

export function closeDeployToCloud(): void {
  deployTarget.value = null
}

export function useDeployToCloud() {
  const { t } = useI18n()
  const modal = useModal()

  async function setUpManually(inst: Installation): Promise<boolean> {
    if (isPromotingToWorkspace(inst)) return false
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
      await modal.alert({
        title: t('devPlatform.workspace.promoteFailedTitle'),
        message: failureMessage
      })
    }
    return failureMessage === null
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
    return handOff(inst, stillWanted, (prompt) => window.api.comfybuilder.openAgentApp(app, prompt))
  }

  function copyPrompt(
    inst: Installation,
    stillWanted: () => boolean = () => true
  ): Promise<HandoffOutcome> {
    return handOff(inst, stillWanted, async (prompt) => {
      await navigator.clipboard.writeText(prompt)
      return true
    })
  }

  return {
    target: deployToCloudTarget,
    close: closeDeployToCloud,
    setUpManually,
    openAgent,
    copyPrompt
  }
}
