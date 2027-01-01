import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { TokenProvider } from '../comfybuilder/types'

export const DEFAULT_DEPLOY_BASE_URL = 'https://platformapi.comfy.org/deploy'

const DEFAULT_TIMEOUT_MS = 30_000
const PAGE_LIMIT = 100

export type DeploymentStatus =
  | 'queued'
  | 'provisioning'
  | 'starting'
  | 'ready'
  | 'unhealthy'
  | 'stopping'
  | 'stop_failed'
  | 'stopped'
  | 'failed'

export interface DeploymentSummary {
  id: string
  name?: string | null
  status: DeploymentStatus
  releaseId: string
  deletedAt?: string | null
  createdAt: string
  updatedAt: string
}

export interface DeploymentComputeConfig {
  gpuClass?: string
  region?: string
  min?: number
  max?: number
  startupArgs?: string[]
  keepWarmSeconds?: number
}

export interface DeployProgress {
  step: 'staging_models' | 'creating_endpoint' | 'waiting_for_worker'
  bytesDone?: number
  bytesTotal?: number
}

export interface DeploymentDetail extends DeploymentSummary {
  progress?: DeployProgress | null
  computeConfig?: DeploymentComputeConfig
  editor?: boolean
  revision?: number | null
  pendingUpdate?: { releaseId?: string; baseRevision?: number; status?: string } | null
}

export interface ComputeCatalogGpu {
  gpuClass: string
  label?: string
}

export interface ComputeCatalog {
  regions?: { region: string; label?: string; gpus?: ComputeCatalogGpu[] }[]
  requestable?: ComputeCatalogGpu[]
}

export interface DeployLimits {
  maxActiveDeployments?: number
  used?: { activeDeployments?: number }
}

export interface SpendWindow {
  startingOn: string
  endingBefore: string
}

interface ServerlessSpendResponse {
  breakdown?: { groupKey?: string; chargedMicroUsd?: number }[]
  truncated?: boolean
}

interface DeploymentListResponse {
  deployments?: DeploymentSummary[]
  hasMore?: boolean
  nextCursor?: string
}

export interface ComfyDeployClientOptions {
  baseUrl?: string
  auth: TokenProvider
  timeoutMs?: number
}

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE'

const ERROR_BODY_LIMIT = 16_384
const REASON_LIMIT = 300
const ERROR_CODE = /^[a-z][a-z0-9_]{0,63}$/

interface ServerRefusal {
  reason?: string
  code?: string
}

async function serverRefusal(res: Response): Promise<ServerRefusal> {
  try {
    const text = await res.text()
    if (!text || Buffer.byteLength(text, 'utf8') > ERROR_BODY_LIMIT) return {}
    const parsed: unknown = JSON.parse(text)
    if (!parsed || typeof parsed !== 'object') return {}
    const body = parsed as { message?: unknown; error?: unknown; code?: unknown }
    const rawCode =
      typeof body.code === 'string' ? body.code : typeof body.error === 'string' ? body.error : ''
    const normalisedCode = rawCode.trim().toLowerCase()
    const code = ERROR_CODE.test(normalisedCode) ? normalisedCode : undefined
    const errorText = typeof body.error === 'string' ? body.error : ''
    const reason =
      typeof body.message === 'string'
        ? body.message
        : errorText.trim().toLowerCase() === code
          ? ''
          : errorText
    return {
      ...(reason.trim() ? { reason: reason.trim().slice(0, REASON_LIMIT) } : {}),
      ...(code ? { code } : {})
    }
  } catch {
    return {}
  }
}

export class ComfyDeployClient {
  private readonly baseUrl: string
  private readonly auth: TokenProvider
  private readonly timeoutMs: number

  constructor(options: ComfyDeployClientOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_DEPLOY_BASE_URL).replace(/\/+$/, '')
    this.auth = options.auth
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async listLiveDeployments(buildId?: string): Promise<DeploymentSummary[]> {
    return (await this.listDeployments(buildId)).filter((deployment) => !deployment.deletedAt)
  }

  async listDeployments(buildId?: string): Promise<DeploymentSummary[]> {
    const token = await this.accessToken()
    const found: DeploymentSummary[] = []
    const seen = new Set<string>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    for (;;) {
      const query = new URLSearchParams(
        buildId ? { buildId, limit: String(PAGE_LIMIT) } : { limit: String(PAGE_LIMIT) }
      )
      if (cursor) query.set('after', cursor)
      const body = await this.request<DeploymentListResponse>(
        'GET',
        `/v1/deployments?${query}`,
        token
      )
      for (const deployment of body.deployments ?? []) {
        if (!seen.has(deployment.id)) {
          seen.add(deployment.id)
          found.push(deployment)
        }
      }
      if (!body.hasMore) break
      const next = body.nextCursor || undefined
      if (!next || seenCursors.has(next)) {
        throw new ComfyBuilderApiError('server', 'Deployment list paging stopped early')
      }
      seenCursors.add(next)
      cursor = next
    }
    return found
  }

  async getDeployment(id: string): Promise<DeploymentDetail> {
    return this.request<DeploymentDetail>('GET', `/v1/deployments/${encodeURIComponent(id)}`)
  }

  async getComputeCatalog(): Promise<ComputeCatalog> {
    return this.request<ComputeCatalog>('GET', '/v1/compute-catalog?levels=all')
  }

  async moveDeployment(id: string, baseRevision: number, releaseId: string): Promise<void> {
    await this.request('PATCH', `/v1/deployments/${encodeURIComponent(id)}`, undefined, {
      baseRevision,
      releaseId
    })
  }

  async deploymentChargedMicroUsd(id: string, window: SpendWindow): Promise<number> {
    const query = new URLSearchParams({
      groupBy: 'deployment',
      granularity: 'none',
      scope: 'workspace',
      timezone: 'UTC',
      startingOn: window.startingOn,
      endingBefore: window.endingBefore,
      deploymentId: id,
      limit: '1'
    })
    query.append('resource', 'compute')
    query.append('resource', 'container_disk')
    const body = await this.request<ServerlessSpendResponse>('GET', `/v1/usage/serverless?${query}`)
    if (!Array.isArray(body.breakdown)) {
      throw new ComfyBuilderApiError('server', 'Spend answer had no breakdown')
    }
    if (body.truncated) throw new ComfyBuilderApiError('server', 'Spend answer was partial')
    const row = body.breakdown.find((entry) => entry.groupKey === id)
    return typeof row?.chargedMicroUsd === 'number' ? row.chargedMicroUsd : 0
  }

  async startDeployment(id: string): Promise<void> {
    await this.request('POST', `/v1/deployments/${encodeURIComponent(id)}/start`)
  }

  async stopDeployment(id: string): Promise<void> {
    await this.request('POST', `/v1/deployments/${encodeURIComponent(id)}/stop`)
  }

  async getLimits(): Promise<DeployLimits> {
    return this.request<DeployLimits>('GET', '/v1/limits')
  }

  async deleteDeployment(id: string): Promise<void> {
    await this.request('DELETE', `/v1/deployments/${encodeURIComponent(id)}`)
  }

  private async accessToken(): Promise<string> {
    const token = await this.auth.getAccessToken()
    if (!token) throw new ComfyBuilderApiError('unauthorized', 'Not signed in to Comfy Cloud')
    return token
  }

  private async request<T>(
    method: Method,
    path: string,
    pinnedToken?: string,
    payload?: unknown
  ): Promise<T> {
    const token = pinnedToken ?? (await this.accessToken())
    const sendsBody = payload !== undefined
    let res: Response
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          ...(sendsBody ? { 'Content-Type': 'application/json' } : {})
        },
        ...(sendsBody ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(this.timeoutMs)
      })
    } catch (err) {
      const e = err as Error
      const detail = e.name === 'TimeoutError' ? `timed out after ${this.timeoutMs}ms` : e.message
      throw new ComfyBuilderApiError('network', `Comfy Cloud request failed: ${detail}`)
    }
    if (!res.ok) {
      const { reason, code } = await serverRefusal(res)
      if (res.status === 401) {
        try {
          this.auth.onUnauthorized?.(token)
        } catch {}
        throw new ComfyBuilderApiError(
          'unauthorized',
          reason ?? 'Sign in to Comfy Cloud again to change this deployment.',
          401
        )
      }
      if (res.status === 403) {
        throw new ComfyBuilderApiError(
          'forbidden',
          reason ?? 'You don’t have access to this deployment.',
          403,
          code
        )
      }
      if (res.status === 404) {
        throw new ComfyBuilderApiError(
          'not-found',
          reason ?? 'This deployment no longer exists.',
          404
        )
      }
      throw new ComfyBuilderApiError(
        'server',
        reason ?? `Comfy Cloud couldn’t complete this (HTTP ${res.status}).`,
        res.status
      )
    }
    if (method !== 'GET') return undefined as T
    let body: unknown
    try {
      body = await res.json()
    } catch {
      throw new ComfyBuilderApiError('server', `${path} returned a non-JSON body`)
    }
    if (body === null || typeof body !== 'object') {
      throw new ComfyBuilderApiError('server', `${path} returned an unexpected body`)
    }
    return body as T
  }
}
