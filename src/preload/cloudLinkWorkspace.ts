import { isTrustedCloudUrl } from '../main/lib/trustedCloudUrl'

const TAB_WORKSPACE_KEY = 'Comfy.Workspace.Current'
const TAB_WORKSPACE_SESSION_KEYS = [
  TAB_WORKSPACE_KEY,
  'Comfy.Workspace.Token',
  'Comfy.Workspace.ExpiresAt',
  'Comfy.Workspace.OwnerUid'
]
const SWITCH_TARGET_KEY = 'Comfy.Workspace.SwitchTargetId'

function tabWorkspaceId(storage: Storage): string | null {
  try {
    const stored = storage.getItem(TAB_WORKSPACE_KEY)
    if (!stored) return null
    const parsed: unknown = JSON.parse(stored)
    const id = (parsed as { id?: unknown } | null)?.id
    return typeof id === 'string' ? id : null
  } catch {
    return null
  }
}

export function bootInLinkWorkspace(pageUrl: string, storage: Storage): boolean {
  if (!isTrustedCloudUrl(pageUrl)) return false
  const params = new URL(pageUrl).searchParams
  const workspaceId = params.get('workspace')
  if (!workspaceId || !params.get('deployment')) return false
  try {
    if (tabWorkspaceId(storage) === workspaceId) return false
    for (const key of TAB_WORKSPACE_SESSION_KEYS) storage.removeItem(key)
    storage.setItem(SWITCH_TARGET_KEY, workspaceId)
    return true
  } catch {
    return false
  }
}
