import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { createRequire } from 'node:module'
import { isAbsolute, join, relative, sep } from 'node:path'

const PLATFORM_REPO = 'git@github.com:Comfy-Org/platform.git'
const PLATFORM_DIR = '.shell-ui-preview'
const SHELL_UI = '@comfyorg/shell-ui'

export const SHELL_UI_ROOT_ENV = 'COMFY_DESKTOP_DEV_SHELL_UI_ROOT'

function run(command, args, cwd, capture = false) {
  const result = spawnSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    shell: process.platform === 'win32' && command === 'npm'
  })
  if (result.error) throw result.error
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed.`)
  return result.stdout?.trim()
}

function updateMain(root) {
  const checkout = join(root, PLATFORM_DIR)
  if (!existsSync(checkout)) {
    run('git', ['clone', '--depth=1', '--branch', 'main', PLATFORM_REPO, PLATFORM_DIR], root)
  } else {
    const origin = run('git', ['config', '--get', 'remote.origin.url'], checkout, true)
    const status = run('git', ['status', '--porcelain'], checkout, true)
    if (origin !== PLATFORM_REPO || status) {
      throw new Error(`Move ${checkout} aside to recreate a clean Platform preview checkout.`)
    }
    run('git', ['fetch', '--depth=1', '--no-tags', 'origin', 'refs/heads/main'], checkout)
    const revision = run('git', ['rev-parse', 'FETCH_HEAD'], checkout, true)
    run('git', ['switch', '--detach', revision], checkout)
  }
  return checkout
}

function installShellUi(checkout) {
  const { packageManager } = JSON.parse(readFileSync(join(checkout, 'package.json'), 'utf8'))
  const nodeMajor = readFileSync(join(checkout, '.nvmrc'), 'utf8').trim()
  if (!/^pnpm@\d+\.\d+\.\d+$/.test(packageManager) || !/^\d+$/.test(nodeMajor)) {
    throw new Error('Platform must specify a pinned pnpm version and a Node major version.')
  }
  run(
    'npm',
    [
      'exec',
      '--yes',
      `--package=node@${nodeMajor}`,
      `--package=${packageManager}`,
      '--',
      'pnpm',
      '--filter',
      SHELL_UI,
      'install',
      '--frozen-lockfile',
      '--ignore-scripts'
    ],
    checkout
  )
}

function reportPublished(root) {
  const desktopManifest = join(root, 'package.json')
  const { devDependencies } = JSON.parse(readFileSync(desktopManifest, 'utf8'))
  const require = createRequire(desktopManifest)
  const installedManifest = realpathSync(require.resolve(`${SHELL_UI}/package.json`))
  const { version } = JSON.parse(readFileSync(installedManifest, 'utf8'))
  const installedPath = relative(realpathSync(join(root, 'node_modules')), installedManifest)
  if (
    isAbsolute(installedPath) ||
    installedPath.startsWith(`..${sep}`) ||
    version !== devDependencies[SHELL_UI]
  ) {
    throw new Error('Restore the published shell UI pin and run pnpm install --frozen-lockfile.')
  }
  console.error(`Shell UI · published ${version}`)
}

export function selectShellUi(args, root) {
  const passthroughIndex = args.indexOf('--')
  const viteOptions = passthroughIndex === -1 ? args : args.slice(0, passthroughIndex)
  const sourceOptions = viteOptions.filter(
    (arg) => arg === '--shell-ui' || arg.startsWith('--shell-ui=')
  )
  const source = sourceOptions[0]?.slice('--shell-ui='.length) ?? 'published'
  if (sourceOptions.length > 1 || (source !== 'published' && source !== 'main')) {
    throw new Error('Choose one shell UI source with --shell-ui=published or --shell-ui=main.')
  }

  const viteArgs = [
    ...viteOptions.filter((arg) => !sourceOptions.includes(arg)),
    ...args.slice(viteOptions.length)
  ]
  if (!sourceOptions.length) return { viteArgs, shellUiRoot: '' }

  if (source === 'published') {
    reportPublished(root)
    return { viteArgs, shellUiRoot: '' }
  }

  const checkout = updateMain(root)
  installShellUi(checkout)
  const revision = run('git', ['rev-parse', 'HEAD'], checkout, true)
  console.error(`Shell UI · Platform main ${revision}`)
  return { viteArgs, shellUiRoot: join(checkout, 'packages', 'shell-ui') }
}
