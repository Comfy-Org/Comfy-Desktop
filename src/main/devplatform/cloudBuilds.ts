import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { Build } from '../comfybuilder/types'
import type { ComfyDeployClient, DeploymentStatus } from '../comfydeploy/client'
import { runPool } from '../sources/standalone/templateDownloadCore'
import type {
  DevPlatformCloudBuild,
  DevPlatformCloudBuildStatus
} from '@comfyorg/desktop-host-contract/src/types/ipc'

const LOOKUP_CONCURRENCY = 6

const STATUS_BY_DEPLOYMENT: Record<DeploymentStatus, DevPlatformCloudBuildStatus> = {
  queued: 'deploying',
  provisioning: 'deploying',
  starting: 'starting',
  ready: 'running',
  unhealthy: 'failed',
  stopping: 'stopping',
  stop_failed: 'failed',
  stopped: 'stopped',
  failed: 'failed'
}

function timeOf(value: string): number {
  const time = Date.parse(value)
  return Number.isNaN(time) ? 0 : time
}

export function cloudBuildStatus(status: string): DevPlatformCloudBuildStatus {
  return Object.hasOwn(STATUS_BY_DEPLOYMENT, status)
    ? STATUS_BY_DEPLOYMENT[status as DeploymentStatus]
    : 'failed'
}

async function lookupAll<T>(
  ids: readonly string[],
  lookup: (id: string) => Promise<T>
): Promise<Map<string, T>> {
  const found = new Map<string, T>()
  await runPool(ids, LOOKUP_CONCURRENCY, async (id) => {
    found.set(id, await lookup(id))
  })
  return found
}

export async function listCloudBuilds(
  builder: Pick<ComfyBuilderClient, 'getReleaseOwner' | 'getBuild'>,
  deploy: Pick<ComfyDeployClient, 'listLiveDeployments'>,
  knownBuilds: readonly Build[]
): Promise<DevPlatformCloudBuild[]> {
  const deployments = await deploy.listLiveDeployments()
  if (deployments.length === 0) return []
  const releases = await lookupAll(
    [...new Set(deployments.map((deployment) => deployment.releaseId))],
    (releaseId) => builder.getReleaseOwner(releaseId)
  )
  const buildNames = new Map(knownBuilds.map((build) => [build.id, build.name]))
  const unknownBuildIds = [
    ...new Set([...releases.values()].map((release) => release.buildId))
  ].filter((buildId) => !buildNames.has(buildId))
  const fetched = await lookupAll(unknownBuildIds, (buildId) => builder.getBuild(buildId))
  for (const [buildId, build] of fetched) buildNames.set(buildId, build.name)
  return deployments
    .map((deployment): DevPlatformCloudBuild => {
      const release = releases.get(deployment.releaseId)!
      return {
        deploymentId: deployment.id,
        buildId: release.buildId,
        name: buildNames.get(release.buildId) ?? '',
        ...(deployment.name ? { deploymentName: deployment.name } : {}),
        ...(release.version !== undefined ? { version: release.version } : {}),
        status: cloudBuildStatus(deployment.status),
        updatedAt: deployment.updatedAt
      }
    })
    .sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
}
