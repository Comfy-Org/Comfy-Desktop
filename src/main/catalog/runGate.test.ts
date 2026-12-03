import { beforeEach, describe, expect, it, vi } from 'vitest'
import {
  _resetRunGatesForTest,
  endGateDownload,
  hasRunGate,
  noteGateDownload,
  runGateState
} from './runGate'

vi.mock('../lib/i18n', () => ({
  t: (key: string, params?: Record<string, string | number>) =>
    params ? `${key} ${JSON.stringify(params)}` : key
}))

beforeEach(() => {
  _resetRunGatesForTest()
})

describe('run gate state for a build', () => {
  it('lists every file still downloading and the share of bytes received across launches', () => {
    noteGateDownload('lab', 'first', {
      files: ['a.safetensors'],
      receivedBytes: 10,
      totalBytes: 100
    })
    const state = noteGateDownload('lab', 'second', {
      files: ['a.safetensors', 'b.safetensors'],
      receivedBytes: 40,
      totalBytes: 100
    })

    expect(state.downloading).toEqual(['a.safetensors', 'b.safetensors'])
    expect(state.text.waitingDetail).toBe('runWhenReady.waitingDetail {"percent":25}')
    expect(hasRunGate('lab')).toBe(true)
    expect(runGateState('sandbox').downloading).toEqual([])
  })

  it('never says a download is complete while one is still running', () => {
    const state = noteGateDownload('lab', 'first', {
      files: ['a.safetensors'],
      receivedBytes: 999,
      totalBytes: 1000
    })

    expect(state.text.waitingDetail).toBe('runWhenReady.waitingDetail {"percent":99}')
  })

  it('keeps a file listed while another launch still downloads it', () => {
    noteGateDownload('lab', 'first', { files: ['a.safetensors'], receivedBytes: 1, totalBytes: 2 })
    noteGateDownload('lab', 'second', { files: ['a.safetensors'], receivedBytes: 1, totalBytes: 2 })

    expect(endGateDownload('lab', 'first', true)?.downloading).toEqual(['a.safetensors'])
    expect(endGateDownload('lab', 'second', true)?.downloading).toEqual([])
    expect(hasRunGate('lab')).toBe(false)
  })

  it('names the files of a download that stopped, until a new download of them starts', () => {
    noteGateDownload('lab', 'first', { files: ['a.safetensors'], receivedBytes: 1, totalBytes: 2 })

    expect(endGateDownload('lab', 'first', false)?.failed).toEqual(['a.safetensors'])

    const retried = noteGateDownload('lab', 'again', {
      files: ['a.safetensors'],
      receivedBytes: 0,
      totalBytes: 2
    })
    expect(retried.failed).toEqual([])
  })

  it('has nothing to tell the window about a download it never tracked', () => {
    expect(endGateDownload('lab', 'unknown', false)).toBeNull()
  })
})
