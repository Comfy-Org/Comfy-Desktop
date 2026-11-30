export type InstallFailureCause = 'network' | 'disk' | 'locked' | 'permission' | 'unknown'

const CAUSE_PATTERNS: ReadonlyArray<readonly [InstallFailureCause, RegExp]> = [
  ['disk', /ENOSPC|No space left on device|not enough (disk )?space|disk is full/i],
  ['locked', /EBUSY|resource busy or locked|being used by another process|WinError 32/i],
  ['permission', /EACCES|EPERM|Access is denied|Permission denied|Operation not permitted/i],
  [
    'network',
    /ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|ECONNREFUSED|ENETUNREACH|Connection ?Reset|connection reset|connection (was )?(aborted|refused)|timed out|Read timed out|Temporary failure in name resolution|getaddrinfo failed|Max retries exceeded|SSLError|socket hang up/i
  ]
]

const LOG_TAIL_FOR_CAUSE = 8_000

export function installFailureCause(message: string, log: string): InstallFailureCause {
  const evidence = `${message}\n${log.slice(-LOG_TAIL_FOR_CAUSE)}`
  return CAUSE_PATTERNS.find(([, pattern]) => pattern.test(evidence))?.[0] ?? 'unknown'
}

export function installFailureReasonKey(message: string, log: string): string {
  return `installProgress.failedReason.${installFailureCause(message, log)}`
}
