import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InstallationRecord } from '../installations'
import type { InstallFailure } from '../../types/ipc'

const h = vi.hoisted(() => ({
  saved: null as InstallFailure | null,
  updates: [] as Array<{ id: string; data: Record<string, unknown> }>
}))

vi.mock('../installations', () => ({
  update: vi.fn(async (id: string, data: Record<string, unknown>) => {
    h.updates.push({ id, data })
    return null
  })
}))

vi.mock('./installFailureRecord', () => ({
  readInstallFailure: vi.fn(() => h.saved)
}))

import { finishInterruptedRetry } from './installRetryRecovery'
import { INSTALL_MARKER_FILE } from './installMarker'

const SAVED: InstallFailure = { message: 'm', steps: [], failedPhase: null, log: '', at: 0 }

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

beforeEach(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'retry-recovery-')))
  installPath = path.join(root, 'ComfyUI Build')
  h.saved = SAVED
  h.updates = []
})

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

describe('finishInterruptedRetry', () => {
  it('puts the first attempt back when Desktop quit while trying again', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')
    ownedFolder(installPath, 'half-done retry\n')

    expect(await finishInterruptedRetry(build('installing'))).toBe(true)

    expect(fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf-8')).toBe(
      'first attempt\n'
    )
    expect(h.updates).toEqual([{ id: 'build-1', data: { status: 'failed' } }])
    await vi.waitFor(() => expect(siblings()).toEqual([]))
  })

  it('puts the first attempt back when the retry had not created the folder yet', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')

    expect(await finishInterruptedRetry(build('installing'))).toBe(true)

    expect(fs.existsSync(path.join(installPath, 'ComfyUI', 'main.py'))).toBe(true)
  })

  it('finishes putting the first attempt back for a build already marked failed', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')
    ownedFolder(installPath, 'retry\n')

    expect(await finishInterruptedRetry(build('failed'))).toBe(true)

    expect(fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf-8')).toBe(
      'first attempt\n'
    )
    expect(h.updates).toEqual([])
  })

  it('clears an earlier attempt left behind after a retry that worked', async () => {
    ownedFolder(installPath, 'working\n')
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'first attempt\n')

    expect(await finishInterruptedRetry(build('installed'))).toBe(false)

    expect(fs.readFileSync(path.join(installPath, 'ComfyUI', 'main.py'), 'utf-8')).toBe('working\n')
    expect(h.updates).toEqual([])
    await vi.waitFor(() => expect(siblings()).toEqual([]))
  })

  it('shows a retry that never got a folder as failed again instead of hiding it', async () => {
    expect(await finishInterruptedRetry(build('installing'))).toBe(true)
    expect(h.updates).toEqual([{ id: 'build-1', data: { status: 'failed' } }])
  })

  it('leaves an ordinary interrupted install alone', async () => {
    h.saved = null
    ownedFolder(installPath, 'half-done\n')

    expect(await finishInterruptedRetry(build('installing'))).toBe(false)
    expect(h.updates).toEqual([])
  })

  it('never touches a folder that is not this build', async () => {
    ownedFolder(path.join(root, 'ComfyUI Build.failed-1'), 'not ours\n', 'someone-else')

    expect(await finishInterruptedRetry(build('failed'))).toBe(false)
    expect(siblings()).toEqual(['ComfyUI Build.failed-1'])
  })
})
