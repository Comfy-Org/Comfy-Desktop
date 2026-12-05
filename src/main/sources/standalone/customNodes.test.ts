import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({ app: { getPath: () => '' } }))
vi.mock('../../lib/i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))
vi.mock('../../settings', () => ({
  get: vi.fn(() => undefined),
  getMirrorConfig: vi.fn(() => ({ useChineseMirrors: false }))
}))
vi.mock('../../lib/cnr', () => ({
  isSafePathComponent: (name: string) => !!name && !name.includes('/') && name !== '..',
  installCnrNode: vi.fn()
}))
vi.mock('../../lib/git', () => ({
  gitClone: vi.fn(),
  isGitAvailable: vi.fn(async () => true),
  isPygit2Configured: vi.fn(() => false)
}))
vi.mock('../../lib/pip', () => ({
  installFilteredRequirements: vi.fn(async () => 0),
  pipFreeze: vi.fn(async () => ({ torch: '2.7.0', numpy: '2.1.0' }))
}))
vi.mock('../../lib/snapshots/restore', () => ({
  buildProtectedConstraints: (freeze: Record<string, string>) =>
    'torch' in freeze ? [`torch==${freeze.torch}`] : [],
  runRequiredNodeInstallScript: vi.fn(async () => {})
}))

import { installCnrNode } from '../../lib/cnr'
import { gitClone, isGitAvailable } from '../../lib/git'
import { installFilteredRequirements } from '../../lib/pip'
import { runRequiredNodeInstallScript } from '../../lib/snapshots/restore'
import { customNodeInstallSteps, installChosenCustomNodes } from './customNodes'
import type { InstallationRecord } from '../../installations'
import type { PostInstallTools } from '../../types/sources'

const KJ = { kind: 'registry', id: 'comfyui-kjnodes' }
const LINKED = { kind: 'git', url: 'https://github.com/someone/ComfyUI-Linked.git' }

describe('custom nodes chosen at install', () => {
  let root: string
  let customNodesDir: string
  let progress: Array<[string, Record<string, unknown>]>
  let output: string
  let update: ReturnType<typeof vi.fn>

  function makeInstallation(customNodes: unknown): InstallationRecord {
    return { id: 'inst-1', installPath: root, customNodes } as unknown as InstallationRecord
  }

  function tools(signal?: AbortSignal): PostInstallTools {
    return {
      sendProgress: (phase, data) => progress.push([phase, data]),
      sendOutput: (text) => {
        output += text
      },
      update: update as unknown as PostInstallTools['update'],
      signal
    }
  }

  function writeVenv(): void {
    const venvPython =
      process.platform === 'win32'
        ? path.join(root, 'ComfyUI', '.venv', 'Scripts', 'python.exe')
        : path.join(root, 'ComfyUI', '.venv', 'bin', 'python3')
    const uv =
      process.platform === 'win32'
        ? path.join(root, 'standalone-env', 'uv.exe')
        : path.join(root, 'standalone-env', 'bin', 'uv')
    for (const file of [venvPython, uv]) {
      fs.mkdirSync(path.dirname(file), { recursive: true })
      fs.writeFileSync(file, '')
    }
  }

  beforeEach(() => {
    vi.clearAllMocks()
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'custom-nodes-'))
    customNodesDir = path.join(root, 'ComfyUI', 'custom_nodes')
    progress = []
    output = ''
    update = vi.fn(async () => {})
    writeVenv()
    vi.mocked(installCnrNode).mockImplementation(async (id, _version, dir) => {
      fs.mkdirSync(path.join(dir, id), { recursive: true })
      fs.writeFileSync(path.join(dir, id, 'requirements.txt'), 'opencv-python\n')
      return []
    })
    vi.mocked(gitClone).mockImplementation(async (_url, dest) => {
      fs.mkdirSync(dest, { recursive: true })
      return { exitCode: 0, stdout: '', stderr: '' }
    })
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  it('adds one install step per chosen node after the ComfyUI steps', () => {
    expect(customNodeInstallSteps(makeInstallation([KJ, LINKED]))).toEqual([
      {
        phase: 'custom-node:comfyui-kjnodes',
        label: 'standalone.customNodeStep {"name":"KJNodes"}'
      },
      {
        phase: 'custom-node:ComfyUI-Linked',
        label: 'standalone.customNodeStep {"name":"ComfyUI-Linked"}'
      }
    ])
    expect(customNodeInstallSteps(makeInstallation(undefined))).toEqual([])
  })

  it('does nothing when no node was chosen', async () => {
    await expect(installChosenCustomNodes(makeInstallation([]), tools())).resolves.toEqual([])
    expect(update).not.toHaveBeenCalled()
    expect(progress).toEqual([])
  })

  it('installs a registry node, then its requirements with the protected packages held', async () => {
    const outcomes = await installChosenCustomNodes(makeInstallation([KJ]), tools())

    expect(installCnrNode).toHaveBeenCalledWith(
      'comfyui-kjnodes',
      undefined,
      customNodesDir,
      expect.any(Function),
      undefined
    )
    const [reqPath, , , installPath, , , , , extraArgs] = vi.mocked(installFilteredRequirements)
      .mock.calls[0]!
    expect(reqPath).toBe(path.join(customNodesDir, 'comfyui-kjnodes', 'requirements.txt'))
    expect(installPath).toBe(root)
    expect(extraArgs).toEqual(['--constraint', path.join(root, '.custom-node-constraints.txt')])
    expect(runRequiredNodeInstallScript).toHaveBeenCalledWith(
      path.join(customNodesDir, 'comfyui-kjnodes'),
      expect.stringContaining('python'),
      expect.any(Function),
      undefined
    )
    expect(outcomes).toEqual([{ key: 'registry:comfyui-kjnodes', name: 'KJNodes', ok: true }])
    expect(progress.at(-1)).toEqual([
      'custom-node:comfyui-kjnodes',
      { percent: 100, status: 'standalone.customNodeInstalled' }
    ])
    expect(update).toHaveBeenCalledWith({ customNodeResults: outcomes })
    expect(fs.existsSync(path.join(root, '.custom-node-constraints.txt'))).toBe(false)
  })

  it('clones a pasted link into custom_nodes under the repository name', async () => {
    await installChosenCustomNodes(makeInstallation([LINKED]), tools())
    expect(gitClone).toHaveBeenCalledWith(
      'https://github.com/someone/ComfyUI-Linked',
      path.join(customNodesDir, 'ComfyUI-Linked'),
      expect.any(Function),
      undefined
    )
    expect(installFilteredRequirements).not.toHaveBeenCalled()
  })

  it('reports a failed node on its own step and goes on to the next one', async () => {
    vi.mocked(gitClone).mockResolvedValueOnce({
      exitCode: 128,
      stdout: '',
      stderr: "Cloning into 'x'...\nfatal: repository not found\n"
    })

    const outcomes = await installChosenCustomNodes(makeInstallation([LINKED, KJ]), tools())

    expect(outcomes).toEqual([
      {
        key: 'git:https://github.com/someone/comfyui-linked',
        name: 'ComfyUI-Linked',
        ok: false,
        error: 'git clone failed (exit 128): fatal: repository not found'
      },
      { key: 'registry:comfyui-kjnodes', name: 'KJNodes', ok: true }
    ])
    expect(progress).toContainEqual([
      'custom-node:ComfyUI-Linked',
      {
        percent: 100,
        status:
          'standalone.customNodeFailed {"reason":"git clone failed (exit 128): fatal: repository not found"}',
        error: true
      }
    ])
    expect(output).toContain('[custom-nodes] Could not install ComfyUI-Linked')
    expect(fs.existsSync(path.join(customNodesDir, 'ComfyUI-Linked'))).toBe(false)
  })

  it('fails a node whose requirements do not install, and keeps its folder', async () => {
    vi.mocked(installFilteredRequirements).mockResolvedValueOnce(1)
    const [outcome] = await installChosenCustomNodes(makeInstallation([KJ]), tools())
    expect(outcome).toMatchObject({
      ok: false,
      error: 'Installing its requirements failed (exit 1)'
    })
    expect(fs.existsSync(path.join(customNodesDir, 'comfyui-kjnodes'))).toBe(true)
  })

  it('fails a node whose install.py fails', async () => {
    vi.mocked(runRequiredNodeInstallScript).mockRejectedValueOnce(
      new Error('install.py failed (exit 2)')
    )
    const [outcome] = await installChosenCustomNodes(makeInstallation([KJ]), tools())
    expect(outcome).toMatchObject({ ok: false, error: 'install.py failed (exit 2)' })
  })

  it('passes the cancel signal to a registry download', async () => {
    const abort = new AbortController()
    await installChosenCustomNodes(makeInstallation([KJ]), tools(abort.signal))
    expect(installCnrNode).toHaveBeenCalledWith(
      'comfyui-kjnodes',
      undefined,
      customNodesDir,
      expect.any(Function),
      abort.signal
    )
  })

  it('removes a half-downloaded registry node when the registry install throws', async () => {
    vi.mocked(installCnrNode).mockImplementationOnce(async (id, _version, dir) => {
      fs.mkdirSync(path.join(dir, id), { recursive: true })
      throw new Error('Failed to get install info for comfyui-kjnodes@latest')
    })
    const [outcome] = await installChosenCustomNodes(makeInstallation([KJ]), tools())
    expect(outcome!.ok).toBe(false)
    expect(fs.existsSync(path.join(customNodesDir, 'comfyui-kjnodes'))).toBe(false)
  })

  it('fails git links without git, but still installs registry nodes', async () => {
    vi.mocked(isGitAvailable).mockResolvedValueOnce(false)
    const outcomes = await installChosenCustomNodes(makeInstallation([LINKED, KJ]), tools())
    expect(outcomes.map((o) => [o.name, o.ok, o.error])).toEqual([
      ['ComfyUI-Linked', false, 'Git is not available on this computer'],
      ['KJNodes', true, undefined]
    ])
    expect(gitClone).not.toHaveBeenCalled()
  })

  it('leaves a folder that is already in custom_nodes alone', async () => {
    fs.mkdirSync(path.join(customNodesDir, 'comfyui-kjnodes'), { recursive: true })
    const [outcome] = await installChosenCustomNodes(makeInstallation([KJ]), tools())
    expect(outcome!.error).toBe('custom_nodes already has a folder named comfyui-kjnodes')
    expect(installCnrNode).not.toHaveBeenCalled()
  })

  it("fails every node when the build's Python is missing", async () => {
    fs.rmSync(path.join(root, 'ComfyUI', '.venv'), { recursive: true, force: true })
    const [outcome] = await installChosenCustomNodes(makeInstallation([KJ]), tools())
    expect(outcome!.error).toBe("This build's Python environment was not found")
    expect(installFilteredRequirements).not.toHaveBeenCalled()
  })

  it('stops the whole install when it is cancelled', async () => {
    const abort = new AbortController()
    vi.mocked(installCnrNode).mockImplementationOnce(async () => {
      abort.abort()
      throw new Error('aborted')
    })
    await expect(
      installChosenCustomNodes(makeInstallation([KJ, LINKED]), tools(abort.signal))
    ).rejects.toThrow('Cancelled')
    expect(gitClone).not.toHaveBeenCalled()
    expect(update).not.toHaveBeenCalled()
  })
})
