import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

vi.mock('./git', () => ({
  readGitHead: vi.fn(),
  rollbackComfySource: vi.fn(),
  hasTrackedChanges: vi.fn()
}))

vi.mock('./telemetry', () => ({
  emit: vi.fn()
}))

import { init } from './i18n'
import { hasTrackedChanges, readGitHead, rollbackComfySource } from './git'
import * as telemetry from './telemetry'
import {
  writeOpMarker,
  readOpMarker,
  clearOpMarker,
  completeOpMarker,
  recoverInterruptedComfyOp
} from './opMarker'

const mockedReadGitHead = vi.mocked(readGitHead)
const mockedRollback = vi.mocked(rollbackComfySource)
const mockedEmit = vi.mocked(telemetry.emit)
const mockedTrackedChanges = vi.mocked(hasTrackedChanges)

const MARKER_NAME = '.comfyui-op-in-progress.json'

let installPath: string

beforeEach(() => {
  init('en')
  installPath = fs.mkdtempSync(path.join(os.tmpdir(), 'opmarker-'))
  vi.clearAllMocks()
  mockedTrackedChanges.mockResolvedValue(false)
})

afterEach(() => {
  fs.rmSync(installPath, { recursive: true, force: true })
})

describe('marker read/write/clear', () => {
  it('round-trips a written marker', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'abc123', startedAt: 42 })
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(true)
    expect(readOpMarker(installPath)).toEqual({ op: 'update', preHead: 'abc123', startedAt: 42 })
  })

  it('returns null when no marker exists', () => {
    expect(readOpMarker(installPath)).toBeNull()
  })

  it('returns null for a malformed or incomplete marker', () => {
    fs.writeFileSync(path.join(installPath, MARKER_NAME), '{ not json', 'utf-8')
    expect(readOpMarker(installPath)).toBeNull()

    fs.writeFileSync(path.join(installPath, MARKER_NAME), JSON.stringify({ op: 'update' }), 'utf-8')
    expect(readOpMarker(installPath)).toBeNull()

    fs.writeFileSync(
      path.join(installPath, MARKER_NAME),
      JSON.stringify({ op: 'bogus', preHead: 'x' }),
      'utf-8'
    )
    expect(readOpMarker(installPath)).toBeNull()
  })

  it('clear removes the marker and is safe when absent', async () => {
    await writeOpMarker(installPath, { op: 'restore', preHead: 'def', startedAt: 1 })
    await clearOpMarker(installPath)
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
    await expect(clearOpMarker(installPath)).resolves.toBeUndefined()
  })
})

describe('recoverInterruptedComfyOp', () => {
  it('does nothing and returns false when no marker is present', async () => {
    const recovered = await recoverInterruptedComfyOp(installPath)
    expect(recovered).toBe(false)
    expect(mockedRollback).not.toHaveBeenCalled()
  })

  it('rolls back and clears the marker when HEAD moved (hard-kill case)', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'OLDHEAD', startedAt: 1 })
    mockedReadGitHead.mockReturnValueOnce('NEWHEAD').mockReturnValue('OLDHEAD')
    mockedRollback.mockResolvedValue(true)

    const recovered = await recoverInterruptedComfyOp(installPath)

    expect(recovered).toBe(true)
    expect(mockedRollback).toHaveBeenCalledWith(
      path.join(installPath, 'ComfyUI'),
      'OLDHEAD',
      undefined
    )
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
    expect(mockedEmit).toHaveBeenCalledWith('comfy.platform.recovery.rolled_back', { op: 'update' })
  })

  it('fires onRollback only when an actual rollback runs, not on a benign cleanup', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'OLDHEAD', startedAt: 1 })
    mockedReadGitHead.mockReturnValueOnce('NEWHEAD').mockReturnValue('OLDHEAD')
    mockedRollback.mockResolvedValue(true)
    const onRollback = vi.fn()
    await recoverInterruptedComfyOp(installPath, undefined, onRollback)
    expect(onRollback).toHaveBeenCalledTimes(1)

    await writeOpMarker(installPath, { op: 'restore', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')
    const onRollback2 = vi.fn()
    await recoverInterruptedComfyOp(installPath, undefined, onRollback2)
    expect(onRollback2).not.toHaveBeenCalled()
  })

  it('is a no-op rollback but still clears the marker when HEAD already matches', async () => {
    await writeOpMarker(installPath, { op: 'restore', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')

    const recovered = await recoverInterruptedComfyOp(installPath)

    expect(recovered).toBe(true)
    expect(mockedRollback).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
  })

  it('blocks the launch, keeping the marker, when an update left tracked files changed', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')
    mockedTrackedChanges.mockResolvedValue(true)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      'The last update didn’t finish. Check for updates. If one is available, choose “Update now” to repair this build.'
    )
    expect(mockedRollback).not.toHaveBeenCalled()
    expect(readOpMarker(installPath)?.preHead).toBe('SAME')
  })

  it('clears the marker when the update left the tree clean', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')
    mockedTrackedChanges.mockResolvedValue(false)
    expect(await recoverInterruptedComfyOp(installPath)).toBe(true)
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
  })

  it('blocks the launch when git cannot tell whether the update left changes', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')
    mockedTrackedChanges.mockResolvedValue(null)
    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      'choose “Update now” to repair'
    )
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(true)
  })

  it('does not check tracked files for a snapshot-restore marker', async () => {
    await writeOpMarker(installPath, { op: 'restore', preHead: 'SAME', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('SAME')
    mockedTrackedChanges.mockResolvedValue(true)
    expect(await recoverInterruptedComfyOp(installPath)).toBe(true)
    expect(mockedTrackedChanges).not.toHaveBeenCalled()
  })

  it('never rolls back a completed marker (success whose unlink failed)', async () => {
    await writeOpMarker(installPath, {
      op: 'update',
      preHead: 'OLD',
      startedAt: 1,
      postHead: 'NEW'
    })
    mockedReadGitHead.mockReturnValue('NEW')

    const recovered = await recoverInterruptedComfyOp(installPath)

    expect(recovered).toBe(true)
    expect(mockedRollback).not.toHaveBeenCalled()
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
  })

  it('throws and records an attempt when the rollback fails (so next launch retries)', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'OLD', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('NEW')
    mockedRollback.mockResolvedValue(false)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      'The last update didn’t finish. Check for updates. If one is available, choose “Update now” to repair this build.'
    )
    const marker = readOpMarker(installPath)
    expect(marker).not.toBeNull()
    expect(marker!.recoveryAttempts).toBe(1)
    expect(mockedEmit).toHaveBeenCalledWith('comfy.platform.recovery.failed', {
      op: 'update',
      attempts: 1,
      gave_up: false
    })
  })

  it('blocks when a rollback reaches the old HEAD but leaves tracked files changed', async () => {
    await writeOpMarker(installPath, {
      op: 'update',
      preHead: 'OLD',
      startedAt: 1,
      backupBranch: 'bb'
    })
    mockedReadGitHead.mockReturnValueOnce('NEW').mockReturnValue('OLD')
    mockedRollback.mockResolvedValue(true)
    mockedTrackedChanges.mockResolvedValue(true)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      /choose “Update now” to repair.*bb/s
    )
    expect(readOpMarker(installPath)?.preHead).toBe('OLD')
  })

  it('reports a failed snapshot-restore rollback as a rollback failure', async () => {
    await writeOpMarker(installPath, { op: 'restore', preHead: 'OLD', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('NEW')
    mockedRollback.mockResolvedValue(false)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      /couldn’t roll back ComfyUI to commit OLD/
    )
  })

  it('names the repair action and the exact local backup branch in Chinese', async () => {
    init('zh')
    await writeOpMarker(installPath, {
      op: 'update',
      preHead: 'OLD',
      startedAt: 1,
      backupBranch: 'backup_branch_2026-07-06_19_11_34'
    })
    mockedReadGitHead.mockReturnValue('NEW')
    mockedRollback.mockResolvedValue(false)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      /立即更新.*Git 分支“backup_branch_2026-07-06_19_11_34”/s
    )
    expect(readOpMarker(installPath)!.backupBranch).toBe('backup_branch_2026-07-06_19_11_34')
  })

  it('never gives up on an update: its tree stays blocked until Update repairs it', async () => {
    await writeOpMarker(installPath, {
      op: 'update',
      preHead: 'OLD',
      startedAt: 1,
      recoveryAttempts: 5
    })
    mockedReadGitHead.mockReturnValue('NEW')
    mockedRollback.mockResolvedValue(false)

    await expect(recoverInterruptedComfyOp(installPath)).rejects.toThrow(
      'choose “Update now” to repair'
    )
    expect(readOpMarker(installPath)!.recoveryAttempts).toBe(6)
    expect(mockedEmit).toHaveBeenCalledWith('comfy.platform.recovery.failed', {
      op: 'update',
      attempts: 6,
      gave_up: false
    })
  })

  it('gives up on a snapshot restore after MAX_RECOVERY_ATTEMPTS so launch is never bricked', async () => {
    await writeOpMarker(installPath, {
      op: 'restore',
      preHead: 'OLD',
      startedAt: 1,
      recoveryAttempts: 2
    })
    mockedReadGitHead.mockReturnValue('NEW')
    mockedRollback.mockResolvedValue(false)

    init('zh')
    const output = vi.fn()
    const recovered = await recoverInterruptedComfyOp(installPath, output)
    expect(recovered).toBe(true)
    expect(output).toHaveBeenLastCalledWith(
      expect.stringContaining('尝试了 3 次仍无法回退 ComfyUI')
    )
    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
    expect(mockedEmit).toHaveBeenCalledWith('comfy.platform.recovery.failed', {
      op: 'restore',
      attempts: 3,
      gave_up: true
    })
  })
})

describe('completeOpMarker', () => {
  it('stamps postHead then removes the marker', async () => {
    await writeOpMarker(installPath, { op: 'update', preHead: 'OLD', startedAt: 1 })
    mockedReadGitHead.mockReturnValue('NEW')

    await completeOpMarker(installPath)

    expect(fs.existsSync(path.join(installPath, MARKER_NAME))).toBe(false)
  })

  it('is safe when no marker exists', async () => {
    await expect(completeOpMarker(installPath)).resolves.toBeUndefined()
  })
})
