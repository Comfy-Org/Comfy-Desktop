import { describe, expect, it, vi } from 'vitest'

import type { QuitQuestion } from './appsQuitPrompt'
import { createNativeQuitConfirm } from './nativeQuitConfirm'
import type { NativeQuitConfirmSources } from './nativeQuitConfirm'
import { createQuitRequest } from './quitRequest'

function setup(overrides: Partial<NativeQuitConfirmSources> = {}) {
  const order: string[] = []
  const sources: NativeQuitConfirmSources = {
    quitInProgress: () => false,
    runningAppCount: () => 0,
    confirmStopsAppRuns: () => {
      order.push('ask about apps')
      return true
    },
    downloadingTemplates: () => false,
    confirmStopsTemplateDownloads: () => {
      order.push('ask about downloads')
      return true
    },
    getReadyToExit: () => {
      order.push('ready to exit')
      return true
    },
    tearDown: () => {
      order.push('tear down')
    },
    ...overrides
  }
  const event = { preventDefault: vi.fn() }
  return { order, event, confirmBeforeQuit: createNativeQuitConfirm(sources) }
}

describe('the native confirm before Comfy quits', () => {
  it('asks about running apps, then gets waiting requests ready, then tears down', () => {
    const { order, event, confirmBeforeQuit } = setup({ runningAppCount: () => 1 })

    expect(confirmBeforeQuit(event)).toBe(true)

    expect(order).toEqual(['ask about apps', 'ready to exit', 'tear down'])
    expect(event.preventDefault).not.toHaveBeenCalled()
  })

  it("keeps Comfy open, and gets nothing ready, when the person picks Don't quit", () => {
    const { order, event, confirmBeforeQuit } = setup({
      runningAppCount: () => 1,
      confirmStopsAppRuns: () => false
    })

    expect(confirmBeforeQuit(event)).toBe(false)

    expect(order).toEqual([])
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('asks about template downloads when no app is making something', () => {
    const { order, event, confirmBeforeQuit } = setup({
      downloadingTemplates: () => true,
      confirmStopsTemplateDownloads: () => false
    })

    expect(confirmBeforeQuit(event)).toBe(false)

    expect(order).toEqual([])
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('asks only about apps while apps run and templates download', () => {
    const { order, event, confirmBeforeQuit } = setup({
      runningAppCount: () => 2,
      downloadingTemplates: () => true
    })

    confirmBeforeQuit(event)

    expect(order).toEqual(['ask about apps', 'ready to exit', 'tear down'])
  })

  it('asks nothing, and still gets ready before tearing down, when nothing is running', () => {
    const { order, event, confirmBeforeQuit } = setup()

    expect(confirmBeforeQuit(event)).toBe(true)

    expect(order).toEqual(['ready to exit', 'tear down'])
  })

  it('keeps Comfy open without tearing down when getting ready fails', () => {
    const { order, event, confirmBeforeQuit } = setup({ getReadyToExit: () => false })

    expect(confirmBeforeQuit(event)).toBe(false)

    expect(order).toEqual([])
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })

  it('leaves a quit that is already under way alone', () => {
    const { order, event, confirmBeforeQuit } = setup({
      quitInProgress: () => true,
      runningAppCount: () => 1
    })

    expect(confirmBeforeQuit(event)).toBe(true)

    expect(order).toEqual([])
    expect(event.preventDefault).not.toHaveBeenCalled()
  })
})

describe('the macOS app menu Quit while the dark quit question is open', () => {
  const question: QuitQuestion = {
    title: 'Quit Comfy?',
    message: 'Remove Background is still making something. Quitting stops it.',
    confirmLabel: 'Stop and quit',
    cancelLabel: "Don't quit"
  }

  function openDarkQuestion(nativeAgrees: boolean) {
    const order: string[] = []
    let answerDarkQuestion: (agrees: boolean) => void = () => {}
    const ask = vi.fn(
      () =>
        new Promise<boolean>((resolve) => {
          answerDarkQuestion = resolve
        })
    )
    const darkQuit = vi.fn(() => {
      order.push('quit from the dark question')
    })
    const requestQuit = createQuitRequest({
      question: () => question,
      running: () => ['Remove Background'],
      ask,
      quit: darkQuit
    })
    const relaunch = vi.fn(() => {
      order.push('relaunch')
    })
    const request = requestQuit(relaunch)
    const { event, confirmBeforeQuit } = setup({
      runningAppCount: () => 1,
      confirmStopsAppRuns: () => {
        order.push('native confirm')
        return nativeAgrees
      },
      getReadyToExit: requestQuit.runWaitingReadySteps,
      tearDown: () => {
        order.push('tear down')
      }
    })
    return {
      order,
      event,
      request,
      relaunch,
      darkQuit,
      confirmBeforeQuit,
      answerDarkQuestion: (agrees: boolean) => answerDarkQuestion(agrees)
    }
  }

  it('runs the waiting Relaunch after the native confirm and before teardown', async () => {
    const { order, event, request, relaunch, darkQuit, confirmBeforeQuit, answerDarkQuestion } =
      openDarkQuestion(true)

    confirmBeforeQuit(event)
    answerDarkQuestion(false)
    await request

    expect(order).toEqual(['native confirm', 'relaunch', 'tear down'])
    expect(relaunch).toHaveBeenCalledOnce()
    expect(darkQuit).not.toHaveBeenCalled()
  })

  it("keeps the Relaunch waiting for the dark question when the native confirm says Don't quit", async () => {
    const { order, event, request, confirmBeforeQuit, answerDarkQuestion } = openDarkQuestion(false)

    confirmBeforeQuit(event)
    expect(order).toEqual(['native confirm'])
    answerDarkQuestion(true)
    await request

    expect(order).toEqual(['native confirm', 'relaunch', 'quit from the dark question'])
    expect(event.preventDefault).toHaveBeenCalledOnce()
  })
})
