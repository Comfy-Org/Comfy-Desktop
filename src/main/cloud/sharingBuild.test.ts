import { loadConfigFromFile } from 'electron-vite'
import { afterEach, expect, it, vi } from 'vitest'
import { stagingShareBucket } from './previewOrigin'

const cloud = 'https://stagingcloud.comfy.org'
const api = 'https://stagingplatformapi.comfy.org'
const preview = 'https://pr-42.testenvs.comfy.org'
const bucket = 'comfy-builder-fixture-stg'

afterEach(() => {
  vi.unstubAllEnvs()
})

it.each([
  ['production', cloud, api, bucket, false],
  ['development', cloud, api, bucket, false],
  ['staging-preview', preview, api, bucket, false],
  ['staging-preview', preview, preview, bucket, false],
  ['staging-preview', cloud, api, undefined, false],
  ['staging-preview', cloud, api, bucket, true]
] as const)(
  'configures sharing for %s with %s, %s and %s',
  async (mode, issuer, platform, pinned, enabled) => {
    vi.stubEnv('COMFY_DESKTOP_STAGING_PREVIEW_ORIGIN', issuer)
    vi.stubEnv('COMFY_DESKTOP_STAGING_PREVIEW_PLATFORM_API_ORIGIN', platform)
    vi.stubEnv(
      'COMFY_PLATFORM_WEB_BASE_URL',
      platform === preview ? preview : 'https://stagingplatform.comfy.org'
    )
    vi.stubEnv('COMFY_DESKTOP_STAGING_SHARE_BUCKET', pinned)
    const loaded = await loadConfigFromFile({ mode, command: 'build' })
    const { main, preload, renderer } = loaded!.config
    expect(main?.define?.__DESKTOP_BUILD_SHARING__).toBe(JSON.stringify(enabled))
    expect(preload?.define?.__DESKTOP_BUILD_SHARING__).toBe(JSON.stringify(enabled))
    expect(main?.define?.__STAGING_SHARE_BUCKET__).toBe(JSON.stringify(enabled ? bucket : null))
    expect(preload?.define?.__STAGING_SHARE_BUCKET__).toBeUndefined()
    expect(renderer?.define?.__STAGING_SHARE_BUCKET__).toBeUndefined()
  }
)

it.each([
  'comfy-builder-fixture-prod',
  'comfy-builder-fixture-test',
  'other-stg',
  'comfy-builder-a/b-stg',
  'comfy-builder-' + 'a'.repeat(60) + '-stg'
])('rejects an invalid staging bucket %s', (name) => {
  expect(() => stagingShareBucket(cloud, api, name)).toThrow('COMFY_DESKTOP_STAGING_SHARE_BUCKET')
})
