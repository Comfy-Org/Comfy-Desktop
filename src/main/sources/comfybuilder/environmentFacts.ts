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
const PYTHON_VERSION_LINE = /^version(?:_info)?\s*=\s*(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)/m
const COMFY_VERSION_SHAPE = /^v?\d+\.\d+/
const WINDOWS_PYTHON_DLL = /^python3(\d+)\.dll$/i
const TORCH_DIST_INFO = /^torch-(.+?)\.dist-info$/i

function closeQuietly(fd: number): void {
  try {
    fs.closeSync(fd)
  } catch {
    return
  }
}

function readText(file: string): string | null {
  let fd: number | undefined
  try {
    if (!fs.statSync(file).isFile()) return null
    fd = fs.openSync(file, 'r')
    const buffer = Buffer.alloc(MAX_READ_BYTES)
    const read = fs.readSync(fd, buffer, 0, MAX_READ_BYTES, 0)
    return buffer.subarray(0, read).toString('utf-8')
  } catch {
    return null
  } finally {
    if (fd !== undefined) closeQuietly(fd)
  }
}

function versionKey(version: string): { parts: number[]; final: boolean } {
  const match = /^(\d+(?:\.\d+)*)(.*)$/.exec(version)
  if (!match) return { parts: [], final: false }
  const rest = match[2] ?? ''
  return { parts: match[1]!.split('.').map(Number), final: rest === '' || rest.startsWith('+') }
}

function newestFirst(a: string, b: string): number {
  const ka = versionKey(a)
  const kb = versionKey(b)
  for (let i = 0; i < Math.max(ka.parts.length, kb.parts.length); i++) {
    const diff = (kb.parts[i] ?? 0) - (ka.parts[i] ?? 0)
    if (diff !== 0) return diff
  }
  return Number(kb.final) - Number(ka.final)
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
  if (!version || !COMFY_VERSION_SHAPE.test(version)) return null
  return version.startsWith('v') ? version : `v${version}`
}

function configVersion(dir: string): string | undefined {
  const text = readText(path.join(dir, 'pyvenv.cfg'))
  return text ? PYTHON_VERSION_LINE.exec(text)?.[1] : undefined
}

function pythonVersion(installPath: string, envRoot: string): string | null {
  const fromConfig = configVersion(path.join(installPath, 'venv')) ?? configVersion(envRoot)
  if (fromConfig) return fromConfig
  if (process.platform !== 'win32') return null
  const minors = listDir(envRoot)
    .map((entry) => WINDOWS_PYTHON_DLL.exec(entry)?.[1])
    .filter((m): m is string => m !== undefined)
    .map(Number)
    .sort((a, b) => b - a)
  return minors.length > 0 ? `3.${minors[0]}` : null
}

function torchVersion(envRoot: string): string | null {
  const sitePackages = sitePackagesDir(envRoot)
  if (!sitePackages) return null
  const versions = listDir(sitePackages)
    .map((entry) => TORCH_DIST_INFO.exec(entry)?.[1])
    .filter((v): v is string => v !== undefined && v.length <= MAX_VERSION_LENGTH)
    .sort(newestFirst)
  return versions[0] ?? null
}

export function readEnvironmentFacts(installPath: string | undefined): EnvironmentFacts {
  if (!installPath) return { comfyuiVersion: null, pythonVersion: null, torchVersion: null }
  const envRoot = environmentRoot(installPath)
  return {
    comfyuiVersion: comfyuiVersion(installPath),
    pythonVersion: pythonVersion(installPath, envRoot),
    torchVersion: torchVersion(envRoot)
  }
}
