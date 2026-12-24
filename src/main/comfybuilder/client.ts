import type { LocalShareRequest } from '@comfyorg/desktop-host-contract/src/types/localSharing'
import type {
  Artifact,
  BaseImage,
  Build,
  BuildDefinitionFacts,
  BuildDraft,
  BuildVersion,
  ModelManifest,
  ReleaseContents,
  TokenProvider
} from './types'
import { ComfyBuilderApiError, type InvalidField } from './errors'
import { identityOf } from '../cloud/claims'
import type { DraftModel } from '../devplatform/deployModels'
import type { SnapshotUploadEnvelope } from '../lib/snapshots/types'
import { localModelLookups, type LocalModelRoute, type LookupJobs } from './localModels'
import { isSecureDownloadUrl, isValidSha256 } from './integrity'

export const DEFAULT_BASE_URL = 'https://platformapi.comfy.org/builder'

const DEFAULT_TIMEOUT_MS = 30_000

export const DESKTOP_SNAPSHOT_UI_ORIGIN = 'desktop-snapshot'

export { ComfyBuilderApiError, type ComfyBuilderErrorKind, type InvalidField } from './errors'

interface ErrorDetail {
  reason: string
  code?: string
  detail?: string
  invalid?: InvalidField[]
}

const ERROR_BODY_LIMIT = 16_384
const REASON_LIMIT = 300
const ERROR_CODE = /^[A-Z][A-Z0-9_]{0,63}$/

function invalidFields(value: unknown): InvalidField[] {
  if (!Array.isArray(value)) return []
  return value
    .filter(
      (item): item is InvalidField =>
        isRecord(item) && typeof item.field === 'string' && typeof item.reason === 'string'
    )
    .map(({ field, reason }) => ({ field, reason }))
}

export async function errorDetail(res: Response): Promise<ErrorDetail> {
  try {
    const text = await res.text()
    if (!text || text.length > ERROR_BODY_LIMIT) return { reason: '' }
    const body = JSON.parse(text) as {
      message?: unknown
      error?: unknown
      code?: unknown
      invalid?: unknown
    }
    const msg =
      typeof body.message === 'string'
        ? body.message
        : typeof body.error === 'string'
          ? body.error
          : ''
    const code = [body.code, body.error].find(
      (value): value is string => typeof value === 'string' && ERROR_CODE.test(value)
    )
    const invalid = invalidFields(body.invalid)
    return {
      reason: msg ? `: ${msg.slice(0, REASON_LIMIT)}` : '',
      ...(code ? { code } : {}),
      ...(msg && !ERROR_CODE.test(msg) ? { detail: msg.slice(0, REASON_LIMIT) } : {}),
      ...(invalid.length ? { invalid } : {})
    }
  } catch {
    return { reason: '' }
  }
}

export interface ComfyBuilderClientOptions {
  baseUrl?: string
  auth: TokenProvider
  timeoutMs?: number
}

interface BuildsResponse {
  builds?: Build[]
  nextCursor?: string
}
interface ReleasesResponse {
  releases?: BuildVersion[]
  nextCursor?: string | null
}
interface ReleaseArtifact extends Omit<Artifact, 'accelVariant'> {
  accelVariant?: string
  imageRef?: string
  imageDigest?: string
}
interface ReleaseDetailResponse {
  buildId?: string
  version?: number
  artifacts?: ReleaseArtifact[]
}
export interface BuilderLimits {
  maxBuilds?: number
  maxTotalReleases?: number
  used?: { builds?: number; totalReleases?: number }
}
interface SignedDownloadResponse {
  downloadUrl?: string
}
interface SnapshotBuildResponse {
  build?: unknown
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() ? value.trim() : undefined
}

function contentsOf(body: Record<string, unknown>): ReleaseContents {
  const models = Array.isArray(body.models) ? body.models : []
  const nodes = Array.isArray(body.customNodes) ? body.customNodes : []
  const comfyuiCommit = textOf(body.comfyuiCommit)
  return {
    ...(comfyuiCommit ? { comfyuiCommit } : {}),
    models: models.flatMap((model: unknown) => {
      if (!isRecord(model)) return []
      const type = textOf(model.type)
      const filename = textOf(model.filename)
      return type && filename ? [{ type, filename }] : []
    }),
    customNodes: nodes.flatMap((node: unknown) => {
      if (!isRecord(node)) return []
      const name = textOf(node.name)
      if (!name) return []
      const version = textOf(node.version)
      const commit = textOf(node.commit)
      return [{ name, ...(version ? { version } : {}), ...(commit ? { commit } : {}) }]
    })
  }
}

function isOpaqueId(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 500
}

export class ComfyBuilderClient {
  private readonly baseUrl: string
  private readonly auth: TokenProvider
  private readonly timeoutMs: number

  constructor(options: ComfyBuilderClientOptions) {
    this.baseUrl = (options.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, '')
    this.auth = options.auth
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
  }

  async modelLookups(signal: AbortSignal): Promise<
    LookupJobs & {
      currentToken(stop: AbortSignal): Promise<string>
      publishSnapshot?(
        destination: NonNullable<LocalShareRequest['existingBuild']>,
        attemptId: string,
        snapshot: SnapshotUploadEnvelope,
        models: DraftModel[]
      ): Promise<string>
      saveDraft(snapshot: SnapshotUploadEnvelope, models: DraftModel[]): Promise<BuildDraft>
    }
  > {
    signal.throwIfAborted()
    const token = await this.accessToken()
    const identity = identityOf(token)
    if (
      typeof identity?.userId !== 'string' ||
      !identity.userId.trim() ||
      typeof identity.workspaceId !== 'string' ||
      !identity.workspaceId.trim()
    )
      throw new Error('Missing model lookup identity.')
    const options = await this.request<{
      searchAvailable: boolean
      maxModels: number
      publishSnapshot?: boolean
    }>('GET', '/v1/models/local', undefined, token, signal)
    if (
      !Number.isSafeInteger(options.maxModels) ||
      options.maxModels < 1 ||
      typeof options.searchAvailable !== 'boolean'
    ) {
      throw new Error('This builder cannot save selected models.')
    }
    const currentToken = async (stop: AbortSignal) => {
      stop.throwIfAborted()
      const current = await this.accessToken()
      stop.throwIfAborted()
      const next = identityOf(current)
      if (next?.userId !== identity.userId || next.workspaceId !== identity.workspaceId)
        throw new Error('The model lookup session changed.')
      return current
    }
    await currentToken(signal)
    const lookups = localModelLookups(
      async <T>(route: LocalModelRoute, payload: unknown, stop: AbortSignal) => {
        const current = await currentToken(stop)
        const method = payload === undefined ? 'GET' : 'POST'
        return this.request<T>(method, route, payload, current, stop)
      },
      signal,
      options
    )
    return {
      ...lookups,
      currentToken,
      ...(options.publishSnapshot === true && {
        publishSnapshot: async (
          destination: NonNullable<LocalShareRequest['existingBuild']>,
          attemptId: string,
          snapshot: SnapshotUploadEnvelope,
          models: DraftModel[]
        ) => {
          const { workspaceId, buildId, updatedAt, targets } = destination
          if (
            identity.workspaceId !== workspaceId ||
            !/^[\w-]{1,128}$/.test(buildId) ||
            snapshot.snapshots.length !== 1
          )
            throw new Error('Review the build again.')
          const { type, version, installationName, exportedAt, snapshots } = snapshot
          const token = await currentToken(signal)
          const result = await this.request<{ releaseId: string }>(
            'POST',
            '/v1/builds/' + encodeURIComponent(buildId) + '/snapshot-releases',
            {
              expectedUpdatedAt: updatedAt,
              attemptId,
              snapshot: { type, version, installationName, exportedAt, snapshots },
              resolvedModels: models,
              targets: targets.map((os) => ({ os, gpu: 'nvidia' }))
            },
            token,
            signal,
            285000
          )
          if (!isOpaqueId(result.releaseId) || !/^[\w-]+$/.test(result.releaseId))
            throw new Error('Invalid published version.')
          return result.releaseId
        }
      }),
      saveDraft: async (snapshot, models) => {
        const current = await currentToken(signal)
        return this.saveSnapshot(snapshot, { models, token: current, signal })
      }
    }
  }

  async listBuilds(): Promise<Build[]> {
    const token = await this.accessToken()
    const builds: Build[] = []
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    do {
      const query = new URLSearchParams({ limit: '100' })
      if (cursor) {
        if (seenCursors.has(cursor)) {
          throw new ComfyBuilderApiError('server', 'Builder returned a repeated build cursor')
        }
        seenCursors.add(cursor)
        query.set('cursor', cursor)
      }
      const body = await this.get<BuildsResponse>(`/v1/builds?${query}`, token)
      builds.push(...(body.builds ?? []))
      cursor = body.nextCursor || undefined
    } while (cursor)
    return builds
  }

  async createBuildDraft(snapshot: SnapshotUploadEnvelope): Promise<BuildDraft> {
    return this.saveSnapshot(snapshot)
  }

  private async saveSnapshot(
    snapshot: SnapshotUploadEnvelope,
    resolved?: { models: DraftModel[]; token: string; signal: AbortSignal }
  ): Promise<BuildDraft> {
    const name = snapshot.installationName.trim()
    if (!name || name.length > 200 || snapshot.snapshots.length !== 1) {
      throw new ComfyBuilderApiError('server', 'Desktop snapshot cannot be promoted')
    }
    const envelope = resolved
      ? {
          type: snapshot.type,
          version: snapshot.version,
          installationName: name,
          exportedAt: snapshot.exportedAt,
          snapshots: snapshot.snapshots
        }
      : { ...snapshot, installationName: name }
    const body = await this.request<SnapshotBuildResponse>(
      'POST',
      '/v1/builds/from-snapshot',
      {
        name,
        snapshot: envelope,
        uiOrigin: DESKTOP_SNAPSHOT_UI_ORIGIN,
        ...(resolved ? { resolvedModels: resolved.models } : {})
      },
      resolved?.token,
      resolved?.signal
    )
    const created: Record<string, unknown> = isRecord(body.build) ? body.build : {}
    if (!isOpaqueId(created.id) || !isOpaqueId(created.workspaceId)) {
      throw new ComfyBuilderApiError('server', 'Builder returned an invalid draft Build')
    }
    if (resolved) {
      const saved = isRecord(created.definition) ? (created.definition.models ?? []) : undefined
      if (
        !Array.isArray(saved) ||
        saved.length !== resolved.models.length ||
        resolved.models.some((item, i) => {
          const row: unknown = saved[i]
          return (
            !isRecord(row) ||
            row.type !== item.type ||
            row.filename !== item.filename ||
            ('blobId' in item
              ? row.blobId !== item.blobId
              : row.sourceUri !== item.sourceUri || row.sha256 !== item.sha256)
          )
        })
      ) {
        await this.request(
          'DELETE',
          `/v1/builds/${encodeURIComponent(created.id)}`,
          undefined,
          resolved.token,
          resolved.signal
        ).catch(() => undefined)
        throw new ComfyBuilderApiError('server', 'The draft did not retain the selected models.')
      }
    }
    const query = new URLSearchParams({
      workspace: created.workspaceId,
      edit: created.id
    })
    return {
      buildId: created.id,
      workspaceId: created.workspaceId,
      editUrl: `/profile/builds/new?${query.toString()}`
    }
  }

  async listVersions(buildId: string): Promise<BuildVersion[]> {
    const token = await this.accessToken()
    const id = encodeURIComponent(buildId)
    const versions: BuildVersion[] = []
    const seenCursors = new Set<string>()
    let cursor: string | undefined
    do {
      let path = `/v1/builds/${id}/releases`
      if (cursor) {
        if (seenCursors.has(cursor)) {
          throw new ComfyBuilderApiError('server', 'Builder returned a repeated release cursor')
        }
        seenCursors.add(cursor)
        path += `?${new URLSearchParams({ cursor })}`
      }
      const body = await this.get<ReleasesResponse>(path, token)
      versions.push(...(body.releases ?? []))
      cursor = body.nextCursor || undefined
    } while (cursor)
    return versions
  }

  async getLimits(): Promise<BuilderLimits> {
    return this.get<BuilderLimits>('/v1/limits')
  }

  async deleteBuild(buildId: string): Promise<void> {
    await this.request('DELETE', `/v1/builds/${encodeURIComponent(buildId)}`, undefined)
  }

  async deleteVersion(versionId: string): Promise<void> {
    await this.request('DELETE', `/v1/releases/${encodeURIComponent(versionId)}`, undefined)
  }

  async getBuild(buildId: string): Promise<Build> {
    const body = await this.get<Partial<Build>>(`/v1/builds/${encodeURIComponent(buildId)}`)
    if (!isOpaqueId(body.id) || typeof body.name !== 'string') {
      throw new ComfyBuilderApiError('server', 'Builder returned an invalid Build')
    }
    return body as Build
  }

  async getBuildDefinition(buildId: string): Promise<BuildDefinitionFacts> {
    const body = await this.get<Record<string, unknown>>(
      `/v1/builds/${encodeURIComponent(buildId)}`
    )
    const definition = isRecord(body.definition) ? body.definition : {}
    const baseImage = textOf(definition.baseImage)
    const baseComfyVersion = textOf(definition.baseComfyVersion)
    return {
      ...(baseImage ? { baseImage } : {}),
      ...(baseComfyVersion ? { baseComfyVersion } : {})
    }
  }

  async listBaseImages(): Promise<BaseImage[]> {
    const body = await this.get<{ baseImages?: unknown }>('/v1/base-images')
    const images = Array.isArray(body.baseImages) ? body.baseImages : []
    return images.flatMap((image: unknown) => {
      if (!isRecord(image) || !isOpaqueId(image.id)) return []
      const cuda = textOf(image.cuda)
      const python = textOf(image.python)
      const torch = textOf(image.torch)
      return [
        {
          id: image.id,
          ...(cuda ? { cuda } : {}),
          ...(python ? { python } : {}),
          ...(torch ? { torch } : {}),
          ...(image.default === true ? { isDefault: true } : {})
        }
      ]
    })
  }

  async getReleaseContents(releaseId: string): Promise<ReleaseContents> {
    const body = await this.get<Record<string, unknown>>(
      `/v1/releases/${encodeURIComponent(releaseId)}/manifest`
    )
    return contentsOf(body)
  }

  async getReleaseOwner(releaseId: string): Promise<{ buildId: string; version?: number }> {
    const body = await this.get<ReleaseDetailResponse>(
      `/v1/releases/${encodeURIComponent(releaseId)}`
    )
    if (!isOpaqueId(body.buildId)) {
      throw new ComfyBuilderApiError('server', 'Builder returned a release with no Build')
    }
    return typeof body.version === 'number'
      ? { buildId: body.buildId, version: body.version }
      : { buildId: body.buildId }
  }

  async getVersion(
    versionId: string
  ): Promise<{ version: number | undefined; artifacts: Artifact[]; hasCloudImage: boolean }> {
    const token = await this.accessToken()
    const id = encodeURIComponent(versionId)
    const body = await this.get<ReleaseDetailResponse>(`/v1/releases/${id}`, token)
    const all = body.artifacts ?? []
    const isCloudImage = (artifact: ReleaseArtifact): boolean =>
      Boolean(artifact.imageRef || artifact.imageDigest)
    const artifacts = all
      .filter((artifact) => !isCloudImage(artifact))
      .map((artifact) => ({ ...artifact, accelVariant: artifact.accelVariant ?? '' }))
    const hasCloudImage = all.some(
      (artifact) => isCloudImage(artifact) && artifact.status === 'ready'
    )
    return { version: body.version, artifacts, hasCloudImage }
  }

  async fetchModelManifest(versionId: string): Promise<ModelManifest> {
    const token = await this.accessToken()
    const id = encodeURIComponent(versionId)
    const body = await this.get<Partial<ModelManifest>>(`/v1/releases/${id}/manifest`, token)
    if (!Array.isArray(body.models)) {
      throw new ComfyBuilderApiError(
        'server',
        `Manifest for version ${versionId} has no model list`
      )
    }
    const invalidModel = body.models.find((model) => {
      const sha256 = model.sha256?.trim()
      return Boolean(sha256 && !isValidSha256(sha256))
    })
    if (invalidModel) {
      const rawSha256 = invalidModel.sha256?.trim() ?? ''
      const received = JSON.stringify(
        rawSha256.length > 80 ? `${rawSha256.slice(0, 77)}...` : rawSha256
      )
      throw new ComfyBuilderApiError(
        'server',
        `Manifest for version ${versionId} has invalid model integrity for ${invalidModel.type}/${invalidModel.filename}: expected SHA-256 as 64 hexadecimal characters, optionally prefixed with "sha256:", but received ${received} (${rawSha256.length} characters).`
      )
    }
    return {
      models: body.models,
      modelPolicy: body.modelPolicy ?? null,
      partnerNodePolicy: body.partnerNodePolicy ?? null,
      customNodePolicy: body.customNodePolicy ?? null
    }
  }

  async resolveDownloadUrl(artifactId: string): Promise<string> {
    const body = await this.get<SignedDownloadResponse>(
      `/v1/build-artifacts/${encodeURIComponent(artifactId)}/download`
    )
    if (typeof body.downloadUrl !== 'string' || body.downloadUrl.length === 0) {
      throw new ComfyBuilderApiError('server', `No downloadUrl for artifact ${artifactId}`)
    }
    if (!isSecureDownloadUrl(body.downloadUrl)) {
      throw new ComfyBuilderApiError('server', `Unsafe downloadUrl for artifact ${artifactId}`)
    }
    return body.downloadUrl
  }

  private async get<T>(path: string, token?: string): Promise<T> {
    return this.request<T>('GET', path, undefined, token)
  }

  private async accessToken(): Promise<string> {
    const token = await this.auth.getAccessToken()
    if (!token) throw new ComfyBuilderApiError('unauthorized', 'Not signed in to ComfyBuilder')
    return token
  }

  private async request<T>(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    payload: unknown,
    pinnedToken?: string,
    signal?: AbortSignal,
    timeoutMs = this.timeoutMs
  ): Promise<T> {
    const token = pinnedToken ?? (await this.accessToken())

    const cutOff = (err: unknown): never => {
      const e = err as Error
      const detail = e.name === 'TimeoutError' ? `timed out after ${timeoutMs}ms` : e.message
      const message = `Request to ${path} failed: ${detail}`
      throw new ComfyBuilderApiError('network', message, undefined, undefined, { cause: err })
    }

    let res: Response
    try {
      res = await fetch(`${this.baseUrl}${path}`, {
        method,
        headers: {
          Accept: 'application/json',
          Authorization: `Bearer ${token}`,
          ...(method === 'POST' ? { 'Content-Type': 'application/json' } : {})
        },
        ...(method === 'POST' ? { body: JSON.stringify(payload) } : {}),
        ...(signal ? { redirect: 'error' as const } : {}),
        signal: signal
          ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
          : AbortSignal.timeout(timeoutMs)
      })
    } catch (err) {
      return cutOff(err)
    }

    if (!res.ok) {
      const refusal = await errorDetail(res)
      const { reason, code } = refusal
      if (res.status === 401) {
        try {
          this.auth.onUnauthorized?.(token)
        } catch {}
        throw new ComfyBuilderApiError(
          'unauthorized',
          `Not authorized for ${path}${reason}`,
          401,
          code,
          refusal
        )
      }
      if (res.status === 403)
        throw new ComfyBuilderApiError(
          'forbidden',
          `Forbidden: ${path}${reason}`,
          403,
          code,
          refusal
        )
      if (res.status === 404)
        throw new ComfyBuilderApiError(
          'not-found',
          `${path} not found${reason}`,
          404,
          code,
          refusal
        )
      throw new ComfyBuilderApiError(
        'server',
        `${path} failed: HTTP ${res.status}${reason}`,
        res.status,
        code,
        refusal
      )
    }

    if (method === 'DELETE') return undefined as T
    const text = await res.text().catch(cutOff)
    let body: unknown
    try {
      body = JSON.parse(text)
    } catch {
      throw new ComfyBuilderApiError('server', `${path} returned a non-JSON body`)
    }
    if (body === null || typeof body !== 'object') {
      throw new ComfyBuilderApiError('server', `${path} returned an unexpected body`)
    }
    return body as T
  }
}
