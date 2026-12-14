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
const PATCHLEVEL_VERSION = /^#define\s+PY_VERSION\s+"(\d{1,3}\.\d{1,3}(?:\.\d{1,3})?)/m
const WINDOWS_PYTHON_DLL = /^python3(\d+)\.dll$/i
const POSIX_PYTHON_LIB = /^python3\.(\d+)$/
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

interface VersionKey {
  parts: number[]
  prerelease: string
}

function versionKey(version: string): VersionKey {
  const match = /^(\d+(?:\.\d+)*)([^+]*)/.exec(version)
  if (!match) return { parts: [], prerelease: '~' }
  return { parts: match[1]!.split('.').map(Number), prerelease: match[2] ?? '' }
}

function newestPrerelease(a: string, b: string): number {
  if (a === b) return 0
  if (a === '') return -1
  if (b === '') return 1
  return b.localeCompare(a, 'en', { numeric: true })
}

function newestFirst(a: string, b: string): number {
  const ka = versionKey(a)
  const kb = versionKey(b)
  for (let i = 0; i < Math.max(ka.parts.length, kb.parts.length); i++) {
    const diff = (kb.parts[i] ?? 0) - (ka.parts[i] ?? 0)
    if (diff !== 0) return diff
  }
  return newestPrerelease(ka.prerelease, kb.prerelease)
}

function listDir(dir: string): string[] {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

function interpreterRoot(venv: string): string {
  if (process.platform !== 'win32') return venv
  const staged = path.join(venv, 'base')
  return fs.existsSync(path.join(staged, 'python.exe')) ? staged : venv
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

function newestMinor(entries: string[], pattern: RegExp): number | undefined {
  return entries
    .map((entry) => pattern.exec(entry)?.[1])
    .filter((m): m is string => m !== undefined)
    .map(Number)
    .sort((a, b) => b - a)[0]
}

function patchlevelVersion(file: string): string | undefined {
  const text = readText(file)
  return text ? PATCHLEVEL_VERSION.exec(text)?.[1] : undefined
}

function headerVersion(interpreter: string): string | undefined {
  const include = path.join(interpreter, 'include')
  if (process.platform === 'win32') return patchlevelVersion(path.join(include, 'patchlevel.h'))
  const minor = newestMinor(listDir(include), POSIX_PYTHON_LIB)
  if (minor === undefined) return undefined
  return patchlevelVersion(path.join(include, `python3.${minor}`, 'patchlevel.h'))
}

function libraryVersion(interpreter: string): string | null {
  const minor =
    process.platform === 'win32'
      ? newestMinor(listDir(interpreter), WINDOWS_PYTHON_DLL)
      : newestMinor(listDir(path.join(interpreter, 'lib')), POSIX_PYTHON_LIB)
  return minor === undefined ? null : `3.${minor}`
}

function pythonVersion(venv: string, interpreter: string): string | null {
  return (
    configVersion(venv) ??
    configVersion(interpreter) ??
    headerVersion(interpreter) ??
    libraryVersion(interpreter)
  )
}

function torchVersion(venv: string): string | null {
  const sitePackages = findSitePackages(venv)
  if (!sitePackages) return null
  const versions = listDir(sitePackages)
    .map((entry) => TORCH_DIST_INFO.exec(entry)?.[1])
    .filter((v): v is string => v !== undefined && v.length <= MAX_VERSION_LENGTH)
    .sort(newestFirst)
  return versions[0] ?? null
}

export function readEnvironmentFacts(installPath: string | undefined): EnvironmentFacts {
  if (!installPath) return { comfyuiVersion: null, pythonVersion: null, torchVersion: null }
  const venv = path.join(installPath, 'venv')
  return {
    comfyuiVersion: comfyuiVersion(installPath),
    pythonVersion: pythonVersion(venv, interpreterRoot(venv)),
    torchVersion: torchVersion(venv)
  }
}
