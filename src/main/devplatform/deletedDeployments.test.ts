import { beforeEach, describe, expect, it, vi } from 'vitest'
import { _resetForTest, buildFolderKey, buildsLeftWithoutDeployment } from './deletedDeployments'

function deployment(id: string, releaseId: string, deletedAt: string | null = null) {
  return { id, releaseId, deletedAt, status: 'stopped' as const, createdAt: '', updatedAt: '' }
}

const DELETED = '2026-12-09T00:00:00Z'
const OWNERS: Record<string, string> = {
  r1: 'aaaaaaaa-1111',
  r2: 'aaaaaaaa-1111',
  r3: 'bbbbbbbb-2222'
}

function builder() {
  return {
    getReleaseOwner: vi.fn(async (releaseId: string) => {
      const buildId = OWNERS[releaseId]
      if (!buildId) throw new Error('not found')
      return { buildId }
    })
  }
}

function deploy(...rows: ReturnType<typeof deployment>[]) {
  return { listDeployments: vi.fn(async () => rows) }
}

beforeEach(() => _resetForTest())

describe('buildFolderKey', () => {
  it.each([
    ['Motion (aaaaaaaa)/dynamic motion.json', 'aaaaaaaa'],
    ['Motion (v2) (aaaaaaaa)/dynamic motion.json', 'aaaaaaaa'],
    ['dynamic motion.json', null],
    ['dynamic motion (aaaaaaaa).json', null],
    ['Motion (2)/dynamic motion.json', null],
    ['mine/Motion (aaaaaaaa)/dynamic motion.json', null]
  ])('reads %s as %s', (savedPath, key) => {
    expect(buildFolderKey(savedPath)).toBe(key)
  })
})

describe('buildsLeftWithoutDeployment', () => {
  it('names a build whose every deployment was deleted, not one with a live deployment', async () => {
    const gone = await buildsLeftWithoutDeployment(
      builder(),
      deploy(deployment('d1', 'r1', DELETED), deployment('d2', 'r3'))
    )
    expect([...gone]).toEqual(['aaaaaaaa'])
  })

  it('keeps a build deployed again on another version after a deletion', async () => {
    const gone = await buildsLeftWithoutDeployment(
      builder(),
      deploy(deployment('d1', 'r1', DELETED), deployment('d2', 'r2'))
    )
    expect(gone.size).toBe(0)
  })

  it('looks up no release when nothing was deleted', async () => {
    const releases = builder()
    await buildsLeftWithoutDeployment(releases, deploy(deployment('d1', 'r1')))
    expect(releases.getReleaseOwner).not.toHaveBeenCalled()
  })

  it('refuses to answer when the build of a live deployment is unknown', async () => {
    await expect(
      buildsLeftWithoutDeployment(
        builder(),
        deploy(deployment('d1', 'r1', DELETED), deployment('d2', 'unreadable'))
      )
    ).rejects.toThrow()
  })

  it('leaves out a deleted deployment whose build is unknown', async () => {
    const gone = await buildsLeftWithoutDeployment(
      builder(),
      deploy(deployment('d1', 'r1', DELETED), deployment('d2', 'unreadable', DELETED))
    )
    expect([...gone]).toEqual(['aaaaaaaa'])
  })

  it('asks for each release once across checks', async () => {
    const releases = builder()
    const rows = deploy(deployment('d1', 'r1', DELETED), deployment('d2', 'r1', DELETED))
    await buildsLeftWithoutDeployment(releases, rows)
    await buildsLeftWithoutDeployment(releases, rows)
    expect(releases.getReleaseOwner).toHaveBeenCalledTimes(1)
  })
})
