import { useI18n } from 'vue-i18n'
import type { CatalogWorkflowLicense } from '../types/ipc'
import {
  humanizeSlug,
  type BrowseOption,
  type FacetOption,
  type FilterGroup
} from './exploreWorkflows'
import type { WorkflowPill } from './workflowBadges'

export function useWorkflowLabels() {
  const { t, te, n } = useI18n()

  function known(key: string, slug: string): string {
    return te(key) ? t(key) : humanizeSlug(slug)
  }

  function filterOption(group: FilterGroup, option: FacetOption): string {
    if (group === 'model') return option.label
    return t(`workflows.${group}.${option.value}`)
  }

  function browseOption(option: BrowseOption): string {
    if (option.kind === 'all') return t('workflows.browse.all')
    if (option.kind === 'media') return t(`workflows.browse.${option.value}`)
    return option.label
  }

  function pill(shown: WorkflowPill): string {
    if (shown.kind === 'makes') return t(`workflows.makes.${shown.makes}`)
    if (shown.kind === 'local') return t('workflows.pills.local')
    if (shown.kind === 'credits') return t('workflows.pills.credits')
    if (shown.kind === 'size') return formatBytes(shown.bytes)
    return shown.model
  }

  return {
    useCase: (slug: string): string => known(`workflows.useCase.${slug}`, slug),
    generation: (slug: string): string => known(`workflows.generation.${slug}`, slug),
    license: (license: CatalogWorkflowLicense): string => t(`workflows.license.${license}`),
    count: (value: number): string => n(value),
    filterOption,
    browseOption,
    pill
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}
