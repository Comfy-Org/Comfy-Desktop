import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type * as ChildProcessModule from 'child_process'
import type * as TorchStackTransaction from './torchStackTransaction'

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
vi.mock('../../lib/i18n', () => ({ t: vi.fn((key: string) => key) }))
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
vi.mock('./gpuFallback', () => ({ torchStackForNvidiaHardware: vi.fn(async () => null) }))
vi.mock('./torchStackTransaction', async (importOriginal) => ({
  DiskSpaceError: (await importOriginal<typeof TorchStackTransaction>()).DiskSpaceError,
  preflightDiskSpace: vi.fn(async () => ({ requiredBytes: 0, freeBytes: 0 })),
  preparePipStack: vi.fn((packages: unknown, entry: unknown) => ({ kind: 'pip', packages, entry })),
  applyTorchStackTransaction: vi.fn(async () => ({ ok: true, message: '' }))
}))
vi.mock('./customNodes', () => ({
  installChosenCustomNodes: vi.fn(async () => []),
  customNodeInstallSteps: vi.fn(() => [{ phase: 'custom-node:x', label: 'Install x' }])
}))

import { installSteps, postInstall } from './install'
import { installChosenCustomNodes } from './customNodes'
import { runComfyUIUpdate } from './updateOrchestrator'
import { emit } from '../../lib/telemetry'
import { saveSnapshot } from '../../lib/snapshots'
import { torchStackForNvidiaHardware } from './gpuFallback'
import {
  applyTorchStackTransaction,
  DiskSpaceError,
  preflightDiskSpace
} from './torchStackTransaction'
import { t } from '../../lib/i18n'
import type { TorchStackEntry } from './torchStackCatalog'
import type { InstallationRecord } from '../../installations'
import type { PostInstallResult } from '../../types/sources'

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

  it('returns the custom nodes that failed as warnings, keeping those after them that installed', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ok: true, installation })
    vi.mocked(installChosenCustomNodes).mockResolvedValueOnce([
      {
        key: 'registry:broken',
        name: 'Broken Pack',
        ok: false,
        error: 'install.py failed (exit 2)'
      },
      { key: 'registry:good', name: 'Good Pack', ok: true }
    ])

    const result = await postInstall(installation, {
      sendProgress: () => {},
      sendOutput: () => {},
      update: async () => {}
    })

    expect(result).toEqual({ warnings: ['Broken Pack: install.py failed (exit 2)'] })
  })

  it('returns no warnings when every chosen custom node installs', async () => {
    vi.mocked(runComfyUIUpdate).mockResolvedValue({ ok: true, installation })
    vi.mocked(installChosenCustomNodes).mockResolvedValueOnce([
      { key: 'registry:good', name: 'Good Pack', ok: true }
    ])

    const result = await postInstall(installation, {
      sendProgress: () => {},
      sendOutput: () => {},
      update: async () => {}
    })

    expect(result).toEqual({ warnings: [] })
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

describe('standalone postInstall PyTorch for NVIDIA hardware', () => {
  let root: string
  let installation: InstallationRecord
  const cu128 = {
    stackId: 'index:cu128:2.11.0+cu128',
    packages: { torch: '2.11.0+cu128' }
  } as unknown as TorchStackEntry
  const mismatch = { required: '580.88', detected: '566.26' }
  const needsCu128 = { mismatch, entry: cu128 }
  const gpuSwitch = {
    mismatch: null,
    entry: {
      ...cu128,
      stackId: 'index:cu126:2.12.1+cu126',
      packages: { torch: '2.12.1+cu126' },
      source: { kind: 'pytorch-index', backend: 'cuda', indexTag: 'cu126' }
    }
  } as const

  beforeEach(() => {
    vi.clearAllMocks()
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(null)
    vi.mocked(applyTorchStackTransaction).mockResolvedValue({ ok: true, message: '' })
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'standalone-driver-'))
    const site =
      process.platform === 'win32'
        ? path.join('Lib', 'site-packages')
        : path.join('lib', 'python3.12', 'site-packages')
    fs.mkdirSync(path.join(root, 'standalone-env', site), { recursive: true })
    fs.mkdirSync(path.join(root, 'ComfyUI', '.venv', site), { recursive: true })
    installation = {
      id: 'inst-1',
      installPath: root,
      variant: 'win-nvidia'
    } as unknown as InstallationRecord
  })

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true })
  })

  const progress: Array<[string, string]> = []
  let output = ''
  const run = (signal?: AbortSignal): Promise<PostInstallResult> => {
    progress.length = 0
    output = ''
    return postInstall(installation, {
      sendProgress: (step, data) => progress.push([step, data.status]),
      sendOutput: (text) => {
        output += text
      },
      update: async () => {},
      ...(signal ? { signal } : {})
    })
  }

  const fallbackRows = (phase = 'torch_driver_fallback'): unknown[] =>
    vi
      .mocked(emit)
      .mock.calls.map(([, props]) => props as Record<string, unknown>)
      .filter((p) => p.phase === phase)
      .map((p) => p.status)

  it('installs the GPU match through the normal transaction and snapshots the verified build', async () => {
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(gpuSwitch)
    expect(await run()).not.toHaveProperty('gpuSetupNotice')

    expect(progress).toContainEqual(['setup', 'standalone.setupTorchForGpu'])
    expect(t).toHaveBeenCalledWith('standalone.setupTorchForGpu', { version: '2.12.1+cu126' })
    expect(preflightDiskSpace).toHaveBeenCalledWith(installation, null, undefined, {
      pipSource: gpuSwitch.entry.source
    })
    expect(applyTorchStackTransaction).toHaveBeenCalledWith(
      installation,
      { kind: 'pip', packages: gpuSwitch.entry.packages, entry: gpuSwitch.entry },
      expect.objectContaining({ installPackagesStatus: 'standalone.setupTorchForGpu' })
    )
    expect(vi.mocked(saveSnapshot).mock.calls[0]![1]).toMatchObject({
      lastVerifiedTorchStack: gpuSwitch.entry
    })
    expect(fallbackRows('torch_gpu_fallback')).toEqual(['start', 'end'])
    expect(fallbackRows()).toEqual([])
  })

  it('carries the disk shortfall through the bundled ComfyUI update', async () => {
    installation.autoUpdateComfyUI = true
    fs.mkdirSync(path.join(root, 'ComfyUI', '.git'))
    vi.mocked(runComfyUIUpdate).mockResolvedValueOnce({ ok: true, installation })
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(gpuSwitch)
    vi.mocked(preflightDiskSpace).mockRejectedValueOnce(new DiskSpaceError(9_000, 5_000))
    expect(await run()).toEqual({
      warnings: [],
      gpuSetupNotice: { torchVersion: '2.12.1+cu126', diskShortfallBytes: 4_000 }
    })
    expect(runComfyUIUpdate).toHaveBeenCalledOnce()
    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
  })

  it.each(['disk preflight', 'clean rollback'])(
    'keeps the original bundle after %s on a supported driver',
    async (stage) => {
      vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(gpuSwitch)
      if (stage === 'disk preflight') {
        vi.mocked(preflightDiskSpace).mockRejectedValueOnce(new Error('disk full'))
      } else {
        vi.mocked(applyTorchStackTransaction).mockResolvedValueOnce({
          ok: false,
          restored: true,
          message: 'download failed'
        })
      }
      const result = await run()
      expect(result).toEqual({
        warnings: [],
        gpuSetupNotice: { torchVersion: '2.12.1+cu126' }
      })
      expect(output).toContain('[setup] Kept the bundled PyTorch. It cannot run on this GPU.')
      expect(output).toContain(
        'Retry PyTorch 2.12.1+cu126 under Manage → Overview → PyTorch → Change.'
      )
      expect(output).toContain(stage === 'disk preflight' ? 'disk full' : 'download failed')
      expect(applyTorchStackTransaction).toHaveBeenCalledTimes(stage === 'disk preflight' ? 0 : 1)
      expect(vi.mocked(saveSnapshot).mock.calls[0]![1]).not.toHaveProperty('lastVerifiedTorchStack')
      expect(fallbackRows('torch_gpu_fallback')).toEqual(['start', 'error'])
    }
  )

  it.each([
    { ok: false, message: 'unproven state' },
    { ok: false, restored: false, message: 'metadata reset failed' },
    new Error('write failed')
  ])(
    'stops before taking a snapshot when the GPU switch cannot prove recovery: $message',
    async (failure) => {
      vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(gpuSwitch)
      if (failure instanceof Error) {
        vi.mocked(applyTorchStackTransaction).mockRejectedValueOnce(failure)
      } else {
        vi.mocked(applyTorchStackTransaction).mockResolvedValueOnce(failure)
      }

      await expect(run()).rejects.toThrow(failure.message)
      expect(output).not.toContain('Retry PyTorch')
      expect(saveSnapshot).not.toHaveBeenCalled()
      expect(fallbackRows('torch_gpu_fallback')).toEqual(['start', 'error'])
    }
  )

  it('respects cancellation even when a GPU switch restores the original environment', async () => {
    const abort = new AbortController()
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(gpuSwitch)
    vi.mocked(applyTorchStackTransaction).mockImplementationOnce(async () => {
      abort.abort()
      return { ok: false, restored: true, message: 'Cancelled' }
    })
    await expect(run(abort.signal)).rejects.toThrow('Cancelled')
    expect(output).not.toContain('Retry PyTorch')
    expect(saveSnapshot).not.toHaveBeenCalled()
    expect(fallbackRows('torch_gpu_fallback')).toEqual(['start', 'cancelled'])
  })

  it('stops before the initial snapshot if setup is cancelled during the catalog lookup', async () => {
    const abort = new AbortController()
    vi.mocked(torchStackForNvidiaHardware).mockImplementationOnce(async (_installation, signal) => {
      expect(signal).toBe(abort.signal)
      abort.abort()
      return null
    })
    await expect(run(abort.signal)).rejects.toThrow('Cancelled')
    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
    expect(saveSnapshot).not.toHaveBeenCalled()
  })

  it('installs the PyTorch the driver can run before the first snapshot records it', async () => {
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(applyTorchStackTransaction).mockImplementation(async (_inst, _prepared, tools) => {
      tools.sendProgress('torch-swap', { percent: 65, status: 'Installing PyTorch packages…' })
      return { ok: true, message: '' }
    })

    await run()

    expect(applyTorchStackTransaction).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'inst-1' }),
      { kind: 'pip', packages: cu128.packages, entry: cu128 },
      expect.anything()
    )
    expect(output).toContain('[setup] standalone.setupTorchForDriver')
    expect(t).toHaveBeenCalledWith('standalone.setupTorchForDriver', { version: '2.11.0+cu128' })
    expect(progress, 'the switch reports under the setup step').toContainEqual([
      'setup',
      'Installing PyTorch packages…'
    ])
    expect(progress.map(([step]) => step)).not.toContain('torch-swap')
    expect(vi.mocked(saveSnapshot).mock.calls[0]![1]).toMatchObject({
      lastVerifiedTorchStack: cu128
    })
    expect(fallbackRows()).toEqual(['start', 'end'])
  })

  it('fails the install, saying why, when the switch fails, instead of finishing on a PyTorch that cannot start', async () => {
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(applyTorchStackTransaction).mockResolvedValue({
      ok: false,
      restored: true,
      message: 'pip exited 1'
    })

    await expect(run()).rejects.toThrow('standalone.setupTorchForDriverFailed')

    expect(t).toHaveBeenCalledWith('standalone.setupTorchForDriverFailed', {
      message: 'pip exited 1'
    })
    expect(saveSnapshot).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual(['start', 'error'])
  })

  it('stops as cancelled when the user cancels as the switch finishes', async () => {
    const abort = new AbortController()
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(applyTorchStackTransaction).mockImplementation(async () => {
      abort.abort()
      return { ok: true, message: '' }
    })

    await expect(run(abort.signal)).rejects.toThrow('Cancelled')

    expect(saveSnapshot).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual(['start', 'cancelled'])
  })

  it('counts a cancel during the disk-space check as cancelled, not as a failed switch', async () => {
    const abort = new AbortController()
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(preflightDiskSpace).mockImplementationOnce(async () => {
      abort.abort()
      throw new Error('The operation was aborted')
    })

    await expect(run(abort.signal)).rejects.toThrow('The operation was aborted')

    expect(preflightDiskSpace).toHaveBeenCalledWith(
      expect.anything(),
      null,
      abort.signal,
      expect.anything()
    )
    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual(['start', 'cancelled'])
  })

  it('fails the install with the disk-space reason before switching on a nearly full disk', async () => {
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(preflightDiskSpace).mockRejectedValueOnce(new Error('Not enough disk space'))

    await expect(run()).rejects.toThrow('Not enough disk space')

    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual(['start', 'error'])
  })

  it('keeps the bundled PyTorch and says why when a switch is needed but nothing fits', async () => {
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue({ mismatch, entry: undefined })

    expect(await run()).not.toHaveProperty('gpuSetupNotice')

    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
    expect(output).toContain(
      '[setup] Keeping the bundled PyTorch: it needs NVIDIA driver 580.88 (found 566.26)'
    )
    expect(saveSnapshot).toHaveBeenCalled()
    expect(fallbackRows()).toEqual([])
  })

  it('stops the install as cancelled, counted as cancelled rather than finished or failed, when the user cancels it', async () => {
    const abort = new AbortController()
    vi.mocked(torchStackForNvidiaHardware).mockResolvedValue(needsCu128)
    vi.mocked(applyTorchStackTransaction).mockImplementation(async (_inst, _prepared, tools) => {
      expect(tools.signal, 'the switch can be cancelled').toBe(abort.signal)
      abort.abort()
      return { ok: false, message: 'Cancelled' }
    })

    await expect(run(abort.signal)).rejects.toThrow('Cancelled')

    expect(saveSnapshot).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual(['start', 'cancelled'])
  })

  it('leaves PyTorch alone when the driver runs the bundled build', async () => {
    await run()

    expect(applyTorchStackTransaction).not.toHaveBeenCalled()
    expect(fallbackRows()).toEqual([])
  })
})
