import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { checkout, install, linkShell } from './latest.mjs'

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
