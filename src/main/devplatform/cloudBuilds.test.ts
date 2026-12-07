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
  it('lists live deployments per build with their version, newest first', async () => {
    const deploy = {
      listLiveDeployments: vi.fn(async (buildId: string) =>
        buildId === 'b1'
          ? [
              {
                id: 'd1',
                name: 'default',
                status: 'ready' as const,
                releaseId: 'r2',
                createdAt: '',
                updatedAt: '2026-12-01T00:00:00Z'
              }
            ]
          : buildId === 'b2'
            ? [
                {
                  id: 'd2',
                  status: 'stopped' as const,
                  releaseId: 'unknown',
                  createdAt: '',
                  updatedAt: '2026-12-03T00:00:00Z'
                }
              ]
            : []
      )
    }
    const builder = {
      listVersions: vi.fn(async () => [{ id: 'r2', version: 2, status: 'complete', createdAt: '' }])
    }

    const result = await listCloudBuilds(builder, deploy, [
      build('b1', 'Hunyuan video'),
      build('b2', 'Flux'),
      build('b3', 'Never deployed')
    ])

    expect(result).toEqual([
      {
        deploymentId: 'd2',
        buildId: 'b2',
        name: 'Flux',
        status: 'stopped',
        updatedAt: '2026-12-03T00:00:00Z'
      },
      {
        deploymentId: 'd1',
        buildId: 'b1',
        name: 'Hunyuan video',
        deploymentName: 'default',
        version: 2,
        status: 'running',
        updatedAt: '2026-12-01T00:00:00Z'
      }
    ])
    expect(builder.listVersions).not.toHaveBeenCalledWith('b3')
  })

  it('keeps deployments when their versions cannot be listed', async () => {
    const deploy = {
      listLiveDeployments: vi.fn(async () => [
        {
          id: 'd1',
          status: 'ready' as const,
          releaseId: 'r1',
          createdAt: '',
          updatedAt: 'not a date'
        },
        {
          id: 'd2',
          status: 'stopped' as const,
          releaseId: 'r1',
          createdAt: '',
          updatedAt: '2026-12-03T00:00:00Z'
        }
      ])
    }
    const builder = {
      listVersions: vi.fn(async () => {
        throw new Error('timeout')
      })
    }

    const result = await listCloudBuilds(builder, deploy, [build('b1', 'A')])

    expect(result.map((cloudBuild) => cloudBuild.deploymentId)).toEqual(['d2', 'd1'])
    expect(result.every((cloudBuild) => cloudBuild.version === undefined)).toBe(true)
  })

  it('skips a build whose deployments cannot be listed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const deploy = {
      listLiveDeployments: vi.fn(async () => {
        throw new Error('boom')
      })
    }
    const builder = { listVersions: vi.fn(async () => []) }

    await expect(listCloudBuilds(builder, deploy, [build('b1', 'A')])).resolves.toEqual([])
    warn.mockRestore()
  })
})
