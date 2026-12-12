import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const app = vi.hoisted(() => ({
  getPath: vi.fn(),
  setPath: vi.fn()
}))

vi.mock('electron', () => ({ app }))

let root: string

beforeEach(() => {
  vi.resetModules()
  vi.clearAllMocks()
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'desktop-preview-profile-'))
  app.getPath.mockReturnValue(path.join(root, 'desktop'))
})

afterEach(() => {
  vi.unstubAllGlobals()
  fs.rmSync(root, { recursive: true, force: true })
})

it('preserves the default Electron profile outside staging builds', async () => {
  await import('./stagingPreviewProfileEntry')

  expect(app.setPath).not.toHaveBeenCalled()
  expect(fs.readdirSync(root)).toEqual([])
})

it.each(['fe-pr-25330.testenvs.comfy.org', 'pr-42.testenvs.comfy.org'])(
  'stores app data and browser sessions in the %s profile',
  async (hostname) => {
    vi.stubGlobal('__STAGING_CLOUD_PREVIEW_ORIGIN__', `https://${hostname}`)
    app.setPath.mockImplementation((name, value) => {
      if (name === 'userData') app.getPath.mockReturnValue(value)
    })
    const paths = await import('../lib/paths')

    const profile = path.join(root, 'desktop-cloud-previews', hostname)
    expect(paths.configDir()).toBe(profile)
    expect(paths.dataDir()).toBe(profile)
    expect(fs.statSync(profile).isDirectory()).toBe(true)
    expect(app.setPath.mock.calls).toEqual([
      ['userData', profile],
      ['sessionData', profile]
    ])
  }
)
