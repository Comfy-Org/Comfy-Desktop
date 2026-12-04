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

import { installSucceededResult, snapshotRestoreFailureResult } from './shared'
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

describe('installSucceededResult', () => {
  it('succeeds without a message when nothing failed', () => {
    vi.mocked(appendLog).mockClear()
    expect(installSucceededResult('install-1', [])).toEqual({ ok: true })
    expect(appendLog).not.toHaveBeenCalled()
  })

  it('succeeds with a message that lists every custom node that failed', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const result = installSucceededResult('install-1', [
        'Broken Pack: install.py failed (exit 2)',
        'Other Pack: git clone failed (exit 128)'
      ])
      expect(result.ok).toBe(true)
      expect(result.message).toContain('standalone.customNodesFailedAfterInstall')
      expect(result.message).toContain('Broken Pack: install.py failed (exit 2)')
      expect(result.message).toContain('Other Pack: git clone failed (exit 128)')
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
