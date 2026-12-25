import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import { ipcMain } from 'electron'
import { promises as fs, mkdirSync, mkdtempDisposableSync, writeFileSync } from 'fs'
import os from 'os'
import path from 'path'
import * as installations from '../../installations'
import type { InstallationRecord } from '../../installations'
import type * as InstallFailureRecordModule from '../installFailureRecord'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => os.tmpdir(),
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  session: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../i18n', () => ({
  t: (key: string) => key,
  init: vi.fn(),
  getMessages: () => ({}),
  getLocale: () => 'en',
  getAvailableLocales: () => []
}))

vi.mock('../../settings', () => ({
  get: vi.fn(() => undefined),
  set: vi.fn(async () => {}),
  getAll: vi.fn(() => ({})),
  getMirrorConfig: vi.fn(() => ({ pypiMirror: undefined, useChineseMirrors: false })),
  defaults: { modelsDirs: ['/unused'], inputDir: '/unused', outputDir: '/unused' }
}))

vi.mock('../../installations', () => ({
  installationEvents: new EventEmitter(),
  CLOUD_SOURCE_ID: 'cloud',
  list: vi.fn(async () => []),
  get: vi.fn(async () => null),
  update: vi.fn(async () => null),
  remove: vi.fn(async () => {})
}))

vi.mock('../installFailureRecord', async (importOriginal) => ({
  ...(await importOriginal<typeof InstallFailureRecordModule>()),
  hasInstallFailure: vi.fn((id: string) => id === 'retryable' || id === 'interrupted'),
  readInstallFailure: vi.fn((id: string) => ({ interrupted: id === 'interrupted' }))
}))

import { gitSource } from '../../sources/git'
import * as broadcast from './broadcast'
import { refreshInstallDirStates } from './shared'
import {
  enrichInstallationsForRenderer,
  registerInstallationHandlers
} from './registerInstallationHandlers'

function installation(id: string, sourceId: string): InstallationRecord {
  return {
    id,
    name: id,
    sourceId,
    installPath: `/installs/${id}`,
    status: 'installed',
    createdAt: '2026-11-01T00:00:00Z'
  }
}

describe('enrichInstallationsForRenderer', () => {
  it('refreshes the Git list and open details after an external checkout without editing the saved build', async () => {
    using repo = mkdtempDisposableSync(path.join(os.tmpdir(), 'tracked-git-'))
    const git = path.join(repo.path, '.git')
    const head = path.join(git, 'HEAD')
    const heads = path.join(git, 'refs', 'heads')
    const topic = path.join(heads, 'feature', 'nodes')
    const first = 'a'.repeat(40)
    const second = 'b'.repeat(40)
    mkdirSync(path.dirname(topic), { recursive: true })
    writeFileSync(head, 'ref: refs/heads/main\n')
    writeFileSync(path.join(heads, 'main'), first)
    const build = {
      ...installation('tracked-git', 'git'),
      installPath: repo.path,
      ...(await gitSource.probeInstallation(repo.path)),
      repo: 'https://example.org/ComfyUI'
    }
    const refresh = async () => {
      vi.mocked(installations.list).mockResolvedValueOnce([build])
      await refreshInstallDirStates()
    }
    await refresh()
    registerInstallationHandlers()
    const getDetails = vi
      .mocked(ipcMain.handle)
      .mock.calls.find(([name]) => name === 'get-detail-sections')![1]
    using send = vi.spyOn(broadcast, '_broadcastToRenderer')
    const expectCheckout = async (branch: string, commit: string) => {
      send.mockClear()
      await refresh()
      expect(send).toHaveBeenCalledWith('installations-changed', {})
      await refresh()
      expect(send).toHaveBeenCalledTimes(1)
      expect(enrichInstallationsForRenderer([build]).enriched[0]).toMatchObject({
        branch,
        commit,
        version: commit.slice(0, 8),
        listPreview: branch ? `${build.repo} (${branch})` : build.repo
      })
      vi.mocked(installations.get).mockResolvedValueOnce(build)
      const sections = await getDetails({} as Electron.IpcMainInvokeEvent, build.id)
      expect(sections).toContainEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            { label: 'git.branch', value: branch || '—' },
            { label: 'git.commit', value: commit }
          ])
        })
      )
    }

    writeFileSync(topic, first)
    writeFileSync(head, 'ref: refs/heads/feature/nodes\n')
    await expectCheckout('feature/nodes', first)
    writeFileSync(topic, second)
    await expectCheckout('feature/nodes', second)
    writeFileSync(head, first)
    await expectCheckout('', first)
    expect(build).toMatchObject({ branch: 'main', commit: first })
  })

  it('publishes other builds while one checkout is stalled and keeps just one read open for that checkout', async () => {
    const local = installation('local', 'git')
    const second = installation('another', 'git')
    const remote = installation('slow', 'git')
    const checkout = { branch: 'main', commit: 'a'.repeat(40), version: 'aaaaaaaa' }
    const slow = Promise.withResolvers<typeof checkout>()
    let current = checkout
    const list = vi.mocked(installations.list).mockResolvedValue([local, second, remote])
    using probe = vi
      .spyOn(gitSource, 'currentRevision')
      .mockImplementation(async (dir) => (dir === remote.installPath ? slow.promise : current))
    using send = vi.spyOn(broadcast, '_broadcastToRenderer')
    vi.useFakeTimers()
    try {
      const first = refreshInstallDirStates()
      await vi.advanceTimersByTimeAsync(100)
      expect(send).toHaveBeenCalledWith('installations-changed', {})
      expect(enrichInstallationsForRenderer([local]).enriched[0]).toMatchObject(checkout)
      expect(send).toHaveBeenCalledTimes(1)
      current = { ...checkout, branch: 'topic' }
      const next = refreshInstallDirStates()
      await vi.advanceTimersByTimeAsync(100)
      await next
      expect(send).toHaveBeenCalledTimes(2)
      for (const row of enrichInstallationsForRenderer([local, second]).enriched) {
        expect(row).toMatchObject(current)
      }
      await vi.runAllTimersAsync()
      await first
      for (let i = 0; i < 3; i++) {
        const refresh = refreshInstallDirStates()
        await vi.runAllTimersAsync()
        await refresh
      }
      expect(probe.mock.calls.filter(([dir]) => dir === remote.installPath)).toHaveLength(1)
      slow.resolve(checkout)
      await vi.advanceTimersByTimeAsync(100)
      expect(enrichInstallationsForRenderer([remote]).enriched[0]).toMatchObject(checkout)
      expect(send).toHaveBeenCalledTimes(3)
    } finally {
      slow.resolve(checkout)
      await vi.runOnlyPendingTimersAsync()
      vi.useRealTimers()
      list.mockReset()
    }
  })

  it('discards the old read if a build moves while its folder is still opening', async () => {
    const old = installation('moved', 'git')
    const moved = { ...old, installPath: '/local/build' }
    const before = { branch: 'old', commit: 'a'.repeat(40), version: 'aaaaaaaa' }
    const after = { branch: 'new', commit: 'b'.repeat(40), version: 'bbbbbbbb' }
    const pending = Promise.withResolvers<typeof before>()
    using probe = vi
      .spyOn(gitSource, 'currentRevision')
      .mockResolvedValueOnce(before)
      .mockReturnValueOnce(pending.promise)
      .mockResolvedValueOnce(after)
    vi.mocked(installations.list)
      .mockResolvedValueOnce([old])
      .mockResolvedValueOnce([old])
      .mockResolvedValueOnce([moved])
    await refreshInstallDirStates()
    expect(enrichInstallationsForRenderer([moved]).enriched[0]).not.toHaveProperty('branch')
    const inFlight = refreshInstallDirStates()
    await vi.waitFor(() => expect(probe).toHaveBeenCalledTimes(2))
    using send = vi.spyOn(broadcast, '_broadcastToRenderer')
    await refreshInstallDirStates()
    pending.resolve(before)
    await inFlight
    expect(send).toHaveBeenCalledTimes(1)
    expect(enrichInstallationsForRenderer([moved]).enriched[0]).toMatchObject(after)
  })

  it('times out a disconnected managed folder once and notices when it comes back', async () => {
    const build = installation('managed', 'comfybuilder')
    const firstRead = Promise.withResolvers<[]>()
    using read = vi
      .spyOn(fs, 'readdir')
      .mockReturnValueOnce(firstRead.promise)
      .mockResolvedValue([])
    const row = () => enrichInstallationsForRenderer([build]).enriched[0]
    async function refresh() {
      vi.mocked(installations.list).mockResolvedValueOnce([build])
      const check = refreshInstallDirStates()
      await vi.runAllTimersAsync()
      await check
    }
    vi.useFakeTimers()
    try {
      await refresh()
      await refresh()
      expect(row()).toMatchObject({ statusTag: { label: 'errors.installDirNotFoundTag' } })
      expect(read).toHaveBeenCalledTimes(1)
      firstRead.resolve([])
      await vi.advanceTimersByTimeAsync(100)
      expect(row()).not.toHaveProperty('statusTag')
      await refresh()
      expect(read).toHaveBeenCalledTimes(2)
      expect(row()).not.toHaveProperty('statusTag')
    } finally {
      firstRead.resolve([])
      vi.useRealTimers()
    }
  })

  it('tells the page which builds save to an output folder Desktop can list', () => {
    const { enriched } = enrichInstallationsForRenderer([
      installation('standalone', 'standalone'),
      installation('from-a-build', 'comfybuilder'),
      installation('old-desktop', 'desktop'),
      installation('cloud', 'cloud'),
      installation('server', 'remote')
    ])

    expect(Object.fromEntries(enriched.map((inst) => [inst.id, inst.hasOutputFolder]))).toEqual({
      standalone: true,
      'from-a-build': true,
      'old-desktop': false,
      cloud: false,
      server: false
    })
  })

  it('marks a failed build that can be tried again, and tells the others to reinstall', () => {
    const { enriched } = enrichInstallationsForRenderer([
      { ...installation('retryable', 'standalone'), status: 'failed' },
      { ...installation('older', 'standalone'), status: 'failed' },
      { ...installation('retryable', 'standalone'), status: 'failed', installedOnce: true }
    ])
    const [retryable, older, workedOnce] = enriched

    expect(retryable).toMatchObject({
      installFailureSaved: true,
      statusTag: { style: 'danger', detail: 'errors.installFailedRetryDetail' }
    })
    expect(older).not.toHaveProperty('installFailureSaved')
    expect(older).toMatchObject({ statusTag: { detail: 'errors.installFailedDetail' } })
    expect(workedOnce, 'a build that installed once is never offered Try again').not.toHaveProperty(
      'installFailureSaved'
    )
    expect(workedOnce).toMatchObject({ statusTag: { detail: 'errors.installFailedDetail' } })
  })

  it('says the install was interrupted when Desktop closed during it, and still offers Try again', () => {
    const { enriched } = enrichInstallationsForRenderer([
      { ...installation('interrupted', 'standalone'), status: 'failed' }
    ])

    expect(enriched[0]).toMatchObject({
      installFailureSaved: true,
      statusTag: {
        style: 'danger',
        label: 'errors.installInterrupted',
        detail: 'errors.installInterruptedDetail'
      }
    })
  })
})
