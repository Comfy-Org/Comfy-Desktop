import { beforeEach, describe, expect, it, vi } from 'vitest'

type IpcHandler = (event: { sender: object }, ...args: unknown[]) => unknown

const mocks = vi.hoisted(() => ({
  handlers: new Map<string, IpcHandler>(),
  findEntryByComfySender: vi.fn(),
  isTitlePopupSender: vi.fn(),
  isPanelSender: vi.fn(),
  findTerminalPopoutInstallationIdBySender: vi.fn(),
  openTerminalPopout: vi.fn(),
  subscribeTerminal: vi.fn(),
  unsubscribeTerminal: vi.fn(),
  writeTerminal: vi.fn(),
  resizeTerminal: vi.fn(),
  restartTerminal: vi.fn(),
  getTerminalRestore: vi.fn()
}))

vi.mock('electron', () => ({
  ipcMain: {
    handle: vi.fn((channel: string, handler: IpcHandler) => {
      mocks.handlers.set(channel, handler)
    })
  }
}))

vi.mock('../../popups/titlePopup', () => ({
  isTitlePopupSender: mocks.isTitlePopupSender
}))

vi.mock('../../host/registry', () => ({
  findEntryByComfySender: mocks.findEntryByComfySender,
  findEntryByTitleBarSender: () => null,
  isPanelSender: mocks.isPanelSender
}))
vi.mock('../../apps/appsPages', () => ({ isAppsPageSender: () => false }))
vi.mock('../embeddedSession', () => ({ isTrustedSender: () => false }))
vi.mock('../logsPopoutWindow', () => ({ findLogsPopoutInstallationIdBySender: () => null }))

vi.mock('../terminalPopoutWindow', () => ({
  findTerminalPopoutInstallationIdBySender: mocks.findTerminalPopoutInstallationIdBySender,
  openTerminalPopout: mocks.openTerminalPopout
}))

vi.mock('../terminal', () => ({
  subscribeTerminal: mocks.subscribeTerminal,
  unsubscribeTerminal: mocks.unsubscribeTerminal,
  writeTerminal: mocks.writeTerminal,
  resizeTerminal: mocks.resizeTerminal,
  restartTerminal: mocks.restartTerminal,
  getTerminalRestore: mocks.getTerminalRestore
}))

import { registerTerminalHandlers } from './registerTerminalHandlers'

function getHandler(channel: string): IpcHandler {
  const handler = mocks.handlers.get(channel)
  expect(handler).toBeDefined()
  return handler!
}

describe('registerTerminalHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.handlers.clear()
    mocks.findEntryByComfySender.mockReturnValue(null)
    mocks.isTitlePopupSender.mockReturnValue(false)
    mocks.isPanelSender.mockReturnValue(false)
    mocks.findTerminalPopoutInstallationIdBySender.mockReturnValue(null)
    registerTerminalHandlers()
  })

  it('lets a window panel reach the terminal of the build it names', async () => {
    mocks.isPanelSender.mockReturnValue(true)
    const event = { sender: {} }

    await getHandler('terminal-subscribe')(event, 'inst-a')

    expect(mocks.subscribeTerminal).toHaveBeenCalledWith('inst-a', event.sender)
  })

  it.each(['panel', 'comfyTitlePopup'] as const)(
    'denies terminal access to preview %s',
    async (entry) => {
      const { changeShellRenderer, loadShellRenderer } = await import('../../shellPreview/renderer')
      const sender = {
        isDestroyed: () => false,
        once: vi.fn(),
        on: vi.fn(),
        loadFile: vi.fn().mockResolvedValue(undefined)
      }
      mocks.isPanelSender.mockReturnValue(entry === 'panel')
      mocks.isTitlePopupSender.mockReturnValue(entry === 'comfyTitlePopup')
      await changeShellRenderer('/preview', async () => {})
      await loadShellRenderer(sender as unknown as Parameters<typeof loadShellRenderer>[0], entry)
      await getHandler('terminal-write')({ sender }, 'inst-a', 'pwd')
      await getHandler('terminal-subscribe')({ sender }, 'inst-a')
      expect(mocks.writeTerminal).not.toHaveBeenCalled()
      expect(mocks.subscribeTerminal).not.toHaveBeenCalled()
      await changeShellRenderer(undefined)
      await getHandler('terminal-write')({ sender }, 'inst-a', 'pwd')
      expect(mocks.writeTerminal).toHaveBeenCalledOnce()
    }
  )

  it('rejects PTY access from an untrusted sender with an explicit installation', async () => {
    const event = { sender: {} }

    await getHandler('terminal-write')(event, 'inst-a', 'whoami\r')
    await getHandler('terminal-unsubscribe')(event, 'inst-a')
    await getHandler('terminal-resize')(event, 'inst-a', 120, 40)
    const subscribeRestore = await getHandler('terminal-subscribe')(event, 'inst-a')
    const restartRestore = await getHandler('terminal-restart')(event, 'inst-a')
    const restore = await getHandler('terminal-restore')(event, 'inst-a')
    await getHandler('terminal-popout-open')(event, 'inst-a')
    await getHandler('desktop2-open-terminal-popout')(event, 'inst-a')

    expect(mocks.writeTerminal).not.toHaveBeenCalled()
    expect(mocks.unsubscribeTerminal).not.toHaveBeenCalled()
    expect(mocks.resizeTerminal).not.toHaveBeenCalled()
    expect(mocks.subscribeTerminal).not.toHaveBeenCalled()
    expect(mocks.restartTerminal).not.toHaveBeenCalled()
    expect(mocks.getTerminalRestore).not.toHaveBeenCalled()
    expect(mocks.openTerminalPopout).not.toHaveBeenCalled()
    const emptyRestore = {
      buffer: [],
      size: { cols: 80, rows: 30 },
      exited: true
    }
    expect(subscribeRestore).toEqual(emptyRestore)
    expect(restartRestore).toEqual(emptyRestore)
    expect(restore).toEqual(emptyRestore)
  })

  function comfyViewShowing(url: string): { sender: object; senderFrame: object } {
    const mainFrame = { processId: 3, routingId: 1, url }
    return { sender: { mainFrame }, senderFrame: mainFrame }
  }

  it('opens a popout bound to the local installation resolved by main', async () => {
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'inst-a',
      comfyUrl: 'http://127.0.0.1:8188',
      sourceCategory: 'local'
    })

    await getHandler('desktop2-open-terminal-popout')(
      comfyViewShowing('http://127.0.0.1:8188/'),
      'inst-b'
    )

    expect(mocks.openTerminalPopout).toHaveBeenCalledWith('inst-a')
  })

  it('opens no popout for a Remote Connection', async () => {
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'inst-a',
      comfyUrl: 'https://comfy.example',
      sourceCategory: 'remote'
    })

    await getHandler('desktop2-open-terminal-popout')(
      comfyViewShowing('https://comfy.example'),
      'inst-a'
    )
    expect(mocks.openTerminalPopout).not.toHaveBeenCalled()
  })

  it('opens no popout for a page from another site in the ComfyUI view', async () => {
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'inst-a',
      comfyUrl: 'http://127.0.0.1:8188',
      sourceCategory: 'local'
    })

    await getHandler('desktop2-open-terminal-popout')(
      comfyViewShowing('https://elsewhere.example.test/')
    )

    expect(mocks.openTerminalPopout).not.toHaveBeenCalled()
  })

  it('allows the trusted title popup to operate on its selected installation', async () => {
    const event = { sender: {} }
    mocks.isTitlePopupSender.mockReturnValue(true)

    await getHandler('terminal-write')(event, 'inst-a', 'pwd\r')

    expect(mocks.writeTerminal).toHaveBeenCalledWith('inst-a', 'pwd\r')
  })

  it('binds a terminal popout to the installation registered by main', async () => {
    const event = { sender: {} }
    mocks.findTerminalPopoutInstallationIdBySender.mockReturnValue('inst-a')

    await getHandler('terminal-resize')(event, null, 120, 40)

    expect(mocks.resizeTerminal).toHaveBeenCalledWith('inst-a', 120, 40)
  })

  it('rejects a popout request for a different installation', async () => {
    const event = { sender: {} }
    mocks.findTerminalPopoutInstallationIdBySender.mockReturnValue('inst-a')

    await getHandler('terminal-write')(event, 'inst-b', 'pwd\r')

    expect(mocks.writeTerminal).not.toHaveBeenCalled()
  })
})
