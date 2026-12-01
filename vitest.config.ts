import { resolve } from 'path'
import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const SHELL = resolve(__dirname, 'node_modules/@comfyorg/pre-comfyui')
const INJECTED_PAGE_SCRIPT_TESTS = [
  'src/main/lib/comfyContentScript.test.ts',
  'src/main/lib/comfyTerminalContentScript.test.ts',
  'src/main/auth/cloudViewSession/pageScripts.test.ts',
  'src/preload/appRunWatcher.test.ts',
  'e2e/support/clickAim.test.ts'
]
const VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS = 'vue/dist/vue.esm-bundler.js'
const VUE_TEST_UTILS_STRING_SLOT_WARNING =
  '[@vue/compiler-core] decodeEntities option is passed but will be ignored in non-browser builds.'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@renderer': resolve(SHELL, 'renderer/src'),
      '@locales': resolve(SHELL, 'locales')
    }
  },
  test: {
    sequence: { hooks: 'list' },
    globals: true,
    clearMocks: false,
    maxWorkers: 8,
    onConsoleLog: (log) => !log.includes(VUE_TEST_UTILS_STRING_SLOT_WARNING),
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          sequence: { groupOrder: 0 },
          environment: 'node',
          include: [
            'src/main/**/*.test.ts',
            'src/preload/**/*.test.ts',
            'packages/host-contract/src/shared/**/*.test.ts',
            'scripts/eslint/**/*.test.ts',
            'e2e/support/videoRecording.test.ts',
            'e2e/support/appShutdown.test.ts',
            'scripts/preview/**/*.test.mjs',
            'scripts/dev-app/**/*.test.mjs'
          ],
          exclude: ['node_modules', ...INJECTED_PAGE_SCRIPT_TESTS]
        }
      },
      {
        extends: true,
        plugins: [tailwindcss()],
        resolve: {
          alias: [{ find: /^vue$/, replacement: VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS }]
        },
        optimizeDeps: {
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
          include: INJECTED_PAGE_SCRIPT_TESTS,
          exclude: ['node_modules'],
          setupFiles: ['./vitest.setup.ts'],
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
