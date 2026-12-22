import { setTimeout as delay } from 'node:timers/promises'
import type {
  LocalPublication,
  LocalPublicationOptions
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { STAGING_PLATFORM_API_ORIGIN } from '../cloud/previewOrigin'
import { ComfyBuilderApiError, errorDetail } from '../comfybuilder/client'
import type { DeployLimits, DeploymentDetail } from '../comfydeploy/client'

type Token = (signal: AbortSignal) => Promise<string>
type Gpu = LocalPublicationOptions['gpus'][number]
type Catalog = {
  regions: {
    region: string
    gpus: (Omit<Gpu, 'hourlyUsdByRegion'> & { pricePerHourUsd: number; status?: string })[]
  }[]
  storage?: { storageType: string; pricePerGbMonthUsd: number }[]
}
type Release = {
  id: string
  buildId: string
  status: string
  deployable: boolean
  artifacts: { os: string; gpu: string; status: string }[]
}

export class VersionGoneError extends Error {}

const MAX_RETRIES = 3
const WITHOUT_RETRY = MAX_RETRIES

export function publicationApi(token: Token, signal: AbortSignal) {
  async function request<T>(route: string, body?: unknown, key?: string, retry = 0): Promise<T> {
    const bearer = await token(signal)
    signal.throwIfAborted()
    const response = await fetch(STAGING_PLATFORM_API_ORIGIN + route, {
      method: body ? 'POST' : 'GET',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: {
        Authorization: 'Bearer ' + bearer,
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {})
      },
      body: body ? JSON.stringify(body) : undefined
    }).catch((error: unknown) => {
      if (body || retry >= MAX_RETRIES || signal.aborted) throw error
      return null
    })
    if (
      !body &&
      retry < MAX_RETRIES &&
      (!response || response.status === 429 || response.status >= 500)
    ) {
      await response?.body?.cancel()
      await delay(2000 * 2 ** retry, undefined, { signal })
      return request<T>(route, undefined, undefined, retry + 1)
    }
    if (!response) throw new Error('Staging unavailable.')
    if (!response.ok) {
      const { reason, code } = await errorDetail(response)
      throw new ComfyBuilderApiError(
        'server',
        'Staging request failed (' + response.status + ')' + reason,
        response.status,
        code
      )
    }
    return (await response.json()) as T
  }
  return {
    catalog: () => request<Catalog>('/deploy/v1/compute-catalog?levels=all'),
    publish: (id: string, os: string[]) =>
      request<{ releaseId: string }>('/builder/v1/builds/' + encodeURIComponent(id) + '/releases', {
        targets: os.map((target) => ({ os: target, gpu: 'nvidia' }))
      }),
    release: (id: string) => request<Release>('/builder/v1/releases/' + encodeURIComponent(id)),
    async assertVersionExists(id: string) {
      const answer = await request<{ labels?: unknown }>(
        '/builder/v1/release-labels?id=' + encodeURIComponent(id),
        undefined,
        undefined,
        WITHOUT_RETRY
      ).catch(() => null)
      if (Array.isArray(answer?.labels) && !answer.labels.length)
        throw new VersionGoneError('The version was deleted.')
    },
    deploy: (
      releaseId: string,
      computeConfig: NonNullable<LocalPublication['cloud']>,
      key: string
    ) =>
      request<{ id: string }>(
        '/deploy/v1/deployments',
        { releaseId, computeConfig, editor: true },
        key
      ),
    deployLimits: () => request<DeployLimits>('/deploy/v1/limits'),
    deployment: (id: string) =>
      request<DeploymentDetail>('/deploy/v1/deployments/' + encodeURIComponent(id))
  }
}

type Api = ReturnType<typeof publicationApi>

export function publicationOptions(catalog: Catalog): LocalPublicationOptions {
  const cards = new Map<string, Gpu>()
  for (const { region, gpus } of catalog.regions) {
    if (typeof region !== 'string' || !region.trim()) continue
    for (const { gpuClass, label, vramGb, pricePerHourUsd, status } of gpus) {
      if (!gpuClass || status === 'at_capacity' || !Number.isFinite(pricePerHourUsd)) continue
      const card = cards.get(gpuClass) ?? {
        gpuClass,
        label,
        vramGb,
        hourlyUsdByRegion: {} as Record<string, number>
      }
      card.hourlyUsdByRegion[region] = pricePerHourUsd
      cards.set(gpuClass, card)
    }
  }
  const storage = catalog.storage?.find((rate) => rate.storageType === 'network_standard')
  return {
    gpus: [...cards.values()],
    storagePricePerGbMonth: storage?.pricePerGbMonthUsd
  }
}

export function validPublication(
  plan: LocalPublication,
  options?: LocalPublicationOptions
): boolean {
  if (!plan || typeof plan.windows !== 'boolean' || !options) return false
  if (plan.kind !== 'share' && plan.kind !== 'run') return false
  if (plan.kind === 'run' && plan.windows) return false
  const c = plan.cloud
  if (c === undefined) return plan.windows
  return (
    !!c &&
    options.gpus.some(
      (g) =>
        g.gpuClass === c.gpuClass &&
        typeof c.region === 'string' &&
        Object.hasOwn(g.hourlyUsdByRegion, c.region)
    ) &&
    Number.isInteger(c.min) &&
    Number.isInteger(c.max) &&
    c.min >= 0 &&
    c.min <= c.max &&
    c.max >= 1 &&
    c.max <= 20 &&
    Number.isInteger(c.keepWarmSeconds) &&
    c.keepWarmSeconds >= 30 &&
    c.keepWarmSeconds <= 1200 &&
    Array.isArray(c.startupArgs) &&
    c.startupArgs.length <= 16 &&
    c.startupArgs.every((arg) => typeof arg === 'string' && arg.length <= 64)
  )
}

async function waitForReady(read: () => Promise<boolean>, signal: AbortSignal) {
  for (;;) {
    signal.throwIfAborted()
    if (await read()) return
    await delay(4000, undefined, { signal })
  }
}

function checkId(id: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Missing result ID.')
}

export async function publishVersion(
  api: Api,
  plan: LocalPublication,
  buildId: string,
  signal: AbortSignal,
  published: (releaseId: string) => void
): Promise<string> {
  checkId(buildId)
  const targets = [...(plan.windows ? ['windows'] : []), ...(plan.cloud ? ['linux'] : [])]
  const { releaseId } = await api.publish(buildId, targets)
  checkId(releaseId)
  published(releaseId)
  await waitForReady(async () => {
    const release = await api.release(releaseId).catch(async (error: unknown) => {
      await api.assertVersionExists(releaseId)
      throw error
    })
    await api.assertVersionExists(releaseId)
    if (
      release.id !== releaseId ||
      release.buildId !== buildId ||
      ['stopping', 'stopped', 'failed'].includes(release.status)
    )
      throw new Error('Release unavailable.')
    const artifacts = targets.map((os) =>
      release.artifacts?.find((a) => a.os === os && a.gpu === 'nvidia')
    )
    if (artifacts.some((a) => a && ['failed', 'stopped', 'stopping'].includes(a.status)))
      throw new Error('Build failed.')
    if (release.status !== 'complete') return false
    if (!artifacts.every((a) => a?.status === 'ready') || (plan.cloud && !release.deployable))
      throw new Error('Incomplete build.')
    return true
  }, signal)
  return releaseId
}

export async function deployVersion(
  api: Api,
  cloud: NonNullable<LocalPublication['cloud']>,
  releaseId: string,
  jobId: string,
  signal: AbortSignal,
  created: (deploymentId: string) => void
) {
  const { gpuClass, region, min, max, keepWarmSeconds, startupArgs } = cloud
  const { id } = await api.deploy(
    releaseId,
    { gpuClass, region, min, max, keepWarmSeconds, startupArgs },
    jobId
  )
  checkId(id)
  created(id)
  await waitForReady(async () => {
    const result = await api.deployment(id)
    if (
      result.id !== id ||
      result.releaseId !== releaseId ||
      result.deletedAt ||
      ['failed', 'stopping', 'stopped', 'stop_failed'].includes(result.status)
    )
      throw new Error('Deployment unavailable.')
    return result.status === 'ready'
  }, signal)
}
