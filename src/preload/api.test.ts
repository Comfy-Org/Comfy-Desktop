import { ipcRenderer } from 'electron'
import { expect, it, vi } from 'vitest'
import { buildElectronApi } from './api'

vi.mock('electron', async () => {
  const { EventEmitter } = await import('node:events')
  return { ipcRenderer: Object.assign(new EventEmitter(), { send: vi.fn() }) }
})

it('keeps Home actions available until the last listener unsubscribes', () => {
  const api = buildElectronApi()
  const first = api.onDesktopHomeAction?.(vi.fn())
  const second = api.onDesktopHomeAction?.(vi.fn())
  first?.()
  expect(ipcRenderer.send).toHaveBeenLastCalledWith('comfy-panel:desktop-home-listening', true)
  second?.()
  expect(ipcRenderer.send).toHaveBeenLastCalledWith('comfy-panel:desktop-home-listening', false)
})
