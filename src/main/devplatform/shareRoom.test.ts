import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import type { DeploymentStatus } from '../comfydeploy/client'
import { listOccupants, makeRoom, shareLimits } from './shareRoom'

const inUse = new ComfyBuilderApiError('server', 'In use', 409, 'RELEASE_IN_USE')

function deployment(id: string, releaseId: string, status: DeploymentStatus = 'ready') {
  return { id, name: `${id} name`, releaseId, status, createdAt: '', updatedAt: '' }
}

function setup() {
  const builder = {
    getLimits: vi.fn(async () => ({
      maxBuilds: 50,
      maxTotalReleases: 5,
      used: { builds: 3, totalReleases: 5 }
    })),
    listBuilds: vi.fn(async () => [
      { id: 'flux', name: 'Flux' },
      { id: 'video', name: 'Video' }
    ]),
    listVersions: vi.fn(async (id: string) =>
      id === 'flux'
        ? [
            { id: 'flux-2', version: 2, status: 'complete' },
            { id: 'flux-1', version: 1, status: 'failed' }
          ]
        : [{ id: 'video-1', version: 1, status: 'complete' }]
    ),
    getReleaseOwner: vi.fn(async (id: string) => {
      const [buildId, version] = id.split('-')
      return { buildId: buildId!, version: Number(version) }
    }),
    getBuild: vi.fn(async (id: string) => ({ id, name: `${id} by a teammate` })),
    deleteVersion: vi.fn(async (_id: string) => {}),
    deleteBuild: vi.fn(async (_id: string) => {})
  }
  const deploy = {
    getLimits: vi.fn(async () => ({ maxActiveDeployments: 2, used: { activeDeployments: 1 } })),
    listLiveDeployments: vi.fn(async () => [
      deployment('running', 'video-1'),
      deployment('paused', 'flux-2', 'stopped'),
      deployment('shared', 'other-4')
    ]),
    deleteDeployment: vi.fn(async (_id: string) => {})
  }
  return { builder, deploy, current: vi.fn() }
}

beforeEach(() => vi.useFakeTimers({ toFake: ['setTimeout'] }))
afterEach(() => vi.useRealTimers())

vi.mock('node:timers/promises', () => ({
  setTimeout: (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
}))

it('reports what each limit allows and what is used', async () => {
  const { builder, deploy } = setup()
  expect(await shareLimits(builder, deploy)).toEqual({
    builds: { max: 50, used: 3 },
    versions: { max: 5, used: 5 },
    deployments: { max: 2, used: 1 }
  })
})

it('leaves out a limit that does not apply or could not be read', async () => {
  const { builder, deploy } = setup()
  deploy.getLimits.mockRejectedValue(new Error('Offline'))
  expect(
    await shareLimits(
      { getLimits: async () => ({ used: { builds: 3, totalReleases: 5 } }) },
      deploy
    )
  ).toEqual({})
  expect(await shareLimits(builder, deploy)).not.toHaveProperty('deployments')
})

it('lists every version with the deployments that use it, stopped ones included', async () => {
  const { builder, deploy } = setup()
  expect(await listOccupants('versions', builder, deploy)).toEqual([
    {
      id: 'flux-2',
      name: 'Flux',
      version: 2,
      deployments: [{ id: 'paused', name: 'paused name', status: 'stopped' }]
    },
    { id: 'flux-1', name: 'Flux', version: 1, deployments: [] },
    {
      id: 'video-1',
      name: 'Video',
      version: 1,
      deployments: [{ id: 'running', name: 'running name', status: 'running' }]
    }
  ])
})

it('lists each build with its number of versions and its deployments', async () => {
  const { builder, deploy } = setup()
  expect(await listOccupants('builds', builder, deploy)).toMatchObject([
    { id: 'flux', name: 'Flux', versions: 2, deployments: [{ id: 'paused' }] },
    { id: 'video', name: 'Video', versions: 1, deployments: [{ id: 'running' }] }
  ])
})

it('lists only the deployments that hold a slot, including those of teammates', async () => {
  const { builder, deploy } = setup()
  const rows = await listOccupants('deployments', builder, deploy)
  expect(rows.map(({ id }) => id).sort()).toEqual(['running', 'shared'])
  expect(rows).toContainEqual({
    id: 'shared',
    name: 'shared name',
    buildName: 'other by a teammate',
    version: 4,
    status: 'running'
  })
})

it('deletes the confirmed deployment, then the version once its teardown finishes', async () => {
  const { builder, deploy, current } = setup()
  builder.deleteVersion.mockRejectedValueOnce(inUse).mockRejectedValueOnce(inUse)
  const done = makeRoom('versions', 'video-1', ['running'], builder, deploy, current)
  await vi.advanceTimersByTimeAsync(6000)
  await done
  expect(deploy.deleteDeployment).toHaveBeenCalledExactlyOnceWith('running')
  expect(deploy.deleteDeployment).toHaveBeenCalledBefore(builder.deleteVersion)
  expect(builder.deleteVersion).toHaveBeenCalledTimes(3)
})

it('does not delete or wait for a deployment that was not confirmed', async () => {
  const { builder, deploy, current } = setup()
  builder.deleteVersion.mockRejectedValue(inUse)
  await expect(makeRoom('versions', 'video-1', [], builder, deploy, current)).rejects.toBe(inUse)
  expect(deploy.deleteDeployment).not.toHaveBeenCalled()
  expect(builder.deleteVersion).toHaveBeenCalledOnce()
})

it('carries on when the deployment is already gone', async () => {
  const { builder, deploy, current } = setup()
  deploy.deleteDeployment.mockRejectedValue(new ComfyBuilderApiError('not-found', 'Gone', 404))
  await makeRoom('versions', 'video-1', ['running'], builder, deploy, current)
  expect(builder.deleteVersion).toHaveBeenCalledExactlyOnceWith('video-1')
})

it('leaves the version alone when its deployment cannot be deleted', async () => {
  const { builder, deploy, current } = setup()
  deploy.deleteDeployment.mockRejectedValue(new ComfyBuilderApiError('forbidden', 'No', 403))
  await expect(
    makeRoom('versions', 'video-1', ['running'], builder, deploy, current)
  ).rejects.toThrow('No')
  expect(builder.deleteVersion).not.toHaveBeenCalled()
})

it('stops retrying when the workspace changes', async () => {
  const { builder, deploy, current } = setup()
  builder.deleteVersion.mockRejectedValue(inUse)
  current.mockReturnValueOnce(undefined).mockImplementation(() => {
    throw new Error('The workspace changed.')
  })
  const done = makeRoom('versions', 'video-1', ['running'], builder, deploy, current)
  const refused = expect(done).rejects.toThrow('The workspace changed.')
  await vi.advanceTimersByTimeAsync(3000)
  await refused
  expect(builder.deleteVersion).toHaveBeenCalledOnce()
})

it('waits until a deleted deployment gives up its slot', async () => {
  const { builder, deploy, current } = setup()
  deploy.listLiveDeployments
    .mockResolvedValueOnce([deployment('running', 'video-1', 'stopping')])
    .mockResolvedValueOnce([])
  const done = makeRoom('deployments', 'running', [], builder, deploy, current)
  await vi.advanceTimersByTimeAsync(3000)
  await done
  expect(deploy.listLiveDeployments).toHaveBeenCalledTimes(2)
  expect(builder.deleteVersion).not.toHaveBeenCalled()
})
