import type { AddressInfo } from 'node:net'
import path from 'node:path'
import { resolveConfig } from 'electron-vite'
import { createServer, mergeConfig } from 'vite'

export interface RendererDevServer {
  url: string
  close: () => Promise<void>
}

const LOOPBACK = '127.0.0.1'

export async function startRendererDevServer(): Promise<RendererDevServer> {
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
