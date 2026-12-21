import { describe, expect, it, vi } from 'vitest'
import { EventEmitter } from 'events'
import os from 'os'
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

import { enrichInstallationsForRenderer } from './registerInstallationHandlers'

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
