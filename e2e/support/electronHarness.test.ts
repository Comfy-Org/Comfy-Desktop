import path from 'node:path'
import type { ElectronApplication } from '@playwright/test'
import { afterEach, expect, it, vi } from 'vitest'
import { launchApp } from '../launchApp'
import * as harness from './electronHarness'
import { assertInstalledAppSupports, buildTestLaunch } from './electronHarness'
import { FakeCloud } from './fakeCloud'
import { CLOUD_ORIGIN, FakeCloudWeb } from './fakeCloudWeb'

const telemetryBlocker = path.resolve('e2e/support/blockExternalTelemetry.cjs')

afterEach(() => vi.unstubAllEnvs())

it('cleans up a launched app before reporting that its UI failed to open', async () => {
  const failure = new Error('window closed before the panel appeared')
  const cleanup = vi.fn().mockResolvedValue(undefined)
  using launch = vi.spyOn(harness, 'launchLauncherApp').mockResolvedValue({
    application: { evaluate: vi.fn().mockRejectedValue(failure) } as unknown as ElectronApplication,
    homeDir: 'home',
    rendererErrors: () => [],
    cleanup
  })

  await expect(launchApp()).rejects.toBe(failure)
  expect(launch).toHaveBeenCalledOnce()
  expect(cleanup).toHaveBeenCalledOnce()
})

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

it.each(['packaged', 'real-comfy'])(
  'keeps an installed app in the %s project off live telemetry without dev-only preloads',
  (project) => {
    vi.stubEnv('COMFY_DESKTOP_POSTHOG_ENABLED', '1')
    const { env, args } = buildTestLaunch('home', [], project, {}, true)
    expect(env.COMFY_DESKTOP_POSTHOG_ENABLED).toBe('0')
    expect(env.E2E).toBe('1')
    expect(args).not.toContain('-r')
  }
)

it('refuses seeds that an installed app would silently ignore', () => {
  expect(() => assertInstalledAppSupports({ settings: {}, extraArgs: [] })).not.toThrow()
  expect(() => assertInstalledAppSupports({ installations: [], opsFlags: {} })).toThrow(
    'An installed Desktop ignores these launch options: installations, opsFlags'
  )
})
