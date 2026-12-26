import { execFileSync } from 'node:child_process'
import path from 'node:path'
import process from 'node:process'
import { expect, it, vi } from 'vitest'

vi.mock('node:process', () => ({
  default: { platform: 'win32', argv: [], env: { CI: '1', LOCALAPPDATA: 'local' } }
}))
vi.mock('node:child_process', () => ({ execFileSync: vi.fn() }))
vi.mock('node:fs', () => ({
  existsSync: () => true,
  readdirSync: (dir) => (dir === path.resolve('dist') ? ['Setup.exe'] : ['Comfy Desktop']),
  statSync: () => ({ isFile: () => true })
}))

const installed = path.join('local', 'Programs', 'Comfy Desktop')
const installer = path.resolve('dist', 'Setup.exe')
const executable = path.join(installed, 'Comfy Desktop.exe')
const uninstaller = path.join(installed, 'Uninstall Comfy Desktop.exe')

it.each([
  ['install', installer, []],
  ['install', executable, [installer]],
  ['uninstall', uninstaller, []]
])('stops %s when the signature check rejects %s', async (action, rejected, allowed) => {
  vi.resetModules()
  process.argv = ['node', 'packaged-app.mjs', action, '--signed']
  const ran = []
  vi.mocked(execFileSync).mockImplementation((command, args) => {
    if (command === 'pwsh') {
      if (args.at(-1) === rejected) throw new Error('Invalid signature')
    } else {
      ran.push(command)
      if (!allowed.includes(command)) throw new Error('Ran an unverified executable')
    }
  })
  await expect(import('../packaged-app.mjs')).rejects.toThrow('Invalid signature')
  expect(ran).toEqual(allowed)
})
