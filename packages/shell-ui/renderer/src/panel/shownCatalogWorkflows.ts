import type { CatalogWorkflow } from '../types/ipc'

let shown: { locale: string; workflows: CatalogWorkflow[] } | null = null

export function lastShownCatalogWorkflows(locale: string): CatalogWorkflow[] | null {
  return shown?.locale === locale ? shown.workflows : null
}

export function rememberShownCatalogWorkflows(locale: string, workflows: CatalogWorkflow[]): void {
  shown = { locale, workflows }
}

export function sameCatalogWorkflows(a: CatalogWorkflow[], b: CatalogWorkflow[]): boolean {
  return a === b || JSON.stringify(a) === JSON.stringify(b)
}

export function _forgetShownCatalogWorkflowsForTest(): void {
  shown = null
}
