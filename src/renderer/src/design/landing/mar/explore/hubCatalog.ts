import { can } from '../../milestones'
import { HUB_WORKFLOWS, type HubWorkflow } from './hubWorkflows'
import { HUB_TAGS } from './hubTags'

export const usesNativeNodes = (w: HubWorkflow): boolean =>
  HUB_TAGS[w.id]?.openSource ?? w.runs !== 'cloud'

export const hubModels = (w: HubWorkflow): string[] => HUB_TAGS[w.id]?.models ?? [w.family]
export const hubTags = (w: HubWorkflow): string[] => HUB_TAGS[w.id]?.tags ?? [w.useCase]

export const hubCatalog = (): HubWorkflow[] =>
  can.value.nativeTemplatesOnly ? HUB_WORKFLOWS.filter(usesNativeNodes) : HUB_WORKFLOWS
