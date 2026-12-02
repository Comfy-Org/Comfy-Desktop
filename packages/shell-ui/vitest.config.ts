import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import vue from '@vitejs/plugin-vue'
import tailwindcss from '@tailwindcss/vite'

const root = path.dirname(fileURLToPath(import.meta.url))
const TESTS_THAT_READ_FILES = ['renderer/csp.test.ts', 'renderer/src/lib/localeCoverage.test.ts']
const VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS = 'vue/dist/vue.esm-bundler.js'
const VUE_TEST_UTILS_STRING_SLOT_WARNING =
  '[@vue/compiler-core] decodeEntities option is passed but will be ignored in non-browser builds.'

export default defineConfig({
  plugins: [vue()],
  resolve: {
    alias: {
      '@renderer': path.join(root, 'renderer/src'),
      '@locales': path.join(root, 'locales')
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
          environment: 'node',
          include: TESTS_THAT_READ_FILES
        }
      },
      {
        extends: true,
        plugins: [tailwindcss()],
        resolve: {
          alias: [
            {
              find: /^vue$/,
              replacement: VUE_BUILD_THAT_COMPILES_TEMPLATE_STUBS
            }
          ]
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
          include: ['renderer/**/*.test.ts'],
          exclude: ['node_modules', ...TESTS_THAT_READ_FILES],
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
