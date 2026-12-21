import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ComfyWindowEntry } from './registry'
import type { OpenSystemModalOpts } from '../popups/systemModal'

const h = vi.hoisted(() => ({
  host: null as unknown,
  modals: [] as unknown[],
  showMessageBox: vi.fn(),
  openHome: vi.fn(),
  restore: vi.fn(),
  comfyRuns: false
}))

vi.mock('electron', () => ({
  BrowserWindow: { getFocusedWindow: () => null },
  dialog: { showMessageBox: h.showMessageBox }
}))
vi.mock('../auth/firebaseBridge/restoreParentWindow', () => ({ restoreParentWindow: h.restore }))
vi.mock('../installations', () => ({
  get: vi.fn(async (id: string) => ({ id, name: `Build ${id}` }))
}))
vi.mock('../lib/i18n', () => ({
  t: (key: string, params?: Record<string, string>) => [key, params?.name].filter(Boolean).join(' ')
}))
vi.mock('./createHostWindow', () => ({ localComfyRunningOrStarting: () => h.comfyRuns }))
vi.mock('./registry', () => ({
  findEntryByHostWindow: () => null,
  findPreferredHostByVisibility: () => h.host,
  openOrFocusHomeHostWindow: h.openHome
}))
vi.mock('../popups/systemModal', () => ({
  openSystemModalAsync: (opts: OpenSystemModalOpts) =>
    new Promise<boolean>((resolve) => {
      h.modals.push({
        spec: opts.spec,
        answer: (action: 'confirm' | 'cancel' | 'secondary') => {
          opts.callback?.(action)
          resolve(action === 'confirm')
        }
      })
    })
}))

import { confirmQuitStopsInstalls, quitNeedsInstallAnswer } from './installQuitPrompt'
import {
  markInstallCancelled,
  markInstallRunning,
  markInstallSettled
} from '../lib/ipc/installationVisibility'
import { noteOsShutdownRequested } from '../lib/quit-state'

interface Modal {
  spec: OpenSystemModalOpts['spec']
  answer: (action: 'confirm' | 'cancel' | 'secondary') => void
}

const host = {
  window: { isDestroyed: () => false },
  lastTheme: { bg: '#000', text: '#fff' }
} as unknown as ComfyWindowEntry

let seq = 0
let running: string[] = []

function startInstall(): string {
  const id = `install-${++seq}`
  running.push(id)
  markInstallRunning(id)
  return id
}

async function openModal(): Promise<Modal> {
  await vi.waitFor(() => expect(h.modals).toHaveLength(1))
  return h.modals[0] as Modal
}

beforeEach(() => {
  h.host = host
  h.comfyRuns = false
  h.modals = []
  h.showMessageBox.mockReset()
  h.openHome.mockReset()
  h.restore.mockReset()
})

afterEach(() => {
  running.forEach(markInstallSettled)
  running = []
  vi.useRealTimers()
})

describe('confirmQuitStopsInstalls', () => {
  it('quits without a question when nothing is installing', async () => {
    expect(quitNeedsInstallAnswer()).toBe(false)
    expect(await confirmQuitStopsInstalls()).toBe(true)
    expect(h.modals).toEqual([])
  })

  it('names the build and makes Keep installing the main button, with Quit next to it', async () => {
    const id = startInstall()
    const answer = confirmQuitStopsInstalls()
    const modal = await openModal()

    expect(modal.spec).toMatchObject({
      message: `quitWhileInstalling.messageOne Build ${id}`,
      confirmLabel: 'quitWhileInstalling.keep',
      cancelLabel: 'quitWhileInstalling.keep',
      secondaryLabel: 'quitWhileInstalling.quit'
    })
    modal.answer('secondary')
    expect(await answer).toBe(true)
  })

  it('says that quitting also stops ComfyUI only when one runs, and lists what it was given', async () => {
    startInstall()
    const details = [{ label: 'Open builds', items: ['Studio'] }]
    const first = confirmQuitStopsInstalls()
    const quiet = await openModal()
    expect(quiet.spec.note).toBeUndefined()
    quiet.answer('confirm')
    await first

    h.modals = []
    h.comfyRuns = true
    void confirmQuitStopsInstalls(undefined, details)
    const modal = await openModal()
    expect(modal.spec).toMatchObject({ note: 'quitWhileInstalling.alsoStopsComfy', details })
    modal.answer('confirm')
  })

  it('does not ask about an install the person already cancelled', () => {
    const id = startInstall()
    markInstallCancelled(id)
    expect(quitNeedsInstallAnswer()).toBe(false)
  })

  it('does not name one build when several are installing', async () => {
    startInstall()
    startInstall()
    const answer = confirmQuitStopsInstalls()
    const modal = await openModal()
    expect(modal.spec.message).toBe('quitWhileInstalling.messageMany')
    modal.answer('confirm')
    expect(await answer).toBe(false)
  })

  it.each(['confirm', 'cancel'] as const)(
    'keeps Comfy open and asks again next time after %s',
    async (action) => {
      startInstall()
      const answer = confirmQuitStopsInstalls()
      ;(await openModal()).answer(action)
      expect(await answer).toBe(false)
      expect(quitNeedsInstallAnswer()).toBe(true)
    }
  )

  it('asks once: a second quit shares the open question and brings its window back', async () => {
    startInstall()
    const first = confirmQuitStopsInstalls()
    const second = confirmQuitStopsInstalls()
    const modal = await openModal()
    expect(h.restore).toHaveBeenCalledWith(host.window)
    modal.answer('secondary')
    expect(await Promise.all([first, second])).toEqual([true, true])
    expect(h.modals).toHaveLength(1)
  })

  it('does not repeat the question for an install the person agreed to stop, but asks for a new one', async () => {
    startInstall()
    const answer = confirmQuitStopsInstalls()
    ;(await openModal()).answer('secondary')
    await answer
    expect(quitNeedsInstallAnswer()).toBe(false)
    startInstall()
    expect(quitNeedsInstallAnswer()).toBe(true)
  })

  it('never holds up a system shutdown, and asks again if the shutdown was called off', () => {
    vi.useFakeTimers({ now: 0 })
    startInstall()
    noteOsShutdownRequested()
    expect(quitNeedsInstallAnswer()).toBe(false)
    vi.advanceTimersByTime(2 * 60_000)
    expect(quitNeedsInstallAnswer()).toBe(true)
  })

  describe('with no Comfy window open', () => {
    beforeEach(() => {
      h.host = null
    })

    it('asks in a system box with Keep installing as the default, and opens Home when it is picked', async () => {
      startInstall()
      h.showMessageBox.mockResolvedValue({ response: 0 })
      expect(await confirmQuitStopsInstalls()).toBe(false)
      expect(h.showMessageBox).toHaveBeenCalledWith(
        expect.objectContaining({
          buttons: ['quitWhileInstalling.keep', 'quitWhileInstalling.quit'],
          defaultId: 0,
          cancelId: 0
        })
      )
      expect(h.openHome).toHaveBeenCalledTimes(1)
    })

    it('quits when Quit is picked', async () => {
      startInstall()
      h.showMessageBox.mockResolvedValue({ response: 1 })
      expect(await confirmQuitStopsInstalls()).toBe(true)
      expect(h.openHome).not.toHaveBeenCalled()
    })
  })
})
