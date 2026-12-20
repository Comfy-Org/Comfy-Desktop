import { EventEmitter } from 'node:events'
import type { WebContents } from 'electron'
import { expect, it, vi } from 'vitest'
import { changeShellRenderer, loadShellRenderer } from './renderer'

it('overrides a preview unload veto and closes the view if bundled navigation fails', async () => {
  const view = Object.assign(new EventEmitter(), {
    isDestroyed: () => false,
    close: vi.fn(),
    loadFile: vi.fn().mockResolvedValue(undefined)
  })
  const preventDefault = vi.fn()
  await loadShellRenderer(view as unknown as WebContents, 'panel')
  view.emit('will-prevent-unload', { preventDefault })
  expect(preventDefault).not.toHaveBeenCalled()
  await changeShellRenderer('/preview', async () => {})
  view.emit('will-prevent-unload', { preventDefault })
  expect(preventDefault).toHaveBeenCalledOnce()
  view.loadFile.mockRejectedValueOnce(new Error('Navigation failed'))
  await changeShellRenderer(undefined)
  expect(view.close).toHaveBeenCalledOnce()
})
