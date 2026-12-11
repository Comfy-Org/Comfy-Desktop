import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { reply } from './fakeCloud'

const titles = {
  'video-generator': 'Video Generator',
  'prompt-to-image': 'Image Generation and Editing',
  'remove-background': 'Remove Background',
  'sdr-to-hdr': 'SDR to HDR',
  'product-ads': 'Product Ads',
  'extend-picture': 'Extend Picture',
  'character-swap': 'Character Swap',
  'product-swap': 'Product Swap'
}

const file = process.env['APPS_CATALOG_FILE']
const catalog: unknown = file
  ? JSON.parse(readFileSync(file, 'utf8'))
  : Object.entries(titles).map(([id, title]) => ({
      id,
      title,
      blurb: `Try ${title}`,
      page: `/apps/${id}/desktop.html`,
      cover: `/catalog-media/${id}`,
      still: `/catalog-media/${id}-still`
    }))

export const listings = Object.entries(titles).map(([id, title]) => {
  const entry: unknown = Array.isArray(catalog) && catalog.find((item) => item.id === id)
  if (
    !entry ||
    typeof entry !== 'object' ||
    !('blurb' in entry) ||
    typeof entry.blurb !== 'string' ||
    !('cover' in entry) ||
    typeof entry.cover !== 'string' ||
    !('still' in entry) ||
    typeof entry.still !== 'string'
  )
    throw new Error(`Missing catalog metadata for ${id}`)
  return {
    id,
    title,
    description: entry.blurb,
    cover: entry.cover,
    still: entry.still,
    page: `/apps/${id}/desktop.html`
  }
})

export async function startCatalog() {
  const server = createServer((req, res) => {
    const path = new URL(req.url ?? '/', 'http://localhost').pathname
    if (path === '/apps/apps.json') return reply(res, 200, catalog)
    if (path.startsWith('/catalog-media/')) {
      res.writeHead(200, { 'Content-Type': 'image/gif' })
      return res.end(Buffer.from('R0lGODlhAQABAIAAAAAAAP///ywAAAAAAQABAAACAUwAOw==', 'base64'))
    }
    if (listings.some((app) => app.page === path)) {
      res.writeHead(200, { 'Content-Type': 'text/html' })
      return res.end('<a id="back" href="/apps/">All apps</a>')
    }
    res.writeHead(404).end()
  })
  server.listen(0, 'localhost')
  await once(server, 'listening')
  const address = server.address()
  if (!address || typeof address === 'string') throw new Error('Missing catalog address')
  return {
    url: `http://localhost:${address.port}`,
    stop: () => {
      server.closeAllConnections()
      server.close()
    }
  }
}
