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

const A = { directory: 'checkpoints', filename: 'a.safetensors' }
const B = { directory: 'checkpoints', filename: 'b.safetensors' }

beforeEach(() => {
  _resetRunGatesForTest()
})

describe('run gate state for a build', () => {
  it('lists every file still downloading and the share of bytes received across launches', () => {
    noteGateDownload('lab', 'first', {
      files: [A],
      receivedBytes: 10,
      totalBytes: 100
    })
    const state = noteGateDownload('lab', 'second', {
      files: [A, B],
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
      files: [A],
      receivedBytes: 999,
      totalBytes: 1000
    })

    expect(state.text.waitingDetail).toBe('runWhenReady.waitingDetail {"percent":99}')
  })

  it('keeps a file listed while another launch still downloads it', () => {
    noteGateDownload('lab', 'first', { files: [A], receivedBytes: 1, totalBytes: 2 })
    noteGateDownload('lab', 'second', { files: [A], receivedBytes: 1, totalBytes: 2 })

    expect(endGateDownload('lab', 'first', 'downloaded')?.downloading).toEqual(['a.safetensors'])
    expect(endGateDownload('lab', 'second', 'downloaded')?.downloading).toEqual([])
    expect(hasRunGate('lab')).toBe(false)
  })

  it('names the files of a download that stopped, until a new download of them starts', () => {
    noteGateDownload('lab', 'first', { files: [A], receivedBytes: 1, totalBytes: 2 })

    expect(endGateDownload('lab', 'first', 'failed')?.failed).toEqual(['a.safetensors'])

    const retried = noteGateDownload('lab', 'again', {
      files: [A],
      receivedBytes: 0,
      totalBytes: 2
    })
    expect(retried.failed).toEqual([])
  })

  it('names the files of a cancelled download apart from failed ones, until they download again', () => {
    noteGateDownload('lab', 'first', { files: [A], receivedBytes: 1, totalBytes: 2 })

    const cancelled = endGateDownload('lab', 'first', 'cancelled')
    expect(cancelled?.cancelled).toEqual(['a.safetensors'])
    expect(cancelled?.failed).toEqual([])

    const retried = noteGateDownload('lab', 'again', {
      files: [A],
      receivedBytes: 0,
      totalBytes: 2
    })
    expect(retried.cancelled).toEqual([])
  })

  it('clears a cancelled or failed mark when another download of the same file finishes', () => {
    noteGateDownload('lab', 'row', { files: [A], receivedBytes: 1, totalBytes: 2 })
    noteGateDownload('lab', 'open', { files: [A], receivedBytes: 1, totalBytes: 2 })
    endGateDownload('lab', 'row', 'cancelled')

    const finished = endGateDownload('lab', 'open', 'downloaded')

    expect(finished?.cancelled).toEqual([])
    expect(finished?.failed).toEqual([])
  })

  it('keeps a failed model marked when a different model with the same file name finishes', () => {
    const lora = { directory: 'loras', filename: 'a.safetensors' }
    noteGateDownload('lab', 'checkpoint', { files: [A], receivedBytes: 1, totalBytes: 2 })
    noteGateDownload('lab', 'lora', { files: [lora], receivedBytes: 1, totalBytes: 2 })
    endGateDownload('lab', 'checkpoint', 'failed')

    const finished = endGateDownload('lab', 'lora', 'downloaded')

    expect(finished?.failed).toEqual(['a.safetensors'])
  })

  it('has nothing to tell the window about a download it never tracked', () => {
    expect(endGateDownload('lab', 'unknown', 'failed')).toBeNull()
  })
})
