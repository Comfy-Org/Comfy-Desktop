import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { TokenProvider } from '../comfybuilder/types'

export const DEFAULT_DEPLOY_BASE_URL = 'https://platformapi.comfy.org/deploy'

const DEFAULT_TIMEOUT_MS = 30_000
const PAGE_LIMIT = 100
const MAX_PAGES = 20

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

type Method = 'GET' | 'POST' | 'DELETE'

const ERROR_BODY_LIMIT = 16_384
const REASON_LIMIT = 300

async function serverReason(res: Response): Promise<string | undefined> {
  try {
    const text = await res.text()
    if (!text || Buffer.byteLength(text, 'utf8') > ERROR_BODY_LIMIT) return undefined
    const body = JSON.parse(text) as { message?: unknown; error?: unknown }
    const reason =
      typeof body.message === 'string'
        ? body.message
        : typeof body.error === 'string'
          ? body.error
          : ''
    return reason.trim() ? reason.trim().slice(0, REASON_LIMIT) : undefined
  } catch {
    return undefined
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
    const token = await this.accessToken()
    const live: DeploymentSummary[] = []
    const seen = new Set<string>()
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    for (let page = 0; ; page++) {
      if (page === MAX_PAGES) {
        throw new ComfyBuilderApiError('server', 'Deployment list has more pages than expected')
      }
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
        if (!deployment.deletedAt && !seen.has(deployment.id)) {
          seen.add(deployment.id)
          live.push(deployment)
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
    return live
  }

  async startDeployment(id: string): Promise<void> {
    await this.request('POST', `/v1/deployments/${encodeURIComponent(id)}/start`)
  }

  async stopDeployment(id: string): Promise<void> {
    await this.request('POST', `/v1/deployments/${encodeURIComponent(id)}/stop`)
  }

  async deleteDeployment(id: string): Promise<void> {
    await this.request('DELETE', `/v1/deployments/${encodeURIComponent(id)}`)
  }

  private async accessToken(): Promise<string> {
    const token = await this.auth.getAccessToken()
    if (!token) throw new ComfyBuilderApiError('unauthorized', 'Not signed in to Comfy Cloud')
    return token
  }

  private async request<T>(method: Method, path: string, pinnedToken?: string): Promise<T> {
    const token = pinnedToken ?? (await this.accessToken())
    let res: Response
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: { Accept: 'application/json', Authorization: `Bearer ${token}` },
        signal: AbortSignal.timeout(this.timeoutMs)
      })
    } catch (err) {
      const e = err as Error
      const detail = e.name === 'TimeoutError' ? `timed out after ${this.timeoutMs}ms` : e.message
      throw new ComfyBuilderApiError('network', `Comfy Cloud request failed: ${detail}`)
    }
    if (!res.ok) {
      const reason = await serverReason(res)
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
          403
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
