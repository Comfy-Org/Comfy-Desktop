import { execFileSync } from 'node:child_process'
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { homedir } from 'node:os'
import { join, sep } from 'node:path'

function git(cwd, ...args) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, LC_ALL: 'C', GIT_TERMINAL_PROMPT: '0' },
    stdio: 'pipe'
  }).trim()
}

export function sameRepository(current, requested) {
  const canonical = (url) => url.replace(/^git@github\.com:/, 'https://github.com/')
  return canonical(current) === canonical(requested)
}

export function checkout(root, name, url) {
  const cwd = join(root, name)
  if (!existsSync(cwd)) {
    git(root, 'clone', '--depth=1', '--branch=main', '--no-checkout', url, name)
    git(cwd, 'switch', '--detach', 'origin/main')
  } else {
    if (
      !existsSync(join(cwd, '.git')) ||
      !sameRepository(git(cwd, 'config', '--get', 'remote.origin.url'), url) ||
      git(cwd, 'rev-parse', '--abbrev-ref', 'HEAD') !== 'HEAD' ||
      git(cwd, 'status', '--porcelain')
    ) {
      throw new Error(
        `Expected a clean detached checkout of ${url} in ${cwd}. Move it aside and retry.`
      )
    }
    git(cwd, 'fetch', '--depth=1', url, 'refs/heads/main')
    git(cwd, 'switch', '--detach', 'FETCH_HEAD')
  }
  console.log(name, git(cwd, 'rev-parse', '--short', 'HEAD'))
  return cwd
}

export function checkoutPlatform(root, url, clone = checkout) {
  try {
    return clone(root, 'platform', url)
  } catch (error) {
    const denied =
      /repository not found|authentication failed|permission denied \(publickey|could not read (username|password).*terminal prompts disabled|requested URL returned error: (401|403)\b|access to repository not granted/i
    if (!denied.test(error.stderr ?? '')) throw error
    console.warn('Platform access unavailable. Using the published Shell UI pinned by Desktop.')
    return null
  }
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
  rmSync(stamp, { force: true })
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

export function prepareDesktop(desktop, platform, run = pnpm) {
  const link = join(desktop, 'node_modules', '@comfyorg', 'shell-ui')
  if (platform) {
    install(platform, run)
    install(desktop, run)
    linkShell(desktop, platform)
    console.log('Shell UI', realpathSync(link))
    return
  }

  const pinned = JSON.parse(readFileSync(join(desktop, 'package.json'), 'utf8')).devDependencies[
    '@comfyorg/shell-ui'
  ]
  const modules = realpathSync(desktop) + sep + 'node_modules' + sep
  const isPinned = () =>
    existsSync(join(link, 'package.json')) &&
    realpathSync(link).startsWith(modules) &&
    JSON.parse(readFileSync(join(link, 'package.json'), 'utf8')).version === pinned
  if (!isPinned()) {
    rmSync(join(desktop, 'node_modules', '.latest-install'), { force: true })
    if (lstatSync(link, { throwIfNoEntry: false })?.isSymbolicLink()) unlinkSync(link)
  }
  install(desktop, run)
  if (!isPinned()) throw new Error(`Expected published Shell UI ${pinned} in ${link}`)
  console.log('Shell UI', pinned)
}

if (import.meta.main) {
  const root = join(homedir(), '.comfy-dev', 'latest')
  mkdirSync(root, { recursive: true })
  const origin = git(import.meta.dirname, 'remote', 'get-url', 'origin')
  const base = /^(git@|ssh:)/.test(origin)
    ? 'git@github.com:Comfy-Org/'
    : 'https://github.com/Comfy-Org/'
  const desktop = checkout(root, 'Comfy-Desktop', base + 'Comfy-Desktop.git')
  const platform = checkoutPlatform(root, base + 'platform.git')
  prepareDesktop(desktop, platform)
  pnpm(desktop, 'run', 'dev')
}
