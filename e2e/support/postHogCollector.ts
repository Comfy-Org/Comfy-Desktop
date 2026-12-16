import { createServer } from 'node:http'
import { buffer } from 'node:stream/consumers'
import { gunzipSync } from 'node:zlib'
import { expect } from '@playwright/test'

export interface PostHogEvent {
  uuid: string
  event: string
  distinct_id: string
  properties: Record<string, unknown>
}

export async function startPostHogCollector() {
  const events: PostHogEvent[] = []
  const payloads: unknown[] = []
  const errors: unknown[] = []
  const server = createServer(async (request, response) => {
    response.setHeader('Content-Type', 'application/json')
    try {
      if (request.method === 'POST' && request.url === '/batch/') {
        const body = await buffer(request)
        const json = request.headers['content-encoding'] === 'gzip' ? gunzipSync(body) : body
        const payload = JSON.parse(json.toString()) as {
          api_key: string
          batch: PostHogEvent[]
        }
        expect(payload.api_key).toBe('phc_desktop_e2e')
        payloads.push(payload)
        events.push(...payload.batch)
      }
      response.end('{}')
    } catch (error) {
      errors.push(error)
      response.writeHead(400).end('{}')
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject).listen(0, '127.0.0.1', resolve)
  })
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('PostHog collector has no TCP port')
  return {
    port: address.port,
    events,
    payloads,
    errors,
    close: () => new Promise<void>((resolve) => server.close(() => resolve()))
  }
}

export type Collector = Awaited<ReturnType<typeof startPostHogCollector>>
