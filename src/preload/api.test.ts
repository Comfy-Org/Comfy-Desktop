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

it('hands the panel the app a page asked feedback for, until it unsubscribes', () => {
  const api = buildElectronApi()
  const asked = vi.fn()
  const stop = api.onAppFeedbackAsked?.(asked)

  ipcRenderer.emit('apps:feedback-asked', {}, 'remove-background')
  stop?.()
  ipcRenderer.emit('apps:feedback-asked', {}, 'upscale')

  expect(asked.mock.calls).toEqual([['remove-background']])
})

it('sends feedback with the app the panel was asked for', async () => {
  const invoke = vi.fn(async () => true)
  Object.assign(ipcRenderer, { invoke })
  const api = buildElectronApi()

  await api.sendAppFeedback?.('remove-background', { topic: 'idea', text: 'Batch mode' })

  expect(invoke).toHaveBeenCalledWith('apps:send-feedback', 'remove-background', {
    topic: 'idea',
    text: 'Batch mode'
  })
})
