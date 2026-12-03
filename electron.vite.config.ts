import { createRequire } from 'module'
import { dirname, resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import { desktopFont } from './scripts/desktop-font.mjs'
import tailwindcss from '@tailwindcss/vite'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion } = require('./scripts/datadog-release-version.cjs') as {
  resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
}

const rendererRoot = dirname(require.resolve('@comfyorg/shell-ui/renderer/panel.html'))
const localesRoot = dirname(require.resolve('@comfyorg/shell-ui/locales/en.json'))
const HOST_CONTRACT = '@comfyorg/desktop-host-contract'

process.env.VITE_DATADOG_RUM_VERSION = resolveDatadogReleaseVersion(process.env)

export default defineConfig({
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
  },
  renderer: {
    root: rendererRoot,
    server: { fs: { allow: [rendererRoot, resolve(rendererRoot, '..'), __dirname] } },
    optimizeDeps: { exclude: ['@comfyorg/shell-ui'] },
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          panel: resolve(rendererRoot, 'panel.html'),
          comfyTitleBar: resolve(rendererRoot, 'comfyTitleBar.html'),
          comfyTitlePopup: resolve(rendererRoot, 'comfyTitlePopup.html'),
          comfyTitleTooltip: resolve(rendererRoot, 'comfyTitleTooltip.html'),
          comfySystemModal: resolve(rendererRoot, 'comfySystemModal.html')
        }
      }
    },
    resolve: {
      alias: {
        '@renderer': resolve(rendererRoot, 'src'),
        '@locales': localesRoot
      }
    },
    plugins: [vue(), tailwindcss(), desktopFont()]
  }
})
