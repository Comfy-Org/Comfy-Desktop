import { createRequire } from 'module'
import { dirname, resolve } from 'path'
import { defineConfig } from 'electron-vite'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const require = createRequire(import.meta.url)
const { resolveDatadogReleaseVersion } = require('./scripts/datadog-release-version.cjs') as {
  resolveDatadogReleaseVersion: (env?: NodeJS.ProcessEnv) => string
}

const HOST_CONTRACT = '@comfyorg/desktop-host-contract'
const PRE_COMFYUI = dirname(require.resolve('@comfyorg/pre-comfyui/package.json'))
const RENDERER = resolve(PRE_COMFYUI, 'renderer')

const tailwindSourcesInNodeModules = {
  name: 'pre-comfyui-shell-sources',
  enforce: 'pre' as const,
  transform(code: string, id: string) {
    if (!id.startsWith(resolve(RENDERER, 'src/assets/main.css'))) return
    return `${code}\n@source "${resolve(RENDERER, 'src')}";\n`
  }
}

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
          comfySystemModalPreload: resolve(__dirname, 'src/preload/comfySystemModalPreload.ts'),
          hostedHomePreload: resolve(__dirname, 'src/preload/hostedHomePreload.ts')
        }
      }
    }
  },
  renderer: {
    root: RENDERER,
    envDir: __dirname,
    build: {
      outDir: resolve(__dirname, 'out/renderer'),
      sourcemap: 'hidden',
      rollupOptions: {
        input: {
          panel: resolve(RENDERER, 'panel.html'),
          comfyTitleBar: resolve(RENDERER, 'comfyTitleBar.html'),
          comfyTitlePopup: resolve(RENDERER, 'comfyTitlePopup.html'),
          comfyTitleTooltip: resolve(RENDERER, 'comfyTitleTooltip.html'),
          comfySystemModal: resolve(RENDERER, 'comfySystemModal.html')
        }
      }
    },
    resolve: {
      alias: [
        { find: '@renderer', replacement: resolve(RENDERER, 'src') },
        { find: '@locales', replacement: resolve(PRE_COMFYUI, 'locales') },
        {
          find: /^@comfyorg\/desktop-host-contract\//,
          replacement: `${resolve(__dirname, 'packages/host-contract')}/`
        }
      ]
    },
    plugins: [tailwindSourcesInNodeModules, vue(), tailwindcss()]
  }
})
