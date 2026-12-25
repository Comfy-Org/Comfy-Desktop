import { createRequire } from 'module'
import { dirname, resolve } from 'path'
import { readFileSync } from 'node:fs'
import { loadEnv, normalizePath } from 'vite'
import { datadogVitePlugin } from '@datadog/electron-sdk/vite-plugin'
import type { Plugin } from 'vite'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { desktopFont } from './scripts/desktop-font.mjs'
import { templateSearchSidecar } from './scripts/build-sidecar.mjs'
import tailwindcss from '@tailwindcss/vite'
import { authorizationPages } from './scripts/authorizationPages.mjs'
import {
  stagingCloudPreviewOrigin,
  stagingPreviewPlatformApiOrigin,
  stagingPreviewPlatformWebOrigin,
  stagingShareBucket
} from './src/main/cloud/previewOrigin'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion, resolveDatadogService } =
  require('./scripts/datadog-release-version.cjs') as {
    resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
    resolveDatadogService: (env?: NodeJS.ProcessEnv) => string
  }

const rendererRoot = dirname(require.resolve('@comfyorg/shell-ui/renderer/panel.html'))
const localesRoot = dirname(require.resolve('@comfyorg/shell-ui/locales/en.json'))
const desktopRendererRoot = resolve(__dirname, 'src/renderer')
const sharedEntries = new Map(
  ['panel.html', 'comfySystemModal.html'].map((name) => [
    normalizePath(resolve(desktopRendererRoot, name)),
    resolve(rendererRoot, name)
  ])
)
const HOST_CONTRACT = '@comfyorg/desktop-host-contract'

function devCspOrigin(value: string | undefined): string | null {
  const trimmed = value?.trim()
  if (!trimmed) return null
  try {
    const url = new URL(trimmed)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    if (url.username !== '' || url.password !== '') return null
    return url.origin
  } catch {
    return null
  }
}

function devCatalogMediaCspPlugin(): Plugin {
  return {
    name: 'dev-catalog-media-csp',
    apply: 'serve',
    transformIndexHtml(html) {
      const origins = [
        ...new Set(
          [
            devCspOrigin(process.env['COMFY_CATALOG_MEDIA_ORIGIN']),
            devCspOrigin(process.env['COMFY_APPS_URL'])
          ].filter((origin): origin is string => origin !== null)
        )
      ]
      if (origins.length === 0) return html
      const suffix = origins.join(' ')
      return html
        .replace(/(img-src [^;]*)/, `$1 ${suffix}`)
        .replace(/(media-src [^;]*)/, `$1 ${suffix}`)
    }
  }
}

function sharedRendererHtml(): Plugin {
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
    plugins: [tailwindcss(), authorizationPages(), templateSearchSidecar()],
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
          hostedWorkspacePreload: resolve(__dirname, 'src/preload/hostedWorkspacePreload.ts'),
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
  },
  renderer: {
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
      dedupe: ['reka-ui', 'pinia'],
      alias: {
        '@renderer': resolve(rendererRoot, 'src'),
        '/@shell-src': resolve(rendererRoot, 'src'),
        '@locales': localesRoot
      }
    },
    plugins: [sharedRendererHtml(), vue(), tailwindcss(), desktopFont(), devCatalogMediaCspPlugin()]
  }
})

export default defineConfig(({ command, mode }) => {
  const rum = loadEnv(mode, process.cwd(), 'VITE_DATADOG_RUM_')
  const datadogEnabled = !['0', 'false', 'off'].includes(
    (rum.VITE_DATADOG_RUM_ENABLED ?? '').trim().toLowerCase()
  )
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
  const shareBucket = stagingShareBucket(
    previewOrigin,
    platformApiOrigin,
    process.env.COMFY_DESKTOP_STAGING_SHARE_BUCKET
  )
  const sharing = { __DESKTOP_BUILD_SHARING__: JSON.stringify(shareBucket !== null) }
  return {
    ...config,
    preload: { ...config.preload, define: sharing },
    main: {
      ...config.main,
      plugins: [...(config.main?.plugins ?? []), datadogEnabled && datadogVitePlugin()],
      define: {
        __DESKTOP_DATADOG__: JSON.stringify(
          datadogEnabled
            ? {
                clientToken: (
                  rum.VITE_DATADOG_RUM_CLIENT_TOKEN || 'pub5b0afc7fe0411fcebad80bb87274d711'
                ).trim(),
                applicationId: (
                  rum.VITE_DATADOG_RUM_APPLICATION_ID || '74a97924-20d7-4890-8e55-0c2b87193373'
                ).trim(),
                site: (rum.VITE_DATADOG_RUM_SITE || 'us5.datadoghq.com').trim(),
                env: (rum.VITE_DATADOG_RUM_ENV || 'prod-v2').trim(),
                service: process.env.VITE_DATADOG_RUM_SERVICE + '-main',
                version: process.env.VITE_DATADOG_RUM_VERSION
              }
            : null
        ),
        ...sharing,
        __STAGING_SHARE_BUCKET__: JSON.stringify(shareBucket),
        __STAGING_CLOUD_PREVIEW_ORIGIN__: JSON.stringify(previewOrigin),
        __STAGING_PREVIEW_PLATFORM_API_ORIGIN__: JSON.stringify(platformApiOrigin),
        __STAGING_PREVIEW_PLATFORM_WEB_ORIGIN__: JSON.stringify(platformWebOrigin)
      }
    }
  }
})
