import { computed, type ComputedRef, type Ref } from 'vue'
import { PERSONAL_WORKSPACE_ID } from '@comfyorg/desktop-host-contract/src/shared/workspaces'
import { useAuthStore } from '../stores/authStore'

export interface WorkspaceBadge {
  name: string
  tier: string | null
}

export function useWorkspaceBadge(
  selectedWorkspaceId: Readonly<Ref<string | null>>
): ComputedRef<WorkspaceBadge | undefined> {
  const authStore = useAuthStore()
  return computed(() => {
    const id = selectedWorkspaceId.value
    const workspace =
      id === PERSONAL_WORKSPACE_ID
        ? authStore.personalWorkspace
        : authStore.workspaces.find((candidate) => candidate.id === id)
    return workspace
      ? { name: workspace.name, tier: workspace.subscriptionTier ?? null }
      : undefined
  })
}
