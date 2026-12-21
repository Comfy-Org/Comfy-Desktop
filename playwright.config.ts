import { defineConfig } from '@playwright/test'
import { isBackgroundRun } from './e2e/support/focusMode'

const backgroundRun = isBackgroundRun()

const REAL_APPS_TIMEOUT = 600_000
const REAL_APPS_TAG = /@real-apps(?![\w-])/
const realAppFiles = (names: string[]): string[] => names.map((name) => `**/e2e/${name}.test.ts`)
const REAL_APPS_FREE_FILES = realAppFiles([
  'real-apps-tour',
  'real-ep',
  'real-ev-pa',
  'real-hdr',
  'real-rb',
  'real-swap',
  'real-vg-free',
  'real-p2i-free'
])
const REAL_APPS_FREE_TITLED_FILES = realAppFiles([
  'real-p2i-edit',
  'real-p2i-hunches',
  'real-p2i-inputs'
])
const REAL_APPS_PAID_FILES = realAppFiles([
  'real-ep',
  'real-ev-pa',
  'real-hdr',
  'real-rb',
  'real-swap',
  'real-vg-runs',
  'real-p2i-smoke',
  'real-p2i-inputs',
  'real-p2i-queue',
  'real-p2i-edit',
  'real-p2i-projects',
  'real-p2i-tools',
  'real-p2i-hunches',
  'real-p2i-models'
])

function platformProjects(name: string, tag: string) {
  if (!backgroundRun) return [{ name, grep: new RegExp(tag) }]
  return [
    { name, grep: new RegExp(tag), grepInvert: /@needs-focus/ },
    { name: `${name}-focus`, grep: new RegExp(`^(?=.*${tag})(?=.*@needs-focus)`) }
  ]
}

export default defineConfig({
  testDir: './e2e',
  testIgnore: '**/e2e/support/**',
  timeout: 45_000,
  fullyParallel: false,
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  failOnFlakyTests: !!process.env.CI,
  reporter: process.env.CI
    ? [
        ['github'],
        ['list'],
        ...(process.env.PLAYWRIGHT_JUNIT_OUTPUT_FILE ? [['junit'] as const] : [])
      ]
    : 'list',
  use: {
    trace: 'retain-on-failure',
    video: 'retain-on-failure',
    screenshot: 'only-on-failure'
  },
  projects: [
    ...platformProjects('macos', '@macos'),
    ...platformProjects('windows', '@windows'),
    { name: 'linux', grep: /@linux/ },
    { name: 'real-comfy', grep: /@real-comfy/, timeout: 180_000 },
    { name: 'dev-server', grep: /@dev-server/, timeout: 120_000 },
    { name: 'real-apps', grep: REAL_APPS_TAG, timeout: REAL_APPS_TIMEOUT },
    {
      name: 'real-apps-free',
      grep: REAL_APPS_TAG,
      testMatch: REAL_APPS_FREE_FILES,
      timeout: REAL_APPS_TIMEOUT
    },
    {
      name: 'real-apps-free-titled',
      grep: /^(?=.*@real-apps(?![\w-]))(?=.*\bfree:)/,
      testMatch: REAL_APPS_FREE_TITLED_FILES,
      timeout: REAL_APPS_TIMEOUT
    },
    {
      name: 'real-apps-paid',
      grep: REAL_APPS_TAG,
      testMatch: REAL_APPS_PAID_FILES,
      timeout: REAL_APPS_TIMEOUT
    },
    { name: 'real-apps-session', grep: /@real-apps-session/, timeout: 300_000 },
    { name: 'real-apps-report', grep: /@real-apps-report/, timeout: 60_000 }
  ]
})
