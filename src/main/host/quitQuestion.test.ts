import { beforeEach, describe, expect, it, vi } from 'vitest'

import type * as SystemModalModule from '../popups/systemModal'

const mocks = vi.hoisted(() => ({
  answers: [] as boolean[],
  apps: [] as { id: string; title: string }[],
  downloads: [] as { id: string; name: string }[],
  templates: [] as string[],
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

vi.mock('../apps/appPageView', () => ({ runningAppsOnQuit: () => mocks.apps }))
vi.mock('../lib/comfyDownloadManager', () => ({ interruptedDownloads: () => mocks.downloads }))
vi.mock('../sources/standalone/templateDownloadTask', () => ({
  activeTemplateDownloadIds: () => mocks.templates
}))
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
  mocks.apps = []
  mocks.templates = []
  mocks.downloads = []
  mocks.answers = []
  mocks.asked = []
  mocks.onAsked = () => {}
  mocks.nativeBox.mockClear()
  mocks.front.mockClear()
  mocks.hostWindow = { isDestroyed: () => false }
})

describe('quitting during a share', () => {
  it("asks in Desktop's own dialog, in front, and holds the quit", async () => {
    const { mayQuitNow } = await setup('Studio')
    const quit = vi.fn()

    expect(mayQuitNow(quit)).toBe(false)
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
  })

  it('quits once agreed, without asking again about the app that also runs', async () => {
    const { mayQuitNow } = await setup('Studio')
    mocks.apps = [{ id: '1', title: 'Remove Background' }]
    mocks.answers = [true]
    const quit = vi.fn(() => expect(mayQuitNow(quit)).toBe(true))

    mayQuitNow(quit)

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
    const quit = vi.fn(() => void mayQuitNow(quit))

    mayQuitNow(quit)

    await vi.waitFor(() => expect(mocks.asked).toHaveLength(2))
    expect(mocks.asked[1]?.spec['message']).toBe(
      "Video hasn't finished sharing. Quitting stops it."
    )
  })

  it('uses the system box when no window is open to ask in', async () => {
    const { mayQuitNow } = await setup('Studio')
    mocks.hostWindow = null

    expect(mayQuitNow(vi.fn())).toBe(false)
    expect(mocks.nativeBox).toHaveBeenCalledTimes(1)
    expect(mocks.asked).toHaveLength(0)
  })
})

describe('quitting with nothing shared', () => {
  it('quits at once when nothing would stop', async () => {
    const { mayQuitNow } = await setup()
    expect(mayQuitNow(vi.fn())).toBe(true)
  })

  it('keeps the system box for apps that still run', async () => {
    const { mayQuitNow } = await setup()
    mocks.apps = [{ id: '1', title: 'Studio' }]
    mayQuitNow(vi.fn())
    expect(mocks.nativeBox).toHaveBeenCalledTimes(1)
    expect(mocks.asked).toHaveLength(0)
  })
})

describe('quitting during a download', () => {
  it('asks once when the user hits Quit twice and keeps working on cancel', async () => {
    const { mayQuitNow } = await setup()
    mocks.downloads = [{ id: 'first', name: 'images.zip' }]
    const quit = vi.fn()
    expect(mayQuitNow(quit)).toBe(false)
    expect(mayQuitNow(quit)).toBe(false)
    await vi.waitFor(() => expect(mocks.asked).toHaveLength(1))
    expect(mocks.asked[0]?.spec).toMatchObject({
      message: 'Quitting now will cancel this download.',
      hint: 'images.zip',
      secondaryLabel: 'Keep downloading'
    })
    expect(quit).not.toHaveBeenCalled()
    expect(mocks.nativeBox).not.toHaveBeenCalled()
  })

  it('asks again about a new download with the same name and forgets prior consent after cancellation', async () => {
    const { mayQuitNow } = await setup()
    mocks.downloads = [{ id: 'first', name: 'images.zip' }]
    mocks.answers = [true, false]
    mocks.onAsked = () => {
      if (mocks.asked.length === 1) mocks.downloads.push({ id: 'second', name: 'images.zip' })
    }
    const quit = vi.fn(() => void mayQuitNow(quit))
    mayQuitNow(quit)
    await vi.waitFor(() => expect(mocks.asked).toHaveLength(2))
    expect(mocks.asked[1]?.spec['hint']).toBe('images.zip')
    mayQuitNow(quit)
    expect(mocks.asked[2]?.spec['message']).toBe('Quitting now will cancel 2 downloads.')
  })

  it('keeps downloading by default with no window available', async () => {
    const { mayQuitNow } = await setup()
    mocks.hostWindow = null
    mocks.downloads = [{ id: 'x', name: 'video.mp4' }]
    expect(mayQuitNow(vi.fn())).toBe(false)
    expect(mocks.nativeBox).toHaveBeenCalledWith(
      expect.objectContaining({
        detail: 'Quitting now will cancel this download.\n\nvideo.mp4',
        buttons: ['Quit', 'Keep downloading'],
        defaultId: 1,
        cancelId: 1
      })
    )
  })
})
