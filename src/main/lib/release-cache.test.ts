import { describe, it, expect, vi, beforeEach, afterAll } from 'vitest'
import type * as FsModule from 'fs'
import fs from 'fs'
import os from 'os'
import path from 'path'

const isolatedDataHome = await vi.hoisted(async () => {
  const nodeFs = await import('node:fs')
  const nodeOs = await import('node:os')
  const nodePath = await import('node:path')
  const dir = nodeFs.mkdtempSync(nodePath.join(nodeOs.tmpdir(), 'release-cache-data-'))
  process.env.XDG_DATA_HOME = dir
  return dir
})

vi.mock('electron', () => ({
  app: { getPath: () => isolatedDataHome },
  net: { fetch: vi.fn() }
}))

vi.mock('./git', () => ({
  fetchTags: vi.fn(async () => true),
  fetchCommitSha: vi.fn(async () => true),
  countCommitsAhead: vi.fn(async () => 0),
  findNearestTag: vi.fn(async () => undefined)
}))

vi.mock('./comfyui-releases', () => ({
  fetchLatestRelease: vi.fn(),
  getLatestStableTag: vi.fn(async () => null),
  truncateNotes: vi.fn((text: string) => text)
}))

vi.mock('fs', async () => {
  const actual = await vi.importActual<typeof FsModule>('fs')
  return { ...actual, default: { ...actual, existsSync: vi.fn(() => true) } }
})

import { dataDir } from './paths'
import { isUpdateAvailable, set, enrichCommitsAhead, onEnriched, get } from './release-cache'
import type { ReleaseCacheEntry } from './release-cache'
import * as gitMock from './git'
import * as releasesMock from './comfyui-releases'

afterAll(() => {
  fs.rmSync(isolatedDataHome, { recursive: true, force: true })
})

describe('release-cache persistence', () => {
  const repo = 'Comfy-Org/ComfyUI'
  const channel = 'stable'
  const cachePath = (): string => path.join(dataDir(), 'release-cache.json')

  it('writes the cache inside the isolated data directory', () => {
    expect(cachePath().startsWith(isolatedDataHome + path.sep)).toBe(true)
  })

  it('treats a cache file deleted after a prior load as an empty cache', () => {
    set(repo, channel, { latestTag: 'v1.2.3', installedTag: 'v1.2.2' })
    expect(fs.existsSync(cachePath())).toBe(true)
    expect(get(repo, channel)?.latestTag).toBe('v1.2.3')

    fs.rmSync(cachePath(), { force: true })
    expect(get(repo, channel)).toBeNull()
  })

  it('keeps entries in memory when the cache file cannot be written', () => {
    fs.rmSync(cachePath(), { force: true })
    get(repo, channel)
    const renameSpy = vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw Object.assign(new Error('read-only'), { code: 'EROFS' })
    })
    try {
      set(repo, channel, { latestTag: 'v9.9.9' })
      expect(get(repo, channel)?.latestTag).toBe('v9.9.9')
      expect(get(repo, channel)?.latestTag).toBe('v9.9.9')
    } finally {
      renameSpy.mockRestore()
    }
  })

  it('keeps loaded entries when the cache file becomes inaccessible', () => {
    set(repo, channel, { latestTag: 'v1.0.0' })
    const statSpy = vi.spyOn(fs, 'statSync').mockImplementation(() => {
      throw Object.assign(new Error('denied'), { code: 'EACCES' })
    })
    try {
      expect(get(repo, channel)?.latestTag).toBe('v1.0.0')
    } finally {
      statSpy.mockRestore()
    }
  })
})

describe('isUpdateAvailable', () => {
  it('reports no update while the first install is still running', () => {
    const info: ReleaseCacheEntry = {
      latestTag: 'v0.46.3',
      releaseName: 'v0.46.3',
      installedTag: 'v0.42.1'
    }
    expect(isUpdateAvailable({ version: 'v0.42.1', status: 'installing' }, 'stable', info)).toBe(
      false
    )
    expect(isUpdateAvailable({ version: 'v0.42.1', status: 'installed' }, 'stable', info)).toBe(
      true
    )
  })

  it('returns false when lastRollback channel matches and installedTag matches latestTag', () => {
    const installation = {
      version: 'v1.0.0',
      lastRollback: { channel: 'stable', postUpdateHead: 'abc1234' },
      updateInfoByChannel: { stable: { installedTag: 'v1.0.0' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v1.0.0', installedTag: 'v1.0.0' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns true when lastRollback channel differs (cross-channel stale state)', () => {
    const installation = {
      version: 'v1.0.0',
      lastRollback: { channel: 'latest', postUpdateHead: 'abc1234' },
      updateInfoByChannel: { stable: { installedTag: 'v1.0.0' } }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'v1.1.0',
      releaseName: 'v1.1.0',
      installedTag: 'v1.0.0'
    }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('returns false after restore resets lastRollback to match target channel', () => {
    const installation = {
      version: 'v1.0.0',
      lastRollback: { channel: 'stable', postUpdateHead: 'def5678' },
      updateInfoByChannel: { stable: { installedTag: 'v1.0.0' } }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'v1.0.0',
      releaseName: 'v1.0.0',
      installedTag: 'v1.0.0'
    }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns true while an unfinished update marker exists, even at the latest version', () => {
    const installPath = fs.mkdtempSync(path.join(os.tmpdir(), 'release-cache-marker-'))
    try {
      const installation = {
        installPath,
        comfyVersion: { commit: 'abc', baseTag: 'v1.0.0', commitsAhead: 0 }
      }
      const info: ReleaseCacheEntry = { latestTag: 'v1.0.0', commitSha: 'abc' }
      expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
      const marker = path.join(installPath, '.comfyui-op-in-progress.json')
      for (const [m, expected] of [
        [{ op: 'update', preHead: 'old', startedAt: 1 }, true],
        [{ op: 'update', preHead: 'old', startedAt: 1, postHead: 'abc' }, false],
        [{ op: 'restore', preHead: 'old', startedAt: 1 }, false]
      ] as const) {
        fs.writeFileSync(marker, JSON.stringify(m))
        expect(isUpdateAvailable(installation, 'stable', info)).toBe(expected)
      }
    } finally {
      fs.rmSync(installPath, { recursive: true, force: true })
    }
  })

  it('returns false when no release info is available', () => {
    const installation = { version: 'v1.0.0' }
    expect(isUpdateAvailable(installation, 'stable', null)).toBe(false)
  })

  it('detects update available when installedTag differs from latestTag', () => {
    const installation = {
      version: 'v1.0.0',
      updateInfoByChannel: { stable: { installedTag: 'v1.0.0' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v1.1.0', installedTag: 'v1.0.0' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('detects stable update via comfyVersion.commitsAhead > 0', () => {
    const installation = {
      comfyVersion: { commit: 'abc1234def5678', baseTag: 'v0.14.2', commitsAhead: 21 },
      updateInfoByChannel: { stable: { installedTag: 'abc1234' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'abc1234' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('returns false for stable when comfyVersion.commitsAhead is 0', () => {
    const installation = {
      comfyVersion: { commit: 'abc1234def5678', baseTag: 'v0.14.2', commitsAhead: 0 },
      updateInfoByChannel: { stable: { installedTag: 'v0.14.2' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'v0.14.2' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns false cross-channel when commit SHA matches', () => {
    const installation = {
      comfyVersion: {
        commit: 'abc1234def5678abc1234def5678abc1234def567',
        baseTag: 'v0.14.2',
        commitsAhead: 5
      },
      lastRollback: {
        channel: 'stable',
        postUpdateHead: 'abc1234def5678abc1234def5678abc1234def567'
      }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'abc1234',
      commitSha: 'abc1234def5678abc1234def5678abc1234def567'
    }
    expect(isUpdateAvailable(installation, 'latest', info)).toBe(false)
  })

  it('returns true for stable when commitsAhead is undefined (API failure) and baseTag present', () => {
    const installation = {
      comfyVersion: { commit: 'abc1234def5678', baseTag: 'v0.14.2' },
      updateInfoByChannel: { stable: { installedTag: 'v0.14.2 (abc1234)' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'v0.14.2 (abc1234)' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('detects update via installedTag mismatch when no comfyVersion', () => {
    const installation = {
      updateInfoByChannel: { stable: { installedTag: 'abc1234' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'abc1234' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('returns false when installedTag is unknown (new install before first update)', () => {
    const installation = {}
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'unknown' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns false via installedTag match when no comfyVersion', () => {
    const installation = {
      updateInfoByChannel: { stable: { installedTag: 'v0.14.2' } }
    }
    const info: ReleaseCacheEntry = { latestTag: 'v0.14.2', installedTag: 'v0.14.2' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns false when installedTag is bare and latestTag is "v"-prefixed', () => {
    const installation = {}
    const info: ReleaseCacheEntry = { latestTag: 'v0.24.0', installedTag: '0.24.0' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns false when installedTag is "v"-prefixed and latestTag is bare', () => {
    const installation = {}
    const info: ReleaseCacheEntry = { latestTag: '0.24.0', installedTag: 'v0.24.0' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('still detects real updates across v-prefix variants', () => {
    const installation = {}
    const info: ReleaseCacheEntry = { latestTag: 'v0.25.0', installedTag: '0.24.0' }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(true)
  })

  it('returns false cross-channel when displayVersion is bare and latestTag is "v"-prefixed', () => {
    const installation = {
      comfyVersion: { commit: 'abc1234def5678', baseTag: '0.14.2', commitsAhead: 0 },
      lastRollback: { channel: 'latest', postUpdateHead: 'abc1234' }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'v0.14.2',
      releaseName: 'v0.14.2',
      installedTag: '0.14.2'
    }
    expect(isUpdateAvailable(installation, 'stable', info)).toBe(false)
  })

  it('returns false for latest channel when commit SHA matches even if installedTag differs from latestTag', () => {
    const fullSha = 'abc123def456abc123def456abc123def456abc123'
    const installation = {
      comfyVersion: { commit: fullSha, baseTag: 'v0.18.3', commitsAhead: 5 },
      lastRollback: { channel: 'latest' },
      updateInfoByChannel: { latest: { installedTag: 'v0.18.3+5' } }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'abc123d',
      commitSha: fullSha,
      releaseName: 'v0.18.3 (abc123d)',
      installedTag: 'v0.18.3+5'
    }
    expect(isUpdateAvailable(installation, 'latest', info)).toBe(false)
  })

  it('returns true for latest channel when commit SHA differs', () => {
    const installation = {
      comfyVersion: {
        commit: 'old123old456old123old456old123old456old123',
        baseTag: 'v0.18.3',
        commitsAhead: 3
      },
      lastRollback: { channel: 'latest' },
      updateInfoByChannel: { latest: { installedTag: 'v0.18.3+3' } }
    }
    const info: ReleaseCacheEntry = {
      latestTag: 'abc123d',
      commitSha: 'abc123def456abc123def456abc123def456abc123',
      releaseName: 'v0.18.3+5',
      installedTag: 'v0.18.3+3'
    }
    expect(isUpdateAvailable(installation, 'latest', info)).toBe(true)
  })
})

describe('enrichCommitsAhead', () => {
  let suffix = 0
  function newRepo(): string {
    suffix += 1
    return `Test-Org/Repo-${suffix}`
  }

  beforeEach(() => {
    vi.mocked(gitMock.fetchTags).mockReset().mockResolvedValue(true)
    vi.mocked(gitMock.fetchCommitSha).mockReset().mockResolvedValue(true)
    vi.mocked(gitMock.countCommitsAhead).mockReset().mockResolvedValue(0)
    vi.mocked(gitMock.findNearestTag).mockReset().mockResolvedValue(undefined)
    vi.mocked(releasesMock.getLatestStableTag).mockReset().mockResolvedValue(null)
  })

  it('fires onEnriched listeners exactly once when a new commitsAhead is written', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0'
    })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(7)

    const listener = vi.fn()
    const off = onEnriched(listener)
    try {
      await enrichCommitsAhead(repo, '/tmp/fake-repo')
    } finally {
      off()
    }

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(repo)
    expect(get(repo, 'latest')?.commitsAhead).toBe(7)
  })

  it('does not fire onEnriched listeners on the no-op short-circuit (commitsAhead already set)', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0',
      commitsAhead: 3
    })

    const listener = vi.fn()
    const off = onEnriched(listener)
    try {
      await enrichCommitsAhead(repo, '/tmp/fake-repo')
    } finally {
      off()
    }

    expect(listener).not.toHaveBeenCalled()
    expect(gitMock.fetchTags).not.toHaveBeenCalled()
  })

  it('dedupes concurrent calls for the same (repo, comfyuiDir) into one inflight promise', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0'
    })
    let releaseStall!: () => void
    const stall = new Promise<void>((resolve) => {
      releaseStall = resolve
    })
    vi.mocked(gitMock.countCommitsAhead).mockImplementation(async () => {
      await stall
      return 2
    })

    const p1 = enrichCommitsAhead(repo, '/tmp/fake-repo')
    const p2 = enrichCommitsAhead(repo, '/tmp/fake-repo')
    releaseStall()
    await Promise.all([p1, p2])

    expect(gitMock.countCommitsAhead).toHaveBeenCalledTimes(1)
    expect(gitMock.fetchTags).not.toHaveBeenCalled()
    expect(gitMock.fetchCommitSha).not.toHaveBeenCalled()
  })

  it('skips the network fetch when the local commits-ahead count succeeds', async () => {
    const repo = newRepo()
    set(repo, 'latest', { commitSha: 'deadbeef00000000', baseTag: 'v1.0.0' })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(5)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(gitMock.fetchTags).not.toHaveBeenCalled()
    expect(gitMock.fetchCommitSha).not.toHaveBeenCalled()
    expect(get(repo, 'latest')?.commitsAhead).toBe(5)
  })

  it('falls back to a network fetch + retry when the commit is missing locally', async () => {
    const repo = newRepo()
    set(repo, 'latest', { commitSha: 'deadbeef00000000', baseTag: 'v1.0.0' })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValueOnce(undefined).mockResolvedValueOnce(9)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(gitMock.fetchTags).toHaveBeenCalledTimes(1)
    expect(gitMock.fetchCommitSha).toHaveBeenCalledTimes(1)
    expect(get(repo, 'latest')?.commitsAhead).toBe(9)
  })

  it('clears the inflight slot on settle so a follow-up call after completion runs fresh', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0'
    })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(4)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')
    vi.mocked(gitMock.fetchTags).mockClear()
    await enrichCommitsAhead(repo, '/tmp/fake-repo')
    expect(gitMock.fetchTags).not.toHaveBeenCalled()
  })

  it('stamps a settle (and fires listeners) when countCommitsAhead returns undefined (failed enrichment)', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0'
    })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(undefined)

    const listener = vi.fn()
    const off = onEnriched(listener)
    try {
      await enrichCommitsAhead(repo, '/tmp/fake-repo')
    } finally {
      off()
    }

    expect(listener).toHaveBeenCalledTimes(1)
    expect(listener).toHaveBeenCalledWith(repo)
    const after = get(repo, 'latest')
    expect(after?.commitsAhead).toBeUndefined()
    expect(after?.lastEnrichAttemptAt).toBeTypeOf('number')
  })

  it('recovers a missing baseTag from getLatestStableTag, persists it, and completes enrichment', async () => {
    const repo = newRepo()
    set(repo, 'latest', { commitSha: 'deadbeef00000000' })
    vi.mocked(releasesMock.getLatestStableTag).mockResolvedValue('v1.2.3')
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(4)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(releasesMock.getLatestStableTag).toHaveBeenCalledWith({ refresh: true })
    expect(gitMock.findNearestTag).not.toHaveBeenCalled()
    const after = get(repo, 'latest')
    expect(after?.baseTag).toBe('v1.2.3')
    expect(after?.commitsAhead).toBe(4)
    expect(after?.lastEnrichAttemptAt).toBeTypeOf('number')
    expect(after?.releaseName).toContain('v1.2.3')
  })

  it('falls back to findNearestTag when getLatestStableTag still returns null', async () => {
    const repo = newRepo()
    set(repo, 'latest', { commitSha: 'deadbeef00000000' })
    vi.mocked(releasesMock.getLatestStableTag).mockResolvedValue(null)
    vi.mocked(gitMock.findNearestTag).mockResolvedValue('v1.1.0')
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(2)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(gitMock.findNearestTag).toHaveBeenCalledWith('/tmp/fake-repo', 'deadbeef00000000')
    const after = get(repo, 'latest')
    expect(after?.baseTag).toBe('v1.1.0')
    expect(after?.commitsAhead).toBe(2)
  })

  it('stamps a settle (and fires listeners) when no baseTag can be recovered', async () => {
    const repo = newRepo()
    set(repo, 'latest', { commitSha: 'deadbeef00000000' })
    vi.mocked(releasesMock.getLatestStableTag).mockResolvedValue(null)
    vi.mocked(gitMock.findNearestTag).mockResolvedValue(undefined)

    const listener = vi.fn()
    const off = onEnriched(listener)
    try {
      await enrichCommitsAhead(repo, '/tmp/fake-repo')
    } finally {
      off()
    }

    expect(listener).toHaveBeenCalledTimes(1)
    const after = get(repo, 'latest')
    expect(after?.baseTag).toBeUndefined()
    expect(after?.commitsAhead).toBeUndefined()
    expect(after?.lastEnrichAttemptAt).toBeTypeOf('number')
    expect(gitMock.countCommitsAhead).not.toHaveBeenCalled()
  })

  it('throttles retries: a recent failed-settle stamp short-circuits before any git work runs', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0',
      lastEnrichAttemptAt: Date.now() - 5_000
    })

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(releasesMock.getLatestStableTag).not.toHaveBeenCalled()
    expect(gitMock.findNearestTag).not.toHaveBeenCalled()
    expect(gitMock.countCommitsAhead).not.toHaveBeenCalled()
    expect(gitMock.fetchTags).not.toHaveBeenCalled()
  })

  it('allows retries once the throttle window has elapsed', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0',
      lastEnrichAttemptAt: Date.now() - 60_000
    })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(11)

    await enrichCommitsAhead(repo, '/tmp/fake-repo')

    expect(gitMock.countCommitsAhead).toHaveBeenCalled()
    const after = get(repo, 'latest')
    expect(after?.commitsAhead).toBe(11)
    expect(after?.lastEnrichAttemptAt).toBeGreaterThan(Date.now() - 5_000)
  })

  it('isolates listener errors — one throwing subscriber does not break others', async () => {
    const repo = newRepo()
    set(repo, 'latest', {
      commitSha: 'deadbeef00000000',
      baseTag: 'v1.0.0'
    })
    vi.mocked(gitMock.countCommitsAhead).mockResolvedValue(1)

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {})

    const bad = vi.fn(() => {
      throw new Error('subscriber blew up')
    })
    const good = vi.fn()
    const offBad = onEnriched(bad)
    const offGood = onEnriched(good)
    try {
      await enrichCommitsAhead(repo, '/tmp/fake-repo')
    } finally {
      offBad()
      offGood()
      warnSpy.mockRestore()
    }

    expect(bad).toHaveBeenCalledTimes(1)
    expect(good).toHaveBeenCalledTimes(1)
    expect(get(repo, 'latest')?.commitsAhead).toBe(1)
  })
})
