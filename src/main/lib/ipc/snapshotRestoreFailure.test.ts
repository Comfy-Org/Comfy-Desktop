import { describe, expect, it, vi } from 'vitest'

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {},
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [] },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../i18n', () => ({
  t: (key: string, params?: Record<string, unknown>) =>
    params ? `${key}:${JSON.stringify(params)}` : key
}))

vi.mock('../logsBroadcast', () => ({
  appendLog: vi.fn(() => {
    throw new Error('disk full')
  })
}))

import { finishedInstallResult, snapshotRestoreFailureResult } from './shared'
import { appendLog } from '../logsBroadcast'

describe('snapshotRestoreFailureResult', () => {
  it('returns the failure result even when the diagnostic log write throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const result = snapshotRestoreFailureResult('install-1', 'restore exploded')
      expect(appendLog).toHaveBeenCalled()
      expect(result.ok).toBe(false)
      expect(result.message).toContain('restore exploded')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('finishedInstallResult', () => {
  it('succeeds without a message when nothing failed', () => {
    vi.mocked(appendLog).mockClear()
    expect(finishedInstallResult('install-1', null, [])).toEqual({ ok: true })
    expect(appendLog).not.toHaveBeenCalled()
  })

  it('fails with a message that lists every custom node that failed, so the progress screen shows it', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const result = finishedInstallResult('install-1', null, [
        'Broken Pack: install.py failed (exit 2)',
        'Other Pack: git clone failed (exit 128)'
      ])
      expect(result.ok).toBe(false)
      expect(result.message).toContain('standalone.customNodesFailedAfterInstall')
      expect(result.message).toContain('Broken Pack: install.py failed (exit 2)')
      expect(result.message).toContain('Other Pack: git clone failed (exit 128)')
    } finally {
      warn.mockRestore()
    }
  })

  it('reports a failed snapshot restore together with the custom nodes that failed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const result = finishedInstallResult('install-1', 'restore exploded', [
        'Broken Pack: install.py failed (exit 2)'
      ])
      expect(result.ok).toBe(false)
      expect(result.message).toContain('standalone.snapshotRestoreAfterInstallFailed')
      expect(result.message).toContain('Broken Pack: install.py failed (exit 2)')
    } finally {
      warn.mockRestore()
    }
  })
})

describe('snapshotRestoreFailureResult with custom nodes that failed', () => {
  it('keeps the failed custom nodes in the failure message', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const result = snapshotRestoreFailureResult('install-1', 'restore exploded', [
        'Broken Pack: install.py failed (exit 2)'
      ])
      expect(result.ok).toBe(false)
      expect(result.message).toContain('restore exploded')
      expect(result.message).toContain('Broken Pack: install.py failed (exit 2)')
    } finally {
      warn.mockRestore()
    }
  })
})
