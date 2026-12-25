import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { resolveConfig } from 'electron-vite'
import { createServer, mergeConfig } from 'vite'
import type { Plugin } from 'vite'

export interface RendererDevServer {
  url: string
  close: () => Promise<void>
}

const LOOPBACK = '127.0.0.1'

const disableEditorLaunch: Plugin = {
  name: 'desktop-smoke-disable-editor-launch',
  configureServer(server) {
    server.middlewares.use('/__open-in-editor', (_request, response) => {
      response.writeHead(404).end()
    })
  }
}

const neverCacheOnDisk: Plugin = {
  name: 'desktop-smoke-no-disk-cache',
  configureServer(server) {
    server.middlewares.use((_request, response, next) => {
      const setHeader = response.setHeader.bind(response)
      response.setHeader = (name, value) =>
        setHeader(name, name.toLowerCase() === 'cache-control' ? 'no-store' : value)
      next()
    })
  }
}

export async function startRendererDevServer(plugins: Plugin[] = []): Promise<RendererDevServer> {
  process.env['NODE_ENV_ELECTRON_VITE'] = 'development'
  const { config } = await resolveConfig(
    { root: path.resolve('.'), logLevel: 'warn' },
    'serve',
    'development'
  )
  const renderer = config?.renderer
  if (!renderer) throw new Error('electron.vite.config has no renderer config to serve')

  const server = await createServer(
    mergeConfig(renderer, {
      clearScreen: false,
      plugins: [disableEditorLaunch, neverCacheOnDisk, ...plugins],
      server: { host: LOOPBACK, port: 0, strictPort: true, watch: null }
    })
  )
  try {
    await server.listen()
    const address = server.httpServer?.address() as AddressInfo | null
    if (!address?.port) throw new Error('renderer dev server did not report a port')
    return { url: `http://${LOOPBACK}:${address.port}`, close: () => server.close() }
  } catch (error) {
    await server.close()
    throw error
  }
}
