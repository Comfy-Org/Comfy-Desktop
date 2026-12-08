import type { ComfyBuilderApiError, ComfyBuilderClient } from '../comfybuilder/client'
import type { Build } from '../comfybuilder/types'
import type { ComfyDeployClient, DeploymentStatus } from '../comfydeploy/client'
import { runPool } from '../sources/standalone/templateDownloadCore'
import type {
  DevPlatformCloudBuild,
  DevPlatformCloudBuildStatus
} from '@comfyorg/desktop-host-contract/src/types/ipc'

const BUILD_CONCURRENCY = 6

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

async function cloudBuildsOf(
  builder: Pick<ComfyBuilderClient, 'listVersions'>,
  deploy: Pick<ComfyDeployClient, 'listLiveDeployments'>,
  build: Build
): Promise<DevPlatformCloudBuild[]> {
  const deployments = await deploy.listLiveDeployments(build.id)
  if (deployments.length === 0) return []
  const versions = await builder.listVersions(build.id).catch(() => [])
  const versionOf = new Map(versions.map((version) => [version.id, version.version]))
  return deployments.map((deployment) => {
    const version = versionOf.get(deployment.releaseId)
    return {
      deploymentId: deployment.id,
      buildId: build.id,
      name: build.name,
      ...(deployment.name ? { deploymentName: deployment.name } : {}),
      ...(version !== undefined ? { version } : {}),
      status: cloudBuildStatus(deployment.status),
      updatedAt: deployment.updatedAt
    }
  })
}

export async function listCloudBuilds(
  builder: Pick<ComfyBuilderClient, 'listVersions'>,
  deploy: Pick<ComfyDeployClient, 'listLiveDeployments'>,
  builds: readonly Build[]
): Promise<DevPlatformCloudBuild[]> {
  const perBuild: DevPlatformCloudBuild[][] = new Array(builds.length).fill([])
  await runPool(builds, BUILD_CONCURRENCY, async (build, index) => {
    try {
      perBuild[index] = await cloudBuildsOf(builder, deploy, build)
    } catch (err) {
      const failure = err as Partial<ComfyBuilderApiError>
      console.warn('[dev-platform] Could not list Cloud deployments of a build:', {
        kind: failure?.kind,
        status: failure?.status,
        message: failure?.message
      })
    }
  })
  return perBuild.flat().sort((a, b) => timeOf(b.updatedAt) - timeOf(a.updatedAt))
}
