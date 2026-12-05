import { computed, onScopeDispose, ref, watch } from 'vue'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import type { DevPlatformCloudBuild } from '../types/ipc'

export const SIDEBAR_DEPLOYMENT_PREVIEW = 3
const REFRESH_GAP_MS = 5000

export function useSidebarCloudDeployments() {
  const store = useManagedBuildsStore()
  const authStore = useAuthStore()
  const dashboardScope = useDashboardScopeStore()
  const expanded = ref(false)
  void store.resolveEnabled()

  const inSelectedWorkspace = computed(() => {
    const sessionWorkspace = authStore.status.workspaceId
    return (
      !!sessionWorkspace &&
      sessionWorkspace === authStore.sessionWorkspaceFor(dashboardScope.selectedWorkspaceId)
    )
  })

  let lastFetch = 0
  function refresh(): void {
    if (!authStore.isSignedIn || store.cloudBuildsLoading) return
    const now = Date.now()
    if (now - lastFetch < REFRESH_GAP_MS) return
    lastFetch = now
    void store.fetchCloudBuilds({ keepOnFailure: true })
  }

  watch(
    () => [authStore.isSignedIn, authStore.status.workspaceId] as const,
    ([signedIn]) => {
      expanded.value = false
      if (!signedIn) return
      lastFetch = 0
      refresh()
    },
    { immediate: true }
  )
  window.addEventListener('focus', refresh)
  onScopeDispose(() => window.removeEventListener('focus', refresh))

  function lastUsedOf(build: DevPlatformCloudBuild): number {
    return store.cloudBuildLastUsed[build.deploymentId] ?? 0
  }

  function updatedOf(build: DevPlatformCloudBuild): number {
    const time = Date.parse(build.updatedAt)
    return Number.isNaN(time) ? 0 : time
  }

  const running = computed(() =>
    store.enabled && inSelectedWorkspace.value
      ? store.cloudBuilds
          .filter((build) => build.status === 'running')
          .sort((a, b) => lastUsedOf(b) - lastUsedOf(a) || updatedOf(b) - updatedOf(a))
      : []
  )

  const shown = computed(() =>
    expanded.value ? running.value : running.value.slice(0, SIDEBAR_DEPLOYMENT_PREVIEW)
  )
  const hiddenCount = computed(() => running.value.length - shown.value.length)
  const collapsible = computed(
    () => expanded.value && running.value.length > SIDEBAR_DEPLOYMENT_PREVIEW
  )

  async function open(build: DevPlatformCloudBuild): Promise<void> {
    store.recordCloudBuildUse(build.deploymentId)
    await window.api.comfybuilder.openCloudBuild(
      build.deploymentId,
      build.deploymentName ?? build.name
    )
  }

  return {
    shown,
    total: computed(() => running.value.length),
    hiddenCount,
    collapsible,
    showAll: () => (expanded.value = true),
    showLess: () => (expanded.value = false),
    open
  }
}
