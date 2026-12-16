import { expect, it, vi } from 'vitest'
import { FakeCloud } from './fakeCloud'
import { isolatedElectronLaunch, stagingTelemetryLaunch } from './isolatedElectron'

it.each([
  ['packaged', ['--user-data-dir=/tmp/profile']],
  ['development', ['-r', 'shim.cjs', '.', '--', 'input']]
] as const)('isolates the macOS keychain for a %s launch', (_, args) => {
  const launch = isolatedElectronLaunch('/tmp/home', [...args], 'darwin')
  expect(launch.env).toMatchObject({ HOME: '/tmp/home', CFFIXED_USER_HOME: '/tmp/home' })
  expect(launch.args).toEqual(['--use-mock-keychain', ...args])
})

it.each(['win32', 'linux'] as const)('leaves %s launch arguments alone', (platform) => {
  expect(isolatedElectronLaunch('home', ['.'], platform).args).toEqual(['.'])
})

it('keeps deployment discovery on the same fake server as Cloud and Builder', async () => {
  const cloud = new FakeCloud()
  await cloud.start()
  try {
    vi.stubEnv('COMFY_CLOUD_ISSUER', cloud.url)
    vi.stubEnv('COMFY_BUILDER_BASE_URL', cloud.url)
    vi.stubEnv('COMFY_DEPLOY_BASE_URL', undefined)
    const { env } = isolatedElectronLaunch('home', [])
    expect(env.COMFY_DEPLOY_BASE_URL).toBe(cloud.url)
    const response = await fetch(`${env.COMFY_DEPLOY_BASE_URL}/v1/deployments?limit=50`)
    expect(await response.json()).toEqual({ deployments: [] })
  } finally {
    vi.unstubAllEnvs()
    await cloud.stop()
  }
})

it('refuses an unrelated project even if its name contains staging', () => {
  const project = { id: 42, name: 'Production staging copy', api_token: 'phc_untrusted' }
  expect(() => stagingTelemetryLaunch('home', project)).toThrow(/staging/i)
})
