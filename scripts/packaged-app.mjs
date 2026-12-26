import { execFileSync } from 'node:child_process'
import { appendFileSync, existsSync, mkdtempSync, readdirSync, statSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { setTimeout as sleep } from 'node:timers/promises'

const dist = path.resolve('dist')
const productName = 'Comfy Desktop'
const uninstallDeadlineMs = 120_000

const run = (command, args) => execFileSync(command, args, { stdio: 'inherit' })

function verifyWindowsSignature(file) {
  if (!process.argv.includes('--signed')) return
  run('pwsh', [
    '-NoProfile',
    '-NonInteractive',
    '-File',
    'scripts/release-app/check-signature.ps1',
    file
  ])
}

function runWindowsInstaller(file, args) {
  verifyWindowsSignature(file)
  run(file, args)
}

function onlyMatch(paths, description) {
  if (paths.length !== 1) {
    throw new Error(`Expected exactly one ${description}, found: ${paths.join(', ') || 'none'}`)
  }
  return paths[0]
}

function installerWithExtension(extension) {
  const matches = readdirSync(dist).filter((name) => name.endsWith(extension))
  return path.join(dist, onlyMatch(matches, `${extension} in ${dist}`))
}

function windowsInstallDirs() {
  const programs = path.join(process.env.LOCALAPPDATA, 'Programs')
  if (!existsSync(programs)) return []
  return readdirSync(programs)
    .map((name) => path.join(programs, name))
    .filter((dir) => existsSync(path.join(dir, `${productName}.exe`)))
}

const platforms = {
  win32: {
    executable: () =>
      path.join(onlyMatch(windowsInstallDirs(), 'installed copy'), `${productName}.exe`),
    install: () => runWindowsInstaller(installerWithExtension('.exe'), ['/S', '/CURRENTUSER']),
    uninstall: (executable) =>
      runWindowsInstaller(path.join(path.dirname(executable), `Uninstall ${productName}.exe`), [
        '/S'
      ])
  },
  darwin: {
    executable: () => `/Applications/${productName}.app/Contents/MacOS/${productName}`,
    install: () => {
      const mount = mkdtempSync(path.join(os.tmpdir(), 'comfy-dmg-'))
      const image = installerWithExtension('.dmg')
      run('hdiutil', ['attach', image, '-nobrowse', '-readonly', '-mountpoint', mount])
      try {
        run('ditto', [path.join(mount, `${productName}.app`), `/Applications/${productName}.app`])
      } finally {
        run('hdiutil', ['detach', mount])
      }
    },
    uninstall: () => run('rm', ['-rf', `/Applications/${productName}.app`])
  },
  linux: {
    executable: () => `/opt/${productName}/comfyui-desktop-2`,
    install: () => run('sudo', ['apt-get', 'install', '-y', installerWithExtension('.deb')]),
    uninstall: () => run('sudo', ['apt-get', 'remove', '-y', 'comfyui-desktop-2'])
  }
}

function refuseToReplaceSomeonesDesktop() {
  if (process.env.CI) return
  throw new Error(
    'This installs and removes Comfy Desktop for the whole machine. Run it in CI or a disposable VM with CI=1.'
  )
}

async function waitUntilGone(executable) {
  const stopBy = Date.now() + uninstallDeadlineMs
  while (existsSync(executable)) {
    if (Date.now() > stopBy) throw new Error(`Uninstalling left ${executable} behind`)
    await sleep(500)
  }
}

async function main() {
  const action = process.argv[2]
  const platform = platforms[process.platform]
  if (!platform) throw new Error(`No Comfy Desktop package for ${process.platform}`)
  refuseToReplaceSomeonesDesktop()

  if (action === 'install') {
    platform.install()
    const executable = platform.executable()
    if (!statSync(executable).isFile()) throw new Error(`${executable} is not a file`)
    if (process.platform === 'win32') verifyWindowsSignature(executable)
    console.log(`Installed ${executable}`)
    if (process.env.GITHUB_ENV) {
      appendFileSync(process.env.GITHUB_ENV, `DESKTOP_EXECUTABLE=${executable}\n`)
    }
    return
  }
  if (action === 'uninstall') {
    const executable = platform.executable()
    platform.uninstall(executable)
    await waitUntilGone(executable)
    console.log(`Uninstalled ${executable}`)
    return
  }
  throw new Error('usage: node scripts/packaged-app.mjs install|uninstall [--signed]')
}

await main()
