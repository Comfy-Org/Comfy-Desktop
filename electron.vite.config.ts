import { createRequire } from 'module'
import { dirname, resolve } from 'path'
import { existsSync, readFileSync } from 'node:fs'
import { normalizePath } from 'vite'
import type { Plugin, UserConfig } from 'vite'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { desktopFont } from './scripts/desktop-font.mjs'
import tailwindcss from '@tailwindcss/vite'
import {
  stagingCloudPreviewOrigin,
  stagingPreviewPlatformApiOrigin,
  stagingPreviewPlatformWebOrigin
} from './src/main/cloud/previewOrigin'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion, resolveDatadogService } =
  require('./scripts/datadog-release-version.cjs') as {
    resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
    resolveDatadogService: (env?: NodeJS.ProcessEnv) => string
  }

const desktopRendererRoot = resolve(__dirname, 'src/renderer')
const HOST_CONTRACT = '@comfyorg/desktop-host-contract'

function sharedRendererHtml(rendererRoot: string): Plugin {
  const sharedEntries = new Map(
    ['panel.html', 'comfySystemModal.html'].map((name) => [
      normalizePath(resolve(desktopRendererRoot, name)),
      resolve(rendererRoot, name)
    ])
  )
  const readEntry = (file: string) =>
    readFileSync(file, 'utf8').replace('src="/src/', 'src="/@shell-src/')

  return {
    name: 'shared-renderer-html',
    enforce: 'pre',
    resolveId(id) {
      if (sharedEntries.has(normalizePath(id))) return id
    },
    load(id) {
      const source = sharedEntries.get(normalizePath(id))
      if (source) {
        this.addWatchFile(source)
        return readEntry(source)
      }
    },
    configureServer(server) {
      server.middlewares.use(async (request, response, next) => {
        const url = request.url
        if (!url) return next()
        const pathname = new URL(url, 'http://localhost').pathname
        const source = sharedEntries.get(
          normalizePath(resolve(desktopRendererRoot, '.' + pathname))
        )
        if (!source) return next()
        try {
          const html = await server.transformIndexHtml(url, readEntry(source))
          response.setHeader('Content-Type', 'text/html; charset=utf-8')
          response.end(html)
        } catch (error) {
          next(error)
        }
      })
    }
  }
}

process.env.VITE_DATADOG_RUM_VERSION = resolveDatadogReleaseVersion(process.env)
process.env.VITE_DATADOG_RUM_SERVICE = resolveDatadogService(process.env)

const config = defineConfig({
  main: {
    plugins: [tailwindcss()],
    build: {
      externalizeDeps: { exclude: [HOST_CONTRACT] },
      sourcemap: 'hidden',
      rollupOptions: {
        external: ['node-pty']
      }
    }
  },
  preload: {
    build: {
      externalizeDeps: { exclude: [HOST_CONTRACT] },
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          index: resolve(__dirname, 'src/preload/index.ts'),
          comfyPreload: resolve(__dirname, 'src/preload/comfyPreload.ts'),
          appsPreload: resolve(__dirname, 'src/preload/appsPreload.ts'),
          terminalPreload: resolve(__dirname, 'src/preload/terminalPreload.ts'),
          comfyTitleBarPreload: resolve(__dirname, 'src/preload/comfyTitleBarPreload.ts'),
          comfyTitlePopupPreload: resolve(__dirname, 'src/preload/comfyTitlePopupPreload.ts'),
          comfyTitleTooltipPreload: resolve(__dirname, 'src/preload/comfyTitleTooltipPreload.ts'),
          comfySystemModalPreload: resolve(__dirname, 'src/preload/comfySystemModalPreload.ts')
        }
      }
    }
  }
})

function rendererConfig(
  rendererRoot: string,
  localesRoot: string,
  platformPreview: boolean
): UserConfig {
  return {
    root: desktopRendererRoot,
    publicDir: resolve(rendererRoot, 'public'),
    server: { fs: { allow: [rendererRoot, resolve(rendererRoot, '..'), __dirname] } },
    optimizeDeps: {
      exclude: ['@comfyorg/shell-ui'],
      include: ['@typeform/embed', 'semver']
    },
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          panel: resolve(desktopRendererRoot, 'panel.html'),
          comfyTitleBar: resolve(desktopRendererRoot, 'comfyTitleBar.html'),
          comfyTitlePopup: resolve(desktopRendererRoot, 'comfyTitlePopup.html'),
          comfyTitleTooltip: resolve(desktopRendererRoot, 'comfyTitleTooltip.html'),
          comfySystemModal: resolve(desktopRendererRoot, 'comfySystemModal.html')
        }
      }
    },
    resolve: {
      dedupe: platformPreview ? ['vue', 'pinia', 'vue-i18n'] : [],
      alias: {
        '@renderer': resolve(rendererRoot, 'src'),
        '/@shell-src': resolve(rendererRoot, 'src'),
        '@locales': localesRoot
      }
    },
    plugins: [sharedRendererHtml(rendererRoot), vue(), tailwindcss(), desktopFont()]
  }
}

export default defineConfig(({ command, mode }) => {
  const shellUiRoot = command === 'serve' && process.env.COMFY_DESKTOP_DEV_SHELL_UI_ROOT
  if (
    shellUiRoot &&
    !['renderer/panel.html', 'renderer/comfySystemModal.html', 'locales/en.json'].every((file) =>
      existsSync(resolve(shellUiRoot, file))
    )
  ) {
    throw new Error(
      `Shell UI not found at ${shellUiRoot}. Check out Platform next to Desktop or set COMFY_PLATFORM_REPO.`
    )
  }
  const rendererRoot = shellUiRoot
    ? resolve(shellUiRoot, 'renderer')
    : dirname(require.resolve('@comfyorg/shell-ui/renderer/panel.html'))
  const localesRoot = shellUiRoot
    ? resolve(shellUiRoot, 'locales')
    : dirname(require.resolve('@comfyorg/shell-ui/locales/en.json'))
  const previewOrigin =
    command === 'build'
      ? stagingCloudPreviewOrigin(mode, process.env.COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN)
      : null
  const platformApiOrigin = stagingPreviewPlatformApiOrigin(
    previewOrigin,
    process.env.COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN
  )
  const platformWebOrigin = stagingPreviewPlatformWebOrigin(
    platformApiOrigin,
    process.env.COMFY_PLATFORM_WEB_BASE_URL
  )
  return {
    ...config,
    renderer: rendererConfig(rendererRoot, localesRoot, Boolean(shellUiRoot)),
    main: {
      ...config.main,
      resolve: { alias: { '@locales': localesRoot } },
      define: {
        __STAGING_CLOUD_PREVIEW_ORIGIN__: JSON.stringify(previewOrigin),
        __STAGING_PREVIEW_PLATFORM_API_ORIGIN__: JSON.stringify(platformApiOrigin),
        __STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__: JSON.stringify(platformWebOrigin)
      }
    }
  }
})
