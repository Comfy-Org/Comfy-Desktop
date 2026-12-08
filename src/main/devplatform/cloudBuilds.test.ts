import { describe, expect, it, vi } from 'vitest'
import { cloudBuildStatus, listCloudBuilds } from './cloudBuilds'
import type { Build } from '../comfybuilder/types'

function build(id: string, name: string): Build {
  return { id, name } as Build
}

describe('cloudBuildStatus', () => {
  it.each([
    ['queued', 'deploying'],
    ['provisioning', 'deploying'],
    ['starting', 'starting'],
    ['ready', 'running'],
    ['unhealthy', 'failed'],
    ['stopping', 'stopping'],
    ['stop_failed', 'failed'],
    ['stopped', 'stopped'],
    ['failed', 'failed'],
    ['something-new', 'failed'],
    ['constructor', 'failed'],
    ['toString', 'failed']
  ])('maps %s to %s', (status, expected) => {
    expect(cloudBuildStatus(status)).toBe(expected)
  })
})

describe('listCloudBuilds', () => {
  function summary(id: string, releaseId: string, updatedAt: string, name?: string) {
    return {
      id,
      ...(name ? { name } : {}),
      status: 'ready' as const,
      releaseId,
      createdAt: '',
      updatedAt
    }
  }

  it('lists every live deployment of the workspace, a teammate build too, newest first', async () => {
    const deploy = {
      listLiveDeployments: vi.fn(async () => [
        summary('d1', 'r1', '2026-12-01T00:00:00Z', 'default'),
        summary('d2', 'r2', '2026-12-03T00:00:00Z')
      ])
    }
    const builder = {
      getReleaseOwner: vi.fn(async (releaseId: string) =>
        releaseId === 'r1' ? { buildId: 'mine', version: 2 } : { buildId: 'teammate', version: 5 }
      ),
      getBuild: vi.fn(async (buildId: string) => build(buildId, 'Teammate build'))
    }

    const result = await listCloudBuilds(builder, deploy, [build('mine', 'My build')])

    expect(deploy.listLiveDeployments).toHaveBeenCalledWith()
    expect(builder.getBuild).toHaveBeenCalledTimes(1)
    expect(builder.getBuild).toHaveBeenCalledWith('teammate')
    expect(result).toEqual([
      {
        deploymentId: 'd2',
        buildId: 'teammate',
        name: 'Teammate build',
        version: 5,
        status: 'running',
        updatedAt: '2026-12-03T00:00:00Z'
      },
      {
        deploymentId: 'd1',
        buildId: 'mine',
        name: 'My build',
        deploymentName: 'default',
        version: 2,
        status: 'running',
        updatedAt: '2026-12-01T00:00:00Z'
      }
    ])
  })

  it('looks each release up once', async () => {
    const deploy = {
      listLiveDeployments: vi.fn(async () => [
        summary('d1', 'r1', '2026-12-01T00:00:00Z'),
        summary('d2', 'r1', '2026-12-02T00:00:00Z')
      ])
    }
    const builder = {
      getReleaseOwner: vi.fn(async () => ({ buildId: 'b1' })),
      getBuild: vi.fn()
    }

    const result = await listCloudBuilds(builder, deploy, [build('b1', 'A')])

    expect(builder.getReleaseOwner).toHaveBeenCalledTimes(1)
    expect(result.every((cloudBuild) => cloudBuild.version === undefined)).toBe(true)
  })

  it('fails the whole listing when a deployment cannot be resolved', async () => {
    const deploy = {
      listLiveDeployments: vi.fn(async () => [summary('d1', 'r1', '2026-12-01T00:00:00Z')])
    }
    const builder = {
      getReleaseOwner: vi.fn(async () => {
        throw new Error('timeout')
      }),
      getBuild: vi.fn()
    }

    await expect(listCloudBuilds(builder, deploy, [])).rejects.toThrow('timeout')
  })

  it('asks Builder nothing when the workspace has no deployments', async () => {
    const deploy = { listLiveDeployments: vi.fn(async () => []) }
    const builder = { getReleaseOwner: vi.fn(), getBuild: vi.fn() }

    await expect(listCloudBuilds(builder, deploy, [])).resolves.toEqual([])
    expect(builder.getReleaseOwner).not.toHaveBeenCalled()
  })
})
