import { CATALOG_WORKFLOWS_ENABLED } from './catalogWorkflows'

export const NEW_WINDOW_DASHBOARD_PAGES = [
  'home',
  'workflows',
  'apps',
  'assets',
  'chooser'
] as const

export type NewWindowDashboardPage = (typeof NEW_WINDOW_DASHBOARD_PAGES)[number]

export function isNewWindowDashboardPage(page: unknown): page is NewWindowDashboardPage {
  return (NEW_WINDOW_DASHBOARD_PAGES as readonly unknown[]).includes(page)
}

export function isShownDashboardPage(page: unknown): page is NewWindowDashboardPage {
  return isNewWindowDashboardPage(page) && (page !== 'workflows' || CATALOG_WORKFLOWS_ENABLED)
}
