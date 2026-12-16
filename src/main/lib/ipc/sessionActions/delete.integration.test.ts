import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import { EventEmitter } from 'events'
import type { InstallationRecord } from '../../../installations'

const installationsStore = new Map<string, InstallationRecord>()

const h = vi.hoisted(() => {
  const clearStorageData = vi.fn(async () => {})
  const fromPartition = vi.fn((_partition: string) => ({ clearStorageData }))
  return { userDataDir: { value: '' }, clearStorageData, fromPartition }
})
const { clearStorageData, fromPartition } = h

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: (name: string) =>
      name === 'userData' || name === 'logs' ? h.userDataDir.value : os.tmpdir(),
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  session: { fromPartition: h.fromPartition },
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../../../settings', () => ({
  get: vi.fn((_key: string): unknown => undefined),
  set: vi.fn(async () => {}),
  getAll: vi.fn(() => ({})),
  getMirrorConfig: vi.fn(() => ({ pypiMirror: undefined, useChineseMirrors: false })),
  defaults: { modelsDirs: ['/unused'], inputDir: '/unused', outputDir: '/unused' }
}))

vi.mock('../../../installations', () => ({
  installationEvents: new EventEmitter(),
  list: vi.fn(async () => Array.from(installationsStore.values())),
  get: vi.fn(async (id: string) => installationsStore.get(id) ?? null),
  update: vi.fn(async (id: string, data: Record<string, unknown>) => {
    const cur = installationsStore.get(id)
    if (!cur) return null
    const next = { ...cur, ...data } as InstallationRecord
    installationsStore.set(id, next)
    return next
  }),
  remove: vi.fn(async (id: string) => {
    installationsStore.delete(id)
  })
}))

vi.mock('../../snapshots', () => ({
  saveSnapshot: vi.fn(async () => 'noop.json'),
  getSnapshotCount: vi.fn(async () => 0),
  deduplicatePreUpdateSnapshot: vi.fn(async () => false)
}))
vi.mock('../../../lib/pip', () => ({
  installFilteredRequirements: vi.fn(async () => 0)
}))

import { init } from '../../i18n'
import { formatDeleteStatus } from '../../delete'
import { handleDelete } from './delete'
import { saveInstallFailure } from '../../installFailureRecord'
import { MARKER_FILE, sweepOrphanPartitions } from '../shared'

function makeSender(): Electron.WebContents {
  return { isDestroyed: () => false, send: vi.fn() } as unknown as Electron.WebContents
}

function invokeDelete(id: string, inst: InstallationRecord, actionData?: Record<string, unknown>) {
  return handleDelete({
    event: { sender: makeSender() } as unknown as Electron.IpcMainInvokeEvent,
    installationId: id,
    inst,
    actionData
  })
}

function seedInstall(installPath: string, id: string): void {
  fs.mkdirSync(installPath, { recursive: true })
  fs.writeFileSync(path.join(installPath, MARKER_FILE), id)
  fs.mkdirSync(path.join(installPath, 'ComfyUI'), { recursive: true })
  fs.writeFileSync(path.join(installPath, 'ComfyUI', 'main.py'), '# stub\n')
}

function partitionDir(id: string): string {
  return path.join(h.userDataDir.value, 'Partitions', id)
}

describe('handleDelete browser-partition cleanup', () => {
  let tmpRoot: string

  beforeEach(() => {
    init('en')
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'delete-partition-'))
    h.userDataDir.value = path.join(tmpRoot, 'userData')
    fs.mkdirSync(h.userDataDir.value, { recursive: true })
    installationsStore.clear()
    clearStorageData.mockClear()
    fromPartition.mockClear()
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  it.each([
    ['en', 'The folder’s marker doesn’t match this build.', 'Forget'],
    ['zh', '文件夹标记与此构建不匹配', '忘记']
  ])(
    'preserves a folder owned by another build and explains how to forget it in %s',
    async (locale, reason, forget) => {
      init(locale)
      const installPath = path.join(tmpRoot, 'different-build')
      seedInstall(installPath, 'owner')
      const inst: InstallationRecord = {
        id: 'stale',
        name: 'Old copy',
        sourceId: 'standalone',
        createdAt: new Date(0).toISOString(),
        installPath,
        status: 'installed'
      }
      const result = await invokeDelete(inst.id, inst)
      expect(result.ok).toBe(false)
      expect(result.message).toContain(reason)
      expect(result.message).toContain(forget)
      expect(fs.readFileSync(path.join(installPath, MARKER_FILE), 'utf8')).toBe('owner')
    }
  )

  it('does not suggest Forget for a migrated build with a missing marker', async () => {
    init('zh')
    const inst: InstallationRecord = {
      id: 'migrated',
      name: 'Migrated',
      sourceId: 'standalone',
      createdAt: new Date(0).toISOString(),
      installPath: tmpRoot,
      adopted: true,
      status: 'installed'
    }
    const result = await invokeDelete(inst.id, inst)
    expect(result).toMatchObject({
      ok: false,
      message: expect.stringContaining('请先检查迁移后的构建文件夹')
    })
    expect(result.message).not.toContain('忘记')
    expect(fs.existsSync(tmpRoot)).toBe(true)
  })

  it('translates file counts and times without losing the unknown time estimate', () => {
    const progress = { deleted: 3, total: 8, percent: 37.5, elapsedSecs: 5, etaSecs: -1 }
    expect(formatDeleteStatus(progress)).toBe('Deleting… 3 / 8 · 5s elapsed · — remaining')
    init('zh')
    expect(formatDeleteStatus(progress)).toBe('正在删除… 3 / 8 · 已用时 5s · 剩余 —')
  })

  describe('deleting a failed fresh install', () => {
    const id = 'failed-build'
    let inst: InstallationRecord

    beforeEach(() => {
      inst = {
        id,
        name: 'failed',
        sourceId: 'standalone',
        installPath: path.join(tmpRoot, 'failed'),
        status: 'failed',
        createdAt: new Date(0).toISOString()
      }
      seedInstall(inst.installPath, id)
      installationsStore.set(id, inst)
      saveInstallFailure(id, {
        message: 'failed',
        steps: [],
        failedPhase: null,
        log: 'failed',
        at: 1
      })
    })

    it('deletes the confirmed folder and leaves neighboring builds alone', async () => {
      const other = path.join(tmpRoot, 'other')
      seedInstall(other, 'other')
      expect(await invokeDelete(id, inst, { failedInstallPath: inst.installPath })).toMatchObject({
        ok: true
      })
      expect(fs.existsSync(inst.installPath)).toBe(false)
      expect(fs.existsSync(path.join(other, 'ComfyUI', 'main.py'))).toBe(true)
      expect(installationsStore.has(id)).toBe(false)
    })

    it('protects a build added inside the folder after the confirmation opened', async () => {
      const previous = path.join(inst.installPath, 'previous')
      seedInstall(previous, 'tracked')
      installationsStore.set('previous', {
        ...inst,
        id: 'previous',
        status: 'installed',
        installPath: previous
      })

      expect(await invokeDelete(id, inst, { failedInstallPath: inst.installPath })).toMatchObject({
        ok: false
      })
      expect(fs.existsSync(path.join(previous, 'ComfyUI', 'main.py'))).toBe(true)
      expect(installationsStore.has(id)).toBe(true)
    })

    it.each([
      'tracked',
      'working',
      'recovered',
      'adopted',
      'changed path',
      'missing folder',
      'no confirmation'
    ])('refuses cleanup after the menu opens for a %s build', async (change) => {
      const { installPath } = inst
      if (change === 'tracked') fs.writeFileSync(path.join(installPath, MARKER_FILE), 'tracked')
      if (change === 'working') installationsStore.set(id, { ...inst, installedOnce: true })
      if (change === 'recovered') installationsStore.set(id, { ...inst, status: 'installed' })
      if (change === 'adopted') installationsStore.set(id, { ...inst, adopted: true })
      if (change === 'missing folder') fs.renameSync(installPath, installPath + '-moved')
      const failedInstallPath = change === 'changed path' ? installPath + '-old' : installPath
      const data = change === 'no confirmation' ? undefined : { failedInstallPath }
      expect(await invokeDelete(id, inst, data)).toMatchObject({ ok: false })
      expect(installationsStore.has(id)).toBe(true)
      if (change !== 'missing folder') expect(fs.existsSync(installPath)).toBe(true)
    })
  })

  it('removes the unique install partition dir and clears its session', async () => {
    const id = 'inst-unique'
    const installPath = path.join(tmpRoot, 'unique-install')
    seedInstall(installPath, id)
    fs.mkdirSync(partitionDir(id), { recursive: true })
    fs.writeFileSync(path.join(partitionDir(id), 'cookies.db'), 'x')

    const inst = {
      id,
      name: 'unique',
      sourceId: 'standalone',
      installPath,
      status: 'installed',
      browserPartition: 'unique',
      createdAt: new Date(0).toISOString()
    } as InstallationRecord
    installationsStore.set(id, inst)

    const result = await invokeDelete(id, inst)

    expect(result.ok).toBe(true)
    expect(fs.existsSync(installPath)).toBe(false)
    expect(fs.existsSync(partitionDir(id))).toBe(false)
    expect(fromPartition).toHaveBeenCalledWith(`persist:${id}`)
    expect(clearStorageData).toHaveBeenCalledTimes(1)
    expect(installationsStore.has(id)).toBe(false)
  })

  it('leaves the shared partition untouched and never clears a session', async () => {
    const id = 'inst-shared'
    const installPath = path.join(tmpRoot, 'shared-install')
    seedInstall(installPath, id)
    const sharedDir = partitionDir('shared')
    fs.mkdirSync(sharedDir, { recursive: true })
    fs.writeFileSync(path.join(sharedDir, 'cookies.db'), 'x')

    const inst = {
      id,
      name: 'shared',
      sourceId: 'standalone',
      installPath,
      status: 'installed',
      browserPartition: 'shared',
      createdAt: new Date(0).toISOString()
    } as InstallationRecord
    installationsStore.set(id, inst)

    const result = await invokeDelete(id, inst)

    expect(result.ok).toBe(true)
    expect(fs.existsSync(installPath)).toBe(false)
    expect(fs.existsSync(sharedDir)).toBe(true)
    expect(fromPartition).not.toHaveBeenCalled()
    expect(clearStorageData).not.toHaveBeenCalled()
    expect(installationsStore.has(id)).toBe(false)
  })

  it('removes a per-install partition dir even after the setting was toggled to shared', async () => {
    const id = 'inst-toggled'
    const installPath = path.join(tmpRoot, 'toggled-install')
    seedInstall(installPath, id)
    fs.mkdirSync(partitionDir(id), { recursive: true })
    fs.writeFileSync(path.join(partitionDir(id), 'cookies.db'), 'x')
    const sharedDir = partitionDir('shared')
    fs.mkdirSync(sharedDir, { recursive: true })

    const inst = {
      id,
      name: 'toggled',
      sourceId: 'standalone',
      installPath,
      status: 'installed',
      browserPartition: 'shared',
      createdAt: new Date(0).toISOString()
    } as InstallationRecord
    installationsStore.set(id, inst)

    const result = await invokeDelete(id, inst)

    expect(result.ok).toBe(true)
    expect(fs.existsSync(partitionDir(id))).toBe(false)
    expect(fs.existsSync(sharedDir)).toBe(true)
    expect(fromPartition).toHaveBeenCalledWith(`persist:${id}`)
    expect(installationsStore.has(id)).toBe(false)
  })

  it('still completes the delete when clearing the session storage fails', async () => {
    clearStorageData.mockRejectedValueOnce(new Error('session busy'))
    const id = 'inst-clear-fail'
    const installPath = path.join(tmpRoot, 'clear-fail-install')
    seedInstall(installPath, id)
    fs.mkdirSync(partitionDir(id), { recursive: true })

    const inst = {
      id,
      name: 'clear-fail',
      sourceId: 'standalone',
      installPath,
      status: 'installed',
      browserPartition: 'unique',
      createdAt: new Date(0).toISOString()
    } as InstallationRecord
    installationsStore.set(id, inst)

    const result = await invokeDelete(id, inst)

    expect(result.ok).toBe(true)
    expect(fs.existsSync(installPath)).toBe(false)
    expect(installationsStore.has(id)).toBe(false)
    expect(fs.existsSync(partitionDir(id))).toBe(false)
  })

  it('cleans up the unique partition even when the install dir is already gone', async () => {
    const id = 'inst-gone'
    const installPath = path.join(tmpRoot, 'missing-install')
    fs.mkdirSync(partitionDir(id), { recursive: true })

    const inst = {
      id,
      name: 'gone',
      sourceId: 'standalone',
      installPath,
      status: 'installed',
      browserPartition: 'unique',
      createdAt: new Date(0).toISOString()
    } as InstallationRecord
    installationsStore.set(id, inst)

    const result = await invokeDelete(id, inst)

    expect(result.ok).toBe(true)
    expect(fs.existsSync(partitionDir(id))).toBe(false)
    expect(fromPartition).toHaveBeenCalledWith(`persist:${id}`)
    expect(installationsStore.has(id)).toBe(false)
  })
})

describe('sweepOrphanPartitions', () => {
  let tmpRoot: string

  beforeEach(() => {
    init('en')
    tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-partition-'))
    h.userDataDir.value = path.join(tmpRoot, 'userData')
    fs.mkdirSync(path.join(h.userDataDir.value, 'Partitions'), { recursive: true })
  })

  afterEach(() => {
    fs.rmSync(tmpRoot, { recursive: true, force: true })
  })

  function seedPartition(name: string): void {
    const d = partitionDir(name)
    fs.mkdirSync(d, { recursive: true })
    fs.writeFileSync(path.join(d, 'data.txt'), 'x')
  }

  it('removes orphan per-install partitions but keeps known ones, shared, and non-install dirs', () => {
    seedPartition('inst-keep-1')
    seedPartition('inst-keep-2')
    seedPartition('inst-orphan-1')
    seedPartition('inst-orphan-2')
    seedPartition('shared')
    seedPartition('some-other-session')

    sweepOrphanPartitions(new Set(['inst-keep-1', 'inst-keep-2']))

    expect(fs.existsSync(partitionDir('inst-keep-1'))).toBe(true)
    expect(fs.existsSync(partitionDir('inst-keep-2'))).toBe(true)
    expect(fs.existsSync(partitionDir('inst-orphan-1'))).toBe(false)
    expect(fs.existsSync(partitionDir('inst-orphan-2'))).toBe(false)
    expect(fs.existsSync(partitionDir('shared'))).toBe(true)
    expect(fs.existsSync(partitionDir('some-other-session'))).toBe(true)
  })

  it('is a no-op when there is no Partitions directory', () => {
    fs.rmSync(path.join(h.userDataDir.value, 'Partitions'), { recursive: true, force: true })
    expect(() => sweepOrphanPartitions(new Set())).not.toThrow()
  })
})
