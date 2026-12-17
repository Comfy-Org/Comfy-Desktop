import pluginJs from '@eslint/js'
import eslintConfigPrettier from 'eslint-config-prettier'
import unusedImports from 'eslint-plugin-unused-imports'
import pluginVue from 'eslint-plugin-vue'
import { defineConfig } from 'eslint/config'
import globals from 'globals'
import { configs as tseslintConfigs, parser as tseslintParser } from 'typescript-eslint'
import vueParser from 'vue-eslint-parser'

import telemetry from './packages/host-contract/src/tooling/telemetry.mjs'
import noComments from './scripts/eslint/no-comments'
import noNewVueStyleBlocks from './scripts/eslint/no-new-vue-style-blocks'
import noUntranslatedUi from './scripts/eslint/no-untranslated-ui'
import productLinkUtm from './scripts/eslint/product-link-utm'

const extraFileExtensions = ['.vue']

const publishedApiSpecs = ['./packages/host-contract/src/types/comfyDesktopBridge.ts']

const useOpenExternalHelper =
  'Use openExternalUrl or tryOpenExternalUrl from src/main/lib/openExternal.ts. They hand the OS only http, https and mailto links.'

const useComfyBridge =
  "Register a ComfyUI bridge channel with handleBridge, onBridge or answerBridge from src/main/lib/ipc/comfyBridge.ts. They apply the channel's caller rule."

const comfyBridgeChannel =
  '/^(desktop2-|logs-(subscribe|unsubscribe|snapshot|popout-open)$|model-download-(pause|resume|cancel)$|telemetry:(capture|captureException|firebaseAuthState|localRunImageOutputEnabled|runImageOutput)$)/'

const desktop = {
  rules: {
    'no-comments': noComments,
    'no-untranslated-ui': noUntranslatedUi,
    'no-new-vue-style-blocks': noNewVueStyleBlocks,
    'product-link-utm': productLinkUtm
  }
}

const commonParserOptions = {
  parser: tseslintParser,
  projectService: true,
  tsconfigRootDir: import.meta.dirname,
  ecmaVersion: 2020,
  sourceType: 'module',
  extraFileExtensions
} as const

export default defineConfig([
  {
    files: ['src/**/*.{ts,vue}', 'packages/host-contract/src/shared/**/*.ts'],
    ignores: ['**/*.test.ts', '**/*.d.ts', '**/telemetryEvents.ts'],
    plugins: { telemetry },
    rules: { 'telemetry/registered-event': 'error' }
  },
  {
    ignores: [
      'out/*',
      'dist/*',
      'node_modules/*',
      '.claude/**',
      '.worktrees/**',
      'packages/comfyui-desktop-bridge-types/*.d.ts'
    ]
  },
  {
    files: ['./**/*.{ts,mts}'],
    languageOptions: {
      globals: { ...globals.node },
      parserOptions: {
        ...commonParserOptions,
        projectService: {
          allowDefaultProject: ['eslint.config.ts', 'vitest.config.ts', 'vitest.setup.ts']
        }
      }
    }
  },
  {
    files: ['./scripts/**/*.{js,mjs,cjs}'],
    languageOptions: {
      globals: { ...globals.node }
    }
  },
  {
    files: ['./**/*.vue'],
    plugins: { desktop },
    rules: { 'desktop/no-new-vue-style-blocks': 'error' },
    languageOptions: {
      globals: { ...globals.browser },
      parser: vueParser,
      parserOptions: commonParserOptions
    }
  },
  pluginJs.configs.recommended,
  tseslintConfigs.recommended,
  pluginVue.configs['flat/recommended'],
  eslintConfigPrettier,
  {
    plugins: {
      desktop,
      'unused-imports': unusedImports
    },
    rules: {
      'desktop/no-comments': 'error',
      '@typescript-eslint/ban-ts-comment': ['error', { 'ts-expect-error': false }],
      'no-empty': ['error', { allowEmptyCatch: true }],
      '@typescript-eslint/no-explicit-any': 'warn',
      '@typescript-eslint/no-unused-vars': 'off',
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-import-type-side-effects': 'error',
      '@typescript-eslint/no-empty-object-type': ['error', { allowInterfaces: 'always' }],
      'unused-imports/no-unused-imports': 'error',
      'vue/no-v-html': 'off',
      'vue/multi-word-component-names': 'off',
      'vue/match-component-import-name': 'error',
      'vue/no-unused-properties': 'error',
      'vue/no-unused-refs': 'error',
      'vue/no-useless-mustaches': 'error',
      'vue/no-useless-v-bind': 'error',
      'vue/no-unused-emit-declarations': 'error',
      'vue/no-use-v-else-with-v-for': 'error',
      'vue/one-component-per-file': 'error'
    }
  },
  {
    files: ['src/**/*.{ts,vue}'],
    ignores: ['**/*.{test,spec,d}.ts', '**/{__tests__,__fixtures__,fixtures,tests}/**'],
    rules: { 'desktop/no-untranslated-ui': 'error' }
  },
  {
    files: ['./src/**/*.{ts,vue}', './packages/host-contract/src/**/*.ts'],
    ignores: [
      './src/**/*.test.ts',
      './packages/**/*.test.ts',
      './src/**/tests/**',
      './src/renderer/src/preview/fixtures.ts'
    ],
    rules: { 'desktop/product-link-utm': 'error' }
  },
  {
    files: publishedApiSpecs,
    rules: { 'desktop/no-comments': ['error', { allowDocComments: true }] }
  },
  {
    files: ['./src/main/**/*.ts'],
    ignores: ['./src/main/lib/webContentsViewLifetime.ts', './src/main/**/*.test.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: "NewExpression[callee.name='WebContentsView']",
          message:
            'Create the view with createWebContentsView. Electron crashes the app at quit when a WebContentsView is garbage-collected while its webContents is alive.'
        },
        {
          selector: `CallExpression[callee.object.name='ipcMain'][arguments.0.value=${comfyBridgeChannel}]`,
          message: useComfyBridge
        },
        {
          selector:
            "CallExpression[callee.object.name='ipcMain'][arguments.0.object.name='EMBEDDED_SESSION_CHANNELS']",
          message: useComfyBridge
        },
        {
          selector:
            "CallExpression[callee.property.name='loadURL']:matches([callee.object.name='comfyContents'], [callee.object.property.name='webContents'][callee.object.object.property.name='comfyView'])",
          message:
            'Navigate a build window through navigatorFor(entry) in src/main/host/buildNavigator.ts. It decides which request wins when a refresh, retry, restart or workspace switch overlap.'
        },
        {
          selector:
            "CallExpression:matches([callee.name='get'], [callee.property.name='get'])[arguments.0.value='telemetryEnabled']",
          message:
            'Read telemetry consent with settings.telemetryConsent(). settings.get can serve a stale settings.json.bak when settings.json is unreadable.'
        }
      ]
    }
  },
  {
    files: ['./src/**/*.{ts,vue}'],
    ignores: ['./src/main/lib/openExternal.ts', './src/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { object: 'shell', property: 'openExternal', message: useOpenExternalHelper }
      ]
    }
  },
  {
    files: ['./src/{main,preload}/**/*.ts', './packages/host-contract/src/shared/**/*.ts'],
    ignores: ['./src/main/lib/openExternal.ts', './src/**/*.test.ts', './packages/**/*.test.ts'],
    rules: {
      'no-restricted-properties': [
        'error',
        { property: 'openExternal', message: useOpenExternalHelper }
      ]
    }
  },
  {
    files: ['./e2e/support/**/*.cjs'],
    languageOptions: { globals: { ...globals.node } },
    rules: { '@typescript-eslint/no-require-imports': 'off' }
  }
])
