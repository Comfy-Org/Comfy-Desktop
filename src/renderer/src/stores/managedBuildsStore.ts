import { ref } from 'vue'
import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'

import type { DevPlatformCloudBuild, DevPlatformCloudBuildStatus, ElectronApi } from '../types/ipc'

export const useManagedBuildsStore = defineStore('managedBuilds', () => {
  const api = (window as Window & { api: ElectronApi }).api
  const enabled = ref(false)
  const cloudBuilds = ref<DevPlatformCloudBuild[]>([])
  const cloudBuildsLoading = ref(false)
  const cloudBuildsLoaded = ref(false)
  const workspaceHasBuilds = ref(false)
  const pendingInstallBuildId = ref<string | null>(null)
  const knownCloudBuildCounts = ref<Record<string, number>>({})
  const cloudBuildLastUsed = useLocalStorage<Record<string, number>>(
    'comfy.desktop.cloudDeploymentLastUsed',
    {}
  )
  let enabledRequest: Promise<boolean> | undefined
  let fetchGeneration = 0

  function resolveEnabled(): Promise<boolean> {
    enabledRequest ??= Promise.resolve()
      .then(() => api.getManagedBuildsEnabled())
      .then((value) => {
        enabled.value = value === true
        return enabled.value
      })
      .catch(() => {
        enabledRequest = undefined
        return false
      })
    return enabledRequest
  }

  async function fetchCloudBuilds(
    opts: { keepOnFailure?: boolean } = {}
  ): Promise<DevPlatformCloudBuild[]> {
    const generation = ++fetchGeneration
    if (!(await resolveEnabled())) {
      cloudBuilds.value = []
      return cloudBuilds.value
    }
    cloudBuildsLoading.value = true
    void Promise.resolve()
      .then(() => api.comfybuilder.hasWorkspaceBuilds())
      .then((hasBuilds) => {
        if (generation === fetchGeneration) workspaceHasBuilds.value = hasBuilds
      })
      .catch(() => {})
    try {
      const next = await api.comfybuilder.listCloudBuilds()
      if (generation === fetchGeneration) cloudBuilds.value = next
    } catch {
      if (generation === fetchGeneration && !opts.keepOnFailure) cloudBuilds.value = []
    } finally {
      if (generation === fetchGeneration) {
        cloudBuildsLoading.value = false
        cloudBuildsLoaded.value = true
      }
    }
    return cloudBuilds.value
  }

  function recordCloudBuildUse(deploymentId: string): void {
    cloudBuildLastUsed.value = { ...cloudBuildLastUsed.value, [deploymentId]: Date.now() }
  }

  function clearCloudBuilds(): void {
    fetchGeneration += 1
    cloudBuilds.value = []
    cloudBuildsLoading.value = false
    cloudBuildsLoaded.value = false
    workspaceHasBuilds.value = false
  }

  function markCloudBuildStatus(deploymentId: string, status: DevPlatformCloudBuildStatus): void {
    cloudBuilds.value = cloudBuilds.value.map((build) =>
      build.deploymentId === deploymentId ? { ...build, status } : build
    )
  }

  function forgetCloudBuild(deploymentId: string): void {
    cloudBuilds.value = cloudBuilds.value.filter((build) => build.deploymentId !== deploymentId)
  }

  function requestInstall(buildId: string): void {
    pendingInstallBuildId.value = buildId
  }

  function takePendingInstall(): string | null {
    const buildId = pendingInstallBuildId.value
    pendingInstallBuildId.value = null
    return buildId
  }

  return {
    enabled,
    cloudBuilds,
    cloudBuildsLoading,
    cloudBuildsLoaded,
    workspaceHasBuilds,
    resolveEnabled,
    fetchCloudBuilds,
    clearCloudBuilds,
    forgetCloudBuild,
    markCloudBuildStatus,
    knownCloudBuildCounts,
    cloudBuildLastUsed,
    recordCloudBuildUse,
    requestInstall,
    takePendingInstall
  }
})
