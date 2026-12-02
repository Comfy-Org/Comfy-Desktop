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

const FILESYSTEM_REASONS: Readonly<Record<string, DeployFailureReason>> = {
  ENOSPC: 'disk',
  EDQUOT: 'disk',
  EACCES: 'permissions',
  EPERM: 'permissions',
  EROFS: 'permissions',
  ENOENT: 'path',
  ENOTDIR: 'path',
  EISDIR: 'path',
  ENAMETOOLONG: 'path'
}

const BUILDER_KIND_REASONS: Readonly<Record<string, DeployFailureReason>> = {
  unauthorized: 'auth',
  forbidden: 'auth',
  network: 'network',
  'not-found': 'builder',
  server: 'builder'
}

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
    return BUILDER_KIND_REASONS[stringField(record, 'kind')] ?? 'builder'
  }
  const code = stringField(record, 'code') || stringField(cause, 'code')
  return FILESYSTEM_REASONS[code] ?? 'other'
}
