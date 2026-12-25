import { EventEmitter } from 'node:events'
import type { ElectronApplication } from '@playwright/test'
import { expect, it, vi } from 'vitest'
import { panelPage } from './cdpPages'

it('retries a DOM lookup when navigation replaces the frame before it replies', async () => {
  const frame = vi.fn().mockResolvedValue(true)
  const page = Object.assign(new EventEmitter(), {
    id: 1,
    isDestroyed: () => false,
    getURL: () => 'file:///panel.html',
    mainFrame: { executeJavaScript: frame }
  })
  const electron = {
    BrowserWindow: { getAllWindows: () => [] },
    webContents: { getAllWebContents: () => [page], fromId: () => page }
  }
  const app = {
    evaluate: (run: (api: typeof electron, arg: unknown) => unknown, arg: unknown) =>
      run(electron, arg)
  } as unknown as ElectronApplication
  frame.mockImplementationOnce(() => {
    page.emit('did-navigate')
    return new Promise(() => {})
  })

  await expect(panelPage(app).exists('.panel-shell')).resolves.toBe(true)
  expect(frame).toHaveBeenCalledTimes(2)
  expect(page.listenerCount('did-navigate')).toBe(0)
  expect(page.listenerCount('destroyed')).toBe(0)
})
