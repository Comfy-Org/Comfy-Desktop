import { spawnSync } from 'node:child_process'
import { existsSync, readdirSync, statSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const BUILD_SCRIPT = join(REPO_ROOT, 'template-search', 'scripts', 'build_pyz.py')
const PKG_SRC_DIR = join(REPO_ROOT, 'template-search', 'src', 'comfy_template_search')
const OUTPUT_PYZ = join(REPO_ROOT, 'lib', 'fta-sidecar.pyz')

function bootstrapPythonCandidates() {
  if (process.platform === 'win32') {
    const dir = join(REPO_ROOT, 'bootstrap-python', `win-${process.arch}`)
    return [join(dir, 'python.exe'), join(dir, 'python', 'python.exe')]
  }
  if (process.platform === 'darwin') {
    const dir = join(REPO_ROOT, 'bootstrap-python', 'mac-arm64')
    return [join(dir, 'bin', 'python3'), join(dir, 'python', 'bin', 'python3')]
  }
  const dir = join(REPO_ROOT, 'bootstrap-python', `linux-${process.arch}`)
  return [join(dir, 'bin', 'python3'), join(dir, 'python', 'bin', 'python3')]
}

function isPython310OrNewer(cmd, prefixArgs) {
  const probe = spawnSync(
    cmd,
    [...prefixArgs, '-c', 'import sys; raise SystemExit(0 if sys.version_info >= (3, 10) else 1)'],
    { encoding: 'utf8', stdio: 'pipe' }
  )
  return !probe.error && probe.status === 0
}

function findPython() {
  const candidates = []
  const envPy = process.env.COMFY_PYTHON?.trim()
  if (envPy) candidates.push([envPy, []])
  if (process.platform === 'win32') {
    candidates.push(['py', ['-3']], ['python', []], ['python3', []])
  } else {
    candidates.push(['python3', []], ['python', []])
  }
  for (const bp of bootstrapPythonCandidates()) {
    if (existsSync(bp)) candidates.push([bp, []])
  }
  for (const [cmd, prefixArgs] of candidates) {
    if (isPython310OrNewer(cmd, prefixArgs)) return { cmd, prefixArgs }
  }
  throw new Error(
    'Python >= 3.10 is required to build lib/fta-sidecar.pyz. Run pnpm run bootstrap, set COMFY_PYTHON, or install python3.'
  )
}

function latestSourceMtimeMs() {
  let latest = statSync(BUILD_SCRIPT).mtimeMs
  for (const entry of readdirSync(PKG_SRC_DIR)) {
    if (!entry.endsWith('.py')) continue
    const mtime = statSync(join(PKG_SRC_DIR, entry)).mtimeMs
    if (mtime > latest) latest = mtime
  }
  return latest
}

export function ensureTemplateSearchSidecar({ force = false } = {}) {
  if (!existsSync(BUILD_SCRIPT)) {
    if (!force && existsSync(OUTPUT_PYZ) && statSync(OUTPUT_PYZ).size > 0) {
      return { built: false, outPath: OUTPUT_PYZ }
    }
    throw new Error(
      `Missing sidecar build script (${BUILD_SCRIPT}) and no prebuilt sidecar at ${OUTPUT_PYZ}`
    )
  }
  if (!force && existsSync(OUTPUT_PYZ)) {
    const outStat = statSync(OUTPUT_PYZ)
    if (outStat.size > 0 && outStat.mtimeMs >= latestSourceMtimeMs()) {
      return { built: false, outPath: OUTPUT_PYZ }
    }
  }
  const { cmd, prefixArgs } = findPython()
  const result = spawnSync(cmd, [...prefixArgs, BUILD_SCRIPT, '--out', OUTPUT_PYZ], {
    cwd: REPO_ROOT,
    stdio: 'inherit'
  })
  if (result.error) {
    throw new Error(`Failed to spawn ${cmd} for sidecar build: ${result.error.message}`)
  }
  if (result.status !== 0) {
    throw new Error(`Sidecar build exited with code ${result.status ?? 'unknown'}`)
  }
  return { built: true, outPath: OUTPUT_PYZ }
}

export function templateSearchSidecar() {
  return {
    name: 'template-search-sidecar',
    buildStart() {
      ensureTemplateSearchSidecar()
    }
  }
}

const isDirectExecution =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)

if (isDirectExecution) {
  const force = process.argv.includes('--force')
  ensureTemplateSearchSidecar({ force })
}
