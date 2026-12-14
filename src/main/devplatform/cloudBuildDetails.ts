import { ComfyBuilderApiError, type ComfyBuilderClient } from '../comfybuilder/client'
import type { BaseImage, BuildVersion } from '../comfybuilder/types'
import type { ComfyDeployClient, ComputeCatalog, DeploymentDetail } from '../comfydeploy/client'
import type {
  DevPlatformCloudBuildContents,
  DevPlatformCloudBuildDeploymentSettings,
  DevPlatformCloudBuildDetails,
  DevPlatformCloudBuildUpdate
} from '@comfyorg/desktop-host-contract/src/types/ipc'
import type { ComfyTagLookup } from './comfyTags'

const CREDITS_PER_USD = 211
const MICROS_PER_USD = 1_000_000
const DAY_MS = 86_400_000
const SPEND_DAYS = 7
const FULL_SHA = /^[0-9a-f]{40}$/i
const SHORT_SHA = /^[0-9a-f]{7,39}$/i

type DetailsBuilder = Pick<
  ComfyBuilderClient,
  'getReleaseOwner' | 'getBuildDefinition' | 'listBaseImages' | 'listVersions'
>
type DetailsDeploy = Pick<
  ComfyDeployClient,
  'getDeployment' | 'getComputeCatalog' | 'deploymentChargedMicroUsd'
>

export function creditsFromMicroUsd(micros: number): number {
  return Math.round((micros / MICROS_PER_USD) * CREDITS_PER_USD)
}

export function spendWindow(now: Date): { startingOn: string; endingBefore: string } {
  const startOfToday = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())
  const endingBefore = startOfToday + DAY_MS
  return {
    startingOn: new Date(endingBefore - SPEND_DAYS * DAY_MS).toISOString(),
    endingBefore: new Date(endingBefore).toISOString()
  }
}

export function comfyVersionLabel(ref: string | undefined): string | undefined {
  if (!ref) return undefined
  return FULL_SHA.test(ref) ? ref.slice(0, 7) : ref
}

function gpuLabel(catalog: ComputeCatalog | null, gpuClass: string): string {
  for (const region of catalog?.regions ?? []) {
    const label = region.gpus?.find((gpu) => gpu.gpuClass === gpuClass)?.label
    if (label) return label
  }
  return catalog?.requestable?.find((gpu) => gpu.gpuClass === gpuClass)?.label ?? gpuClass
}

function regionLabel(catalog: ComputeCatalog | null, region: string): string {
  return catalog?.regions?.find((entry) => entry.region === region)?.label ?? region
}

export function deploymentSettings(
  deployment: DeploymentDetail,
  catalog: ComputeCatalog | null
): DevPlatformCloudBuildDeploymentSettings {
  const config = deployment.computeConfig ?? {}
  return {
    ...(config.gpuClass ? { gpu: gpuLabel(catalog, config.gpuClass) } : {}),
    ...(config.region ? { region: regionLabel(catalog, config.region) } : {}),
    ...(typeof config.min === 'number' ? { minWorkers: config.min } : {}),
    ...(typeof config.max === 'number' ? { maxWorkers: config.max } : {}),
    ...(typeof config.keepWarmSeconds === 'number'
      ? { keepWarmSeconds: config.keepWarmSeconds }
      : {}),
    ...(Array.isArray(config.startupArgs) ? { startupArgs: config.startupArgs } : {}),
    ...(typeof deployment.editor === 'boolean' ? { editor: deployment.editor } : {})
  }
}

export function newerVersion(
  versions: readonly BuildVersion[],
  current: number | undefined
): DevPlatformCloudBuildUpdate | undefined {
  if (current === undefined) return undefined
  const newest = versions
    .filter((version) => version.deployable === true && version.version > current)
    .sort((a, b) => b.version - a.version)[0]
  return newest ? { releaseId: newest.id, version: newest.version } : undefined
}

async function settled<T>(work: Promise<T>): Promise<T | null> {
  try {
    return await work
  } catch {
    return null
  }
}

function buildImage(
  definition: { baseImage?: string } | null,
  images: readonly BaseImage[] | null
): BaseImage | undefined {
  if (!definition || !images) return undefined
  return definition.baseImage
    ? images.find((image) => image.id === definition.baseImage)
    : images.find((image) => image.isDefault)
}

const TAG_WAIT_MS = 3000

function within<T>(work: Promise<T>, ms: number): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(undefined), ms)
    work.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error: unknown) => {
        clearTimeout(timer)
        reject(error)
      }
    )
  })
}

async function comfyFacts(
  ref: string | undefined,
  tagOf: ComfyTagLookup
): Promise<{ comfyuiVersion?: string; comfyuiCommit?: string }> {
  if (!ref) return {}
  if (SHORT_SHA.test(ref)) return { comfyuiCommit: ref.slice(0, 7) }
  if (!FULL_SHA.test(ref)) return { comfyuiVersion: ref }
  const tag = await settled(within(tagOf(ref), TAG_WAIT_MS))
  return tag ? { comfyuiVersion: tag } : { comfyuiCommit: ref.slice(0, 7) }
}

type SpendRead = { credits: number } | { refused: true } | null

async function readSpend(work: Promise<number>): Promise<SpendRead> {
  try {
    return { credits: creditsFromMicroUsd(await work) }
  } catch (err) {
    return err instanceof ComfyBuilderApiError && err.status === 403 ? { refused: true } : null
  }
}

function spendFacts(spend: SpendRead): { spendCredits7d?: number; canReadSpend?: boolean } {
  if (!spend) return {}
  return 'refused' in spend
    ? { canReadSpend: false }
    : { spendCredits7d: spend.credits, canReadSpend: true }
}

export async function loadCloudBuildDetails(
  builder: DetailsBuilder,
  deploy: DetailsDeploy,
  deploymentId: string,
  now: Date = new Date(),
  tagOf: ComfyTagLookup = async () => undefined
): Promise<DevPlatformCloudBuildDetails> {
  const deployment = await deploy.getDeployment(deploymentId)
  const owner = await builder.getReleaseOwner(deployment.releaseId)
  const definitionRead = settled(builder.getBuildDefinition(owner.buildId))
  const comfyRead = definitionRead.then((read) => comfyFacts(read?.baseComfyVersion, tagOf))
  const [definition, comfy, baseImages, versions, catalog, spend] = await Promise.all([
    definitionRead,
    comfyRead,
    settled(builder.listBaseImages()),
    settled(builder.listVersions(owner.buildId)),
    settled(deploy.getComputeCatalog()),
    readSpend(deploy.deploymentChargedMicroUsd(deploymentId, spendWindow(now)))
  ])
  const image = buildImage(definition, baseImages)
  const pending = deployment.pendingUpdate
  const pendingReleaseId = pending?.releaseId
  const pendingVersion = pendingReleaseId
    ? versions?.find((version) => version.id === pendingReleaseId)?.version
    : undefined
  const update = versions && !pending ? newerVersion(versions, owner.version) : undefined
  return {
    releaseId: deployment.releaseId,
    updateChecked: versions !== null && owner.version !== undefined,
    ...(pending
      ? {
          pendingUpdate: {
            ...(pendingReleaseId ? { releaseId: pendingReleaseId } : {}),
            ...(pendingVersion !== undefined ? { version: pendingVersion } : {}),
            ...(pending.status === 'failed' ? { failed: true } : {})
          }
        }
      : {}),
    ...comfy,
    ...(image?.torch ? { torchVersion: image.torch } : {}),
    ...(image?.cuda ? { cudaVersion: image.cuda } : {}),
    ...(image?.python ? { pythonVersion: image.python } : {}),
    ...spendFacts(spend),
    deployment: deploymentSettings(deployment, catalog),
    ...(update ? { update } : {})
  }
}

export async function loadCloudBuildContents(
  builder: Pick<ComfyBuilderClient, 'getReleaseContents'>,
  deploy: Pick<ComfyDeployClient, 'getDeployment'>,
  deploymentId: string
): Promise<DevPlatformCloudBuildContents> {
  const deployment = await deploy.getDeployment(deploymentId)
  const contents = await builder.getReleaseContents(deployment.releaseId)
  return {
    customNodes: contents.customNodes.map((node) => {
      const version = node.version ?? comfyVersionLabel(node.commit)
      return version ? { name: node.name, version } : { name: node.name }
    }),
    models: contents.models
  }
}

async function withoutBuilderDetail<T>(work: Promise<T>): Promise<T> {
  try {
    return await work
  } catch (err) {
    if (!(err instanceof ComfyBuilderApiError)) throw err
    throw new ComfyBuilderApiError(err.kind === 'network' ? 'network' : 'server', '', err.status)
  }
}

export type CloudBuildUpdateOutcome =
  'updated' | 'not-newer' | 'other-build' | 'not-deployable' | 'unknown-state' | 'stale-session'

export async function updateCloudBuild(
  builder: Pick<ComfyBuilderClient, 'getReleaseOwner' | 'listVersions'>,
  deploy: Pick<ComfyDeployClient, 'getDeployment' | 'moveDeployment'>,
  deploymentId: string,
  releaseId: string,
  stillCurrent: () => boolean = () => true
): Promise<CloudBuildUpdateOutcome> {
  const deployment = await deploy.getDeployment(deploymentId)
  if (typeof deployment.revision !== 'number') return 'unknown-state'
  const current = await withoutBuilderDetail(builder.getReleaseOwner(deployment.releaseId))
  const versions = await withoutBuilderDetail(builder.listVersions(current.buildId))
  const target = versions.find((version) => version.id === releaseId)
  if (!target) return 'other-build'
  if (target.deployable !== true) return 'not-deployable'
  if (current.version === undefined) return 'unknown-state'
  if (target.version <= current.version) return 'not-newer'
  if (!stillCurrent()) return 'stale-session'
  const baseRevision = deployment.pendingUpdate?.baseRevision ?? deployment.revision
  await deploy.moveDeployment(deploymentId, baseRevision, releaseId)
  return 'updated'
}
