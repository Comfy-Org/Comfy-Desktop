import { beforeEach, describe, expect, it, vi } from 'vitest'
import { init } from './i18n'

const mocks = vi.hoisted(() => {
  const loadHandlers = new Map<string, () => void>()
  const webContents = {
    getURL: vi.fn(() => ''),
    once: vi.fn((event: string, handler: () => void) => {
      loadHandlers.set(event, handler)
    }),
    executeJavaScript: vi.fn(async () => {})
  }
  const window = {
    webContents,
    isDestroyed: vi.fn(() => false),
    focus: vi.fn(),
    on: vi.fn(),
    loadURL: vi.fn(async (url: string) => {
      webContents.getURL.mockReturnValue(url)
    }),
    setTitle: vi.fn(),
    destroy: vi.fn()
  }
  return {
    BrowserWindow: vi.fn(function () {
      return window
    }),
    getInstallation: vi.fn(),
    loadHandlers,
    window
  }
})

vi.mock('electron', () => ({ BrowserWindow: mocks.BrowserWindow }))
vi.mock('../installations', () => ({ get: mocks.getInstallation }))

import {
  closeAllLogsPopouts,
  findLogsPopoutInstallationIdBySender,
  openLogsPopout
} from './logsPopoutWindow'

describe('logsPopoutWindow', () => {
  beforeEach(() => {
    init('en')
    closeAllLogsPopouts()
    vi.clearAllMocks()
    mocks.loadHandlers.clear()
    mocks.window.isDestroyed.mockReturnValue(false)
  })

  it('keeps installation names out of the logs window HTML', async () => {
    const name = '</title><script>window.pwned = 1</script>'
    mocks.getInstallation.mockResolvedValue({ name })

    await openLogsPopout('install-a')

    const url = mocks.window.loadURL.mock.calls[0]?.[0]
    if (!url) throw new Error('Expected logs popout URL')
    const html = decodeURIComponent(url.slice(url.indexOf(',') + 1))
    expect(html).toContain('<title>Comfy logs</title>')
    expect(html).not.toContain(name)
  })

  it('keeps the original logs document valid across a switch and reopens in Chinese', async () => {
    mocks.getInstallation.mockResolvedValue({ name: 'Build 1' })
    await openLogsPopout('install-a')
    init('zh')
    const contents = mocks.window.webContents
    expect(findLogsPopoutInstallationIdBySender(contents as never)).toBe('install-a')
    closeAllLogsPopouts()
    await openLogsPopout('install-a')
    const html = decodeURIComponent(contents.getURL())
    expect(html).toContain('lang="zh"')
    expect(html).toContain('<title>Comfy 日志</title>')
    mocks.loadHandlers.get('did-finish-load')?.()
    expect(mocks.window.setTitle).toHaveBeenCalledWith('Comfy 日志 · Build 1')
    expect(findLogsPopoutInstallationIdBySender(contents as never)).toBe('install-a')
  })

  it('only gives the original document in the registered window its own installation', async () => {
    await openLogsPopout('install-a')
    const contents = mocks.window.webContents
    expect(findLogsPopoutInstallationIdBySender(contents as never)).toBe('install-a')
    contents.getURL.mockReturnValue('data:text/html,other')
    mocks.loadHandlers.get('did-finish-load')?.()
    expect(findLogsPopoutInstallationIdBySender(contents as never)).toBeNull()
    expect(contents.executeJavaScript).not.toHaveBeenCalled()
  })

  it('shows the build name in the window title once the page loads', async () => {
    mocks.getInstallation.mockResolvedValue({ name: 'My build' })

    await openLogsPopout('install-a')
    mocks.loadHandlers.get('did-finish-load')?.()

    expect(mocks.window.setTitle).toHaveBeenCalledWith('Comfy logs · My build')
  })
})
