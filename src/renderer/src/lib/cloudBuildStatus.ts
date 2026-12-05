import type { DevPlatformCloudBuildStatus } from '../types/ipc'

const CHANGING_STATUSES: ReadonlySet<DevPlatformCloudBuildStatus> = new Set([
  'deploying',
  'starting',
  'stopping'
])

export function isChangingStatus(status: DevPlatformCloudBuildStatus): boolean {
  return CHANGING_STATUSES.has(status)
}
