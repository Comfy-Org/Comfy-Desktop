import { loadConfigFromFile } from 'electron-vite'
import { afterEach, expect, it, vi } from 'vitest'

afterEach(() => {
  vi.unstubAllEnvs()
})

it.each([
  ['production', 'false'],
  ['development', 'false'],
  ['staging-preview', 'true']
])('sets sharing consistently in the %s main process and preload', async (mode, expected) => {
  vi.stubEnv('COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN', 'https://pr-42.testenvs.comfy.org')
  vi.stubEnv(
    'COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN',
    'https://stagingplatformapi.comfy.org'
  )
  vi.stubEnv('COMFY_PLATFORM_WEB_BASE_URL', 'https://stagingplatform.comfy.org')
  const loaded = await loadConfigFromFile({ mode, command: 'build' })
  expect(loaded?.config.main?.define?.__DESKTOP_BUILD_SHARING__).toBe(expected)
  expect(loaded?.config.preload?.define?.__DESKTOP_BUILD_SHARING__).toBe(expected)
})
