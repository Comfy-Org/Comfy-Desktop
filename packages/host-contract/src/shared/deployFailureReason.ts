export const DEPLOY_FAILURE_REASONS = [
  'auth',
  'workspace',
  'not_promotable',
  'instance_changed',
  'busy',
  'not_allowed',
  'build_limit',
  'builder',
  'network',
  'timeout',
  'disk',
  'permissions',
  'path',
  'other'
] as const

export type DeployFailureReason = (typeof DEPLOY_FAILURE_REASONS)[number]

const KNOWN_REASONS: ReadonlySet<string> = new Set(DEPLOY_FAILURE_REASONS)

export function isDeployFailureReason(value: unknown): value is DeployFailureReason {
  return typeof value === 'string' && KNOWN_REASONS.has(value)
}

const ERROR_CODE_REASONS: ReadonlyMap<string, DeployFailureReason> = new Map(
  Object.entries({
    ENOSPC: 'disk',
    EDQUOT: 'disk',
    EACCES: 'permissions',
    EPERM: 'permissions',
    EROFS: 'permissions',
    ENOENT: 'path',
    ENOTDIR: 'path',
    EISDIR: 'path',
    ENAMETOOLONG: 'path',
    ECONNREFUSED: 'network',
    ECONNRESET: 'network',
    ENOTFOUND: 'network',
    EAI_AGAIN: 'network',
    ENETUNREACH: 'network',
    ETIMEDOUT: 'network',
    REQUEST_FAILED: 'network',
    REQUEST_TIMEOUT: 'timeout',
    UND_ERR_SOCKET: 'network',
    UND_ERR_CONNECT_TIMEOUT: 'timeout',
    UND_ERR_HEADERS_TIMEOUT: 'timeout',
    UND_ERR_BODY_TIMEOUT: 'timeout'
  } satisfies Record<string, DeployFailureReason>)
)

const BUILDER_KIND_REASONS: ReadonlyMap<string, DeployFailureReason> = new Map(
  Object.entries({
    unauthorized: 'auth',
    forbidden: 'auth',
    network: 'network',
    'not-found': 'builder',
    server: 'builder'
  } satisfies Record<string, DeployFailureReason>)
)

function stringField(record: Record<string, unknown> | null, key: string): string {
  const value = record?.[key]
  return typeof value === 'string' ? value : ''
}

export function deployFailureReasonOf(err: unknown): DeployFailureReason {
  const record = err && typeof err === 'object' ? (err as Record<string, unknown>) : null
  const cause =
    record?.cause && typeof record.cause === 'object'
      ? (record.cause as Record<string, unknown>)
      : null
  if (stringField(record, 'name') === 'ComfyBuilderApiError') {
    if (stringField(record, 'code') === 'BUILD_LIMIT') return 'build_limit'
    return BUILDER_KIND_REASONS.get(stringField(record, 'kind')) ?? 'builder'
  }
  return (
    ERROR_CODE_REASONS.get(stringField(record, 'code')) ??
    ERROR_CODE_REASONS.get(stringField(cause, 'code')) ??
    'other'
  )
}
