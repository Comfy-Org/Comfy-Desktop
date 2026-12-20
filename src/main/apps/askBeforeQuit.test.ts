import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type * as SystemModalModule from '../popups/systemModal'

const mocks = vi.hoisted(() => ({
  focused: null as unknown,
  modalAnswers: [] as ((agrees: boolean) => void)[],
  asked: [] as { parent: unknown; spec: Record<string, unknown> }[],
  nativeAsked: [] as Record<string, unknown>[],
  nativeResponse: 1,
  calls: [] as string[]
}))

vi.mock('electron', () => ({
  app: {
    isPackaged: false,
    getPath: () => '/tmp',
    getVersion: () => '0.0.0-test',
    getLocale: () => 'en'
  },
  ipcMain: { handle: vi.fn(), on: vi.fn(), off: vi.fn() },
  dialog: {
    showMessageBox: async (options: Record<string, unknown>) => {
      mocks.nativeAsked.push(options)
      return { response: mocks.nativeResponse, checkboxChecked: false }
    }
  },
  shell: {},
  WebContentsView: class {},
  BrowserWindow: { getAllWindows: () => [], getFocusedWindow: () => mocks.focused },
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false }
}))

vi.mock('../popups/systemModal', async (importOriginal) => ({
  ...(await importOriginal<typeof SystemModalModule>()),
  openSystemModalAsync: (options: (typeof mocks.asked)[number]) => {
    mocks.calls.push('modal')
    mocks.asked.push(options)
    return new Promise<boolean>((resolve) => mocks.modalAnswers.push(resolve))
  }
}))

import { comfyWindows, nextWindowKey, type ComfyWindowEntry } from '../host/registry'
import type { QuitQuestion } from './appsQuitPrompt'
import { askBeforeQuit } from './askBeforeQuit'

const QUESTION: QuitQuestion = {
  title: 'Quit Comfy?',
  message: 'Remove Background is still making something. Quitting stops it.',
  note: 'Quitting now will pause the download.',
  confirmLabel: 'Stop and quit',
  cancelLabel: "Don't quit"
}

function makeWindow(opts: { minimized?: boolean; destroyed?: boolean } = {}) {
  let minimized = opts.minimized ?? false
  return {
    isDestroyed: () => opts.destroyed ?? false,
    isMinimized: () => minimized,
    restore: () => {
      minimized = false
      mocks.calls.push('restore')
    },
    show: () => mocks.calls.push('show'),
    focus: () => mocks.calls.push('focus')
  }
}

function addHost(window: ReturnType<typeof makeWindow>, bg: string): ComfyWindowEntry {
  const entry = {
    windowKey: nextWindowKey(),
    window,
    lastTheme: { bg, text: '#fff' }
  } as unknown as ComfyWindowEntry
  comfyWindows.set(entry.windowKey, entry)
  return entry
}

async function answerModal(agrees: boolean): Promise<void> {
  await vi.waitFor(() => expect(mocks.modalAnswers.length).toBeGreaterThan(0))
  mocks.modalAnswers.shift()?.(agrees)
}

beforeEach(() => {
  comfyWindows.clear()
  mocks.focused = null
  mocks.modalAnswers.length = 0
  mocks.asked.length = 0
  mocks.nativeAsked.length = 0
  mocks.nativeResponse = 1
  mocks.calls.length = 0
})

afterEach(() => {
  comfyWindows.clear()
})

describe('asking before Comfy quits', () => {
  it('asks in the focused Comfy window, in its colours', async () => {
    addHost(makeWindow(), '#111')
    const focused = addHost(makeWindow(), '#222')
    mocks.focused = focused.window

    const answer = askBeforeQuit(QUESTION)
    await answerModal(true)

    await expect(answer).resolves.toBe(true)
    expect(mocks.asked).toEqual([
      {
        parent: focused.window,
        spec: { ...QUESTION, confirmStyle: 'primary', theme: { bg: '#222', text: '#fff' } }
      }
    ])
    expect(mocks.nativeAsked).toEqual([])
  })

  it("keeps Comfy open when the person picks Don't quit", async () => {
    addHost(makeWindow(), '#111')

    const answer = askBeforeQuit(QUESTION)
    await answerModal(false)

    await expect(answer).resolves.toBe(false)
  })

  it('asks in an open window when the focused window is not a Comfy window', async () => {
    const host = addHost(makeWindow(), '#111')
    mocks.focused = makeWindow()

    const answer = askBeforeQuit(QUESTION)
    await answerModal(true)

    await answer
    expect(mocks.asked[0]?.parent).toBe(host.window)
  })

  it('brings a minimized window back before asking in it, so the question is seen', async () => {
    addHost(makeWindow({ minimized: true }), '#111')

    const answer = askBeforeQuit(QUESTION)
    await answerModal(true)

    await answer
    expect(mocks.calls).toEqual(['restore', 'show', 'focus', 'modal'])
  })

  it("asks with the system message box when no Comfy window is open, with Don't quit as the safe answer", async () => {
    addHost(makeWindow({ destroyed: true }), '#111')

    await expect(askBeforeQuit(QUESTION)).resolves.toBe(false)
    expect(mocks.asked).toEqual([])
    expect(mocks.nativeAsked).toEqual([
      expect.objectContaining({
        message: 'Quit Comfy?',
        buttons: ['Stop and quit', "Don't quit"],
        defaultId: 1,
        cancelId: 1
      })
    ])
  })

  it('quits from the system message box when the person picks Stop and quit', async () => {
    mocks.nativeResponse = 0

    await expect(askBeforeQuit(QUESTION)).resolves.toBe(true)
  })

  it('leaves the open question in charge when Quit is chosen again, so Comfy quits once', async () => {
    addHost(makeWindow(), '#111')

    const first = askBeforeQuit(QUESTION)
    const second = askBeforeQuit(QUESTION)
    await answerModal(true)

    await expect(Promise.all([first, second])).resolves.toEqual([true, false])
    expect(mocks.asked).toHaveLength(1)
  })

  it('asks again on the next Quit after the person kept Comfy open', async () => {
    addHost(makeWindow(), '#111')

    const first = askBeforeQuit(QUESTION)
    await answerModal(false)
    await first
    const second = askBeforeQuit(QUESTION)
    await answerModal(true)

    await expect(second).resolves.toBe(true)
    expect(mocks.asked).toHaveLength(2)
  })
})
