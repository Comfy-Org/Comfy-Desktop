import { ref } from 'vue'
import { defineStore } from 'pinia'
import { useLocalStorage } from '@vueuse/core'

import { useAuthStore } from './authStore'
import type { DevPlatformCloudBuild, DevPlatformCloudBuildStatus, ElectronApi } from '../types/ipc'

export const TRANSITION_HOLD_MS = 5 * 60 * 1000

type HeldStatus = 'starting' | 'stopping'

export type DeletionOutcome = 'pending' | 'deleted' | 'failed' | 'timed-out'

const HELD_UNTIL_DONE: Record<HeldStatus, ReadonlySet<DevPlatformCloudBuildStatus>> = {
  starting: new Set(['stopped', 'deploying', 'starting']),
  stopping: new Set(['running', 'deploying', 'starting', 'stopping'])
}

export const useManagedBuildsStore = defineStore('managedBuilds', () => {
  const api = (window as Window & { api: ElectronApi }).api
  const enabled = ref(false)
  const cloudBuilds = ref<DevPlatformCloudBuild[]>([])
  const cloudBuildsLoading = ref(false)
  const cloudBuildsLoaded = ref(false)
  const loadedWorkspaceId = ref<string | null>(null)
  const workspaceHasBuilds = ref(false)
  const pendingInstallBuildId = ref<string | null>(null)
  const knownCloudBuildCounts = ref<Record<string, number>>({})
  const cloudBuildLastUsed = useLocalStorage<Record<string, number>>(
    'comfy.desktop.cloudDeploymentLastUsed',
    {}
  )
  const heldStatuses = new Map<string, { status: HeldStatus; until: number }>()
  const deletedUntil = new Map<string, { until: number; failedBefore: boolean }>()
  const deletionOutcomes = new Map<string, Exclude<DeletionOutcome, 'pending'>>()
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
    opts: { releaseHold?: string } = {}
  ): Promise<DevPlatformCloudBuild[]> {
    if (opts.releaseHold) heldStatuses.delete(opts.releaseHold)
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
    const workspaceId = useAuthStore().status.workspaceId ?? null
    try {
      const next = await api.comfybuilder.listCloudBuilds()
      if (generation === fetchGeneration) {
        cloudBuilds.value = withoutDeleted(next).map(holdTransition)
        cloudBuildsLoaded.value = true
        loadedWorkspaceId.value = workspaceId
      }
    } catch {
      const keepsLastList = workspaceId !== null && loadedWorkspaceId.value === workspaceId
      if (generation === fetchGeneration && !keepsLastList) {
        cloudBuilds.value = []
        cloudBuildsLoaded.value = false
        loadedWorkspaceId.value = null
      }
    } finally {
      if (generation === fetchGeneration) cloudBuildsLoading.value = false
    }
    return cloudBuilds.value
  }

  function recordCloudBuildUse(deploymentId: string): void {
    cloudBuildLastUsed.value = { ...cloudBuildLastUsed.value, [deploymentId]: Date.now() }
  }

  function clearCloudBuilds(): void {
    fetchGeneration += 1
    heldStatuses.clear()
    deletedUntil.clear()
    deletionOutcomes.clear()
    cloudBuilds.value = []
    cloudBuildsLoading.value = false
    cloudBuildsLoaded.value = false
    loadedWorkspaceId.value = null
    workspaceHasBuilds.value = false
  }

  function holdTransition(build: DevPlatformCloudBuild): DevPlatformCloudBuild {
    const held = heldStatuses.get(build.deploymentId)
    if (!held) return build
    if (Date.now() < held.until && HELD_UNTIL_DONE[held.status].has(build.status)) {
      return build.status === held.status ? build : { ...build, status: held.status }
    }
    heldStatuses.delete(build.deploymentId)
    return build
  }

  function markCloudBuildStatus(deploymentId: string, status: DevPlatformCloudBuildStatus): void {
    if (status === 'starting' || status === 'stopping') {
      heldStatuses.set(deploymentId, { status, until: Date.now() + TRANSITION_HOLD_MS })
    } else {
      heldStatuses.delete(deploymentId)
    }
    cloudBuilds.value = cloudBuilds.value.map((build) =>
      build.deploymentId === deploymentId ? { ...build, status } : build
    )
  }

  function withoutDeleted(next: DevPlatformCloudBuild[]): DevPlatformCloudBuild[] {
    const listed = new Map(next.map((build) => [build.deploymentId, build]))
    for (const [deploymentId, deletion] of deletedUntil) {
      const build = listed.get(deploymentId)
      if (build && build.status !== 'failed') deletion.failedBefore = false
      if (!build) {
        deletedUntil.delete(deploymentId)
        deletionOutcomes.set(deploymentId, 'deleted')
      } else if (build.status === 'failed' && !deletion.failedBefore) {
        deletedUntil.delete(deploymentId)
        deletionOutcomes.set(deploymentId, 'failed')
      } else if (Date.now() >= deletion.until) {
        deletedUntil.delete(deploymentId)
        deletionOutcomes.set(deploymentId, 'timed-out')
      }
    }
    return next.filter((build) => !deletedUntil.has(build.deploymentId))
  }

  function deletionOutcome(deploymentId: string): DeletionOutcome {
    if (deletedUntil.has(deploymentId)) return 'pending'
    return deletionOutcomes.get(deploymentId) ?? 'deleted'
  }

  function forgetCloudBuild(deploymentId: string): void {
    heldStatuses.delete(deploymentId)
    deletionOutcomes.delete(deploymentId)
    deletedUntil.set(deploymentId, {
      until: Date.now() + TRANSITION_HOLD_MS,
      failedBefore: cloudBuilds.value.some(
        (build) => build.deploymentId === deploymentId && build.status === 'failed'
      )
    })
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
    loadedWorkspaceId,
    workspaceHasBuilds,
    resolveEnabled,
    fetchCloudBuilds,
    clearCloudBuilds,
    forgetCloudBuild,
    deletionOutcome,
    markCloudBuildStatus,
    knownCloudBuildCounts,
    cloudBuildLastUsed,
    recordCloudBuildUse,
    requestInstall,
    takePendingInstall
  }
})
