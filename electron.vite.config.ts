import { createRequire } from 'module'
import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion } = require('./scripts/datadog-release-version.cjs') as {
  resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
}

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
    root: resolve(__dirname, 'packages/shell-ui/renderer'),
    build: {
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          panel: resolve(__dirname, 'packages/shell-ui/renderer/panel.html'),
          comfyTitleBar: resolve(__dirname, 'packages/shell-ui/renderer/comfyTitleBar.html'),
          comfyTitlePopup: resolve(__dirname, 'packages/shell-ui/renderer/comfyTitlePopup.html'),
          comfyTitleTooltip: resolve(
            __dirname,
            'packages/shell-ui/renderer/comfyTitleTooltip.html'
          ),
          comfySystemModal: resolve(__dirname, 'packages/shell-ui/renderer/comfySystemModal.html')
        }
      }
    },
    resolve: {
      alias: {
        '@renderer': resolve('packages/shell-ui/renderer/src'),
        '@locales': resolve('packages/shell-ui/locales')
      }
    },
    plugins: [vue(), tailwindcss()]
  }
})
