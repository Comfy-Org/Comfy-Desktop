import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

function git(cwd, ...args) {
  return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
}

export function checkout(root, name, url) {
  const cwd = join(root, name)
  if (!existsSync(cwd)) {
    git(root, 'clone', '--depth=1', '--branch=main', '--no-checkout', url, name)
    git(cwd, 'switch', '--detach', 'origin/main')
  } else {
    if (
      !existsSync(join(cwd, '.git')) ||
      git(cwd, 'config', '--get', 'remote.origin.url') !== url ||
      git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD') !== 'HEAD' ||
      git(cwd, 'status', '--porcelain')
    ) {
      throw new Error(
        `Expected a clean detached checkout of ${url} in ${cwd}. Move it aside and retry.`
      )
    }
    git(cwd, 'fetch', '--depth=1', 'origin', 'main')
    git(cwd, 'switch', '--detach', 'FETCH_HEAD')
  }
  console.log(name, git(cwd, 'rev-parse', '--short', 'HEAD'))
  return cwd
}

function pnpm(cwd, ...args) {
  const { packageManager } = JSON.parse(readFileSync(join(cwd, 'package.json'), 'utf8'))
  if (!/^pnpm@\d+\.\d+\.\d+$/.test(packageManager))
    throw new Error('Expected a pinned pnpm version')
  const node = readFileSync(join(cwd, '.nvmrc'), 'utf8').trim()
  if (!/^\d+(\.\d+){0,2}$/.test(node)) throw new Error('Expected a numeric Node version')
  execFileSync(
    'npm',
    [
      'exec',
      '--yes',
      '--prefer-offline',
      '--package=node@' + node,
      '--package=' + packageManager,
      '--',
      'pnpm',
      ...args
    ],
    {
      cwd,
      stdio: 'inherit',
      shell: process.platform === 'win32'
    }
  )
}

export function install(cwd, run = pnpm) {
  const stamp = join(cwd, 'node_modules', '.latest-install')
  const inputs = git(
    cwd,
    'ls-files',
    '-s',
    '*.patch',
    'package.json',
    '*/package.json',
    'pnpm-lock.yaml',
    'pnpm-workspace.yaml',
    '.npmrc',
    '.nvmrc'
  )
  if (existsSync(stamp) && readFileSync(stamp, 'utf8') === inputs) return
  run(cwd, 'install', '--frozen-lockfile')
  writeFileSync(stamp, inputs)
}

export function linkShell(desktop, platform) {
  const link = join(desktop, 'node_modules', '@comfyorg', 'shell-ui')
  const source = join(platform, 'packages', 'shell-ui')
  if (!existsSync(join(source, 'renderer', 'panel.html')))
    throw new Error('Missing Shell UI renderer')
  const existing = lstatSync(link, { throwIfNoEntry: false })
  if (existing) {
    if (!existing.isSymbolicLink()) throw new Error(`Expected a pnpm link at ${link}`)
    if (existsSync(link) && realpathSync(link) === realpathSync(source)) return
    unlinkSync(link)
  }
  symlinkSync(source, link, 'junction')
}

if (import.meta.main) {
  const root = join(homedir(), '.comfy-dev', 'latest')
  mkdirSync(root, { recursive: true })
  const origin = git(import.meta.dirname, 'remote', 'get-url', 'origin')
  const base = /^(git@|ssh:)/.test(origin)
    ? 'git@github.com:Comfy-Org/'
    : 'https://github.com/Comfy-Org/'
  const desktop = checkout(root, 'Comfy-Desktop', base + 'Comfy-Desktop.git')
  const platform = checkout(root, 'platform', base + 'platform.git')
  install(platform)
  install(desktop)
  linkShell(desktop, platform)
  console.log('Shell UI', realpathSync(join(desktop, 'node_modules', '@comfyorg', 'shell-ui')))
  pnpm(desktop, 'run', 'dev')
}
