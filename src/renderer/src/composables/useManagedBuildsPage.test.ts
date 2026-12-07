import { describe, expect, it } from 'vitest'

import { pickDeployment } from './useManagedBuildsPage'
import type { DevPlatformCloudBuild, DevPlatformCloudBuildStatus } from '../types/ipc'

function deployment(
  deploymentId: string,
  status: DevPlatformCloudBuildStatus
): DevPlatformCloudBuild {
  return {
    deploymentId,
    buildId: 'b1',
    name: 'Build',
    version: 1,
    status,
    updatedAt: '2026-12-01T00:00:00Z'
  } as DevPlatformCloudBuild
}

describe('pickDeployment', () => {
  it('prefers a running deployment over a more recently updated stopped one', () => {
    expect(
      pickDeployment([deployment('stopped', 'stopped'), deployment('running', 'running')])
        ?.deploymentId
    ).toBe('running')
  })

  it('takes a starting deployment before a stopped one', () => {
    expect(
      pickDeployment([deployment('stopped', 'stopped'), deployment('starting', 'starting')])
        ?.deploymentId
    ).toBe('starting')
  })

  it('never picks a failed or stopping deployment', () => {
    expect(pickDeployment([deployment('a', 'failed'), deployment('b', 'stopping')])).toBeUndefined()
  })
})
