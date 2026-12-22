import { expect, it, vi } from 'vitest'
import { ComfyBuilderApiError } from '../comfybuilder/client'
import { abandonedDrafts } from './shareNames'

function setup(artifactStatuses: string[][] = [], status = 'complete', hasCloudImage = false) {
  const builder = {
    listBuilds: vi.fn(async () => [
      { id: 'flux', name: ' Flux ' },
      { id: 'draft', name: 'Portraits' }
    ]),
    listVersions: vi.fn(async (_id: string) =>
      artifactStatuses.map((_, index) => ({
        id: String(index),
        version: index + 1,
        status
      }))
    ),
    getVersion: vi.fn(async (id: string) => ({
      version: Number(id) + 1,
      hasCloudImage,
      artifacts: artifactStatuses[Number(id)]!.map((status, index) => ({
        id: String(index),
        os: 'windows' as const,
        gpu: 'nvidia' as const,
        accelVariant: '',
        status
      }))
    })),
    getReleaseOwner: vi.fn(async (_id: string) => ({ buildId: 'theirs', version: 1 })),
    getBuild: vi.fn(async (id: string) => ({ id, name: 'By a teammate' })),
    deleteBuild: vi.fn(async (_id: string) => {})
  }
  const deploy = {
    listLiveDeployments: vi.fn(async () => [
      {
        id: 'live',
        name: 'live',
        releaseId: 'release',
        status: 'ready' as const,
        createdAt: '',
        updatedAt: ''
      }
    ])
  }
  return { builder, deploy, drafts: abandonedDrafts() }
}

it('lists the names of listed builds and of builds teammates deployed', async () => {
  const { builder, deploy, drafts } = setup()
  expect(await drafts.takenNames(builder, deploy)).toEqual(['Flux', 'Portraits', 'By a teammate'])
})

it('still lists the builds when the deployments cannot be read', async () => {
  const { builder, deploy, drafts } = setup()
  deploy.listLiveDeployments.mockRejectedValue(new Error('Offline'))
  expect(await drafts.takenNames(builder, deploy)).toEqual(['Flux', 'Portraits'])
})

it.each([
  { left: 'no version', artifacts: [], taken: false },
  { left: 'only a failed version', artifacts: [['failed', 'stopped']], taken: false },
  { left: 'a version that is still building', artifacts: [[]], status: 'building', taken: true },
  { left: 'a finished version', artifacts: [['failed'], ['ready']], taken: true },
  { left: 'a finished Cloud image', artifacts: [[]], hasCloudImage: true, taken: true }
])('counts the name of a build a stopped share left with $left as $taken', async (row) => {
  const { builder, deploy, drafts } = setup(row.artifacts, row.status, row.hasCloudImage)
  drafts.remember('draft')
  const names = await drafts.takenNames(builder, deploy)
  expect(names.includes('Portraits')).toBe(row.taken)
  expect(names).toContain('Flux')
})

it('lets a share try again when the versions it left cannot be read', async () => {
  const { builder, deploy, drafts } = setup()
  builder.listVersions.mockRejectedValue(new Error('Offline'))
  drafts.remember('draft')
  expect(await drafts.takenNames(builder, deploy)).not.toContain('Portraits')
})

it('deletes a build without versions', async () => {
  const { builder, drafts } = setup()
  await drafts.deleteEmpty('draft', builder, () => true)
  expect(builder.deleteBuild).toHaveBeenCalledExactlyOnceWith('draft')
})

it('never deletes a build that has a version, even a failed one', async () => {
  const { builder, drafts } = setup([['failed']])
  await drafts.deleteEmpty('draft', builder, () => true)
  expect(builder.deleteBuild).not.toHaveBeenCalled()
})

it('keeps the build when its versions cannot be read', async () => {
  const { builder, drafts } = setup()
  builder.listVersions.mockRejectedValue(new Error('Offline'))
  await expect(drafts.deleteEmpty('draft', builder, () => true)).rejects.toThrow('Offline')
  expect(builder.deleteBuild).not.toHaveBeenCalled()
})

it('accepts that the build is already gone', async () => {
  const { builder, drafts } = setup()
  builder.listVersions.mockRejectedValue(new ComfyBuilderApiError('not-found', 'Gone', 404))
  await drafts.deleteEmpty('draft', builder, () => true)
  expect(builder.deleteBuild).not.toHaveBeenCalled()
})

it('keeps the build when the workspace changes before the delete', async () => {
  const { builder, drafts } = setup()
  await drafts.deleteEmpty('draft', builder, () => false)
  expect(builder.deleteBuild).not.toHaveBeenCalled()
})

it('stops checking a leftover build once it is deleted', async () => {
  const { builder, deploy, drafts } = setup()
  drafts.remember('draft')
  await drafts.deleteEmpty('draft', builder, () => true)
  builder.listVersions.mockClear()
  await drafts.takenNames(builder, deploy)
  expect(builder.listVersions).not.toHaveBeenCalledWith('draft')
})

it('skips a build that has no name', async () => {
  const { builder, deploy, drafts } = setup()
  builder.listBuilds.mockResolvedValue([{ id: 'flux', name: 'Flux' }, { id: 'unnamed' } as never])
  expect(await drafts.takenNames(builder, deploy)).toEqual(['Flux', 'By a teammate'])
})

it('counts every name again once the leftover builds are forgotten', async () => {
  const { builder, deploy, drafts } = setup()
  drafts.remember('draft')
  drafts.forget()
  expect(await drafts.takenNames(builder, deploy)).toContain('Portraits')
})
