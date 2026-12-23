import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getLocale: () => 'en'
  },
  net: {
    request: vi.fn(),
    fetch: vi.fn(),
    isOnline: () => true
  }
}))

import type { InstallationRecord } from '../installations'
import {
  BOOTSTRAP_INSTALLATION_ID,
  DEV_PYTHON_INSTALLATION_ID,
  SEARCH_VENV_INSTALLATION_ID,
  _resetSearchVenvForTest,
  bootstrapPythonExecutable,
  bootstrapUvExecutable,
  ensureSearchVenv,
  type RunSearchVenvCommand
} from './buildRuntime'
import { isBuildBusy, sidecarPythons } from './searchProcess'

describe('ensureSearchVenv isolated numpy-only search runtime', () => {
  let tempRoot: string

  beforeEach(async () => {
    _resetSearchVenvForTest()
    tempRoot = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'd1-search-venv-test-'))
  })

  afterEach(async () => {
    _resetSearchVenvForTest()
    await fs.promises.rm(tempRoot, { recursive: true, force: true })
  })

  it('writes 0 bytes and spawns 0 processes when desktop_template_search_v1 is OFF', async () => {
    const venvDir = path.join(tempRoot, 'template-search-venv')
    const runCommand = vi.fn<RunSearchVenvCommand>()

    const result = await ensureSearchVenv({
      isFlagEnabled: async () => false,
      venvDir,
      resolveBootstrapPython: () => '/bootstrap/bin/python3',
      resolveBootstrapUv: () => '/bootstrap/bin/uv',
      runCommand
    })

    expect(result).toBeNull()
    expect(runCommand).not.toHaveBeenCalled()
    expect(fs.existsSync(venvDir)).toBe(false)
  })

  it('locates bootstrap-python and uv across POSIX and Windows layouts', async () => {
    const posixBootstrap = path.join(tempRoot, 'resources-posix', 'bootstrap-python', 'bin')
    await fs.promises.mkdir(posixBootstrap, { recursive: true })
    await fs.promises.writeFile(path.join(posixBootstrap, 'python3'), '')
    await fs.promises.writeFile(path.join(posixBootstrap, 'uv'), '')

    expect(
      bootstrapPythonExecutable({
        isPackaged: true,
        resourcesPath: path.join(tempRoot, 'resources-posix'),
        platform: 'linux'
      })
    ).toBe(path.join(posixBootstrap, 'python3'))
    expect(
      bootstrapUvExecutable({
        isPackaged: true,
        resourcesPath: path.join(tempRoot, 'resources-posix'),
        platform: 'linux'
      })
    ).toBe(path.join(posixBootstrap, 'uv'))

    const winBootstrap = path.join(tempRoot, 'resources-win', 'bootstrap-python')
    await fs.promises.mkdir(winBootstrap, { recursive: true })
    await fs.promises.writeFile(path.join(winBootstrap, 'python.exe'), '')
    await fs.promises.writeFile(path.join(winBootstrap, 'uv.exe'), '')

    expect(
      bootstrapPythonExecutable({
        isPackaged: true,
        resourcesPath: path.join(tempRoot, 'resources-win'),
        platform: 'win32'
      })
    ).toBe(path.join(winBootstrap, 'python.exe'))
    expect(
      bootstrapUvExecutable({
        isPackaged: true,
        resourcesPath: path.join(tempRoot, 'resources-win'),
        platform: 'win32'
      })
    ).toBe(path.join(winBootstrap, 'uv.exe'))
  })

  it('creates template-search-venv with single-flight locking, installs numpy only, and verifies import numpy', async () => {
    const venvDir = path.join(tempRoot, 'template-search-venv')
    const expectedPy = path.join(venvDir, 'bin', 'python3')
    const commands: [string, string[]][] = []

    const runCommand = vi.fn<RunSearchVenvCommand>(async (exe, args) => {
      commands.push([exe, args])
      if (args[0] === 'venv') {
        await fs.promises.mkdir(path.dirname(expectedPy), { recursive: true })
        await fs.promises.writeFile(expectedPy, '')
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    const [first, second] = await Promise.all([
      ensureSearchVenv({
        isFlagEnabled: async () => true,
        venvDir,
        platform: 'linux',
        resolveBootstrapPython: () => '/bootstrap/bin/python3',
        resolveBootstrapUv: () => '/bootstrap/bin/uv',
        runCommand
      }),
      ensureSearchVenv({
        isFlagEnabled: async () => true,
        venvDir,
        platform: 'linux',
        resolveBootstrapPython: () => '/bootstrap/bin/python3',
        resolveBootstrapUv: () => '/bootstrap/bin/uv',
        runCommand
      })
    ])

    expect(first).toBe(expectedPy)
    expect(second).toBe(expectedPy)
    expect(commands).toEqual([
      ['/bootstrap/bin/uv', ['venv', '--python', '/bootstrap/bin/python3', venvDir]],
      [
        '/bootstrap/bin/uv',
        ['pip', 'install', '--python', expectedPy, '--only-binary', ':all:', 'numpy>=2.0,<3.0']
      ],
      [expectedPy, ['-I', '-c', 'import numpy']]
    ])
    expect(runCommand).toHaveBeenCalledWith(
      '/bootstrap/bin/uv',
      ['pip', 'install', '--python', expectedPy, '--only-binary', ':all:', 'numpy>=2.0,<3.0'],
      expect.objectContaining({
        env: expect.objectContaining({ UV_NO_CONFIG: '1', UV_NO_PROGRESS: '1' })
      })
    )

    commands.length = 0
    const cached = await ensureSearchVenv({
      isFlagEnabled: async () => true,
      venvDir,
      platform: 'linux',
      resolveBootstrapPython: () => '/bootstrap/bin/python3',
      resolveBootstrapUv: () => '/bootstrap/bin/uv',
      runCommand
    })
    expect(cached).toBe(expectedPy)
    expect(commands).toEqual([])
  })

  it('cleans up partial venv directory and falls back cleanly when uv pip install fails offline', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const venvDir = path.join(tempRoot, 'offline-venv')
    const expectedPy = path.join(venvDir, 'bin', 'python3')

    const runCommand = vi.fn<RunSearchVenvCommand>(async (_exe, args) => {
      if (args[0] === 'venv') {
        await fs.promises.mkdir(path.dirname(expectedPy), { recursive: true })
        await fs.promises.writeFile(expectedPy, '')
        return { code: 0, stdout: '', stderr: '' }
      }
      return { code: 1, stdout: '', stderr: 'Failed to download numpy wheel: offline' }
    })

    const result = await ensureSearchVenv({
      isFlagEnabled: async () => true,
      venvDir,
      platform: 'linux',
      resolveBootstrapPython: () => '/bootstrap/bin/python3',
      resolveBootstrapUv: () => '/bootstrap/bin/uv',
      runCommand
    })

    expect(result).toBeNull()
    expect(fs.existsSync(venvDir)).toBe(false)
    expect(warn).toHaveBeenCalledWith(
      '[template-search] search venv numpy install failed:',
      'Failed to download numpy wheel: offline'
    )
    warn.mockRestore()
  })

  it('prioritizes SEARCH_VENV_INSTALLATION_ID ahead of bootstrap and local ComfyUI builds and exempts it from isBuildBusy', async () => {
    expect(isBuildBusy(SEARCH_VENV_INSTALLATION_ID)).toBe(false)
    expect(isBuildBusy(BOOTSTRAP_INSTALLATION_ID)).toBe(false)
    expect(isBuildBusy(DEV_PYTHON_INSTALLATION_ID)).toBe(false)

    const buildVenvDir = path.join(tempRoot, 'local-build', 'ComfyUI', '.venv')
    const buildPy =
      process.platform === 'win32'
        ? path.join(buildVenvDir, 'Scripts', 'python.exe')
        : path.join(buildVenvDir, 'bin', 'python3')
    await fs.promises.mkdir(path.dirname(buildPy), { recursive: true })
    await fs.promises.writeFile(buildPy, '')

    const fakeBuild: InstallationRecord = {
      id: 'local-build-1',
      name: 'Local ComfyUI',
      sourceId: 'standalone',
      installPath: path.join(tempRoot, 'local-build'),
      createdAt: '2026-01-01T00:00:00.000Z'
    }

    const ordered = sidecarPythons(
      [fakeBuild],
      () => true,
      () => ({ venvDir: buildVenvDir }),
      [
        { installationId: BOOTSTRAP_INSTALLATION_ID, python: '/bootstrap/bin/python3' },
        { installationId: SEARCH_VENV_INSTALLATION_ID, python: '/cache/search-venv/bin/python3' }
      ]
    )

    expect(ordered.map((c) => c.installationId)).toEqual([
      SEARCH_VENV_INSTALLATION_ID,
      BOOTSTRAP_INSTALLATION_ID,
      'local-build-1'
    ])
  })

  it('passes Chinese PyPI mirror index args to uv pip install when useChineseMirrors is enabled', async () => {
    const venvDir = path.join(tempRoot, 'cn-mirror-venv')
    const expectedPy = path.join(venvDir, 'bin', 'python3')
    const commands: [string, string[]][] = []

    const runCommand = vi.fn<RunSearchVenvCommand>(async (exe, args) => {
      commands.push([exe, args])
      if (args[0] === 'venv') {
        await fs.promises.mkdir(path.dirname(expectedPy), { recursive: true })
        await fs.promises.writeFile(expectedPy, '')
      }
      return { code: 0, stdout: '', stderr: '' }
    })

    const result = await ensureSearchVenv({
      isFlagEnabled: async () => true,
      venvDir,
      platform: 'linux',
      resolveBootstrapPython: () => '/bootstrap/bin/python3',
      resolveBootstrapUv: () => '/bootstrap/bin/uv',
      getMirrorConfig: () => ({ useChineseMirrors: true }),
      runCommand
    })

    expect(result).toBe(expectedPy)
    const installArgs = commands.find(([, args]) => args[0] === 'pip')?.[1] ?? []
    const indexFlagPos = installArgs.indexOf('--index-url')
    expect(indexFlagPos).toBeGreaterThan(-1)
    expect(installArgs[indexFlagPos + 1]).toMatch(/aliyun|tsinghua|ustc/i)
    expect(installArgs).toContain('--extra-index-url')
    expect(installArgs).toContain('https://pypi.org/simple/')
    expect(installArgs.at(-1)).toBe('numpy>=2.0,<3.0')
  })
})
