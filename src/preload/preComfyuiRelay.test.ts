import { describe, expect, it, vi } from 'vitest'
import { servePreComfyuiRelay } from './preComfyuiRelay'
import { isRelayable } from '@comfyorg/desktop-host-contract/src/types/comfyDesktopHost'

function fakePort() {
  const sent: unknown[] = []
  const port = {
    onmessage: null as ((event: MessageEvent) => void) | null,
    postMessage: (data: unknown) => sent.push(data),
    start: vi.fn(),
    close: vi.fn()
  }
  const deliver = (data: unknown) => port.onmessage?.({ data } as MessageEvent)
  return { port, sent, deliver }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('servePreComfyuiRelay', () => {
  it('describes the panel API without the refused methods', () => {
    const { port, sent, deliver } = fakePort()
    servePreComfyuiRelay(
      port,
      {
        getInstallations: () => [],
        terminalWrite: () => {},
        comfybuilder: { listBuilds: () => [] }
      },
      { platform: 'darwin', firstUseCompleted: true }
    )
    deliver({ t: 'hello' })
    expect(sent).toEqual([
      {
        t: 'shape',
        platform: 'darwin',
        firstUseCompleted: true,
        methods: ['getInstallations', 'comfybuilder.listBuilds']
      }
    ])
  })

  it('answers calls with the panel API result or its error', async () => {
    const { port, sent, deliver } = fakePort()
    servePreComfyuiRelay(
      port,
      {
        getInstallations: async () => [{ id: 'b1' }],
        runAction: async () => {
          throw new Error('busy')
        },
        comfybuilder: { listBuilds: async () => ['x'] }
      },
      { platform: 'darwin', firstUseCompleted: true }
    )
    deliver({ t: 'call', id: 1, name: 'getInstallations', args: [] })
    deliver({ t: 'call', id: 2, name: 'runAction', args: ['b1', 'launch'] })
    deliver({ t: 'call', id: 3, name: 'comfybuilder.listBuilds', args: [] })
    deliver({ t: 'call', id: 4, name: 'terminalWrite', args: ['rm -rf /'] })
    deliver({ t: 'call', id: 5, name: 'constructor', args: [] })
    await flush()
    expect(sent).toEqual(
      expect.arrayContaining([
        { t: 'result', id: 1, ok: true, value: [{ id: 'b1' }] },
        { t: 'result', id: 2, ok: false, error: 'busy' },
        { t: 'result', id: 3, ok: true, value: ['x'] },
        { t: 'result', id: 4, ok: false, error: 'refused: terminalWrite' },
        { t: 'result', id: 5, ok: false, error: 'refused: constructor' }
      ])
    )
  })

  it('forwards events until the hosted page unsubscribes', () => {
    const { port, sent, deliver } = fakePort()
    let emit: ((value: string) => void) | undefined
    const off = vi.fn()
    servePreComfyuiRelay(
      port,
      {
        onThemeChanged: (callback: (value: string) => void) => {
          emit = callback
          return off
        }
      },
      { platform: 'darwin', firstUseCompleted: true }
    )
    deliver({ t: 'sub', id: 7, name: 'onThemeChanged' })
    emit?.('dark')
    deliver({ t: 'unsub', id: 7 })
    expect(sent).toEqual([{ t: 'event', id: 7, args: ['dark'] }])
    expect(off).toHaveBeenCalledOnce()
  })
})

describe('isRelayable', () => {
  it('admits panel methods and comfybuilder methods only', () => {
    expect(isRelayable('getInstallations')).toBe(true)
    expect(isRelayable('comfybuilder.listBuilds')).toBe(true)
    expect(isRelayable('terminalWrite')).toBe(false)
    expect(isRelayable('constructor.prototype')).toBe(false)
    expect(isRelayable('a.b.c')).toBe(false)
  })
})
