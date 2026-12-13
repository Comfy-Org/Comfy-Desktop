import type { OpenTemplateOptions } from '@comfyorg/desktop-host-contract/src/shared/templateSearch'

export const CLAIM_WINDOW_MS = 60_000
export const LAUNCHER_SEARCH_OPEN_SOURCE = 'launcher_search'

interface PendingOpen {
  templateId: string
  options?: OpenTemplateOptions
  queuedAt: number
  claimed: boolean
}

const pending = new Map<string, PendingOpen>()

export function isWorkflowTemplateOpenTarget(templateId: unknown): templateId is string {
  if (typeof templateId !== 'string') return false
  const trimmed = templateId.trim()
  if (!trimmed || trimmed.length > 160) return false
  if (trimmed.startsWith('app:') || trimmed === 'agent_create') return false
  return /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(trimmed)
}

export function buildTemplateDeeplink(
  comfyUrl: string,
  templateId: string,
  options?: OpenTemplateOptions
): string {
  if (!isWorkflowTemplateOpenTarget(templateId)) return comfyUrl
  try {
    const url = new URL(comfyUrl)
    url.searchParams.set('template', templateId)
    url.searchParams.set('source', 'default')
    url.searchParams.set('open_source', LAUNCHER_SEARCH_OPEN_SOURCE)
    if (options?.searchId) url.searchParams.set('search_id', options.searchId)
    if (options?.searchSessionId) url.searchParams.set('search_session_id', options.searchSessionId)
    return url.toString()
  } catch {
    return comfyUrl
  }
}

export function queueTemplateOpen(
  installationId: string,
  templateId: string,
  options?: OpenTemplateOptions,
  now = Date.now()
): boolean {
  if (!isWorkflowTemplateOpenTarget(templateId)) return false
  pending.set(installationId, { templateId, options, queuedAt: now, claimed: false })
  return true
}

export function claimTemplateOpen(installationId: string, now = Date.now()): void {
  const open = pending.get(installationId)
  if (!open || open.claimed) return
  if (now - open.queuedAt <= CLAIM_WINDOW_MS) open.claimed = true
  else pending.delete(installationId)
}

export function dropTemplateOpen(installationId: string): void {
  pending.delete(installationId)
}

export function takeLaunchUrl(installationId: string, comfyUrl: string): string {
  const open = pending.get(installationId)
  if (!open?.claimed) return comfyUrl
  pending.delete(installationId)
  return buildTemplateDeeplink(comfyUrl, open.templateId, open.options)
}

export function _resetPendingTemplateOpensForTest(): void {
  pending.clear()
}
