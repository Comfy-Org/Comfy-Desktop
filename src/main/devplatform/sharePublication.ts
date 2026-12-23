import { setTimeout as delay } from 'node:timers/promises'
import type {
  LocalPublication,
  LocalPublicationOptions
} from '@comfyorg/desktop-host-contract/src/types/localSharing'
import { STAGING_PLATFORM_API_ORIGIN } from '../cloud/previewOrigin'
import { ComfyBuilderApiError, errorDetail } from '../comfybuilder/client'
import { isTerminalRelease } from '../comfybuilder/releases'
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
    async retryWindows(id: string) {
      try {
        await request('/builder/v1/releases/' + encodeURIComponent(id) + '/artifacts', {
          target: { os: 'windows', gpu: 'nvidia' }
        })
      } catch (error) {
        if (
          error instanceof ComfyBuilderApiError &&
          error.status === 409 &&
          error.code === 'EXISTS'
        )
          return
        throw error
      }
    },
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
    supportsIndependentTargets: true,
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
  if (
    plan.startCloudWhenLinuxReady !== undefined &&
    (plan.startCloudWhenLinuxReady !== true ||
      !plan.windows ||
      !plan.cloud ||
      !options.supportsIndependentTargets)
  )
    return false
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
  const { releaseId, targets } = await cutVersion(api, plan, buildId)
  published(releaseId)
  await waitForVersion(api, buildId, releaseId, targets, pause, progressed)
  return releaseId
}

export async function waitForVersion(
  api: Api,
  buildId: string,
  releaseId: string,
  targets: BuildOs[],
  pause: ShareConnection['pause'],
  progressed: (progress: number) => void
) {
  checkId(buildId)
  checkId(releaseId)
  const startedAt = Date.now()
  await waitForReady(async () => {
    const release = await readVersion(api, buildId, releaseId)
    const artifacts = targets.map((os) =>
      release.artifacts?.find((a) => a.os === os && a.gpu === 'nvidia')
    )
    if ([release, ...artifacts].some((item) => item && ENDED.includes(item.status)))
      throw new ShareStageError('build')
    if (release.status !== 'complete') {
      progressed(buildProgress(targets, release, Date.now() - startedAt))
      return false
    }
    if (
      !artifacts.every((a) => a?.status === 'ready') ||
      (targets.includes('linux') && !release.deployable)
    )
      throw new ShareStageError('build')
    return true
  }, pause)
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
  await waitForDeployment(api, releaseId, id, pause, progressed)
}

export async function waitForDeployment(
  api: Api,
  releaseId: string,
  id: string,
  pause: ShareConnection['pause'],
  progressed: (progress: number) => void
) {
  checkId(id)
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

export function versionTargets(plan: LocalPublication): BuildOs[] {
  const targets: BuildOs[] = []
  if (plan.windows) targets.push('windows')
  if (plan.cloud) targets.push('linux')
  return targets
}

export async function cutVersion(api: Api, plan: LocalPublication, buildId: string) {
  checkId(buildId)
  const targets = versionTargets(plan)
  const { releaseId } = await api.publish(buildId, targets)
  checkId(releaseId)
  return { releaseId, targets }
}

async function readVersion(api: Api, buildId: string, releaseId: string) {
  const release = await api.release(releaseId).catch(async (error: unknown) => {
    await api.assertVersionExists(releaseId)
    throw error
  })
  await api.assertVersionExists(releaseId)
  if (release.id !== releaseId || release.buildId !== buildId)
    throw new Error('Release unavailable.')
  return release
}

function targetState(release: Release, os: 'linux' | 'windows') {
  const target = release.artifacts?.find((a) => a.os === os && a.gpu === 'nvidia')
  if (os === 'windows') {
    if (release.status === 'failed') return 'failed'
    if (target?.status === 'ready') return isTerminalRelease(release.status) ? 'ready' : 'building'
    if (target?.status === 'queued' || target?.status === 'building') return 'building'
  } else if (target?.status === 'ready' && release.deployable === true) return 'ready'
  if (
    (target && ENDED.includes(target.status)) ||
    release.status === 'complete' ||
    ENDED.includes(release.status)
  )
    return 'failed'
  return 'building'
}

export async function waitForWindows(
  api: Api,
  buildId: string,
  releaseId: string,
  pause: ShareConnection['pause'],
  progressed: (progress: number) => void,
  startedAt = Date.now()
) {
  await waitForReady(async () => {
    const release = await readVersion(api, buildId, releaseId)
    const state = targetState(release, 'windows')
    if (state === 'failed') throw new ShareStageError('build')
    if (state === 'building')
      progressed(buildProgress(['windows'], release, Date.now() - startedAt))
    return state === 'ready'
  }, pause)
}

export async function waitForLinux(
  api: Api,
  buildId: string,
  releaseId: string,
  pause: ShareConnection['pause'],
  windows: (status: 'building' | 'ready' | 'failed') => void,
  progressed: (progress: { windows: number; cloud: number }) => void,
  startedAt: number
) {
  let deployable = false
  await waitForReady(async () => {
    const release = await readVersion(api, buildId, releaseId)
    windows(targetState(release, 'windows'))
    const elapsedMs = Date.now() - startedAt
    progressed({
      windows: buildProgress(['windows'], release, elapsedMs),
      cloud: buildProgress(['linux'], release, elapsedMs)
    })
    const linux = targetState(release, 'linux')
    deployable = linux === 'ready' && !['stopped', 'stopping'].includes(release.status)
    return linux !== 'building'
  }, pause)
  return deployable
}
