import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import {
  checkout,
  checkoutPlatform,
  install,
  linkShell,
  nodePackage,
  prepareDesktop,
  runPnpm,
  sameRepository
} from './latest.mjs'

let root
let source

function commit(file, text) {
  writeFileSync(join(source, file), text)
  execFileSync('git', ['add', file], { cwd: source })
  execFileSync(
    'git',
    [
      '-c',
      'user.name=Test',
      '-c',
      'user.email=test@example.com',
      '-c',
      'commit.gpgSign=false',
      'commit',
      '-m',
      file
    ],
    { cwd: source }
  )
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'latest test '))
  source = join(root, 'source')
  execFileSync('git', ['init', '-b', 'main', source])
  commit('package.json', '{}')
})

afterEach(() => rmSync(root, { recursive: true, force: true }))

it('follows main across launches and preserves local edits', () => {
  const refresh = () => checkout(root, 'desktop', source)
  const file = join(refresh(), 'package.json')
  commit('package.json', '{"version":"2.0.0"}')
  refresh()
  expect(readFileSync(file, 'utf8')).toContain('2.0.0')
  writeFileSync(file, 'local')
  expect(refresh).toThrow('clean detached checkout')
  expect(readFileSync(file, 'utf8')).toBe('local')
})

it('retries failed installs and skips installs for source-only changes', () => {
  const run = vi.fn().mockImplementationOnce(() => {
    throw new Error('offline')
  })
  mkdirSync(join(source, 'node_modules'))
  expect(() => install(source, run)).toThrow('offline')
  install(source, run)
  commit('app.js', '')
  install(source, run)
  expect(run).toHaveBeenCalledTimes(2)
  commit('pnpm-lock.yaml', 'changed')
  install(source, run)
  expect(run).toHaveBeenCalledTimes(3)
})

it('reads the current Platform renderer through the Desktop package on repeated launches', () => {
  const modules = join(root, 'node_modules', '@comfyorg')
  const renderer = join(source, 'packages', 'shell-ui', 'renderer')
  mkdirSync(modules, { recursive: true })
  mkdirSync(renderer, { recursive: true })
  writeFileSync(join(renderer, 'panel.html'), 'latest')
  linkShell(root, source)
  linkShell(root, source)
  expect(readFileSync(join(modules, 'shell-ui', 'renderer', 'panel.html'), 'utf8')).toBe('latest')
})

it.each([
  'ERROR: Repository not found.',
  "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
  'fatal: Authentication failed',
  'fatal: The requested URL returned error: 403',
  'Permission denied (publickey).'
])('warns and selects the published UI for %s', (stderr) => {
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  try {
    expect(
      checkoutPlatform(root, source, () => {
        throw Object.assign(new Error(), { stderr })
      })
    ).toBeNull()
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('pinned by Desktop'))
  } finally {
    warning.mockRestore()
  }
})

it.each([
  'Could not resolve host: github.com',
  'Connection timed out',
  'The requested URL returned error: 503'
])('propagates %s', (stderr) => {
  const error = Object.assign(new Error(stderr), { stderr })
  expect(() =>
    checkoutPlatform(root, source, () => {
      throw error
    })
  ).toThrow(error)
})

it('restores the published pin after a linked launch even when the version matches', () => {
  commit('package.json', JSON.stringify({ devDependencies: { '@comfyorg/shell-ui': '1.0.0' } }))
  const platform = checkout(root, 'platform', source)
  const shell = join(platform, 'packages', 'shell-ui')
  mkdirSync(join(shell, 'renderer'), { recursive: true })
  writeFileSync(join(shell, 'renderer', 'panel.html'), 'platform')
  writeFileSync(join(shell, 'package.json'), '{"version":"1.0.0"}')
  const link = join(source, 'node_modules', '@comfyorg', 'shell-ui')
  const run = vi.fn((cwd) => {
    mkdirSync(join(cwd, 'node_modules'), { recursive: true })
    if (cwd === source) {
      mkdirSync(link, { recursive: true })
      writeFileSync(join(link, 'package.json'), '{"version":"1.0.0","published":true}')
    }
  })
  mkdirSync(join(source, 'node_modules', '@comfyorg'), { recursive: true })
  prepareDesktop(source, platform, (cwd) =>
    mkdirSync(join(cwd, 'node_modules'), { recursive: true })
  )
  expect(readFileSync(join(link, 'renderer', 'panel.html'), 'utf8')).toBe('platform')
  prepareDesktop(source, null, run)
  prepareDesktop(source, null, run)
  expect(run).toHaveBeenCalledTimes(1)
  expect(readFileSync(join(link, 'package.json'), 'utf8')).toContain('published')
})

it('reinstalls after a failed update even if the lockfile reverts', () => {
  mkdirSync(join(source, 'node_modules'))
  const run = vi.fn()
  install(source, run)
  commit('package.json', '{"version":"2.0.0"}')
  run.mockImplementationOnce(() => {
    throw new Error('postinstall failed')
  })
  expect(() => install(source, run)).toThrow('postinstall failed')
  commit('package.json', '{}')
  install(source, run)
  expect(run).toHaveBeenCalledTimes(3)
})

it('accepts both GitHub transports only for the same repository', () => {
  const ssh = 'git@github.com:Comfy-Org/platform.git'
  const https = 'https://github.com/Comfy-Org/platform.git'
  expect(sameRepository(ssh, https)).toBe(true)
  expect(sameRepository(https, ssh)).toBe(true)
  expect(sameRepository(ssh, 'https://github.com/other/platform.git')).toBe(false)
  expect(sameRepository(https, 'git@other.com:Comfy-Org/platform.git')).toBe(false)
})

it.each([
  ['darwin', 'arm64', 'node-bin-darwin-arm64'],
  ['darwin', 'x64', 'node-darwin-x64'],
  ['win32', 'x64', 'node-win-x64'],
  ['win32', 'arm64', 'node-win-arm64'],
  ['linux', 'x64', 'node-linux-x64'],
  ['linux', 'arm64', 'node-linux-arm64']
])('selects the prebuilt Node package for %s %s', (platform, arch, name) => {
  expect(nodePackage(platform, arch)).toBe(name)
})

it.each([
  ['22', 'v22.24.0'],
  ['24.22.3', 'v24.22.3']
])('runs pnpm with the checked Node %s toolchain', (requested, actual) => {
  writeFileSync(join(source, '.nvmrc'), requested)
  writeFileSync(join(source, 'package.json'), '{"packageManager":"pnpm@10.28.1"}')
  const execute = vi.fn().mockReturnValue(actual + '\n')
  runPnpm(source, ['run', 'dev'], execute)
  const [probe, launch] = execute.mock.calls.map((call) => call[1])
  expect(probe).toContain(`--package=${nodePackage(process.platform, process.arch)}@${requested}`)
  expect(launch).toEqual([...probe.slice(0, -2), 'pnpm', 'run', 'dev'])
})

it.each([
  ['22', 'v220.0.0'],
  ['24.22.3', 'v24.24.0']
])('stops before installation if npm misses the Node %s pin', (requested, actual) => {
  writeFileSync(join(source, '.nvmrc'), requested)
  writeFileSync(join(source, 'package.json'), '{"packageManager":"pnpm@10.28.1"}')
  const execute = vi.fn().mockReturnValue(actual)
  expect(() => runPnpm(source, ['install'], execute)).toThrow('npm selected ' + actual)
  expect(execute).toHaveBeenCalledTimes(1)
})
