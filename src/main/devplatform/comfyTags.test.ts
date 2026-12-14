import { describe, expect, it, vi } from 'vitest'
import { fetchJSON } from '../lib/fetch'
import { comfyTagLookup, readAllVersionTags, versionTagsByCommit } from './comfyTags'

vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn() }))

const SHA = '2255709abcdef0123456789abcdef0123456789a'
const OLD_SHA = 'e'.repeat(40)
const tags = [
  { name: 'latest', commit: { sha: SHA } },
  { name: 'v0.4.2', commit: { sha: SHA.toUpperCase() } },
  { name: 'v0.4.1', commit: { sha: 'f'.repeat(40) } },
  { name: 'v0.4.0' },
  'junk'
]

function fullPage(offset: number) {
  return Array.from({ length: 100 }, (_, i) => ({
    name: `v0.${offset}.${i}`,
    commit: { sha: (offset * 1000 + i).toString(16).padStart(40, '0') }
  }))
}

describe('ComfyUI version tags', () => {
  it('maps each commit to the version tag on it, skipping other tags', () => {
    const byCommit = versionTagsByCommit(tags)
    expect(byCommit.get(SHA)).toBe('v0.4.2')
    expect(byCommit.get('f'.repeat(40))).toBe('v0.4.1')
    expect(byCommit.size).toBe(2)
    expect(versionTagsByCommit({ message: 'rate limited' }).size).toBe(0)
  })

  it('reads every page of tags until a short page', async () => {
    const readPage = vi.fn(async (page: number) =>
      page < 3 ? fullPage(page) : [{ name: 'v0.0.1', commit: { sha: OLD_SHA } }]
    )
    const byCommit = await readAllVersionTags(readPage)
    expect(readPage).toHaveBeenCalledTimes(3)
    expect(byCommit.get(OLD_SHA)).toBe('v0.0.1')
  })

  it('stops after five pages', async () => {
    const readPage = vi.fn(async (page: number) => fullPage(page))
    await readAllVersionTags(readPage)
    expect(readPage).toHaveBeenCalledTimes(5)
  })

  it('refuses a page that is not a list', async () => {
    await expect(readAllVersionTags(async () => ({ message: 'rate limited' }))).rejects.toThrow()
  })

  it('reads the tags once while they are fresh, then again after an hour', async () => {
    let clock = 0
    const readPage = vi.fn(async () => tags)
    const tagOf = comfyTagLookup(readPage, () => clock)
    expect(await tagOf(SHA)).toBe('v0.4.2')
    expect(await tagOf('0'.repeat(40))).toBeUndefined()
    expect(readPage).toHaveBeenCalledTimes(1)
    clock = 3_600_000
    await tagOf(SHA)
    expect(readPage).toHaveBeenCalledTimes(2)
  })

  it('shares one read between lookups made at once', async () => {
    const readPage = vi.fn(async () => tags)
    const tagOf = comfyTagLookup(readPage, () => 0)
    await Promise.all([tagOf(SHA), tagOf(SHA), tagOf(SHA)])
    expect(readPage).toHaveBeenCalledTimes(1)
  })

  it('keeps the last tags it read when a refresh fails, and waits before trying again', async () => {
    let clock = 0
    const readPage = vi.fn<(page: number) => Promise<unknown>>()
    readPage.mockResolvedValueOnce(tags).mockRejectedValueOnce(new Error('offline'))
    readPage.mockResolvedValue([])
    const tagOf = comfyTagLookup(readPage, () => clock)
    expect(await tagOf(SHA)).toBe('v0.4.2')
    clock = 3_600_000
    expect(await tagOf(SHA)).toBe('v0.4.2')
    clock = 3_600_000 + 60_000
    await tagOf(SHA)
    expect(readPage).toHaveBeenCalledTimes(2)
    clock = 3_600_000 + 300_000
    expect(await tagOf(SHA)).toBeUndefined()
    expect(readPage).toHaveBeenCalledTimes(3)
  })

  it('answers no tag when the first read fails', async () => {
    const tagOf = comfyTagLookup(
      async () => {
        throw new Error('offline')
      },
      () => 0
    )
    await expect(tagOf(SHA)).resolves.toBeUndefined()
  })

  it('reads GitHub tags fresh each time, so a failed read is not answered from the cache', async () => {
    vi.mocked(fetchJSON).mockResolvedValueOnce(tags)
    await expect(comfyTagLookup()(SHA)).resolves.toBe('v0.4.2')
    expect(fetchJSON).toHaveBeenCalledWith(
      'https://api.github.com/repos/Comfy-Org/ComfyUI/tags?per_page=100&page=1',
      expect.objectContaining({ refresh: true })
    )
  })
})
