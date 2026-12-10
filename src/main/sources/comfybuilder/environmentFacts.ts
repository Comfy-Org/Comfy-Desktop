import fs from 'fs'
import path from 'path'
import { findSitePackages } from '../standalone/envPaths'

export interface EnvironmentFacts {
  comfyuiVersion: string | null
  pythonVersion: string | null
  torchVersion: string | null
}

const COMFY_VERSION_LINE = /^__version__\s*=\s*['"]([^'"]+)['"]/m
const PYTHON_VERSION_LINE = /^version(?:_info)?\s*=\s*(\d+\.\d+(?:\.\d+)?)/m
const TORCH_DIST_INFO = /^torch-(.+?)\.dist-info$/i

function readText(file: string): string | null {
  try {
    return fs.readFileSync(file, 'utf-8')
  } catch {
    return null
  }
}

function comfyuiVersion(installPath: string): string | null {
  const text = readText(path.join(installPath, 'ComfyUI', 'comfyui_version.py'))
  const version = text ? COMFY_VERSION_LINE.exec(text)?.[1]?.trim() : undefined
  if (!version) return null
  return version.startsWith('v') ? version : `v${version}`
}

function pythonVersion(venv: string): string | null {
  const text = readText(path.join(venv, 'pyvenv.cfg'))
  return text ? (PYTHON_VERSION_LINE.exec(text)?.[1] ?? null) : null
}

function torchVersion(venv: string): string | null {
  const sitePackages = findSitePackages(venv)
  if (!sitePackages) return null
  try {
    for (const entry of fs.readdirSync(sitePackages)) {
      const match = TORCH_DIST_INFO.exec(entry)
      if (match) return match[1]!
    }
  } catch {}
  return null
}

export function readEnvironmentFacts(installPath: string | undefined): EnvironmentFacts {
  if (!installPath) return { comfyuiVersion: null, pythonVersion: null, torchVersion: null }
  const venv = path.join(installPath, 'venv')
  return {
    comfyuiVersion: comfyuiVersion(installPath),
    pythonVersion: pythonVersion(venv),
    torchVersion: torchVersion(venv)
  }
}
