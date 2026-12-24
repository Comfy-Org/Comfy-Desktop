import { setTimeout as delay } from 'node:timers/promises'
import type {
  LocalShareLimit,
  LocalShareLimits,
  LocalShareOccupantDeployment,
  LocalShareOccupants
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { Build, BuildVersion } from '../comfybuilder/types'
import type {
  ComfyDeployClient,
  DeployLimits,
  DeploymentStatus,
  DeploymentSummary
} from '../comfydeploy/client'
import { runPool } from '../sources/standalone/templateDownloadCore'
import { cloudBuildStatus, listCloudBuilds } from './cloudBuilds'

const LOOKUP_CONCURRENCY = 6
const TEARDOWN_CHECK_MS = 3000
const TEARDOWN_CHECKS = 100

const LIMIT_BY_CODE = new Map<string | undefined, LocalShareLimit>([
  ['BUILD_LIMIT', 'builds'],
  ['RELEASE_LIMIT', 'versions'],
  ['CONCURRENCY_LIMIT', 'deployments']
])
const IN_USE_CODES = new Set<string | undefined>(['RELEASE_IN_USE', 'BUILD_IN_USE'])
const WITHOUT_SLOT = new Set<DeploymentStatus>(['failed', 'stopped', 'stop_failed'])

type Builder = Pick<
  ComfyBuilderClient,
  | 'getLimits'
  | 'listBuilds'
  | 'listVersions'
  | 'getReleaseOwner'
  | 'getBuild'
  | 'deleteVersion'
  | 'deleteBuild'
>
type Deploy = Pick<ComfyDeployClient, 'getLimits' | 'listLiveDeployments' | 'deleteDeployment'>

export function refusedLimit(error: unknown): LocalShareLimit | undefined {
  return error instanceof ComfyBuilderApiError ? LIMIT_BY_CODE.get(error.code) : undefined
}

function usage(max: unknown, used: unknown): { max: number; used: number } | undefined {
  return Number.isSafeInteger(max) && Number.isSafeInteger(used)
    ? { max: max as number, used: used as number }
    : undefined
}

function deploymentUsage(limits: DeployLimits) {
  return usage(limits.maxActiveDeployments, limits.used?.activeDeployments)
}

export function deploymentsFull(limits: DeployLimits): boolean {
  const deployments = deploymentUsage(limits)
  return !!deployments && deployments.used >= deployments.max
}

export async function shareLimits(
  builder: Pick<Builder, 'getLimits'>,
  deploy: Pick<Deploy, 'getLimits'>
): Promise<LocalShareLimits> {
  const [building, deploying] = await Promise.all([
    builder.getLimits().catch(() => null),
    deploy.getLimits().catch(() => null)
  ])
  const builds = usage(building?.maxBuilds, building?.used?.builds)
  const versions = usage(building?.maxTotalReleases, building?.used?.totalReleases)
  const deployments = deploying ? deploymentUsage(deploying) : undefined
  return {
    ...(builds && { builds }),
    ...(versions && { versions }),
    ...(deployments && { deployments })
  }
}

export async function unlessGone<T>(answer: Promise<T>): Promise<T | undefined> {
  try {
    return await answer
  } catch (error) {
    if (error instanceof ComfyBuilderApiError && error.kind === 'not-found') return undefined
    throw error
  }
}

async function versionsOf(builder: Builder, builds: Build[]) {
  const found = new Map<string, BuildVersion[]>()
  await runPool(builds, LOOKUP_CONCURRENCY, async (build) => {
    found.set(build.id, (await unlessGone(builder.listVersions(build.id))) ?? [])
  })
  return found
}

function usedBy(
  versions: BuildVersion[],
  deployments: DeploymentSummary[]
): LocalShareOccupantDeployment[] {
  const ids = new Set(versions.map((version) => version.id))
  return deployments
    .filter((deployment) => ids.has(deployment.releaseId))
    .map(({ id, name, status }) => ({ id, name: name ?? '', status: cloudBuildStatus(status) }))
}

export async function listOccupants(
  limit: LocalShareLimit,
  builder: Builder,
  deploy: Deploy
): Promise<LocalShareOccupants[LocalShareLimit]> {
  const [builds, deployments] = await Promise.all([
    builder.listBuilds(),
    deploy.listLiveDeployments()
  ])
  if (limit === 'deployments') {
    const holding = deployments.filter(({ status }) => !WITHOUT_SLOT.has(status))
    const rows = await listCloudBuilds(
      builder,
      { listLiveDeployments: async () => holding },
      builds
    )
    return rows.map(({ deploymentId, deploymentName, name, version, status }) => ({
      id: deploymentId,
      name: deploymentName ?? '',
      buildName: name,
      ...(version !== undefined && { version }),
      status
    }))
  }
  const versions = await versionsOf(builder, builds)
  if (limit === 'builds')
    return builds.map(({ id, name }) => {
      const held = versions.get(id) ?? []
      return { id, name, versions: held.length, deployments: usedBy(held, deployments) }
    })
  return builds.flatMap((build) =>
    (versions.get(build.id) ?? []).map((version) => ({
      id: version.id,
      name: build.name,
      version: version.version,
      deployments: usedBy([version], deployments)
    }))
  )
}

function inUse(error: unknown): boolean {
  return error instanceof ComfyBuilderApiError && IN_USE_CODES.has(error.code)
}

async function deploymentsHolding(
  limit: 'builds' | 'versions',
  id: string,
  builder: Builder,
  deploy: Deploy
): Promise<string[]> {
  const versions =
    limit === 'versions' ? [{ id }] : ((await unlessGone(builder.listVersions(id))) ?? [])
  const releases = new Set(versions.map((version) => version.id))
  const deployments = await deploy.listLiveDeployments()
  return deployments.filter(({ releaseId }) => releases.has(releaseId)).map((row) => row.id)
}

async function retryThroughTeardown(attempt: () => Promise<boolean>, current: () => void) {
  for (let check = 0; check < TEARDOWN_CHECKS; check++) {
    if (check) await delay(TEARDOWN_CHECK_MS)
    current()
    if (await attempt()) return
  }
  throw new Error('The deployment is still being deleted.')
}

export async function makeRoom(
  limit: LocalShareLimit,
  id: string,
  deploymentIds: string[],
  builder: Builder,
  deploy: Deploy,
  current: () => void
): Promise<void> {
  current()
  if (limit === 'deployments') {
    await unlessGone(deploy.deleteDeployment(id))
    return retryThroughTeardown(async () => {
      const deployment = (await deploy.listLiveDeployments()).find((row) => row.id === id)
      return !deployment || WITHOUT_SLOT.has(deployment.status)
    }, current)
  }
  const remove = () =>
    unlessGone(limit === 'versions' ? builder.deleteVersion(id) : builder.deleteBuild(id))
  try {
    return await remove()
  } catch (error) {
    if (!inUse(error) || !deploymentIds.length) throw error
    const confirmed = new Set(deploymentIds)
    const holding = await deploymentsHolding(limit, id, builder, deploy)
    if (holding.some((deploymentId) => !confirmed.has(deploymentId))) throw error
    for (const deploymentId of holding) {
      current()
      await unlessGone(deploy.deleteDeployment(deploymentId))
    }
  }
  await retryThroughTeardown(async () => {
    try {
      await remove()
      return true
    } catch (error) {
      if (!inUse(error)) throw error
      return false
    }
  }, current)
}
