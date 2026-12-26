import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { hasCompletedJob } from './completedJob'

describe('ComfyUI completed job summary', () => {
  const completed = { id: 'job-1', status: 'completed', execution_end_time: 1_800_000_000_000 }

  afterEach(() => vi.restoreAllMocks())

  it.each([
    { jobs: [] },
    { jobs: [{ ...completed, status: 'failed' }] },
    { jobs: [{ ...completed, status: 'cancelled' }] },
    { jobs: [{ ...completed, status: 'in_progress' }] },
    { jobs: [{ ...completed, execution_error: {} }] },
    { jobs: [{ status: 'completed' }] },
    { jobs: [completed, completed] },
    { jobs: [null] },
    { jobs: [completed], padding: 'x'.repeat(66_000) },
    { history: [completed] }
  ])('rejects an inconclusive or unbounded summary (%#)', async (body) => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(body))
    await expect(hasCompletedJob(8188)).resolves.toBe(false)
  })

  it('does not follow redirects, times out while reading, and can check a later job', async () => {
    const requests: string[] = []
    const server = createServer((req, res) => {
      requests.push(req.url!)
      if (requests.length === 1) {
        res.writeHead(302, { Location: '/elsewhere' }).end()
      } else if (requests.length === 2) {
        res.writeHead(404).end(JSON.stringify({ jobs: [completed] }))
      } else if (requests.length === 3) {
        res.write('{"jobs":[')
      } else {
        res.end(JSON.stringify({ jobs: [completed] }))
      }
    })
    try {
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
      const { port } = server.address() as AddressInfo
      await expect(hasCompletedJob(port)).rejects.toThrow()
      await expect(hasCompletedJob(port)).resolves.toBe(false)
      await expect(hasCompletedJob(port)).rejects.toMatchObject({ name: 'TimeoutError' })
      await expect(hasCompletedJob(port)).resolves.toBe(true)
      expect(requests).toEqual(Array(4).fill('/api/jobs?status=completed&limit=1'))
    } finally {
      server.closeAllConnections()
      server.close()
    }
  })
})
