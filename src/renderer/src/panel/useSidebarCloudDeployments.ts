import { computed, onScopeDispose, ref, watch } from 'vue'
import { useAuthStore } from '../stores/authStore'
import { useDashboardScopeStore } from '../stores/dashboardScopeStore'
import { useManagedBuildsStore } from '../stores/managedBuildsStore'
import type { DevPlatformCloudBuild } from '../types/ipc'

export const SIDEBAR_DEPLOYMENT_PREVIEW = 3
const REFRESH_GAP_MS = 5000
export const SIDEBAR_LOADING_LIMIT_MS = 30000

export function useSidebarCloudDeployments() {
  const store = useManagedBuildsStore()
  const authStore = useAuthStore()
  const dashboardScope = useDashboardScopeStore()
  const expanded = ref(false)
  void store.resolveEnabled()

  const sessionWorkspace = computed(() => authStore.status.workspaceId ?? null)
  const selectedSessionWorkspace = computed(() =>
    authStore.sessionWorkspaceFor(dashboardScope.selectedWorkspaceId)
  )
  const loadedWorkspace = ref<string | null>(null)
  let loadingWorkspace: string | null = null

  watch(
    () => store.cloudBuildsLoading,
    (loading) => {
      if (loading) loadingWorkspace = sessionWorkspace.value
      else if (store.cloudBuildsLoaded && loadingWorkspace === sessionWorkspace.value)
        loadedWorkspace.value = loadingWorkspace
    }
  )

  const ready = computed(
    () =>
      !!selectedSessionWorkspace.value &&
      sessionWorkspace.value === selectedSessionWorkspace.value &&
      loadedWorkspace.value === selectedSessionWorkspace.value
  )

  const waiting = computed(
    () => store.enabled && authStore.isSignedIn && !!selectedSessionWorkspace.value && !ready.value
  )
  const waitedTooLong = ref(false)
  let waitTimer: ReturnType<typeof setTimeout> | undefined
  watch(
    waiting,
    (isWaiting) => {
      clearTimeout(waitTimer)
      waitedTooLong.value = false
      if (isWaiting)
        waitTimer = setTimeout(() => (waitedTooLong.value = true), SIDEBAR_LOADING_LIMIT_MS)
    },
    { immediate: true }
  )
  onScopeDispose(() => clearTimeout(waitTimer))
  const loading = computed(() => waiting.value && !waitedTooLong.value)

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
      if (!signedIn) {
        loadedWorkspace.value = null
        return
      }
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
    store.enabled && ready.value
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
    loading,
    total: computed(() => running.value.length),
    hiddenCount,
    collapsible,
    showAll: () => (expanded.value = true),
    showLess: () => (expanded.value = false),
    open
  }
}
