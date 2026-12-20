import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: 'telemetry.live.ts',
  fullyParallel: true,
  workers: 3,
  timeout: 480_000,
  reporter: 'list'
})
