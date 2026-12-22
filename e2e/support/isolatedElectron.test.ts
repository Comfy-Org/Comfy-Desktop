import { expect, it } from 'vitest'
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

it('refuses an unrelated project even if its name contains staging', () => {
  const project = { id: 42, name: 'Production staging copy', api_token: 'phc_untrusted' }
  expect(() => stagingTelemetryLaunch('home', project)).toThrow(/staging/i)
})
