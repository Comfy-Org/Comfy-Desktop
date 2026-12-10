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
