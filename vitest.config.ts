import { availableParallelism } from 'os'
import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'
import { authorizationPages } from './scripts/authorizationPages.mjs'

const RENDERER_TESTS_THAT_READ_FILES = [
  'src/renderer/telemetryContract.test.ts',
  'node_modules/@comfyorg/shell-ui/renderer/csp.test.ts',
  'node_modules/@comfyorg/shell-ui/renderer/src/lib/localeCoverage.test.ts'
]
const INJECTED_PAGE_SCRIPT_TESTS = [
  'src/main/lib/comfyContentScript.test.ts',
  'src/main/lib/comfyTerminalContentScript.test.ts',
  'src/main/lib/comfyRunGateScript.test.ts',
  'src/main/auth/cloudViewSession/pageScripts.test.ts',
  'src/main/auth/signInPages.test.ts',
  'src/preload/appRunWatcher.test.ts',
  'e2e/support/clickAim.test.ts'
]
const BROWSER_POLL_TIMEOUT_MS = 8000
const VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS = 'vue/dist/vue.esm-bundler.js'
const VUE_TEST_UTILS_STRING_SLOT_WARNING =
  '[@vue/compiler-core] decodeEntities option is passed but will be ignored in non-browser builds.'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@renderer': resolve(__dirname, 'node_modules/@comfyorg/shell-ui/renderer/src'),
      '@locales': resolve(__dirname, 'node_modules/@comfyorg/shell-ui/locales')
    }
  },
  test: {
    sequence: { hooks: 'list', setupFiles: 'list' },
    globals: true,
    clearMocks: false,
    maxWorkers: Math.min(8, availableParallelism()),
    onConsoleLog: (log) => !log.includes(VUE_TEST_UTILS_STRING_SLOT_WARNING),
    projects: [
      {
        extends: true,
        plugins: [authorizationPages()],
        test: {
          name: 'node',
          sequence: { groupOrder: 0 },
          environment: 'node',
          include: [
            'src/main/**/*.test.ts',
            'src/preload/**/*.test.ts',
            'packages/host-contract/src/shared/**/*.test.ts',
            'scripts/eslint/**/*.test.ts',
            'e2e/support/electronHarness.test.ts',
            'e2e/support/isolatedElectron.test.ts',
            'e2e/support/videoRecording.test.ts',
            'e2e/support/appShutdown.test.ts',
            'e2e/support/rendererErrorGuard.test.ts',
            'scripts/preview/**/*.test.mjs',
            'scripts/dev-app/**/*.test.mjs',
            'src/renderer/csp.test.ts',
            ...RENDERER_TESTS_THAT_READ_FILES
          ],
          exclude: [...INJECTED_PAGE_SCRIPT_TESTS]
        }
      },
      {
        extends: true,
        plugins: [tailwindcss()],
        resolve: {
          alias: [{ find: /^vue$/, replacement: VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS }]
        },
        optimizeDeps: {
          exclude: ['@renderer'],
          include: [
            'three',
            'three/examples/jsm/controls/OrbitControls.js',
            'three/examples/jsm/environments/RoomEnvironment.js',
            'three/examples/jsm/exporters/GLTFExporter.js',
            'three/examples/jsm/loaders/GLTFLoader.js',
            'three/examples/jsm/loaders/OBJLoader.js',
            'three/examples/jsm/loaders/PLYLoader.js',
            'three/examples/jsm/loaders/STLLoader.js'
          ]
        },
        test: {
          name: 'browser',
          sequence: { groupOrder: 1 },
          expect: { poll: { timeout: BROWSER_POLL_TIMEOUT_MS } },
          include: [
            'src/renderer/src/**/*.test.ts',
            'node_modules/@comfyorg/shell-ui/renderer/**/*.test.ts',
            ...INJECTED_PAGE_SCRIPT_TESTS
          ],
          exclude: [...RENDERER_TESTS_THAT_READ_FILES],
          setupFiles: [
            './node_modules/@comfyorg/shell-ui/vitest.setup.ts',
            './src/renderer/src/vitest.setup.ts'
          ],
          browser: {
            enabled: true,
            headless: true,
            screenshotFailures: false,
            provider: playwright(),
            instances: [{ browser: 'chromium' }]
          }
        }
      }
    ]
  }
})
