import { describe, expect, it, vi } from 'vitest'
import { comfyTagLookup, versionTagsByCommit } from './comfyTags'

vi.mock('../lib/fetch', () => ({ fetchJSON: vi.fn() }))

const SHA = '2255709abcdef0123456789abcdef0123456789a'
const tags = [
  { name: 'latest', commit: { sha: SHA } },
  { name: 'v0.4.2', commit: { sha: SHA.toUpperCase() } },
  { name: 'v0.4.1', commit: { sha: 'f'.repeat(40) } },
  { name: 'v0.4.0' },
  'junk'
]

describe('ComfyUI version tags', () => {
  it('maps each commit to the version tag on it, skipping other tags', () => {
    const byCommit = versionTagsByCommit(tags)
    expect(byCommit.get(SHA)).toBe('v0.4.2')
    expect(byCommit.get('f'.repeat(40))).toBe('v0.4.1')
    expect(byCommit.size).toBe(2)
    expect(versionTagsByCommit({ message: 'rate limited' }).size).toBe(0)
  })

  it('reads the tags once while they are fresh', async () => {
    let clock = 0
    const read = vi.fn(async () => tags)
    const tagOf = comfyTagLookup(read, () => clock)
    expect(await tagOf(SHA)).toBe('v0.4.2')
    expect(await tagOf('0'.repeat(40))).toBeUndefined()
    expect(read).toHaveBeenCalledTimes(1)
    clock = 3_600_001
    await tagOf(SHA)
    expect(read).toHaveBeenCalledTimes(2)
  })

  it('reads again after a failed read', async () => {
    const read = vi.fn<() => Promise<unknown>>()
    read.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(tags)
    const tagOf = comfyTagLookup(read, () => 0)
    await expect(tagOf(SHA)).rejects.toThrow('offline')
    expect(await tagOf(SHA)).toBe('v0.4.2')
  })
})
