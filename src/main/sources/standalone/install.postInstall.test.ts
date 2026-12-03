import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ChildProcessModule from 'child_process'

vi.mock('electron', () => ({
  app: { getPath: () => '' },
  ipcMain: { handle: vi.fn() }
}))
vi.mock('child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof ChildProcessModule>()
  const execFile = vi.fn((_cmd: string, _args: string[], _opts: unknown, cb: () => void) => {
    setImmediate(cb)
    return { kill: () => true }
  })
  return { ...actual, execFile, default: { ...actual, execFile } }
})
vi.mock('../../lib/telemetry', () => ({ emit: vi.fn() }))
vi.mock('../../lib/i18n', () => ({ t: (key: string) => key }))
vi.mock('../../lib/copy', () => ({ copyDirWithProgress: vi.fn(async () => {}) }))
vi.mock('./macRepair', () => ({
  repairMacBinaries: vi.fn(async () => {}),
  codesignBinaries: vi.fn(async () => {})
}))
vi.mock('../../lib/git', () => ({
  readGitHead: vi.fn(() => null),
  isGitAvailable: vi.fn(async () => true),
  isPygit2Configured: vi.fn(() => true),
  tryConfigurePygit2Fallback: vi.fn(async () => {}),
  fetchTags: vi.fn(async () => {})
}))
vi.mock('../../lib/snapshots', () => ({
  saveSnapshot: vi.fn(async () => 'boot.json'),
  getSnapshotCount: vi.fn(async () => 1)
}))
vi.mock('../../lib/comfyui-releases', () => ({
  fetchLatestRelease: vi.fn(async () => ({ tag_name: 'v0.44.0' }))
}))
vi.mock('./updateOrchestrator', () => ({ runComfyUIUpdate: vi.fn() }))
vi.mock('./customNodes', () => ({
  installChosenCustomNodes: vi.fn(async () => []),
  customNodeInstallSteps: vi.fn(() => [{ phase: 'custom-node:x', label: 'Install x' }])
}))

import { installSteps, postInstall } from './install'
import { installChosenCustomNodes } from './customNodes'
import { runComfyUIUpdate } from './updateOrchestrator'
import { emit } from '../../lib/telemetry'
import type { InstallationRecord } from '../../installations'

describe('standalone postInstall ComfyUI update', () => {
  let root: string
  let installation: InstallationRecord

  beforeEach(() => {
    vi.clearAllMocks()
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-post-'))
    const site =
      process.platform === 'win32'
        ? path.join('Lib', 'site-packages')
        : path.join('lib', 'python3.12', 'site-packages')
    fs.mkdirSync(path.join(root, 'standalone-env', site), { recursive: true })
    fs.mkdirSync(path.join(root, 'ComfyUI', '.venv', site), { recursive: true })
    fs.mkdirSync(path.join(root, 'ComfyUI', '.git'), { recursive: true })
    installation = {
      id: 'inst-1',
      installPath: root,
      autoUpdateComfyUI: true,
      comfyVersion: { commit: 'abcdef1234567', baseTag: 'v0.42.1', commitsAhead: 0 }
    } as unknown as InstallationRecord
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const depsSyncRows = (): unknown[] =>
    vi
      .mocked(emit)
      .mock.calls.map(([, props]) => props as Record<string, unknown>)
      .filter((p) => p.phase === 'torch_deps_sync')
      .map((p) => p.status)

  const run = async (
    signal?: AbortSignal
  ): Promise<{ progress: Array<[string, Record<string, unknown>]>; output: string }> => {
    const progress: Array<[string, Record<string, unknown>]> = []
    let output = ''
    await postInstall(installation, {
      sendProgress: (step, data) => progress.push([step, data]),
      sendOutput: (text) => {
        output += text
      },
      update: async () => {},
      ...(signal ? { signal } : {})
    })
    return { progress, output }
  }

  it('finishes the install, says why the update failed, and counts it', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({
      ok: false,
      message: 'requirements install exited with code 1\n\nerror: No solution found',
      installation
    })

    const { progress, output } = await run()

    expect(output).toContain(
      '[update] Could not get the latest stable ComfyUI release (v0.44.0): requirements install exited with code 1\n'
    )
    expect(progress.at(-1)).toEqual([
      'update',
      { percent: 100, status: 'standalone.getComfyKeptVersion' }
    ])
    expect(depsSyncRows(), 'counted, without failing the phase').toEqual([
      'start',
      'end',
      'update_aborted'
    ])
  })

  it('keeps the downloaded version when the failed update carries no message', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ok: false, installation })

    const { progress, output } = await run()

    expect(output).toContain('[update] Could not get the latest stable ComfyUI release (v0.44.0)\n')
    expect(progress.at(-1)).toEqual([
      'update',
      { percent: 100, status: 'standalone.getComfyKeptVersion' }
    ])
    expect(depsSyncRows()).toEqual(['start', 'end', 'update_aborted'])
  })

  it('counts no failed update when the user cancels it', async () => {
    const abort = new AbortController()
    vi.mocked(runComfyUIUpdate).mockImplementation(async () => {
      abort.abort()
      return { ok: false, message: 'Cancelled', installation }
    })

    await run(abort.signal)

    expect(depsSyncRows()).toEqual(['start', 'end'])
  })

  it('writes no frontend settings, so a migration that runs it keeps the settings it copies', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ok: true, installation })

    await run()

    expect(fs.existsSync(path.join(root, 'ComfyUI', 'user'))).toBe(false)
  })

  it.each([
    ['applies', { ok: true }],
    ['fails', { ok: false, message: 'No solution found' }]
  ])('installs the chosen custom nodes last, when the update %s', async (_case, result) => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ...result, installation })

    await run()

    expect(installChosenCustomNodes).toHaveBeenCalledTimes(1)
    expect(vi.mocked(installChosenCustomNodes).mock.calls[0]![0]).toBe(installation)
    expect(vi.mocked(runComfyUIUpdate).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(installChosenCustomNodes).mock.invocationCallOrder[0]!
    )
  })

  it('lists the custom node steps after the ComfyUI steps', () => {
    expect(installSteps(installation).map((step) => step.phase)).toEqual([
      'download',
      'extract',
      'setup',
      'update',
      'custom-node:x'
    ])
  })

  it('counts nothing when the update applies', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ok: true, installation })

    const { progress } = await run()

    expect(progress.at(-1)).toEqual(['update', { percent: 100, status: 'common.done' }])
    expect(depsSyncRows()).toEqual(['start', 'end'])
  })
})
