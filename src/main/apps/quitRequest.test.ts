import { describe, expect, it, vi } from 'vitest'

import type { QuitQuestion } from './appsQuitPrompt'
import { createQuitRequest } from './quitRequest'

function questionAbout(running: readonly string[]): QuitQuestion {
  return {
    title: 'Quit Comfy?',
    message:
      running.length > 1
        ? `${running.length} apps are still making something. Quitting stops them.`
        : `${running[0]} is still making something. Quitting stops it.`,
    confirmLabel: 'Stop and quit',
    cancelLabel: "Don't quit"
  }
}

function setup(running: string[]) {
  const world = { running }
  const steps: string[] = []
  const answers: ((agrees: boolean) => void)[] = []
  const ask = vi.fn(
    (_question: QuitQuestion) =>
      new Promise<boolean>((resolve) => {
        steps.push('ask')
        answers.push(resolve)
      })
  )
  const quit = vi.fn(() => {
    steps.push('quit')
  })
  const requestQuit = createQuitRequest({
    question: () => (world.running.length === 0 ? null : questionAbout(world.running)),
    running: () => [...world.running],
    ask,
    quit
  })
  async function answer(agrees: boolean): Promise<void> {
    await vi.waitFor(() => expect(answers.length).toBeGreaterThan(0))
    answers.shift()?.(agrees)
  }
  return { world, requestQuit, ask, quit, steps, answer }
}

describe('a request to quit Comfy', () => {
  it('quits without asking while no app is making something, getting ready to exit first', async () => {
    const { requestQuit, ask, steps } = setup([])

    await requestQuit(() => steps.push('ready to exit'))

    expect(ask).not.toHaveBeenCalled()
    expect(steps).toEqual(['ready to exit', 'quit'])
  })

  it("keeps Comfy open, and gets nothing ready to exit, when the person picks Don't quit", async () => {
    const { requestQuit, quit, steps, answer } = setup(['Remove Background'])
    const readyToExit = vi.fn()

    const request = requestQuit(readyToExit)
    await answer(false)
    await request

    expect(readyToExit).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    expect(steps).toEqual(['ask'])
  })

  it('gets ready to exit only after the person picks Stop and quit', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const request = requestQuit(() => steps.push('ready to exit'))
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await request

    expect(steps).toEqual(['ask', 'ready to exit', 'quit'])
  })

  it('opens nothing new for a second request while the question is open, even when the app has finished by then', async () => {
    const { world, requestQuit, ask, quit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit()
    const second = requestQuit()
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = []
    expect(quit).not.toHaveBeenCalled()
    await answer(true)
    await Promise.all([first, second])

    expect(ask).toHaveBeenCalledOnce()
    expect(quit).toHaveBeenCalledOnce()
  })

  it('gets every waiting request ready to exit once the person picks Stop and quit', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit(() => steps.push('first ready'))
    const second = requestQuit(() => steps.push('second ready'))
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await Promise.all([first, second])

    expect(steps).toEqual(['ask', 'first ready', 'second ready', 'quit'])
  })

  it("drops a waiting request's step when the person picks Don't quit", async () => {
    const { requestQuit, quit, answer } = setup(['Remove Background'])
    const secondReadyToExit = vi.fn()

    const first = requestQuit()
    const second = requestQuit(secondReadyToExit)
    await answer(false)
    await Promise.all([first, second])
    const next = requestQuit()
    await answer(true)
    await next

    expect(secondReadyToExit).not.toHaveBeenCalled()
    expect(quit).toHaveBeenCalledOnce()
  })

  it('asks again, naming what runs now, when another app started while the question was open', async () => {
    const { world, requestQuit, ask, steps, answer } = setup(['Remove Background'])

    const request = requestQuit()
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = ['Remove Background', 'Upscale']
    await answer(true)
    await answer(true)
    await request

    expect(ask.mock.calls.map(([question]) => question)).toEqual([
      questionAbout(['Remove Background']),
      questionAbout(['Remove Background', 'Upscale'])
    ])
    expect(steps).toEqual(['ask', 'ask', 'quit'])
  })

  it('asks again when one app finished and another started, even though the same number run', async () => {
    const { world, requestQuit, ask, steps, answer } = setup(['Remove Background', 'Upscale'])

    const request = requestQuit()
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = ['Remove Background', 'Video Generator']
    await answer(true)
    await answer(true)
    await request

    expect(ask).toHaveBeenCalledTimes(2)
    expect(steps).toEqual(['ask', 'ask', 'quit'])
  })

  it('quits without asking again when only some of the apps it named have finished', async () => {
    const { world, requestQuit, ask, steps, answer } = setup(['Remove Background', 'Upscale'])

    const request = requestQuit()
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = ['Upscale']
    await answer(true)
    await request

    expect(ask).toHaveBeenCalledOnce()
    expect(steps).toEqual(['ask', 'quit'])
  })

  it("keeps Comfy open when the person picks Don't quit on the renewed question", async () => {
    const { world, requestQuit, quit, steps, answer } = setup(['Remove Background'])
    const readyToExit = vi.fn()

    const request = requestQuit(readyToExit)
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = ['Remove Background', 'Upscale']
    await answer(true)
    await answer(false)
    await request

    expect(readyToExit).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
  })

  it("asks again on the next request after the person picked Don't quit", async () => {
    const { requestQuit, quit, answer } = setup(['Remove Background'])

    const first = requestQuit()
    await answer(false)
    await first
    const second = requestQuit()
    await answer(true)
    await second

    expect(quit).toHaveBeenCalledOnce()
  })

  it('keeps Comfy open when getting ready to exit fails, and quits on the next request', async () => {
    const { requestQuit, quit } = setup([])
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await requestQuit(() => {
      throw new Error('relaunch failed')
    })
    expect(quit).not.toHaveBeenCalled()

    await requestQuit()
    expect(quit).toHaveBeenCalledOnce()
  })
})

describe('a quit that starts outside the request, like the macOS app menu Quit', () => {
  it('gets every waiting request ready to exit at once, while the question is still open', async () => {
    const { requestQuit, steps } = setup(['Remove Background'])

    void requestQuit(() => steps.push('first ready'))
    void requestQuit(() => steps.push('second ready'))
    await vi.waitFor(() => expect(steps).toEqual(['ask']))

    expect(requestQuit.runWaitingReadySteps()).toBe(true)
    expect(steps).toEqual(['ask', 'first ready', 'second ready'])
  })

  it.each([
    ['Stop and quit', true],
    ["Don't quit", false]
  ])(
    'neither quits nor gets ready again when the open question is then answered %s',
    async (_answer, agrees) => {
      const { requestQuit, ask, quit, answer } = setup(['Remove Background'])
      const readyToExit = vi.fn()

      const request = requestQuit(readyToExit)
      await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce())
      requestQuit.runWaitingReadySteps()
      await answer(agrees)
      await request

      expect(readyToExit).toHaveBeenCalledOnce()
      expect(quit).not.toHaveBeenCalled()
    }
  )

  it('runs nothing and lets the quit go on when no request is waiting', () => {
    const { requestQuit, ask, quit } = setup(['Remove Background'])

    expect(requestQuit.runWaitingReadySteps()).toBe(true)
    expect(ask).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
  })

  it('reports a step that fails, and the open question can still quit', async () => {
    const { requestQuit, ask, quit, answer } = setup(['Remove Background'])
    vi.spyOn(console, 'error').mockImplementation(() => {})

    const request = requestQuit(() => {
      throw new Error('relaunch failed')
    })
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce())
    expect(requestQuit.runWaitingReadySteps()).toBe(false)
    await answer(true)
    await request

    expect(quit).toHaveBeenCalledOnce()
  })

  it('asks and quits as usual on a later request', async () => {
    const { requestQuit, ask, quit, answer } = setup(['Remove Background'])

    const first = requestQuit(vi.fn())
    await vi.waitFor(() => expect(ask).toHaveBeenCalledOnce())
    requestQuit.runWaitingReadySteps()
    await answer(false)
    await first
    const second = requestQuit()
    await answer(true)
    await second

    expect(quit).toHaveBeenCalledOnce()
  })
})
