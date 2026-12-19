import { EventEmitter } from 'node:events'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

let appData: string

beforeEach(() => {
  vi.resetModules()
  vi.stubGlobal('process', { ...process, type: 'browser' })
  appData = fs.mkdtempSync(path.join(os.tmpdir(), 'comfy-identity-'))
})

afterEach(() => {
  vi.doUnmock('electron')
  vi.unstubAllGlobals()
  fs.rmSync(appData, { recursive: true, force: true })
})

async function startApp(name: string, isPackaged: boolean, customProfile = false) {
  const app = Object.assign(new EventEmitter(), {
    name,
    isPackaged,
    commandLine: { hasSwitch: (key: string) => key === 'user-data-dir' && customProfile },
    getPath: (key: string) => {
      expect(key).toBe('appData')
      return appData
    },
    setPath: vi.fn(),
    setName(value: string) {
      this.name = value
    }
  })
  vi.doMock('electron', () => ({ app }))
  await import('./paths')
  return app
}

it('keeps the existing profile and safe storage name until Electron is ready', async () => {
  const app = await startApp('Comfy', true)
  const profile = path.join(appData, 'Comfy Desktop')
  expect(app.name).toBe('Comfy Desktop')
  expect(fs.statSync(profile).isDirectory()).toBe(true)
  expect(app.setPath.mock.calls).toEqual([
    ['userData', profile],
    ['sessionData', profile]
  ])
  app.emit('ready')
  expect(app.name).toBe('Comfy')
})

it('respects an explicit user data directory', async () => {
  const app = await startApp('Comfy', true, true)
  expect(app.setPath).not.toHaveBeenCalled()
})

it('leaves development profiles and names alone', async () => {
  const app = await startApp('comfyui-desktop-2', false)
  app.emit('ready')
  expect(app.name).toBe('comfyui-desktop-2')
  expect(app.setPath).not.toHaveBeenCalled()
})

it('displays Comfy for local packages without changing their package-based profile', async () => {
  const app = await startApp('comfyui-desktop-2', true)
  expect(app.name).toBe('comfyui-desktop-2')
  app.emit('ready')
  expect(app.name).toBe('Comfy')
  expect(app.setPath).not.toHaveBeenCalled()
})
