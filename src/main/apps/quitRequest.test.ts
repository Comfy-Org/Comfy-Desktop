import { describe, expect, it, vi } from 'vitest'

import type { QuitQuestion } from './appsQuitPrompt'
import { createQuitRequest, type Restart } from './quitRequest'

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

    await requestQuit({ readyToExit: () => steps.push('ready to exit') })

    expect(ask).not.toHaveBeenCalled()
    expect(steps).toEqual(['ready to exit', 'quit'])
  })

  it("keeps Comfy open, and gets nothing ready to exit, when the person picks Don't quit", async () => {
    const { requestQuit, quit, steps, answer } = setup(['Remove Background'])
    const readyToExit = vi.fn()

    const request = requestQuit({ readyToExit })
    await answer(false)
    await request

    expect(readyToExit).not.toHaveBeenCalled()
    expect(quit).not.toHaveBeenCalled()
    expect(steps).toEqual(['ask'])
  })

  it('gets ready to exit only after the person picks Stop and quit', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const request = requestQuit({ readyToExit: () => steps.push('ready to exit') })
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

    const first = requestQuit({ readyToExit: () => steps.push('first ready') })
    const second = requestQuit({ readyToExit: () => steps.push('second ready') })
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await Promise.all([first, second])

    expect(steps).toEqual(['ask', 'first ready', 'second ready', 'quit'])
  })

  it("drops a waiting request's step when the person picks Don't quit", async () => {
    const { requestQuit, quit, answer } = setup(['Remove Background'])
    const secondReadyToExit = vi.fn()

    const first = requestQuit()
    const second = requestQuit({ readyToExit: secondReadyToExit })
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

    const request = requestQuit({ readyToExit })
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

    await requestQuit({
      readyToExit: () => {
        throw new Error('relaunch failed')
      }
    })
    expect(quit).not.toHaveBeenCalled()

    await requestQuit()
    expect(quit).toHaveBeenCalledOnce()
  })
})

describe('a request to quit and start Comfy again', () => {
  function restartAs(kind: Restart['kind'], steps: string[], label: string = kind): Restart {
    return { kind, run: () => steps.push(`restart ${label}`) }
  }

  it('restarts without asking while no app is making something', async () => {
    const { requestQuit, ask, steps } = setup([])

    await requestQuit({ restart: restartAs('relaunch', steps) })

    expect(ask).not.toHaveBeenCalled()
    expect(steps).toEqual(['restart relaunch', 'quit'])
  })

  it.each([
    ['uninstall cleanup first', ['uninstallCleanup', 'relaunch'] as const],
    ['a plain relaunch first', ['relaunch', 'uninstallCleanup'] as const]
  ])(
    'restarts once, into uninstall cleanup, when it and a plain relaunch wait on the question (%s)',
    async (_order, kinds) => {
      const { requestQuit, steps, answer } = setup(['Remove Background'])

      const requests = kinds.map((kind) => requestQuit({ restart: restartAs(kind, steps) }))
      await vi.waitFor(() => expect(steps).toEqual(['ask']))
      await answer(true)
      await Promise.all(requests)

      expect(steps).toEqual(['ask', 'restart uninstallCleanup', 'quit'])
    }
  )

  it('restarts once when two plain relaunches wait on the question', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit({ restart: restartAs('relaunch', steps) })
    const second = requestQuit({ restart: restartAs('relaunch', steps) })
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await Promise.all([first, second])

    expect(steps).toEqual(['ask', 'restart relaunch', 'quit'])
  })

  it('restarts into the later uninstall cleanup when two wait on the question', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit({ restart: restartAs('uninstallCleanup', steps, 'keep models') })
    const second = requestQuit({ restart: restartAs('uninstallCleanup', steps, 'delete models') })
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await Promise.all([first, second])

    expect(steps).toEqual(['ask', 'restart delete models', 'quit'])
  })

  it('still gets an unrelated waiting request ready to exit, before the restart', async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const requests = [
      requestQuit({ readyToExit: () => steps.push('ready to exit') }),
      requestQuit({ restart: restartAs('uninstallCleanup', steps) }),
      requestQuit({ restart: restartAs('relaunch', steps) })
    ]
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    await answer(true)
    await Promise.all(requests)

    expect(steps).toEqual(['ask', 'ready to exit', 'restart uninstallCleanup', 'quit'])
  })

  it('merges a restart asked for while the renewed question is open', async () => {
    const { world, requestQuit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit({ restart: restartAs('relaunch', steps) })
    await vi.waitFor(() => expect(steps).toEqual(['ask']))
    world.running = ['Remove Background', 'Upscale']
    await answer(true)
    await vi.waitFor(() => expect(steps).toEqual(['ask', 'ask']))
    const second = requestQuit({ restart: restartAs('uninstallCleanup', steps) })
    await answer(true)
    await Promise.all([first, second])

    expect(steps).toEqual(['ask', 'ask', 'restart uninstallCleanup', 'quit'])
  })

  it("restarts nothing when the person picks Don't quit, not even on the next plain quit", async () => {
    const { requestQuit, steps, answer } = setup(['Remove Background'])

    const first = requestQuit({ restart: restartAs('uninstallCleanup', steps) })
    await answer(false)
    await first
    const next = requestQuit()
    await answer(true)
    await next

    expect(steps).toEqual(['ask', 'ask', 'quit'])
  })

  it('keeps Comfy open when the restart fails, and quits on the next request', async () => {
    const { requestQuit, quit } = setup([])
    vi.spyOn(console, 'error').mockImplementation(() => {})

    await requestQuit({
      restart: {
        kind: 'relaunch',
        run: () => {
          throw new Error('relaunch failed')
        }
      }
    })
    expect(quit).not.toHaveBeenCalled()

    await requestQuit()
    expect(quit).toHaveBeenCalledOnce()
  })
})
