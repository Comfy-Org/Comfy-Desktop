import path from 'node:path'
import { renderAuthorizationPages } from '../authorizationPages.mts'
import { desktopFont } from '../desktop-font.mjs'
import { fileURLToPath } from 'node:url'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { createServer } from 'vite'

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..')

const rendererRoot = path.dirname(
  fileURLToPath(import.meta.resolve('@comfyorg/shell-ui/renderer/panel.html'))
)
const localesRoot = path.dirname(
  fileURLToPath(import.meta.resolve('@comfyorg/shell-ui/locales/en.json'))
)

export const PREVIEW_PAGE = '/preview.html'

const authorizationPreview = {
  name: 'authorization-preview',
  configureServer(server) {
    server.middlewares.use('/authorization-complete', async (request, response, next) => {
      try {
        const { searchParams } = new URL(request.url, 'http://localhost')
        const pages = await renderAuthorizationPages()
        const locale = searchParams.get('locale') ?? 'en'
        response.setHeader('Content-Type', 'text/html; charset=utf-8')
        response.end(Object.hasOwn(pages, locale) ? pages[locale] : pages.en)
      } catch (error) {
        next(error)
      }
    })
  }
}

export async function startPreviewServer({ port = 0, open = false, watch = false } = {}) {
  const server = await createServer({
    configFile: false,
    root: rendererRoot,
    logLevel: 'warn',
    clearScreen: false,
    plugins: [vue(), tailwindcss(), desktopFont(), authorizationPreview],
    optimizeDeps: { include: ['@typeform/embed', 'semver'] },
    resolve: {
      alias: {
        '@renderer': path.join(rendererRoot, 'src'),
        '@locales': localesRoot
      }
    },
    server: {
      host: '127.0.0.1',
      port,
      strictPort: port !== 0,
      open: open ? PREVIEW_PAGE : false,
      hmr: watch,
      watch: watch ? undefined : null,
      fs: { allow: [repoRoot, rendererRoot, localesRoot] }
    }
  })
  await server.listen()
  const address = server.httpServer.address()
  const origin = `http://127.0.0.1:${address.port}`
  return { origin, url: `${origin}${PREVIEW_PAGE}`, close: () => server.close() }
}
