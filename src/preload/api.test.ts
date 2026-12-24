import { ipcRenderer } from 'electron'
import { expect, it, onTestFinished, vi } from 'vitest'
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

it('tells the share listener which share lost its version', () => {
  vi.stubGlobal('__DESKTOP_BUILD_SHARING__', true)
  onTestFinished(() => void vi.unstubAllGlobals())
  const changed = vi.fn()
  const stop = buildElectronApi().comfybuilder?.localSharing?.onChange(changed)
  ipcRenderer.emit('comfybuilder:shareChanged', {}, 'share-1')
  ipcRenderer.emit('comfybuilder:shareChanged', {})
  expect(changed.mock.calls).toEqual([['share-1'], [undefined]])
  stop?.()
  ipcRenderer.emit('comfybuilder:shareChanged', {})
  expect(changed).toHaveBeenCalledTimes(2)
})
