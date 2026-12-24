import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as SystemModalModule from '../popups/systemModal'

const mocks = vi.hoisted(() => ({
  answers: [] as boolean[],
  asked: [] as { parent: unknown; spec: Record<string, unknown> }[],
  onAsked: (): void => {},
  nativeBox: vi.fn(() => 1),
  hostWindow: null as object | null,
  front: vi.fn()
}))

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: { showMessageBoxSync: mocks.nativeBox }
}))
vi.mock('../lib/i18n', async () => {
  const { translateMessage } = await import('../lib/localeTestHelper')
  return {
    t: (key: string, params?: Record<string, string | number>) =>
      translateMessage('en', key, params)
  }
})
vi.mock(
  '../popups/systemModal',
  () =>
    ({
      openSystemModalAsync: async (options: (typeof mocks.asked)[number]) => {
        mocks.asked.push(options)
        mocks.onAsked()
        return mocks.answers.shift() ?? false
      }
    }) satisfies Partial<typeof SystemModalModule>
)
vi.mock('./registry', () => ({
  bringToFront: mocks.front,
  findEntryByHostWindow: (window: object) => ({ window, lastTheme: { bg: '#000', text: '#fff' } }),
  findPreferredInstallHostWindow: () => null,
  findPreferredChooserHostWindow: () => mocks.hostWindow
}))

const IDLE = { running: 0, onlyTitle: null, downloading: false }
const share = (name: string) => ({
  id: name,
  name,
  continuesNextStart: false,
  stopsWithPanel: null
})

async function setup(...names: string[]) {
  vi.resetModules()
  const shares = await import('../devplatform/unfinishedShares')
  const unfinished = names.map(share)
  shares.trackUnfinishedShares(() => unfinished)
  return { ...(await import('./quitQuestion')), ...shares, unfinished }
}

beforeEach(() => {
  mocks.answers = []
  mocks.asked = []
  mocks.onAsked = () => {}
  mocks.nativeBox.mockClear()
  mocks.front.mockClear()
  mocks.hostWindow = { isDestroyed: () => false }
})

describe('quitting during a share', () => {
  it("asks in Desktop's own dialog, in front, and holds the quit", async () => {
    const { mayQuitNow, hasAgreedToQuit } = await setup('Studio')
    const quit = vi.fn()

    expect(mayQuitNow(IDLE, quit)).toBe(false)
    await vi.waitFor(() => expect(mocks.asked).toHaveLength(1))

    expect(mocks.asked[0]).toMatchObject({
      parent: mocks.hostWindow,
      spec: {
        title: 'Quit anyway?',
        message: "Studio hasn't finished sharing. Quitting stops it.",
        confirmLabel: 'Quit',
        cancelLabel: 'Cancel',
        confirmStyle: 'primary'
      }
    })
    expect(mocks.front).toHaveBeenCalledWith(mocks.hostWindow)
    expect(mocks.nativeBox).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    expect(hasAgreedToQuit()).toBe(false)
  })

  it('quits once agreed, without asking again about the app that also runs', async () => {
    const { mayQuitNow } = await setup('Studio')
    const work = { ...IDLE, running: 1, onlyTitle: 'Remove Background' }
    mocks.answers = [true]
    const quit = vi.fn(() => expect(mayQuitNow(work, quit)).toBe(true))

    mayQuitNow(work, quit)

    await vi.waitFor(() => expect(quit).toHaveBeenCalledTimes(1))
    expect(mocks.asked).toHaveLength(1)
    expect(mocks.nativeBox).not.toHaveBeenCalled()
  })

  it('asks again about a share that started while the question was open', async () => {
    const { mayQuitNow, unfinished } = await setup('Studio')
    mocks.answers = [true, false]
    mocks.onAsked = () => {
      if (mocks.asked.length === 1) unfinished.push(share('Video'))
    }
    const quit = vi.fn(() => void mayQuitNow(IDLE, quit))

    mayQuitNow(IDLE, quit)

    await vi.waitFor(() => expect(mocks.asked).toHaveLength(2))
    expect(mocks.asked[1]?.spec['message']).toBe(
      "Video hasn't finished sharing. Quitting stops it."
    )
  })

  it('uses the system box when no window is open to ask in', async () => {
    const { mayQuitNow } = await setup('Studio')
    mocks.hostWindow = null

    expect(mayQuitNow(IDLE, vi.fn())).toBe(false)
    expect(mocks.nativeBox).toHaveBeenCalledTimes(1)
    expect(mocks.asked).toHaveLength(0)
  })
})

describe('quitting with nothing shared', () => {
  it('quits at once when nothing would stop', async () => {
    const { mayQuitNow } = await setup()
    expect(mayQuitNow(IDLE, vi.fn())).toBe(true)
  })

  it('keeps the system box for apps that still run', async () => {
    const { mayQuitNow } = await setup()
    mayQuitNow({ ...IDLE, running: 2 }, vi.fn())
    expect(mocks.nativeBox).toHaveBeenCalledTimes(1)
    expect(mocks.asked).toHaveLength(0)
  })
})
