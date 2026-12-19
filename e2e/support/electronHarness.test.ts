import path from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { buildTestLaunch } from './electronHarness'
import { FakeCloud } from './fakeCloud'
import { CLOUD_ORIGIN, FakeCloudWeb } from './fakeCloudWeb'

const telemetryBlocker = path.resolve('e2e/support/blockExternalTelemetry.cjs')

afterEach(() => vi.unstubAllEnvs())

it.each(['macos', 'windows', 'linux', 'dev-server'])(
  'keeps %s off live telemetry and flags even with inherited PostHog settings',
  (project) => {
    vi.stubEnv('COMFY_DESKTOP_POSTHOG_ENABLED', '1')
    vi.stubEnv('E2E_POSTHOG_PORT', '54321')
    const opsFlags = { example: { value: true } }
    const { env, args } = buildTestLaunch('home', ['.'], project, {
      settings: { telemetryEnabled: true },
      opsFlags
    })

    expect(env.COMFY_DESKTOP_POSTHOG_ENABLED).toBe('0')
    expect(env.E2E_POSTHOG_PORT).toBeUndefined()
    expect(env.E2E_OPS_FLAGS_SEED).toBe(JSON.stringify(opsFlags))
    expect(args.slice(-3)).toEqual(['-r', telemetryBlocker, '.'])
  }
)

it('keeps an explicit loopback collector available while blocking external telemetry', () => {
  const { env, args } = buildTestLaunch('home', ['.'], 'macos', { posthogPort: 4321 })
  expect(env.COMFY_DESKTOP_POSTHOG_ENABLED).toBe('0')
  expect(env.E2E_POSTHOG_PORT).toBe('4321')
  expect(args).toContain(telemetryBlocker)
})

it('preserves the existing PostHog configuration for real-comfy', () => {
  vi.stubEnv('COMFY_DESKTOP_POSTHOG_ENABLED', '1')
  const { env, args } = buildTestLaunch('home', ['.'], 'real-comfy')
  expect(env.COMFY_DESKTOP_POSTHOG_ENABLED).toBe('1')
  expect(args).not.toContain(telemetryBlocker)
})

it('routes signed-in Cloud, Builder and Deploy to the same local fixture', async () => {
  const cloud = new FakeCloud()
  await cloud.start()
  try {
    const { env } = buildTestLaunch('home', ['.'], 'macos', { extraEnv: cloud.electronEnv() })
    expect(env.COMFY_CLOUD_ISSUER).toBe(cloud.url)
    expect(env.COMFY_BUILDER_BASE_URL).toBe(cloud.url)
    expect(env.COMFY_DEPLOY_BASE_URL).toBe(cloud.url)
  } finally {
    await cloud.stop()
  }
})

it('keeps the mapped HTTPS issuer for Cloud windows while both APIs use FakeCloud', () => {
  const web = new FakeCloudWeb()
  web.api.port = 4321
  const env = web.electronEnv()
  expect(env.COMFY_CLOUD_ISSUER).toBe(CLOUD_ORIGIN)
  expect(env.COMFY_BUILDER_BASE_URL).toBe(web.api.url)
  expect(env.COMFY_DEPLOY_BASE_URL).toBe(web.api.url)
})
