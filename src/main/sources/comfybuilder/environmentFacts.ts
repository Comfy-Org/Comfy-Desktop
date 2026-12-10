import fs from 'fs'
import path from 'path'
import { findSitePackages } from '../standalone/envPaths'

export interface EnvironmentFacts {
  comfyuiVersion: string | null
  pythonVersion: string | null
  torchVersion: string | null
}

const MAX_READ_BYTES = 64 * 1024
const MAX_VERSION_LENGTH = 64
const COMFY_VERSION_LINE = /^__version__\s*=\s*['"]([^'"\n]{1,64})['"]/m
const PYTHON_VERSION_LINE = /^version(?:_info)?\s*=\s*(\d+\.\d+(?:\.\d+)?)/m
const WINDOWS_PYTHON_DLL = /^python3(\d+)\.dll$/i
const TORCH_DIST_INFO = /^torch-(.+?)\.dist-info$/i

function readText(file: string): string | null {
  let fd: number | undefined
  try {
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(MAX_READ_BYTES)
    const read = fs.readSync(fd, buffer, 0, MAX_READ_BYTES, 0)
    return buffer.subarray(0, read).toString('utf-8')
  } catch {
    return null
  } finally {
    if (fd !== undefined) fs.closeSync(fd)
  }
}

function listDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

function environmentRoot(installPath: string): string {
  const venv = path.join(installPath, 'venv')
  if (process.platform !== 'win32') return venv
  const staged = path.join(venv, 'base')
  return fs.existsSync(path.join(staged, 'python.exe')) ? staged : venv
}

function sitePackagesDir(envRoot: string): string | null {
  return process.platform === 'win32'
    ? path.join(envRoot, 'Lib', 'site-packages')
    : findSitePackages(envRoot)
}

function comfyuiVersion(installPath: string): string | null {
  const text = readText(path.join(installPath, 'ComfyUI', 'comfyui_version.py'))
  const version = text ? COMFY_VERSION_LINE.exec(text)?.[1]?.trim() : undefined
  if (!version) return null
  return version.startsWith('v') ? version : `v${version}`
}

function pythonVersion(envRoot: string): string | null {
  const text = readText(path.join(envRoot, 'pyvenv.cfg'))
  const fromConfig = text ? PYTHON_VERSION_LINE.exec(text)?.[1] : undefined
  if (fromConfig) return fromConfig
  if (process.platform !== 'win32') return null
  const minor = listDir(envRoot)
    .map((entry) => WINDOWS_PYTHON_DLL.exec(entry)?.[1])
    .find((m) => m !== undefined)
  return minor ? `3.${minor}` : null
}

function torchVersion(envRoot: string): string | null {
  const sitePackages = sitePackagesDir(envRoot)
  if (!sitePackages) return null
  const versions = listDir(sitePackages)
    .map((entry) => TORCH_DIST_INFO.exec(entry)?.[1])
    .filter((v): v is string => v !== undefined && v.length <= MAX_VERSION_LENGTH)
    .sort((a, b) => b.localeCompare(a, undefined, { numeric: true }))
  return versions[0] ?? null
}

export function readEnvironmentFacts(installPath: string | undefined): EnvironmentFacts {
  if (!installPath) return { comfyuiVersion: null, pythonVersion: null, torchVersion: null }
  const envRoot = environmentRoot(installPath)
  return {
    comfyuiVersion: comfyuiVersion(installPath),
    pythonVersion: pythonVersion(envRoot),
    torchVersion: torchVersion(envRoot)
  }
}
