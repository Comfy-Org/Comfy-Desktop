import { app } from 'electron'
import fs from 'fs'
import path from 'path'
import type { InstallationRecord } from '../installations'
import { getActivePythonPath, getActiveVenvDir } from '../lib/pythonEnv'
import { findSitePackages } from '../sources/standalone/envPaths'
import type { TerminalEnv } from '../types/sources'

export const SIDECAR_PYTHON_ENV = 'COMFY_DESKTOP_TEMPLATE_SEARCH_PYTHON'
export const BOOTSTRAP_INSTALLATION_ID = '__bootstrap_python__'
export const DEV_PYTHON_INSTALLATION_ID = '__dev_python__'

export interface BuildRuntime {
  python: string
  sitePackages: string | null
}

const PYTHON_EXE = /^python(3(\.\d+)?)?(\.exe)?$/i

function venvPython(venvDir: string): string | null {
  const candidates =
    process.platform === 'win32'
      ? [path.join(venvDir, 'Scripts', 'python.exe')]
      : [path.join(venvDir, 'bin', 'python3'), path.join(venvDir, 'bin', 'python')]
  return candidates.find((candidate) => fs.existsSync(candidate)) ?? null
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

export function bootstrapPythonExecutable(): string | null {
  const osName =
    process.platform === 'win32' ? 'win' : process.platform === 'darwin' ? 'mac' : 'linux'
  const platformDir = `${osName}-${process.arch}`
  const bootstrapDir =
    app?.isPackaged === true
      ? path.join(process.resourcesPath, 'bootstrap-python')
      : path.join(__dirname, '..', '..', 'bootstrap-python', platformDir)
  const pythonPath =
    process.platform === 'win32'
      ? path.join(bootstrapDir, 'python.exe')
      : path.join(bootstrapDir, 'bin', 'python3')
  return fs.existsSync(pythonPath) ? pythonPath : null
}

export function devOverridePythonExecutable(): string | null {
  if (app?.isPackaged === true) return null
  const configured = process.env[SIDECAR_PYTHON_ENV]?.trim()
  if (configured && fs.existsSync(configured)) return configured
  return null
}
