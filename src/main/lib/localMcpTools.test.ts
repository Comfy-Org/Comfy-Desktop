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
  holdLocalMcpTools,
  localMcpToolPaths,
  planLocalMcpInstall
} from './localMcpTools'

const pipList = (packages: { name: string; version: string }[]): string =>
  `Resolved\n${JSON.stringify(packages)}\n`

describe('localMcpToolPaths', () => {
  const present =
    (...files: string[]) =>
    (file: string): boolean =>
      files.includes(file)

  it('finds comfy-mcp and comfy next to the Python interpreter', () => {
    const bin = path.join('venv', 'bin')
    const exists = present(path.join(bin, 'comfy-mcp'), path.join(bin, 'comfy'))
    expect(localMcpToolPaths(path.join(bin, 'python3'), 'linux', exists)).toEqual({
      comfyMcp: path.join(bin, 'comfy-mcp'),
      comfy: path.join(bin, 'comfy')
    })
  })

  it('falls back to the comfy-cli-slim launcher', () => {
    const bin = path.join('venv', 'bin')
    const exists = present(path.join(bin, 'comfy-mcp'), path.join(bin, 'comfy-cli-slim'))
    expect(localMcpToolPaths(path.join(bin, 'python3'), 'linux', exists)?.comfy).toBe(
      path.join(bin, 'comfy-cli-slim')
    )
  })

  it('uses .exe launchers on Windows', () => {
    const bin = path.join('venv', 'Scripts')
    const exists = present(path.join(bin, 'comfy-mcp.exe'), path.join(bin, 'comfy.exe'))
    expect(localMcpToolPaths(path.join(bin, 'python.exe'), 'win32', exists)).toEqual({
      comfyMcp: path.join(bin, 'comfy-mcp.exe'),
      comfy: path.join(bin, 'comfy.exe')
    })
  })

  it('is null until both are installed', () => {
    const bin = path.join('venv', 'bin')
    expect(
      localMcpToolPaths(path.join(bin, 'python3'), 'linux', present(path.join(bin, 'comfy-mcp')))
    ).toBeNull()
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

  const suffix = process.platform === 'win32' ? '.exe' : ''
  const toolPaths = () => ({
    comfyMcp: path.join(binDir, `comfy-mcp${suffix}`),
    comfy: path.join(binDir, `comfy-cli-slim${suffix}`)
  })
  const touchTools = (): void => {
    fs.writeFileSync(toolPaths().comfyMcp, '')
    fs.writeFileSync(toolPaths().comfy, '')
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
    expect(tools).toEqual(toolPaths())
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

    expect(tools).toEqual(toolPaths())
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
    expect(install[4]).toBeInstanceOf(AbortSignal)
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

  describe('holdLocalMcpTools', () => {
    const deferred = () => {
      let resolve = (): void => {}
      const promise = new Promise<void>((r) => (resolve = r))
      return { promise, resolve }
    }

    it('waits for a running install before the hold is granted', async () => {
      const gate = deferred()
      const events: string[] = []
      mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
        if (args[1] === 'list') return { code: 0, output: pipList([]) }
        await gate.promise
        touchTools()
        events.push('installed')
        return { code: 0, output: '' }
      })

      const tools = ensureLocalMcpTools(installation, {})
      await vi.waitFor(() => expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(2))
      const hold = holdLocalMcpTools(installation.id).then((release) => {
        events.push('held')
        return release
      })
      await Promise.resolve()
      expect(events).toEqual([])

      gate.resolve()
      const release = await hold
      release()

      expect(events).toEqual(['installed', 'held'])
      await expect(tools).resolves.toEqual(toolPaths())
    })

    it('defers an install requested during the hold until release', async () => {
      mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
        if (args[1] === 'list') return { code: 0, output: pipList([]) }
        touchTools()
        return { code: 0, output: '' }
      })

      const release = await holdLocalMcpTools(installation.id)
      const tools = ensureLocalMcpTools(installation, {})
      await new Promise((r) => setTimeout(r, 10))
      expect(mocks.runUvPipDetailed).not.toHaveBeenCalled()

      release()
      await expect(tools).resolves.toEqual(toolPaths())
      expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(2)
    })

    it('keeps installs deferred until every overlapping hold is released', async () => {
      mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
        if (args[1] === 'list') return { code: 0, output: pipList([]) }
        touchTools()
        return { code: 0, output: '' }
      })
      const first = await holdLocalMcpTools(installation.id)
      const second = await holdLocalMcpTools(installation.id)
      let settled = false
      const tools = ensureLocalMcpTools(installation, {}).then((result) => {
        settled = true
        return result
      })

      first()
      first()
      await new Promise((r) => setTimeout(r, 10))
      expect(settled).toBe(false)

      second()
      await expect(tools).resolves.toEqual(toolPaths())
    })

    it('returns tools that are already installed without waiting for the hold', async () => {
      touchTools()
      const release = await holdLocalMcpTools(installation.id)
      await expect(ensureLocalMcpTools(installation, {})).resolves.toEqual(toolPaths())
      expect(mocks.runUvPipDetailed).not.toHaveBeenCalled()
      release()
    })

    it('gives up waiting for a running install when the copy is cancelled', async () => {
      const gate = deferred()
      mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
        if (args[1] === 'list') return { code: 0, output: pipList([]) }
        await gate.promise
        touchTools()
        return { code: 0, output: '' }
      })
      const tools = ensureLocalMcpTools(installation, {})
      await vi.waitFor(() => expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(2))

      const cancel = new AbortController()
      const hold = holdLocalMcpTools(installation.id, cancel.signal)
      cancel.abort()
      await expect(hold).rejects.toThrow()

      gate.resolve()
      await expect(tools).resolves.toEqual(toolPaths())
      fs.rmSync(toolPaths().comfyMcp)
      await expect(ensureLocalMcpTools(installation, {})).resolves.toEqual(toolPaths())
      expect(mocks.runUvPipDetailed).toHaveBeenCalledTimes(4)
    })

    it('refuses a hold on an already cancelled signal', async () => {
      const cancel = new AbortController()
      cancel.abort()
      await expect(holdLocalMcpTools(installation.id, cancel.signal)).rejects.toThrow()
      mocks.runUvPipDetailed.mockImplementation(async (_uv: string, args: string[]) => {
        if (args[1] === 'list') return { code: 0, output: pipList([]) }
        touchTools()
        return { code: 0, output: '' }
      })
      await expect(ensureLocalMcpTools(installation, {})).resolves.toEqual(toolPaths())
    })

    it('does not block other installations', async () => {
      touchTools()
      const release = await holdLocalMcpTools('install-b')
      await expect(ensureLocalMcpTools(installation, {})).resolves.toEqual(toolPaths())
      release()
    })
  })
})
