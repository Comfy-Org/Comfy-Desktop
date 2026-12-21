import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'

const h = vi.hoisted(() => ({
  failureSaved: true,
  unreadable: false,
  get: vi.fn<() => Promise<InstallationRecord | null>>(),
  addedThisRun: false,
  saved: [] as Array<{ id: string; failure: { interrupted?: boolean; message: string } }>,
  cleared: [] as string[],
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>
}))

vi.mock('../installations', () => ({
  get: h.get,
  wasAddedThisRun: () => h.addedThisRun,
  update: vi.fn(async (id: string, data: Record<string, unknown>) => {
    h.updates.push({ id, data })
    return null
  })
}))

vi.mock('./installFailureRecord', () => ({
  hasInstallFailure: vi.fn(() => h.failureSaved),
  readInstallFailureOutcome: vi.fn(() => ({
    kind: h.unreadable ? 'unreadable' : h.failureSaved ? 'saved' : 'absent'
  })),
  saveInstallFailure: vi.fn((id: string, failure: { interrupted?: boolean; message: string }) => {
    h.saved.push({ id, failure })
  }),
  clearInstallFailure: vi.fn((id: string) => {
    h.cleared.push(id)
  })
}))

import {
  backfillInstalledOnce,
  canTryInstallAgain,
  canDeleteFailedInstall,
  forgetFailureOfWorkingBuild,
  rememberInterruptedFirstInstall,
  shouldPreserveRetry,
  showInterruptedInstallAsFailed
} from './installRetryRecovery'
import { discardSetAsideInstalls } from './failedInstallFolder'
import { INSTALL_MARKER_FILE } from './installMarker'
import { markInstallRunning, markInstallSettled } from './ipc/installationVisibility'

let root: string
let installPath: string

function ownedFolder(folder: string, content: string, owner = 'build-1'): void {
  fs.mkdirSync(path.join(folder, 'ComfyUI'), { recursive: true })
  fs.writeFileSync(path.join(folder, INSTALL_MARKER_FILE), owner)
  fs.writeFileSync(path.join(folder, 'ComfyUI', 'main.py'), content)
}

function build(status: string): InstallationRecord {
  return {
    id: 'build-1',
    name: 'ComfyUI',
    sourceId: 'standalone',
    installPath,
    status,
    createdAt: '2026-11-01T00:00:00Z'
  }
}

function siblings(): string[] {
  return fs.readdirSync(root).filter((name) => name !== 'ComfyUI Build')
}

function mainPy(): string {
  return fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf-8')
}

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'retry-recovery-')))
  installPath = path.join(root, 'ComfyUI Build')
  h.failureSaved = true
  h.unreadable = false
  h.addedThisRun = false
  h.saved = []
  h.cleared = []
  h.updates = []
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('canTryInstallAgain', () => {
  it('offers Try again for a failed build with a saved failure that has never installed', () => {
    expect(canTryInstallAgain(build('failed'))).toBe(true)
  })

  it('refuses a failed build with nothing saved', () => {
    h.failureSaved = false
    expect(canTryInstallAgain(build('failed'))).toBe(false)
  })

  it('refuses a failed build that installed once', () => {
    expect(canTryInstallAgain({ ...build('failed'), installedOnce: true })).toBe(false)
  })

  it.each(['installed', 'installing', 'updating', 'partial-delete'])(
    'refuses a build that is %s',
    (status) => {
      expect(canTryInstallAgain(build(status))).toBe(false)
    }
  )
})

describe('forgetFailureOfWorkingBuild', () => {
  it('removes a saved failure left behind on a build that works', () => {
    forgetFailureOfWorkingBuild(build('installed'))
    expect(h.cleared).toEqual(['build-1'])
  })

  it.each(['failed', 'installing', 'updating', 'partial-delete'])(
    'keeps the saved failure of a build that is %s',
    (status) => {
      forgetFailureOfWorkingBuild(build(status))
      expect(h.cleared).toEqual([])
    }
  )
})

describe('backfillInstalledOnce', () => {
  it('marks a working build that an older Desktop installed, so Try again can never replace it', async () => {
    await backfillInstalledOnce(build('installed'))
    expect(h.updates).toEqual([{ id: 'build-1', data: { installedOnce: true } }])
  })

  it('leaves a build that is already marked alone', async () => {
    await backfillInstalledOnce({ ...build('installed'), installedOnce: true })
    expect(h.updates).toEqual([])
  })

  it.each(['failed', 'installing', 'updating', 'partial-delete'])(
    'does not mark a build that is %s',
    async (status) => {
      await backfillInstalledOnce(build(status))
      expect(h.updates).toEqual([])
    }
  )
})

describe('shouldPreserveRetry', () => {
  it.each(['installing', 'failed'])(
    'keeps a marker-only %s build while its log is locked',
    (status) => {
      h.failureSaved = false
      h.unreadable = true
      const inst = build(status)
      expect(shouldPreserveRetry(inst)).toBe(true)
      expect(canTryInstallAgain(inst)).toBe(false)
      h.unreadable = false
      expect(shouldPreserveRetry(inst)).toBe(false)
    }
  )
})

describe('showInterruptedInstallAsFailed', () => {
  it('recovers without a restart when the log becomes readable', async () => {
    vi.useFakeTimers()
    try {
      const inst = build('installing')
      const notify = vi.fn()
      h.get.mockResolvedValue(inst)
      h.unreadable = true
      expect(await showInterruptedInstallAsFailed(inst, notify)).toBe(false)
      expect(h.updates).toEqual([])
      await vi.advanceTimersByTimeAsync(1000)
      expect(notify).not.toHaveBeenCalled()
      h.unreadable = false
      await vi.advanceTimersByTimeAsync(5000)
      expect(h.updates).toEqual([{ id: inst.id, data: { status: 'failed' } }])
      expect(notify).toHaveBeenCalledTimes(1)
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not revert a build that recovered while its log was locked', async () => {
    vi.useFakeTimers()
    try {
      const notify = vi.fn()
      h.unreadable = true
      await showInterruptedInstallAsFailed(build('installing'), notify)
      h.get.mockResolvedValue(build('installed'))
      h.unreadable = false
      await vi.runAllTimersAsync()
      expect(h.updates).toEqual([])
      expect(notify).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('shows the build as failed again when Desktop quit while trying again', async () => {
    expect(await showInterruptedInstallAsFailed(build('installing'))).toBe(true)
    expect(h.updates).toEqual([{ id: 'build-1', data: { status: 'failed' } }])
  })

  it('leaves the half-done retry in the build folder for the next Try again to replace', async () => {
    ownedFolder(installPath, 'half-done retry\n')

    await showInterruptedInstallAsFailed(build('installing'))

    expect(mainPy()).toBe('half-done retry\n')
  })

  it('shows a first install that Desktop quit or crashed during as interrupted, with its files kept', async () => {
    h.failureSaved = false
    ownedFolder(installPath, 'half-done first install\n')

    expect(await showInterruptedInstallAsFailed(build('installing'))).toBe(true)
    expect(h.updates).toEqual([{ id: 'build-1', data: { status: 'failed' } }])
    expect(h.saved).toEqual([
      { id: 'build-1', failure: expect.objectContaining({ interrupted: true }) }
    ])
    expect(mainPy()).toBe('half-done first install\n')
  })

  it('keeps the reason of an earlier failure instead of replacing it', async () => {
    await showInterruptedInstallAsFailed(build('installing'))
    expect(h.saved).toEqual([])
  })

  it.each<[string, Partial<InstallationRecord>]>([
    ['is being migrated from another ComfyUI', { copyReason: 'standalone-migration' }],
    ['was adopted from a folder the user already had', { adopted: true }],
    ['has been opened before', { lastLaunchedAt: 1 }],
    ['installed once', { installedOnce: true }]
  ])('leaves a build alone when it %s', async (_case, overrides) => {
    h.failureSaved = false
    expect(await showInterruptedInstallAsFailed({ ...build('installing'), ...overrides })).toBe(
      false
    )
    expect(h.updates).toEqual([])
    expect(h.saved).toEqual([])
  })

  it('leaves a build alone when it was added since Desktop started, before its install begins', async () => {
    h.failureSaved = false
    h.addedThisRun = true
    expect(await showInterruptedInstallAsFailed(build('installing'))).toBe(false)
    expect(h.updates).toEqual([])
    expect(h.saved).toEqual([])
  })

  it('leaves a retry that is still running alone', async () => {
    markInstallRunning('build-1')
    try {
      expect(await showInterruptedInstallAsFailed(build('installing'))).toBe(false)
      expect(h.updates).toEqual([])
    } finally {
      markInstallSettled('build-1')
    }
  })

  it.each(['installed', 'failed', 'updating', 'partial-delete'])(
    'changes nothing for a build that is %s',
    async (status) => {
      expect(await showInterruptedInstallAsFailed(build(status))).toBe(false)
      expect(h.updates).toEqual([])
    }
  )
})

describe('rememberInterruptedFirstInstall', () => {
  it('saves the interruption of a first install from a team build, so it offers Try again', () => {
    h.failureSaved = false
    rememberInterruptedFirstInstall({ ...build('installing'), sourceId: 'comfybuilder' })
    expect(h.saved).toEqual([
      { id: 'build-1', failure: expect.objectContaining({ interrupted: true }) }
    ])
  })

  it.each(['updating', 'installed', 'failed'])(
    'saves nothing for a build that is %s, so Try again can never replace it',
    (status) => {
      h.failureSaved = false
      rememberInterruptedFirstInstall(build(status))
      expect(h.saved).toEqual([])
    }
  )

  it('waits for a saved log that cannot be read yet', () => {
    h.unreadable = true
    rememberInterruptedFirstInstall(build('installing'))
    expect(h.saved).toEqual([])
  })
})

describe('discardSetAsideInstalls', () => {
  it('keeps a registered build inside an old attempt and removes unrelated attempts', async () => {
    const inst = build('failed')
    const previous = `${installPath}.failed-1`
    ownedFolder(previous, 'registered\n')
    ownedFolder(`${installPath}.failed-2`, 'stale\n')
    const nested = { ...build('installed'), id: 'git', installPath: path.join(previous, 'ComfyUI') }
    fs.writeFileSync(path.join(nested.installPath, INSTALL_MARKER_FILE), 'tracked')

    await discardSetAsideInstalls(inst, async () => [inst, nested])

    expect(siblings()).toEqual(['ComfyUI Build.failed-1'])
    expect(fs.readFileSync(path.join(nested.installPath, 'main.py'), 'utf8')).toBe('registered\n')
  })

  it('recognizes a registered build reached through a directory alias', async () => {
    const inst = build('failed')
    ownedFolder(installPath, 'registered\n')
    const alias = path.join(root, 'alias')
    fs.symlinkSync(installPath, alias, 'junction')
    const nested = { ...build('installed'), id: 'git', installPath: path.join(alias, 'ComfyUI') }
    expect(canDeleteFailedInstall(inst, [inst, nested])).toBe(false)
  })

  it('leaves an old attempt alone if the current build now points to it', async () => {
    const inst = build('installed')
    const previous = `${installPath}.failed-1`
    ownedFolder(previous, 'in use\n')
    fs.symlinkSync(previous, installPath, 'junction')

    await discardSetAsideInstalls(inst, async () => [])

    expect(mainPy()).toBe('in use\n')
  })

  it.each(['installed', 'failed', 'installing', 'updating', 'partial-delete'])(
    'deletes an earlier attempt and never puts it back over a build that is %s',
    async (status) => {
      ownedFolder(installPath, 'the build\n')
      ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')

      await discardSetAsideInstalls(build(status), async () => [])

      expect(mainPy()).toBe('the build\n')
      expect(siblings()).toEqual([])
      expect(h.updates).toEqual([])
    }
  )

  it('deletes every earlier attempt, including one that was only partly deleted', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')
    ownedFolder(path.join(root, 'ComfyUI Build.failed-2'), 'second attempt\n')
    fs.rmSync(path.join(root, 'ComfyUI Build.failed-1', 'ComfyUI'), { recursive: true })

    await discardSetAsideInstalls(build('failed'), async () => [])

    expect(siblings()).toEqual([])
  })

  it('never touches a folder that is not this build', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'not ours\n', 'someone-else')

    await discardSetAsideInstalls(build('failed'), async () => [])

    expect(siblings()).toEqual(['ComfyUI Build.failed-1'])
  })

  it('carries on with the next folder when one cannot be deleted', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'locked\n')
    ownedFolder(path.join(root, 'ComfyUI Build.failed-2'), 'second attempt\n')
    const rm = fs.promises.rm.bind(fs.promises)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const spy = vi.spyOn(fs.promises, 'rm').mockImplementation(async (target, options) => {
      if (String(target).includes('failed-1')) {
        throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' })
      }
      return rm(target, options)
    })

    try {
      await discardSetAsideInstalls(build('failed'), async () => [])
    } finally {
      spy.mockRestore()
      warn.mockRestore()
    }

    expect(siblings()).toEqual(['ComfyUI Build.failed-1'])
  })
})
