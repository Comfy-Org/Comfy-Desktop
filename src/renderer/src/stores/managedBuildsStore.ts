import { ref } from 'vue'
import { defineStore } from 'pinia'

import type { DevPlatformCloudBuild, ElectronApi } from '../types/ipc'

export const useManagedBuildsStore = defineStore('managedBuilds', () => {
  const api = (window as Window & { api: ElectronApi }).api
  const enabled = ref(false)
  const cloudBuilds = ref<DevPlatformCloudBuild[]>([])
  const pendingInstallBuildId = ref<string | null>(null)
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

  async function fetchCloudBuilds(): Promise<DevPlatformCloudBuild[]> {
    const generation = ++fetchGeneration
    if (!(await resolveEnabled())) {
      cloudBuilds.value = []
      return cloudBuilds.value
    }
    try {
      const next = await api.comfybuilder.listCloudBuilds()
      if (generation === fetchGeneration) cloudBuilds.value = next
    } catch {
      if (generation === fetchGeneration) cloudBuilds.value = []
    }
    return cloudBuilds.value
  }

  function clearCloudBuilds(): void {
    fetchGeneration += 1
    cloudBuilds.value = []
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
    resolveEnabled,
    fetchCloudBuilds,
    clearCloudBuilds,
    forgetCloudBuild,
    requestInstall,
    takePendingInstall
  }
})
