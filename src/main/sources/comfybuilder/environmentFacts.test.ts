import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { readEnvironmentFacts } from './environmentFacts'

let installPath: string

function write(relative: string, content = ''): void {
  const file = path.join(installPath, relative)
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, content)
}

const sitePackages =
  process.platform === 'win32'
    ? path.join('venv', 'Lib', 'site-packages')
    : path.join('venv', 'lib', 'python3.12', 'site-packages')

beforeEach(() => {
  installPath = fs.mkdtempSync(path.join(os.tmpdir(), 'comfybuilder-facts-'))
})

afterEach(() => {
  fs.rmSync(installPath, { recursive: true, force: true })
})

describe('readEnvironmentFacts', () => {
  it('reads the ComfyUI, Python and PyTorch versions from the install', () => {
    write(path.join('ComfyUI', 'comfyui_version.py'), '__version__ = "0.3.75"\n')
    write(path.join('venv', 'pyvenv.cfg'), 'home = /usr/bin\nversion_info = 3.12.9\n')
    write(path.join(sitePackages, 'torch-2.8.0+cu128.dist-info', 'METADATA'))
    write(path.join(sitePackages, 'torchvision-0.23.0.dist-info', 'METADATA'))

    expect(readEnvironmentFacts(installPath)).toEqual({
      comfyuiVersion: 'v0.3.75',
      pythonVersion: '3.12.9',
      torchVersion: '2.8.0+cu128'
    })
  })

  it('reads a plain version line from pyvenv.cfg', () => {
    write(path.join('venv', 'pyvenv.cfg'), 'version = 3.11.4\n')
    expect(readEnvironmentFacts(installPath).pythonVersion).toBe('3.11.4')
  })

  it('returns no versions for an install that has no environment yet', () => {
    expect(readEnvironmentFacts(installPath)).toEqual({
      comfyuiVersion: null,
      pythonVersion: null,
      torchVersion: null
    })
    expect(readEnvironmentFacts(undefined).comfyuiVersion).toBeNull()
  })
})

describe('readEnvironmentFacts edge cases', () => {
  it('picks the newest PyTorch when an interrupted upgrade left two', () => {
    write(path.join(sitePackages, 'torch-2.7.0.dist-info', 'METADATA'))
    write(path.join(sitePackages, 'torch-2.10.0+cu128.dist-info', 'METADATA'))
    write(path.join(sitePackages, 'torch-2.8.0+cu128.dist-info', 'METADATA'))
    write(path.join(sitePackages, 'torch-2.10.0rc1.dist-info', 'METADATA'))
    expect(readEnvironmentFacts(installPath).torchVersion).toBe('2.10.0+cu128')
  })

  it('picks the newer of two nightly PyTorch builds of the same release', () => {
    write(path.join(sitePackages, 'torch-2.10.0.dev20260701+cu128.dist-info', 'METADATA'))
    write(path.join(sitePackages, 'torch-2.10.0.dev20260702+cu128.dist-info', 'METADATA'))
    expect(readEnvironmentFacts(installPath).torchVersion).toBe('2.10.0.dev20260702+cu128')
  })

  it('ignores a ComfyUI version that is not a version number', () => {
    write(path.join('ComfyUI', 'comfyui_version.py'), '__version__ = "unknown"\n')
    expect(readEnvironmentFacts(installPath).comfyuiVersion).toBeNull()
  })

  it('ignores an oversized ComfyUI version string', () => {
    write(path.join('ComfyUI', 'comfyui_version.py'), `__version__ = "${'9'.repeat(500)}"\n`)
    expect(readEnvironmentFacts(installPath).comfyuiVersion).toBeNull()
  })
})

describe.skipIf(process.platform === 'win32')(
  'readEnvironmentFacts on a POSIX build archive',
  () => {
    it('reads the full Python version from the staged headers when pyvenv.cfg has none', () => {
      write(path.join('venv', 'pyvenv.cfg'), 'relocatable = true\n')
      write(
        path.join('venv', 'include', 'python3.12', 'patchlevel.h'),
        '#define PY_MINOR_VERSION        12\n#define PY_VERSION              "3.12.9"\n'
      )
      write(
        path.join('venv', 'lib', 'python3.12', 'site-packages', 'torch-2.8.0.dist-info', 'METADATA')
      )
      expect(readEnvironmentFacts(installPath)).toMatchObject({
        pythonVersion: '3.12.9',
        torchVersion: '2.8.0'
      })
    })

    it('falls back to the stdlib folder name without headers', () => {
      write(path.join('venv', 'pyvenv.cfg'), 'relocatable = true\n')
      write(path.join('venv', 'lib', 'python3.12', 'os.py'))
      expect(readEnvironmentFacts(installPath).pythonVersion).toBe('3.12')
    })
  }
)

describe('readEnvironmentFacts on Windows', () => {
  const realPlatform = process.platform

  beforeEach(() => {
    Object.defineProperty(process, 'platform', { value: 'win32' })
  })

  afterEach(() => {
    Object.defineProperty(process, 'platform', { value: realPlatform })
  })

  function writeBuildArchive(): void {
    write(
      path.join('venv', 'pyvenv.cfg'),
      'home = C:\\build\\venv\\base\nrelocatable = true\ninclude-system-site-packages = false\n'
    )
    write(path.join('venv', 'base', 'python.exe'))
    write(path.join('venv', 'base', 'python312.dll'))
    write(path.join('venv', 'Lib', 'site-packages', 'torch-2.8.0+cu128.dist-info', 'METADATA'))
  }

  it('reads PyTorch from venv and Python from the staged interpreter headers', () => {
    writeBuildArchive()
    write(path.join('venv', 'base', 'include', 'patchlevel.h'), '#define PY_VERSION "3.12.9"\n')
    expect(readEnvironmentFacts(installPath)).toMatchObject({
      pythonVersion: '3.12.9',
      torchVersion: '2.8.0+cu128'
    })
  })

  it('falls back to the interpreter DLL name without headers', () => {
    writeBuildArchive()
    write(path.join('venv', 'base', 'python311.dll'))
    expect(readEnvironmentFacts(installPath).pythonVersion).toBe('3.12')
  })

  it('prefers the full Python version from venv/pyvenv.cfg', () => {
    write(path.join('venv', 'pyvenv.cfg'), 'version_info = 3.12.9\n')
    write(path.join('venv', 'base', 'python.exe'))
    write(path.join('venv', 'base', 'python312.dll'))
    expect(readEnvironmentFacts(installPath).pythonVersion).toBe('3.12.9')
  })
})
