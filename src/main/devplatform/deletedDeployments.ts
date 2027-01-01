import type { ComfyBuilderClient } from '../comfybuilder/client'
import type { ComfyDeployClient, DeploymentSummary } from '../comfydeploy/client'
import { runPool } from '../sources/standalone/templateDownloadCore'

const LOOKUP_CONCURRENCY = 6
const WIZARD_FOLDER_ID_LENGTH = 8
const PLATFORM_WIZARD_BUILD_FOLDER = /^[^/]+ \(([^/()]{8})\)\//

const buildIdByRelease = new Map<string, string>()

export function buildFolderKey(savedPath: string): string | null {
  return PLATFORM_WIZARD_BUILD_FOLDER.exec(savedPath)?.[1] ?? null
}

async function resolveBuilds(
  builder: Pick<ComfyBuilderClient, 'getReleaseOwner'>,
  deployments: readonly DeploymentSummary[]
): Promise<void> {
  const unknown = [...new Set(deployments.map(({ releaseId }) => releaseId))].filter(
    (releaseId) => !buildIdByRelease.has(releaseId)
  )
  await runPool(unknown, LOOKUP_CONCURRENCY, async (releaseId) => {
    const owner = await builder.getReleaseOwner(releaseId).catch(() => null)
    if (owner) buildIdByRelease.set(releaseId, owner.buildId)
  })
}

export async function buildsLeftWithoutDeployment(
  builder: Pick<ComfyBuilderClient, 'getReleaseOwner'>,
  deploy: Pick<ComfyDeployClient, 'listDeployments'>
): Promise<ReadonlySet<string>> {
  const deployments = await deploy.listDeployments()
  if (!deployments.some(({ deletedAt }) => deletedAt)) return new Set()
  await resolveBuilds(builder, deployments)
  const live = new Set<string>()
  const deleted = new Set<string>()
  for (const { releaseId, deletedAt } of deployments) {
    const key = buildIdByRelease.get(releaseId)?.slice(0, WIZARD_FOLDER_ID_LENGTH)
    if (key) (deletedAt ? deleted : live).add(key)
    else if (!deletedAt) throw new Error('Could not tell which Build a live deployment runs')
  }
  return new Set([...deleted].filter((key) => !live.has(key)))
}

export function _resetForTest(): void {
  buildIdByRelease.clear()
}
