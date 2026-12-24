import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import type * as SystemModalModule from '../popups/systemModal'
import type { Restart } from './quitQuestion'

const mocks = vi.hoisted(() => ({
  answers: [] as (boolean | Promise<boolean>)[],
  asked: [] as { parent: unknown; spec: Record<string, unknown> }[],
  onAsked: (): void => {},
  nativeBox: vi.fn(),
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

const HOST_WINDOW = { isDestroyed: () => false }
const share = (name: string) => ({
  id: name,
  name,
  continuesNextStart: false,
  stopsWithPanel: null
})

async function setup({ shares = [], apps = [] }: { shares?: string[]; apps?: string[] }) {
  vi.resetModules()
  const { sharesStoppedByQuitting, trackUnfinishedShares } =
    await import('../devplatform/unfinishedShares')
  const { mayQuitNow } = await import('./quitQuestion')
  const world = { shares: shares.map(share), apps, downloads: [] as string[] }
  trackUnfinishedShares(() => world.shares)
  const steps: string[] = []
  const work = () => ({
    running: world.apps.length,
    onlyTitle: world.apps[0] ?? null,
    downloading: world.downloads.length > 0,
    stops: [...world.apps, ...world.downloads]
  })
  const quit = vi.fn(() => void steps.push('quit'))
  const request = (restart?: Restart) => mayQuitNow({ work, quit, restart })
  return { world, steps, quit, sharesStoppedByQuitting, request }
}

function restartAs(kind: Restart['kind'], steps: string[], name: string = kind): Restart {
  return { kind, run: () => void steps.push(name) }
}

function holdAnswer(): (agrees: boolean) => void {
  let answer: (agrees: boolean) => void = () => {}
  mocks.answers.push(new Promise((resolve) => (answer = resolve)))
  return answer
}

const settled = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  mocks.answers = []
  mocks.asked = []
  mocks.onAsked = () => {}
  mocks.nativeBox.mockReset().mockReturnValue(1)
  mocks.front.mockClear()
  mocks.hostWindow = HOST_WINDOW
})

describe('quitting during a share', () => {
  it("asks in Desktop's own dialog, in front, and holds the quit", async () => {
    const { request, quit } = await setup({ shares: ['Studio'] })

    expect(request()).toBe(false)
    await settled()

    expect(mocks.asked).toHaveLength(1)
    expect(mocks.asked[0]).toMatchObject({
      parent: HOST_WINDOW,
      spec: {
        title: 'Quit anyway?',
        message: "Studio hasn't finished sharing. Quitting stops it.",
        confirmLabel: 'Quit',
        cancelLabel: 'Cancel',
        confirmStyle: 'primary'
      }
    })
    expect(mocks.front).toHaveBeenCalledWith(HOST_WINDOW)
    expect(mocks.nativeBox).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
  })

  it('quits once agreed, without asking again about the app that also runs', async () => {
    const { request, quit } = await setup({ shares: ['Studio'], apps: ['Remove Background'] })
    mocks.answers = [true]
    quit.mockImplementation(() => {
      expect(request()).toBe(true)
    })

    request()
    await settled()

    expect(quit).toHaveBeenCalledTimes(1)
    expect(mocks.asked).toHaveLength(1)
    expect(mocks.nativeBox).not.toHaveBeenCalled()
  })

  it('asks again about a share that started while the question was open', async () => {
    const { request, world, quit } = await setup({ shares: ['Studio'] })
    mocks.answers = [true, false]
    mocks.onAsked = () => {
      if (mocks.asked.length === 1) world.shares.push(share('Video'))
    }

    request()
    await settled()

    expect(mocks.asked).toHaveLength(2)
    expect(mocks.asked[1]?.spec['message']).toBe(
      "Video hasn't finished sharing. Quitting stops it."
    )
    expect(quit).not.toHaveBeenCalled()
  })

  it('asks about every share again after the person kept Comfy open', async () => {
    const { request, world } = await setup({ shares: ['Studio'] })
    mocks.answers = [true, false]
    mocks.onAsked = () => {
      if (mocks.asked.length === 1) world.shares.push(share('Video'))
    }
    request()
    await settled()

    request()
    await settled()

    expect(mocks.asked[2]?.spec['message']).toBe(
      "2 builds haven't finished sharing. Quitting stops them."
    )
  })
})

describe('agreeing to stop a share while a second question is still open', () => {
  it.each([
    [true, []],
    [false, ['Studio']]
  ])('counts only once everything is agreed (second answer %s)', async (agrees, stillAsked) => {
    const { request, world, sharesStoppedByQuitting } = await setup({ shares: ['Studio'] })
    const names = () => sharesStoppedByQuitting().map(({ name }) => name)
    mocks.answers = [true]
    const answerSecond = holdAnswer()
    mocks.onAsked = () => {
      world.apps = ['Remove Background']
    }

    request()
    await settled()
    expect(mocks.asked.map(({ spec }) => spec['message'])).toEqual([
      "Studio hasn't finished sharing. Quitting stops it.",
      'Remove Background is still making something. Quitting stops it.'
    ])
    expect(names()).toEqual(['Studio'])
    answerSecond(agrees)
    await settled()

    expect(names()).toEqual(stillAsked)
  })
})

describe('quitting while an app is making something', () => {
  it("asks in Desktop's own dialog, not the system box", async () => {
    const { request, quit } = await setup({ apps: ['Remove Background'] })

    expect(request()).toBe(false)
    await settled()

    expect(mocks.asked[0]).toMatchObject({
      parent: HOST_WINDOW,
      spec: {
        title: 'Quit Comfy?',
        message: 'Remove Background is still making something. Quitting stops it.',
        confirmLabel: 'Stop and quit',
        cancelLabel: "Don't quit"
      }
    })
    expect(mocks.nativeBox).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
  })

  it.each([
    [0, true],
    [1, false]
  ])(
    'uses the system box when no window is open to ask in (button %i)',
    async (button, mayQuit) => {
      const { request, steps } = await setup({ apps: ['Remove Background'] })
      mocks.hostWindow = null
      mocks.nativeBox.mockReturnValue(button)

      expect(request(restartAs('relaunch', steps))).toBe(mayQuit)
      expect(mocks.nativeBox).toHaveBeenCalledTimes(1)
      expect(mocks.asked).toHaveLength(0)
      expect(steps).toEqual(mayQuit ? ['relaunch'] : [])
    }
  )

  it('asks again when one app finished and another started, even though the same number run', async () => {
    const { request, world, steps } = await setup({ apps: ['Remove Background'] })
    mocks.answers = [true, true]
    mocks.onAsked = () => {
      world.apps = ['Upscale']
    }

    request()
    await settled()

    expect(mocks.asked.map(({ spec }) => spec['message'])).toEqual([
      'Remove Background is still making something. Quitting stops it.',
      'Upscale is still making something. Quitting stops it.'
    ])
    expect(steps).toEqual(['quit'])
  })

  it('asks again when a template download started while the question was open', async () => {
    const { request, world } = await setup({ apps: ['Remove Background'] })
    mocks.answers = [true, false]
    mocks.onAsked = () => {
      world.downloads = ['model']
    }

    request()
    await settled()

    expect(mocks.asked).toHaveLength(2)
  })

  it('quits without asking again when some of the named apps have finished', async () => {
    const { request, world, steps } = await setup({ apps: ['Remove Background', 'Upscale'] })
    mocks.answers = [true]
    mocks.onAsked = () => {
      world.apps = ['Upscale']
    }

    request()
    await settled()

    expect(mocks.asked).toHaveLength(1)
    expect(steps).toEqual(['quit'])
  })
})

describe('quitting while only a template downloads', () => {
  it("asks about the download in Desktop's own dialog", async () => {
    const { request, world, steps } = await setup({})
    world.downloads = ['model']
    mocks.answers = [true]

    expect(request()).toBe(false)
    await settled()

    expect(mocks.asked).toHaveLength(1)
    expect(mocks.asked[0]?.spec).toMatchObject({
      title: 'Template models are still downloading',
      confirmLabel: 'Quit anyway',
      cancelLabel: 'Keep downloading'
    })
    expect(steps).toEqual(['quit'])
  })
})

describe('restarting after the quit', () => {
  it('restarts at once when nothing would stop', async () => {
    const { request, steps } = await setup({})

    expect(request(restartAs('relaunch', steps))).toBe(true)
    expect(steps).toEqual(['relaunch'])
  })

  it('restarts only after the person agrees', async () => {
    const { request, steps } = await setup({ apps: ['Remove Background'] })
    const answer = holdAnswer()

    request(restartAs('relaunch', steps))
    await settled()
    expect(steps).toEqual([])
    answer(true)
    await settled()

    expect(steps).toEqual(['relaunch', 'quit'])
  })

  it('drops the restart when the person keeps Comfy open', async () => {
    const { request, steps } = await setup({ apps: ['Remove Background'] })
    mocks.answers = [false, true]

    request(restartAs('uninstallCleanup', steps))
    await settled()
    request()
    await settled()

    expect(steps).toEqual(['quit'])
  })

  it('keeps a restart asked for while the question is open, and opens no second question', async () => {
    const { request, world, steps } = await setup({ apps: ['Remove Background'] })
    const answer = holdAnswer()

    request()
    await settled()
    world.apps = []
    expect(request(restartAs('relaunch', steps))).toBe(false)
    expect(request()).toBe(false)
    await settled()
    expect(mocks.asked).toHaveLength(1)
    answer(true)
    await settled()

    expect(steps).toEqual(['relaunch', 'quit'])
  })

  it.each([
    [['uninstallCleanup', 'relaunch'] as const, 'uninstallCleanup'],
    [['relaunch', 'uninstallCleanup'] as const, 'uninstallCleanup'],
    [['relaunch', 'relaunch'] as const, 'relaunch']
  ])('restarts once when %j wait on the question', async (kinds, restarted) => {
    const { request, steps } = await setup({ apps: ['Remove Background'] })
    const answer = holdAnswer()

    for (const kind of kinds) request(restartAs(kind, steps))
    answer(true)
    await settled()

    expect(steps).toEqual([restarted, 'quit'])
  })

  it('restarts into the later uninstall cleanup when two wait on the question', async () => {
    const { request, steps } = await setup({ apps: ['Remove Background'] })
    const answer = holdAnswer()

    request(restartAs('uninstallCleanup', steps, 'keep models'))
    request(restartAs('uninstallCleanup', steps, 'delete models'))
    answer(true)
    await settled()

    expect(steps).toEqual(['delete models', 'quit'])
  })

  it('drops what waits when the question cannot be shown, and asks again next time', async () => {
    const { request, steps } = await setup({ apps: ['Remove Background'] })
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())
    mocks.onAsked = () => {
      throw new Error('no dialog')
    }

    request(restartAs('relaunch', steps))
    await settled()
    expect(logged).toHaveBeenCalledTimes(1)
    expect(steps).toEqual([])
    mocks.onAsked = () => {}
    mocks.answers = [true]
    request()
    await settled()

    expect(steps).toEqual(['quit'])
  })

  it('keeps Comfy open when the restart fails, and quits on the next request', async () => {
    const { request } = await setup({})
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    onTestFinished(() => logged.mockRestore())

    expect(
      request({
        kind: 'relaunch',
        run: () => {
          throw new Error('relaunch failed')
        }
      })
    ).toBe(false)
    expect(logged).toHaveBeenCalledTimes(1)
    expect(request()).toBe(true)
  })
})
