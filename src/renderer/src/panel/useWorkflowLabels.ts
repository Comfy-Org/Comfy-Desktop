import { useI18n } from 'vue-i18n'
import type { CatalogWorkflow, CatalogWorkflowLicense } from '../types/ipc'
import { humanizeSlug, type FacetOption, type FilterGroup } from './exploreWorkflows'

export function useWorkflowLabels() {
  const { t, te, n } = useI18n()

  function known(key: string, slug: string): string {
    return te(key) ? t(key) : humanizeSlug(slug)
  }

  function filterOption(group: FilterGroup, option: FacetOption): string {
    if (group === 'model') return option.label
    return t(`workflows.${group}.${option.value}`)
  }

  function tagLine(workflow: CatalogWorkflow): string | null {
    const words = [
      ...(workflow.makes ? [t(`workflows.makes.${workflow.makes}`)] : []),
      ...workflow.models.slice(0, 1),
      ...(workflow.license === 'partner'
        ? [t('workflows.tags.usesCredits')]
        : workflow.downloadBytes !== undefined
          ? [t('workflows.tags.download', { size: formatBytes(workflow.downloadBytes) })]
          : [])
    ]
    return words.length > 0 ? words.join(' · ') : null
  }

  return {
    useCase: (slug: string): string => known(`workflows.useCase.${slug}`, slug),
    generation: (slug: string): string => known(`workflows.generation.${slug}`, slug),
    license: (license: CatalogWorkflowLicense): string => t(`workflows.license.${license}`),
    count: (value: number): string => n(value),
    filterOption,
    tagLine
  }
}

export function formatBytes(bytes: number): string {
  if (bytes >= 1e9) return `${(bytes / 1e9).toFixed(1)} GB`
  if (bytes >= 1e6) return `${Math.round(bytes / 1e6)} MB`
  return `${Math.max(1, Math.round(bytes / 1e3))} KB`
}
