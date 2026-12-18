import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'

const mocks = vi.hoisted(() => ({
  runUvPipDetailed: vi.fn(),
  getActivePythonPath: vi.fn(),
  getActiveUvPath: vi.fn()
}))

vi.mock('./pip', () => ({ runUvPipDetailed: mocks.runUvPipDetailed }))
vi.mock('./pythonEnv', () => ({
  getActivePythonPath: mocks.getActivePythonPath,
  getActiveUvPath: mocks.getActiveUvPath
}))

import {
  ensureLocalMcpTools,
  forgetLocalMcpFailures,
  localMcpToolPaths,
  planLocalMcpInstall
} from './localMcpTools'

const pipList = (packages: { name: string; version: string }[]): string =>
  `Resolved\n${JSON.stringify(packages)}\n`

describe('localMcpToolPaths', () => {
  it('finds the console scripts next to the Python interpreter', () => {
    const python = path.join('venv', 'bin', 'python3')
    expect(localMcpToolPaths(python, 'linux')).toEqual({
      comfyMcp: path.join('venv', 'bin', 'comfy-mcp'),
      comfy: path.join('venv', 'bin', 'comfy')
    })
  })

  it('uses .exe launchers on Windows', () => {
    const python = path.join('venv', 'Scripts', 'python.exe')
    expect(localMcpToolPaths(python, 'win32')).toEqual({
      comfyMcp: path.join('venv', 'Scripts', 'comfy-mcp.exe'),
      comfy: path.join('venv', 'Scripts', 'comfy.exe')
    })
  })
})

describe('planLocalMcpInstall', () => {
  it('installs comfy-mcp and comfy-cli-slim while holding every installed package', () => {
    expect(
      planLocalMcpInstall(
        pipList([
          { name: 'torch', version: '2.7.0+cu128' },
          { name: 'rich', version: '13.9.4' }
        ])
      )
    ).toEqual({
      requirements: ['comfy-mcp', 'comfy-cli-slim>=1.14.0'],
      constraints: 'torch==2.7.0+cu128\nrich==13.9.4\n'
    })
  })

  it.each(['comfy-cli', 'comfy_cli_slim'])('reuses an installed %s', (name) => {
    const plan = planLocalMcpInstall(pipList([{ name, version: '1.29.0' }]))
    expect(plan).toEqual({ requirements: ['comfy-mcp'], constraints: `${name}==1.29.0\n` })
  })

  it('installs nothing when both are present', () => {
    const plan = planLocalMcpInstall(
      pipList([
        { name: 'comfy-mcp', version: '0.13.0' },
        { name: 'comfy-cli-slim', version: '1.29.0' }
      ])
    )
    expect(plan?.requirements).toEqual([])
  })

  it('refuses unreadable pip output', () => {
    expect(planLocalMcpInstall('error: no such environment')).toBeNull()
  })
})

describe('ensureLocalMcpTools', () => {
  let root: string
  let binDir: string
  let installation: InstallationRecord

  const touchTools = (): void => {
    const tools = localMcpToolPaths(path.join(binDir, 'python3'))
    fs.writeFileSync(tools.comfyMcp, '')
    fs.writeFileSync(tools.comfy, '')
  }

  beforeEach(() => {
    vi.clearAllMocks()
    forgetLocalMcpFailures()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'local-mcp-test-'))
    binDir = path.join(root, 'bin')
    fs.mkdirSync(binDir)
    fs.writeFileSync(path.join(root, 'uv'), '')
    installation = { id: 'install-a', installPath: root } as InstallationRecord
    mocks.getActivePythonPath.mockReturnValue(path.join(binDir, 'python3'))
    mocks.getActiveUvPath.mockReturnValue(path.join(root, 'uv'))
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('returns existing tools without running uv', async () => {
    touchTools()
    const tools = await ensureLocalMcpTools(installation, {})
    expect(tools).toEqual(localMcpToolPaths(path.join(binDir, 'python3')))
    expect(mocks.runUvPipDetailed).not.toHaveBeenCalled()
  })

  it('installs into the managed Python with the installed set held as constraints', async () => {
    const mirrors = { pypiMirror: 'https://mirror.example/simple' }
    let constraints = ''
    mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
      if (args[1] === 'list')
        return { code: 0, output: pipList([{ name: 'rich', version: '13.9.4' }]) }
      constraints = fs.readFileSync(args[args.indexOf('-c') + 1]!, 'utf-8')
      touchTools()
      return { code: 0, output: '' }
    })

    const tools = await ensureLocalMcpTools(installation, mirrors)

    expect(tools).toEqual(localMcpToolPaths(path.join(binDir, 'python3')))
    const install = mocks.runUvPipDetailed.mock.calls[1]!
    expect(install[1].slice(0, 6)).toEqual([
      'pip',
      'install',
      'comfy-mcp',
      'comfy-cli-slim>=1.14.0',
      '--python',
      path.join(binDir, 'python3')
    ])
    expect(install[7]).toBe(mirrors)
    expect(constraints).toBe('rich==13.9.4\n')
  })

  it('resolves null when the install fails and logs the uv output', async () => {
    mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) =>
      args[1] === 'list' ? { code: 0, output: pipList([]) } : { code: 1, output: 'conflict' }
    )
    await expect(ensureLocalMcpTools(installation, {})).resolves.toBeNull()
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('install failed'), 'conflict')
  })

  it('does not retry a failed install in the same session', async () => {
    mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) =>
      args[1] === 'list' ? { code: 0, output: pipList([]) } : { code: 1, output: 'conflict' }
    )
    await ensureLocalMcpTools(installation, {})
    await expect(ensureLocalMcpTools(installation, {})).resolves.toBeNull()
    expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(2)
  })

  it('resolves null without a managed Python', async () => {
    mocks.getActivePythonPath.mockReturnValue(null)
    await expect(ensureLocalMcpTools(installation, {})).resolves.toBeNull()
    expect(mocks.runUvPipDetailed).not.toHaveBeenCalled()
  })

  it('shares one install between concurrent callers', async () => {
    mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
      if (args[1] === 'list') return { code: 0, output: pipList([]) }
      touchTools()
      return { code: 0, output: '' }
    })

    const [first, second] = await Promise.all([
      ensureLocalMcpTools(installation, {}),
      ensureLocalMcpTools(installation, {})
    ])

    expect(first).toEqual(second)
    expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(2)
  })
})
