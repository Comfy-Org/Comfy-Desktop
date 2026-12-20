import { beforeEach, describe, expect, it, vi } from 'vitest'

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  findEntryByComfySender: vi.fn(),
  getInstallation: vi.fn(),
  getMirrorConfig: vi.fn(),
  ensureLocalMcpTools: vi.fn()
}))

vi.mock('electron', () => ({ ipcMain: { handle: mocks.handle, on: vi.fn() } }))
vi.mock('../../host/registry', () => ({ findEntryByComfySender: mocks.findEntryByComfySender }))
vi.mock('../../installations', () => ({ get: mocks.getInstallation }))
vi.mock('../../settings', () => ({ getMirrorConfig: mocks.getMirrorConfig }))
vi.mock('../localMcpTools', () => ({ ensureLocalMcpTools: mocks.ensureLocalMcpTools }))
vi.mock('./comfyBridge', () => ({
  handleBridge: (channel: string, _refusal: unknown, handler: (event: unknown) => unknown) =>
    mocks.handle(channel, handler)
}))

import { registerLocalMcpHandlers } from './registerLocalMcpHandlers'

const tools = { comfyMcp: '/venv/bin/comfy-mcp', comfy: '/venv/bin/comfy' }

function getLocalMcpTools(): (event: { sender: unknown }) => Promise<unknown> {
  registerLocalMcpHandlers()
  const call = mocks.handle.mock.calls.find(([name]) => name === 'desktop2-get-local-mcp-tools')
  expect(call).toBeDefined()
  return call![1]
}

describe('registerLocalMcpHandlers', () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.getMirrorConfig.mockReturnValue({ useChineseMirrors: true })
    mocks.ensureLocalMcpTools.mockResolvedValue(tools)
  })

  it('installs the tools for the local install shown to the caller', async () => {
    const installation = { id: 'install-a', installPath: '/install' }
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'install-a',
      sourceCategory: 'local'
    })
    mocks.getInstallation.mockResolvedValue(installation)

    await expect(getLocalMcpTools()({ sender: {} })).resolves.toEqual(tools)
    expect(mocks.ensureLocalMcpTools).toHaveBeenCalledWith(installation, {
      useChineseMirrors: true
    })
  })

  it.each(['cloud', 'remote'])('returns null for a %s install', async (sourceCategory) => {
    mocks.findEntryByComfySender.mockReturnValue({ installationId: 'install-a', sourceCategory })

    await expect(getLocalMcpTools()({ sender: {} })).resolves.toBeNull()
    expect(mocks.ensureLocalMcpTools).not.toHaveBeenCalled()
  })

  it('returns null when the install record is gone', async () => {
    mocks.findEntryByComfySender.mockReturnValue({
      installationId: 'install-a',
      sourceCategory: 'local'
    })
    mocks.getInstallation.mockResolvedValue(null)

    await expect(getLocalMcpTools()({ sender: {} })).resolves.toBeNull()
  })
})
