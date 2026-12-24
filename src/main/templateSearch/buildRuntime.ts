import { spawn, type ChildProcess } from 'child_process'
import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { InstallationRecord } from '../installations'
import { cacheDir } from '../lib/paths'
import { getPipIndexArgs } from '../lib/pip'
import { killProcessTree } from '../lib/process'
import { getActivePythonPath, getActiveVenvDir } from '../lib/pythonEnv'
import { getMirrorConfig as defaultGetMirrorConfig } from '../settings'
import { findSitePackages } from '../sources/standalone/envPaths'
import type { TerminalEnv } from '../types/sources'
import { sidecarEnv } from './sidecar'
import { isTemplateSearchFlagEnabled } from './templateSearchFlag'

export const SIDECAR_PYTHON_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_PYTHON'
export const SEARCH_VENV_INSTALLATION_ID = '__template_search_venv__'
export const BOOTSTRAP_INSTALLATION_ID = '__bootstrap_python__'
export const DEV_PYTHON_INSTALLATION_ID = '__dev_python__'
export const SEARCH_VENV_DIRNAME = 'template-search-venv'
export const SEARCH_VENV_RETRY_MS = 60_000

const UV_VENV_TIMEOUT_MS = 60_000
const UV_INSTALL_TIMEOUT_MS = 120_000
const VERIFY_NUMPY_TIMEOUT_MS = 15_000

export interface BuildRuntime {
  python: string
  sitePackages: string | null
}

export interface BootstrapLookupOptions {
  isPackaged?: boolean
  resourcesPath?: string
  platform?: NodeJS.Platform
  arch?: string
  baseDir?: string
  exists?: (candidate: string) => boolean
}

export interface CommandRunResult {
  code: number
  stdout: string
  stderr: string
}

export type RunSearchVenvCommand = (
  exe: string,
  args: string[],
  options: { env: NodeJS.ProcessEnv; timeoutMs: number }
) => Promise<CommandRunResult>

export interface EnsureSearchVenvOptions {
  isFlagEnabled?: () => Promise<boolean>
  venvDir?: string
  platform?: NodeJS.Platform
  exists?: (candidate: string) => boolean
  resolveBootstrapPython?: () => string | null
  resolveBootstrapUv?: () => string | null
  getMirrorConfig?: () => { pypiMirror?: string; useChineseMirrors?: boolean }
  runCommand?: RunSearchVenvCommand
  isOnline?: () => boolean
  now?: () => number
}

const PYTHON_EXE = /^python(3(\.\d+)?)?(\.exe)?$/i

export function venvPython(
  venvDir: string,
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync
): string | null {
  const candidates =
    platform === 'win32'
      ? [path.join(venvDir, 'Scripts', 'python.exe')]
      : [path.join(venvDir, 'bin', 'python3'), path.join(venvDir, 'bin', 'python')]
  return candidates.find((candidate) => exists(candidate)) ?? null
}

function embeddedSitePackages(python: string): string {
  return process.platform === 'win32'
    ? path.join(path.dirname(python), 'Lib', 'site-packages')
    : (findSitePackages(path.dirname(path.dirname(python))) ?? '')
}

export function buildRuntime(
  installation: InstallationRecord,
  env: TerminalEnv | null
): BuildRuntime | null {
  if (env?.venvDir) {
    const python = venvPython(env.venvDir)
    return python ? { python, sitePackages: findSitePackages(env.venvDir) } : null
  }
  const pipExe = env?.pip?.exe
  if (pipExe && PYTHON_EXE.test(path.basename(pipExe)) && fs.existsSync(pipExe)) {
    return { python: pipExe, sitePackages: embeddedSitePackages(pipExe) || null }
  }
  const python = getActivePythonPath(installation)
  return python ? { python, sitePackages: findSitePackages(getActiveVenvDir(installation)) } : null
}

function bootstrapPythonRoot(options?: BootstrapLookupOptions): string {
  const platform = options?.platform ?? process.platform
  const arch = options?.arch ?? process.arch
  const osName = platform === 'win32' ? 'win' : platform === 'darwin' ? 'mac' : 'linux'
  const platformDir = `${osName}-${arch}`
  const isPackaged = options?.isPackaged ?? app?.isPackaged === true
  return isPackaged
    ? path.join(options?.resourcesPath ?? process.resourcesPath, 'bootstrap-python')
    : path.join(
        options?.baseDir ?? path.join(__dirname, '..', '..'),
        'bootstrap-python',
        platformDir
      )
}

export function bootstrapPythonExecutable(options?: BootstrapLookupOptions): string | null {
  const platform = options?.platform ?? process.platform
  const exists = options?.exists ?? fs.existsSync
  const bootstrapDir = bootstrapPythonRoot(options)
  const candidates =
    platform === 'win32'
      ? [path.join(bootstrapDir, 'python.exe')]
      : [path.join(bootstrapDir, 'bin', 'python3'), path.join(bootstrapDir, 'bin', 'python')]
  return candidates.find((candidate) => exists(candidate)) ?? null
}

export function bootstrapUvExecutable(options?: BootstrapLookupOptions): string | null {
  const platform = options?.platform ?? process.platform
  const exists = options?.exists ?? fs.existsSync
  const bootstrapDir = bootstrapPythonRoot(options)
  const candidates =
    platform === 'win32'
      ? [path.join(bootstrapDir, 'uv.exe'), path.join(bootstrapDir, 'bin', 'uv.exe')]
      : [path.join(bootstrapDir, 'bin', 'uv'), path.join(bootstrapDir, 'uv')]
  return candidates.find((candidate) => exists(candidate)) ?? null
}

export function searchVenvPythonExecutable(
  venvDir = path.join(cacheDir(), SEARCH_VENV_DIRNAME),
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync
): string | null {
  return venvPython(venvDir, platform, exists)
}

export function verifiedSearchVenvPython(
  venvDir = path.join(cacheDir(), SEARCH_VENV_DIRNAME),
  platform: NodeJS.Platform = process.platform,
  exists: (candidate: string) => boolean = fs.existsSync
): string | null {
  if (!verifiedVenvs.has(venvDir)) return null
  const python = venvPython(venvDir, platform, exists)
  if (!python) {
    verifiedVenvs.delete(venvDir)
    return null
  }
  return python
}

export function devOverridePythonExecutable(): string | null {
  if (app?.isPackaged === true) return null
  const configured = process.env[SIDECAR_PYTHON_ENV]?.trim()
  if (configured && fs.existsSync(configured)) return configured
  return null
}

const defaultRunSearchVenvCommand: RunSearchVenvCommand = (exe, args, { env, timeoutMs }) =>
  new Promise((resolve) => {
    let stdout = ''
    let stderr = ''
    let child: ChildProcess
    try {
      child = spawn(exe, args, {
        stdio: ['ignore', 'pipe', 'pipe'],
        env,
        windowsHide: true,
        detached: process.platform !== 'win32'
      })
    } catch (err) {
      resolve({ code: 1, stdout: '', stderr: err instanceof Error ? err.message : String(err) })
      return
    }
    child.stdout?.on('data', (chunk: Buffer) => {
      if (stdout.length < 256 * 1024) stdout += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 256 * 1024) stderr += chunk.toString('utf8')
    })
    const timer = setTimeout(() => void killProcessTree(child), timeoutMs)
    let finished = false
    const finish = (code: number | null): void => {
      if (finished) return
      finished = true
      clearTimeout(timer)
      resolve({ code: code ?? 1, stdout, stderr })
    }
    child.once('error', (err) => {
      stderr = stderr || err.message
      finish(1)
    })
    child.once('close', (code) => finish(code))
  })

const inFlightVenvs = new Map<string, Promise<string | null>>()
const verifiedVenvs = new Set<string>()
const failedVenvAt = new Map<string, number>()

function uvEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, UV_NO_PROGRESS: '1', UV_NO_CONFIG: '1' }
  delete env.PYTHONHOME
  delete env.PYTHONPATH
  return env
}

function tailLine(output: string): string {
  return (
    output
      .trim()
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .at(-1) ?? 'unknown error'
  )
}

function readMirrorConfig(getter?: () => { pypiMirror?: string; useChineseMirrors?: boolean }): {
  pypiMirror?: string
  useChineseMirrors?: boolean
} {
  try {
    return (getter ?? defaultGetMirrorConfig)()
  } catch {
    return {}
  }
}

export async function ensureSearchVenv(options?: EnsureSearchVenvOptions): Promise<string | null> {
  const isFlagEnabled = options?.isFlagEnabled ?? isTemplateSearchFlagEnabled
  if (!(await isFlagEnabled())) return null

  const venvDir = options?.venvDir ?? path.join(cacheDir(), SEARCH_VENV_DIRNAME)
  const platform = options?.platform ?? process.platform
  const exists = options?.exists ?? fs.existsSync
  const now = options?.now ?? Date.now
  const runCommand = options?.runCommand ?? defaultRunSearchVenvCommand

  if (verifiedVenvs.has(venvDir)) {
    const cachedPy = venvPython(venvDir, platform, exists)
    if (cachedPy) return cachedPy
    verifiedVenvs.delete(venvDir)
  }

  const active = inFlightVenvs.get(venvDir)
  if (active) return active

  const task = (async (): Promise<string | null> => {
    if (!(await isFlagEnabled())) return null

    const existingPy = venvPython(venvDir, platform, exists)
    if (existingPy) {
      const check = await runCommand(existingPy, ['-I', '-c', 'import numpy'], {
        env: sidecarEnv(),
        timeoutMs: VERIFY_NUMPY_TIMEOUT_MS
      })
      if (check.code === 0) {
        verifiedVenvs.add(venvDir)
        failedVenvAt.delete(venvDir)
        return existingPy
      }
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
    }

    if (options?.isOnline && !options.isOnline()) {
      return null
    }

    const lastFailure = failedVenvAt.get(venvDir)
    if (lastFailure !== undefined && now() - lastFailure < SEARCH_VENV_RETRY_MS) {
      return null
    }

    const bootstrapPy = (options?.resolveBootstrapPython ?? bootstrapPythonExecutable)()
    const uvBin = (options?.resolveBootstrapUv ?? bootstrapUvExecutable)()
    if (!bootstrapPy || !uvBin) return null
    if (!(await isFlagEnabled())) return null

    await fs.promises.mkdir(path.dirname(venvDir), { recursive: true })
    await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})

    const created = await runCommand(uvBin, ['venv', '--python', bootstrapPy, venvDir], {
      env: uvEnv(),
      timeoutMs: UV_VENV_TIMEOUT_MS
    })
    if (created.code !== 0) {
      failedVenvAt.set(venvDir, now())
      console.warn(
        '[template-search] search venv creation failed:',
        tailLine(created.stderr || created.stdout)
      )
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
      return null
    }

    const createdPy = venvPython(venvDir, platform, exists)
    if (!createdPy) {
      failedVenvAt.set(venvDir, now())
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
      return null
    }

    const mirrorConfig = readMirrorConfig(options?.getMirrorConfig)
    const mirrorIndexArgs =
      mirrorConfig.pypiMirror?.trim() || mirrorConfig.useChineseMirrors
        ? getPipIndexArgs(mirrorConfig.pypiMirror, mirrorConfig.useChineseMirrors)
        : []
    const installed = await runCommand(
      uvBin,
      [
        'pip',
        'install',
        '--python',
        createdPy,
        '--only-binary',
        ':all:',
        ...mirrorIndexArgs,
        'numpy>=2.0,<3.0'
      ],
      {
        env: uvEnv(),
        timeoutMs: UV_INSTALL_TIMEOUT_MS
      }
    )
    if (installed.code !== 0) {
      failedVenvAt.set(venvDir, now())
      console.warn(
        '[template-search] search venv numpy install failed:',
        tailLine(installed.stderr || installed.stdout)
      )
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
      return null
    }

    const verified = await runCommand(createdPy, ['-I', '-c', 'import numpy'], {
      env: sidecarEnv(),
      timeoutMs: VERIFY_NUMPY_TIMEOUT_MS
    })
    if (verified.code !== 0) {
      failedVenvAt.set(venvDir, now())
      console.warn(
        '[template-search] search venv numpy verification failed:',
        tailLine(verified.stderr || verified.stdout)
      )
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
      return null
    }

    if (!(await isFlagEnabled())) {
      await fs.promises.rm(venvDir, { recursive: true, force: true }).catch(() => {})
      return null
    }

    failedVenvAt.delete(venvDir)
    verifiedVenvs.add(venvDir)
    return createdPy
  })().finally(() => {
    if (inFlightVenvs.get(venvDir) === task) inFlightVenvs.delete(venvDir)
  })

  inFlightVenvs.set(venvDir, task)
  return task
}

export function _resetSearchVenvForTest(): void {
  inFlightVenvs.clear()
  verifiedVenvs.clear()
  failedVenvAt.clear()
}
