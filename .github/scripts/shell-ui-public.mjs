import { log } from 'node:console'
import { createHash } from 'node:crypto'
import { readFile, realpath } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import process from 'node:process'

const name = '@comfyorg/shell-ui'
const registry = 'https://registry.npmjs.org'
const stable = /^(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)\.(0|[1-9][0-9]*)$/

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

function versionParts(version) {
  if (typeof version !== 'string' || !stable.test(version)) {
    throw new Error(`Expected an exact stable ${name} version, got ${version}`)
  }
  return version.split('.').map(BigInt)
}

function isNewer(candidate, current) {
  const before = versionParts(current)
  const after = versionParts(candidate)
  const changed = after.findIndex((part, index) => part !== before[index])
  return changed !== -1 && after[changed] > before[changed]
}

async function download(path) {
  const url = `${registry}${path}`
  const response = await globalThis.fetch(url, {
    redirect: 'error',
    signal: globalThis.AbortSignal.timeout(60_000)
  })
  if (!response.ok) {
    throw new Error(`Public npm returned ${response.status} for ${url}`)
  }
  return response
}

function tarballPath(version) {
  return `/${name}/-/shell-ui-${version}.tgz`
}

async function publicIntegrity(version) {
  versionParts(version)
  const metadata = await download(`/@comfyorg%2fshell-ui/${version}`).then((response) =>
    response.json()
  )
  const path = tarballPath(version)
  if (
    metadata.name !== name ||
    metadata.version !== version ||
    metadata.dist?.tarball !== registry + path
  ) {
    throw new Error(`Unexpected public metadata for ${name}@${version}`)
  }

  const hash = createHash('sha512')
  const tarball = await download(path)
  for await (const chunk of tarball.body) {
    hash.update(chunk)
  }
  const integrity = `sha512-${hash.digest('base64')}`
  if (metadata.dist.integrity !== integrity) {
    throw new Error(`Public tarball integrity differs from npm metadata for ${name}@${version}`)
  }
  return integrity
}

async function verifyInstall(version, dependencyGroup) {
  versionParts(version)
  const { parse } = await import('yaml')
  const lock = parse(await readFile('pnpm-lock.yaml', 'utf8'))
  const entry = lock.importers?.['.']?.[dependencyGroup]?.[name]
  const resolution = lock.packages?.[`${name}@${version}`]?.resolution
  const pinnedVersion = typeof entry?.version === 'string' && entry.version.split('(')[0]
  if (
    entry?.specifier !== version ||
    pinnedVersion !== version ||
    entry.version.includes('patch_hash=') ||
    Object.keys(lock.patchedDependencies ?? {}).some(
      (key) => key === name || key.startsWith(`${name}@`)
    ) ||
    !resolution?.integrity ||
    (resolution.tarball && resolution.tarball !== registry + tarballPath(version))
  ) {
    throw new Error(`Expected the public ${name}@${version} pin in pnpm-lock.yaml`)
  }
  const installedPath = await realpath(`node_modules/${name}`)
  const installed = await readJson(`${installedPath}/package.json`)
  if (
    !installedPath.startsWith(resolve('node_modules/.pnpm') + sep) ||
    installed.name !== name ||
    installed.version !== version
  ) {
    throw new Error(`Expected the registry install of ${name}@${version}`)
  }
  if ((await publicIntegrity(version)) !== resolution.integrity) {
    throw new Error(`Public tarball integrity differs from the lockfile for ${name}@${version}`)
  }
  log(`Verified public npm install of ${name}@${version}`)
}

const manifest = await readJson('package.json')
const groups = ['dependencies', 'devDependencies'].filter((group) =>
  Object.hasOwn(manifest[group] ?? {}, name)
)
if (groups.length > 1) {
  throw new Error(`Expected a single ${name} dependency in package.json`)
}
const [dependencyGroup] = groups
const current = manifest[dependencyGroup]?.[name]
switch (process.argv[2]) {
  case 'pin':
    if (current !== undefined) {
      versionParts(current)
      log(current)
    }
    break
  case 'next':
    if (current !== undefined) {
      const version =
        process.argv[3] ||
        (await download('/@comfyorg%2fshell-ui/latest').then((response) => response.json())).version
      if (isNewer(version, current)) {
        await publicIntegrity(version)
        const saveFlag = dependencyGroup === 'devDependencies' ? '--save-dev' : '--save-prod'
        log(`${version} ${saveFlag}`)
      }
    }
    break
  case 'verify-install':
    await verifyInstall(current, dependencyGroup)
    break
  default:
    throw new Error('Expected pin, next, or verify-install')
}
