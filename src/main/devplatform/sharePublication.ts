import { setTimeout as delay } from 'node:timers/promises'
import type {
  LocalPublication,
  LocalPublicationOptions
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { STAGING_PLATFORM_API_ORIGIN } from '../cloud/previewOrigin'
import { ComfyBuilderApiError, errorDetail } from '../comfybuilder/client'
import { connectionLost, serverBusy } from './shareConnection'
import type { KeepTrying, ShareConnection } from './shareConnection'
import type { DeployLimits, DeploymentDetail } from '../comfydeploy/client'
import { ShareStageError } from './shareFailure'
import { buildProgress, deployProgress } from './shareProgress'
import type { BuildOs, BuildReport } from './shareProgress'

type Token = (signal: AbortSignal) => Promise<string>
type Gpu = LocalPublicationOptions['gpus'][number]
type Catalog = {
  regions: {
    region: string
    gpus: (Omit<Gpu, 'hourlyUsdByRegion'> & { pricePerHourUsd: number; status?: string })[]
  }[]
  storage?: { storageType: string; pricePerGbMonthUsd: number }[]
}
type Release = BuildReport & {
  id: string
  buildId: string
  status: string
  deployable: boolean
}

const ENDED = ['failed', 'stopping', 'stopped']

export class VersionGoneError extends Error {}

function briefly(signal: AbortSignal): KeepTrying {
  return async (attempt) => {
    for (let retry = 0; ; retry += 1) {
      try {
        return await attempt()
      } catch (error) {
        if (retry >= 3 || signal.aborted || !(connectionLost(error) || serverBusy(error)))
          throw error
        await delay(2000 * 2 ** retry, undefined, { signal })
      }
    }
  }
}

function cutOff(cause: unknown): never {
  throw new ComfyBuilderApiError('network', 'Staging unavailable.', undefined, undefined, { cause })
}

function parsed<T>(body: string): T {
  try {
    return JSON.parse(body) as T
  } catch (cause) {
    throw new ComfyBuilderApiError('server', 'Unreadable reply.', undefined, undefined, { cause })
  }
}

export function publicationApi(
  token: Token,
  signal: AbortSignal,
  keepTrying: KeepTrying = briefly(signal)
) {
  async function send<T>(route: string, body?: unknown, key?: string): Promise<T> {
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
    }).catch(cutOff)
    if (!response.ok) {
      const refusal = await errorDetail(response)
      const { reason, code } = refusal
      throw new ComfyBuilderApiError(
        'server',
        'Staging request failed (' + response.status + ')' + reason,
        response.status,
        code,
        refusal
      )
    }
    return parsed<T>(await response.text().catch(cutOff))
  }
  function request<T>(route: string, body?: unknown, key?: string): Promise<T> {
    return keepTrying(() => send<T>(route, body, key))
  }
  return {
    catalog: () => request<Catalog>('/deploy/v1/compute-catalog?levels=all'),
    publish: (id: string, os: string[]) =>
      request<{ releaseId: string }>('/builder/v1/builds/' + encodeURIComponent(id) + '/releases', {
        targets: os.map((target) => ({ os: target, gpu: 'nvidia' }))
      }),
    release: (id: string) => request<Release>('/builder/v1/releases/' + encodeURIComponent(id)),
    async assertVersionExists(id: string) {
      const answer = await send<{ labels?: unknown }>(
        '/builder/v1/release-labels?id=' + encodeURIComponent(id)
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

async function waitForReady(read: () => Promise<boolean>, pause: ShareConnection['pause']) {
  for (;;) {
    const ready = await read().catch((error: unknown) => {
      if (serverBusy(error)) return false
      throw error
    })
    if (ready) return
    await pause(4000)
  }
}

function checkId(id: string) {
  if (typeof id !== 'string' || !/^[\w-]+$/.test(id)) throw new Error('Missing result ID.')
}

export async function publishVersion(
  api: Api,
  plan: LocalPublication,
  buildId: string,
  pause: ShareConnection['pause'],
  published: (releaseId: string) => void,
  progressed: (progress: number) => void
): Promise<string> {
  checkId(buildId)
  const targets: BuildOs[] = []
  if (plan.windows) targets.push('windows')
  if (plan.cloud) targets.push('linux')
  const { releaseId } = await api.publish(buildId, targets)
  checkId(releaseId)
  published(releaseId)
  const startedAt = Date.now()
  await waitForReady(async () => {
    const release = await api.release(releaseId).catch(async (error: unknown) => {
      await api.assertVersionExists(releaseId)
      throw error
    })
    await api.assertVersionExists(releaseId)
    if (release.id !== releaseId || release.buildId !== buildId)
      throw new Error('Release unavailable.')
    const artifacts = targets.map((os) =>
      release.artifacts?.find((a) => a.os === os && a.gpu === 'nvidia')
    )
    if ([release, ...artifacts].some((item) => item && ENDED.includes(item.status)))
      throw new ShareStageError('build')
    if (release.status !== 'complete') {
      progressed(buildProgress(targets, release, Date.now() - startedAt))
      return false
    }
    if (!artifacts.every((a) => a?.status === 'ready') || (plan.cloud && !release.deployable))
      throw new ShareStageError('build')
    return true
  }, pause)
  return releaseId
}

export async function deployVersion(
  api: Api,
  cloud: NonNullable<LocalPublication['cloud']>,
  releaseId: string,
  jobId: string,
  pause: ShareConnection['pause'],
  created: (deploymentId: string) => void,
  progressed: (progress: number) => void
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
    if (result.id !== id || result.releaseId !== releaseId)
      throw new Error('Deployment unavailable.')
    if (result.deletedAt || [...ENDED, 'stop_failed'].includes(result.status))
      throw new ShareStageError('deployment')
    if (result.status === 'ready') return true
    progressed(deployProgress(result.progress))
    return false
  }, pause)
}
