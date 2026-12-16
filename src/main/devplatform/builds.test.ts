import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  listUpdateVersions,
  listBuildRows,
  resolveHostArtifact,
  resolveHostArtifactForVersion,
  resolveSelectedHostArtifact
} from './builds'
import {
  clearVersionCache,
  getAvailableUpdate,
  getCachedVersions,
  setCachedVersions
} from './versionCache'
import type { Artifact, Build, BuildVersion, Host } from '../comfybuilder'

const HOST: Host = { os: 'linux', gpu: 'nvidia' }

beforeEach(() => clearVersionCache())

function artifact(overrides: Partial<Artifact> = {}): Artifact {
  return {
    id: 'art-1',
    os: 'linux',
    gpu: 'nvidia',
    accelVariant: 'cu128',
    status: 'ready',
    archiveSha256: 'abc',
    ...overrides
  }
}

function version(v: number, status: string): BuildVersion {
  return { id: `v${v}`, version: v, status, createdAt: '2026-07-20T00:00:00Z' }
}

function stubClient(opts: {
  builds?: Build[]
  versionsByBuild?: Record<string, BuildVersion[]>
  artifactsByVersion?: Record<string, Artifact[]>
  cloudImageVersions?: string[]
}) {
  return {
    listBuilds: vi.fn(async () => opts.builds ?? []),
    listVersions: vi.fn(async (id: string) => opts.versionsByBuild?.[id] ?? []),
    getVersion: vi.fn(async (id: string) => ({
      version: Number(id.replace('v', '')),
      artifacts: opts.artifactsByVersion?.[id] ?? [],
      hasCloudImage: opts.cloudImageVersions?.includes(id) ?? false
    }))
  }
}

describe('listBuildRows', () => {
  it('says a build runs on Cloud when its latest version has a ready Cloud image', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Cloud only' }],
      versionsByBuild: { d1: [version(1, 'complete')] },
      cloudImageVersions: ['v1']
    })

    const [row] = await listBuildRows(client as never, { os: 'windows', gpu: 'nvidia' })

    expect(row).toMatchObject({ state: 'platform-mismatch', runsOnCloud: true })
    expect(row!.targetOs).toBeUndefined()
  })

  it('marks a build installable when the latest complete version has a host artifact', async () => {
    const client = stubClient({
      builds: [
        {
          id: 'd1',
          name: 'Image',
          description: 'desc',
          createdBy: 'user-1',
          numCustomNodes: 3,
          numModels: 4,
          numAllowedModels: 2,
          sizeBytes: 1234,
          updatedAt: '2026-07-21T00:00:00Z'
        }
      ],
      versionsByBuild: { d1: [version(1, 'complete'), version(2, 'complete')] },
      artifactsByVersion: {
        v2: [
          artifact({ id: 'cuda' }),
          artifact({ id: 'cpu', gpu: 'cpu', accelVariant: 'cpu' }),
          artifact({ id: 'windows', os: 'windows' }),
          artifact({ id: 'amd', gpu: 'amd' }),
          artifact({ id: 'pending', status: 'building' })
        ]
      }
    })
    const rows = await listBuildRows(client as never, HOST)
    const row = rows[0]!
    expect(row).toMatchObject({
      id: 'd1',
      name: 'Image',
      description: 'desc',
      createdBy: 'user-1',
      numCustomNodes: 3,
      numModels: 4,
      numAllowedModels: 2,
      sizeBytes: 1234,
      updatedAt: '2026-07-21T00:00:00Z',
      version: '2',
      targetOs: ['linux', 'windows'],
      releaseTargets: [
        {
          artifactId: 'cuda',
          releaseVersion: 2,
          os: 'linux',
          gpu: 'nvidia',
          accelVariant: 'cu128',
          recommended: true
        },
        {
          artifactId: 'cpu',
          releaseVersion: 2,
          os: 'linux',
          gpu: 'cpu',
          accelVariant: 'cpu',
          recommended: false
        }
      ],
      state: 'installable'
    })
    expect(client.getVersion).toHaveBeenCalledWith('v2')
  })

  it('offers the ready CPU sibling of a stopped release and caches its version', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Mixed targets' }],
      versionsByBuild: {
        d1: [version(6, 'stopping'), version(5, 'stopped'), version(4, 'complete')]
      },
      artifactsByVersion: {
        v5: [
          artifact({ id: 'cpu', gpu: 'cpu', accelVariant: 'cpu' }),
          artifact({ id: 'stopped-cuda', status: 'stopped', archiveRef: 'retained' })
        ],
        v4: [artifact({ id: 'old-cuda' })]
      }
    })
    const rows = await listBuildRows(client as never, HOST, new Map([['d1', 4]]))
    expect(rows[0]).toMatchObject({ version: '5', state: 'update-available' })
    expect(rows[0]!.releaseTargets).toEqual([
      {
        artifactId: 'cpu',
        releaseVersion: 5,
        os: 'linux',
        gpu: 'cpu',
        accelVariant: 'cpu',
        recommended: true
      }
    ])
    expect(getCachedVersions('d1')?.versions).toEqual([5])
    expect(await listUpdateVersions(client, 'd1', HOST)).toEqual([5])
    expect(await resolveHostArtifact(client, HOST, 'd1')).toMatchObject({
      version: 5,
      artifact: { id: 'cpu' }
    })
  })

  it('keeps a resolved row and prior cache when an older release read fails', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Latest release built for another computer' }],
      versionsByBuild: { d1: [version(6, 'complete'), version(5, 'stopped')] },
      artifactsByVersion: { v6: [artifact({ os: 'windows' })] }
    })
    const getVersion = client.getVersion.getMockImplementation()!
    client.getVersion.mockImplementation(async (id) => {
      if (id === 'v5') throw new Error('older release unavailable')
      return getVersion(id)
    })
    setCachedVersions('d1', [4])
    const cached = getCachedVersions('d1')
    const rows = await listBuildRows(client as never, HOST)
    expect(rows[0]).toMatchObject({ id: 'd1', version: '6', state: 'platform-mismatch' })
    expect(getCachedVersions('d1')).toEqual(cached)
    await expect(listUpdateVersions(client, 'd1', HOST)).rejects.toThrow(
      'older release unavailable'
    )
  })

  it.each(['queued', 'building', 'stopping'])(
    'shows a %s release as in progress',
    async (status) => {
      const client = stubClient({
        builds: [{ id: 'd1', name: 'Pending' }],
        versionsByBuild: { d1: [version(3, status)] }
      })
      const rows = await listBuildRows(client as never, HOST)
      const row = rows[0]!
      expect(row).toMatchObject({ state: 'no-build', blockedReason: 'buildInProgress' })
      expect(row.version).toBeUndefined()
    }
  )

  it('marks an empty version list as build failed', async () => {
    const client = stubClient({ builds: [{ id: 'd1', name: 'Empty' }] })
    const rows = await listBuildRows(client as never, HOST)
    expect(rows[0]).toMatchObject({ state: 'no-build', blockedReason: 'buildFailed' })
  })

  it('limits row resolution concurrency and preserves build order', async () => {
    const builds = Array.from({ length: 15 }, (_, i) => ({ id: `d${i}`, name: `Build ${i}` }))
    const client = stubClient({ builds })
    let current = 0
    let maximum = 0
    client.listVersions.mockImplementation(async () => {
      current++
      maximum = Math.max(maximum, current)
      await new Promise<void>((resolve) => setImmediate(resolve))
      current--
      return []
    })

    const rows = await listBuildRows(client as never, HOST)
    expect(maximum).toBe(6)
    expect(rows.map((row) => row.id)).toEqual(builds.map((build) => build.id))
  })

  it('marks platform-mismatch when the latest complete version has no host artifact', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'WinOnly' }],
      versionsByBuild: { d1: [version(3, 'complete')] },
      artifactsByVersion: { v3: [artifact({ os: 'windows' })] }
    })
    const rows = await listBuildRows(client as never, HOST)
    const row = rows[0]!
    expect(row).toMatchObject({
      version: '3',
      state: 'platform-mismatch',
      blockedReason: 'noArtifactForMachine'
    })
    expect(row.targetOs).toEqual(['windows'])
  })

  it('reports every OS a mismatched build targets, deduped and sorted', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'NotForLinux' }],
      versionsByBuild: { d1: [version(3, 'complete')] },
      artifactsByVersion: {
        v3: [
          artifact({ os: 'windows', gpu: 'nvidia' }),
          artifact({ os: 'mac' }),
          artifact({ os: 'windows', gpu: 'cpu' }),
          artifact({ os: 'linux', status: 'building' })
        ]
      }
    })
    const rows = await listBuildRows(client as never, HOST)
    expect(rows[0]!.targetOs).toEqual(['mac', 'windows'])
  })

  it('marks update-available when installed older and the newer build runs here', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Image' }],
      versionsByBuild: { d1: [version(1, 'complete'), version(2, 'complete')] },
      artifactsByVersion: { v2: [artifact()] }
    })
    const rows = await listBuildRows(client as never, HOST, new Map([['d1', 1]]))
    expect(rows[0]).toMatchObject({ version: '2', installedVersion: 1, state: 'update-available' })
  })

  it('stays installable (not update-available) when installed at the latest version', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Image' }],
      versionsByBuild: { d1: [version(2, 'complete')] },
      artifactsByVersion: { v2: [artifact()] }
    })
    const rows = await listBuildRows(client as never, HOST, new Map([['d1', 2]]))
    expect(rows[0]).toMatchObject({ version: '2', installedVersion: 2, state: 'installable' })
  })

  it('does NOT offer an update when the newer version has no host artifact', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'WinOnly' }],
      versionsByBuild: { d1: [version(2, 'complete')] },
      artifactsByVersion: { v2: [artifact({ os: 'windows' })] }
    })
    const rows = await listBuildRows(client as never, HOST, new Map([['d1', 1]]))
    expect(rows[0]).toMatchObject({ state: 'platform-mismatch' })
    expect(rows[0]!.state).not.toBe('update-available')
  })

  it('leaves installedVersion unset for a build that is not installed', async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Image' }],
      versionsByBuild: { d1: [version(2, 'complete')] },
      artifactsByVersion: { v2: [artifact()] }
    })
    const rows = await listBuildRows(client as never, HOST, new Map())
    expect(rows[0]!.installedVersion).toBeUndefined()
    expect(rows[0]!.state).toBe('installable')
  })

  it('drops a build whose version lookup fails without failing the whole grid', async () => {
    const client = stubClient({
      builds: [
        { id: 'first', name: 'First' },
        { id: 'bad', name: 'Bad' },
        { id: 'last', name: 'Last' }
      ],
      versionsByBuild: { ok: [version(1, 'complete')] },
      artifactsByVersion: { v1: [artifact()] }
    })
    client.listVersions.mockImplementation(async (id: string) => {
      if (id === 'bad') throw new Error('boom')
      return [version(1, 'complete')]
    })
    const rows = await listBuildRows(client as never, HOST)
    expect(rows.map((r) => r.id)).toEqual(['first', 'last'])
  })
})

describe('listUpdateVersions', () => {
  it('returns the newest finished version, dropping unbuilt ones', async () => {
    const client = stubClient({
      versionsByBuild: {
        d1: [
          version(2, 'complete'),
          version(5, 'complete'),
          version(6, 'building'),
          version(1, 'failed')
        ]
      },
      artifactsByVersion: { v2: [artifact()], v5: [artifact()] }
    })
    expect(await listUpdateVersions(client as never, 'd1', HOST)).toEqual([5])
  })

  it('skips a newer complete version that has no build for this computer', async () => {
    const windows: Host = { os: 'windows', gpu: 'nvidia' }
    const client = stubClient({
      versionsByBuild: {
        d1: [version(1, 'complete'), version(2, 'complete'), version(3, 'complete')]
      },
      artifactsByVersion: {
        v1: [artifact({ os: 'windows' }), artifact()],
        v2: [artifact({ os: 'windows' }), artifact()],
        v3: [artifact()]
      }
    })
    const offered = await listUpdateVersions(client as never, 'd1', windows)
    setCachedVersions('d1', offered)
    expect(offered).toEqual([2])
    expect(getAvailableUpdate('d1', '1')).toBe(2)
    expect(getAvailableUpdate('d1', '2')).toBeUndefined()
    await expect(
      resolveHostArtifactForVersion(client as never, windows, 'd1', 2)
    ).resolves.toMatchObject({ version: 2 })
  })

  it('offers nothing when no finished version has a build for this computer', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(3, 'complete')] },
      artifactsByVersion: { v3: [artifact({ os: 'windows' })] }
    })
    expect(await listUpdateVersions(client as never, 'd1', HOST)).toEqual([])
  })

  it('reads at most the newest five finished versions', async () => {
    const versions = Array.from({ length: 8 }, (_, index) => version(index + 1, 'complete'))
    const otherOs = [artifact({ os: 'windows' })]
    const client = stubClient({
      versionsByBuild: { d1: versions },
      artifactsByVersion: {
        v8: otherOs,
        v7: otherOs,
        v6: otherOs,
        v5: otherOs,
        v4: otherOs,
        v3: [artifact()],
        v2: [artifact()],
        v1: [artifact()]
      }
    })
    expect(await listUpdateVersions(client as never, 'd1', HOST)).toEqual([])
    expect(client.getVersion).toHaveBeenCalledTimes(5)
  })
})

describe('stopped update eligibility', () => {
  const cases: [string, Artifact[]][] = [
    ['no artifacts', []],
    ['only a ready Windows artifact', [artifact({ os: 'windows' })]],
    [
      'only a stopped Linux artifact with a retained archive',
      [artifact({ status: 'stopped', archiveRef: 'retained' })]
    ]
  ]

  it.each(cases)('catalog does not advertise an update with %s', async (_name, artifacts) => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Partial release' }],
      versionsByBuild: { d1: [version(5, 'stopped'), version(4, 'complete')] },
      artifactsByVersion: { v5: artifacts, v4: [artifact({ id: 'v4-cuda' })] }
    })
    const rows = await listBuildRows(client as never, HOST, new Map([['d1', 4]]))
    expect(rows[0]).toMatchObject({ version: '5', state: 'platform-mismatch' })
    expect(getCachedVersions('d1')?.versions).toEqual([4])
    expect(getAvailableUpdate('d1', '4')).toBeUndefined()
  })

  it.each(cases)('update check does not advertise an update with %s', async (_name, artifacts) => {
    const client = stubClient({
      versionsByBuild: { d1: [version(5, 'stopped'), version(4, 'complete')] },
      artifactsByVersion: { v5: artifacts, v4: [artifact({ id: 'v4-cuda' })] }
    })
    expect(await listUpdateVersions(client, 'd1', HOST)).toEqual([4])
  })
})

describe('version cache warming', () => {
  it("caches a build's newest installable version as a side effect of listing rows", async () => {
    const client = stubClient({
      builds: [{ id: 'd1', name: 'Image' }],
      versionsByBuild: {
        d1: [version(1, 'complete'), version(3, 'complete'), version(4, 'building')]
      },
      artifactsByVersion: { v3: [artifact()] }
    })
    await listBuildRows(client as never, HOST)
    expect(getCachedVersions('d1')?.versions).toEqual([3])
  })
})

describe('resolveHostArtifact', () => {
  it('returns the host artifact of the latest complete version', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(5, 'complete'), version(4, 'complete')] },
      artifactsByVersion: { v5: [artifact({ id: 'pick-me' })] }
    })
    const resolved = await resolveHostArtifact(client as never, HOST, 'd1')
    expect(resolved).toMatchObject({ version: 5, artifact: { id: 'pick-me' } })
  })

  it('returns null when there is no complete version', async () => {
    const client = stubClient({ versionsByBuild: { d1: [version(1, 'building')] } })
    expect(await resolveHostArtifact(client as never, HOST, 'd1')).toBeNull()
  })

  it('returns null when the complete version has no host artifact', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(1, 'complete')] },
      artifactsByVersion: { v1: [artifact({ os: 'mac', gpu: 'mps' })] }
    })
    expect(await resolveHostArtifact(client as never, HOST, 'd1')).toBeNull()
  })
})

describe('resolveSelectedHostArtifact', () => {
  it('returns an explicitly selected compatible target from the requested release', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(6, 'complete'), version(5, 'complete')] },
      artifactsByVersion: {
        v5: [artifact({ id: 'cuda' }), artifact({ id: 'cpu', gpu: 'cpu' })],
        v6: [artifact({ id: 'newer' })]
      }
    })

    await expect(
      resolveSelectedHostArtifact(client as never, HOST, 'd1', 5, 'cpu')
    ).resolves.toMatchObject({ version: 5, artifact: { id: 'cpu' } })
    expect(client.getVersion).toHaveBeenCalledWith('v5')
  })

  it('revalidates the exact stopped version and rejects its unfinished targets', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(6, 'complete'), version(5, 'stopped')] },
      artifactsByVersion: {
        v5: [
          artifact({ id: 'cpu', gpu: 'cpu' }),
          ...['queued', 'building', 'stopping', 'stopped', 'failed'].map((status) =>
            artifact({ id: status, status, archiveRef: 'retained' })
          )
        ],
        v6: [artifact({ id: 'newer-cuda' })]
      }
    })
    await expect(resolveSelectedHostArtifact(client, HOST, 'd1', 5, 'cpu')).resolves.toMatchObject({
      version: 5,
      artifact: { id: 'cpu' }
    })
    await expect(resolveHostArtifactForVersion(client, HOST, 'd1', 5)).resolves.toMatchObject({
      version: 5,
      artifact: { id: 'cpu' }
    })
    for (const status of ['queued', 'building', 'stopping', 'stopped', 'failed']) {
      await expect(resolveSelectedHostArtifact(client, HOST, 'd1', 5, status)).resolves.toBeNull()
    }
    expect(client.getVersion.mock.calls.every(([id]) => id === 'v5')).toBe(true)
  })

  it.each([
    ['unknown release', 4, 'ready'],
    ['unfinished release', 7, 'ready'],
    ['stopping release', 8, 'ready'],
    ['unknown artifact', 5, 'missing'],
    ['wrong OS', 5, 'windows'],
    ['wrong GPU', 5, 'amd'],
    ['unfinished artifact', 5, 'pending']
  ])('rejects %s', async (_name, releaseVersion, artifactId) => {
    const client = stubClient({
      versionsByBuild: {
        d1: [version(5, 'complete'), version(7, 'building'), version(8, 'stopping')]
      },
      artifactsByVersion: {
        v5: [
          artifact({ id: 'ready' }),
          artifact({ id: 'windows', os: 'windows' }),
          artifact({ id: 'amd', gpu: 'amd' }),
          artifact({ id: 'pending', status: 'building' })
        ],
        v7: [artifact({ id: 'ready' })],
        v8: [artifact({ id: 'ready' })]
      }
    })

    await expect(
      resolveSelectedHostArtifact(client as never, HOST, 'd1', releaseVersion, artifactId)
    ).resolves.toBeNull()
  })
})

describe('resolveHostArtifactForVersion', () => {
  it('resolves the named version, not just the latest', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(9, 'complete'), version(5, 'complete')] },
      artifactsByVersion: { v5: [artifact({ id: 'older-pick' })], v9: [artifact({ id: 'newer' })] }
    })
    const resolved = await resolveHostArtifactForVersion(client as never, HOST, 'd1', 5)
    expect(resolved).toMatchObject({ version: 5, artifact: { id: 'older-pick' } })
  })

  it('returns null when the named version is not published', async () => {
    const client = stubClient({ versionsByBuild: { d1: [version(9, 'complete')] } })
    expect(await resolveHostArtifactForVersion(client as never, HOST, 'd1', 5)).toBeNull()
  })

  it('returns null when the named version is not complete', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(5, 'building')] },
      artifactsByVersion: { v5: [artifact()] }
    })
    expect(await resolveHostArtifactForVersion(client as never, HOST, 'd1', 5)).toBeNull()
  })

  it('returns null when the named version has no artifact for this host', async () => {
    const client = stubClient({
      versionsByBuild: { d1: [version(5, 'complete')] },
      artifactsByVersion: { v5: [artifact({ os: 'mac', gpu: 'mps' })] }
    })
    expect(await resolveHostArtifactForVersion(client as never, HOST, 'd1', 5)).toBeNull()
  })
})
