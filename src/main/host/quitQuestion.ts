import { BrowserWindow, dialog } from 'electron'

import { appsQuitPrompt, QUIT_BUTTON } from '../apps/appsQuitPrompt'
import type { AppsQuitState, QuitPrompt } from '../apps/appsQuitPrompt'
import {
  agreeToStopShares,
  forgetAgreedShares,
  sharesStoppedByQuitting
} from '../devplatform/unfinishedShares'
import type { UnfinishedShare } from '../devplatform/unfinishedShares'
import * as i18n from '../lib/i18n'
import { openSystemModalAsync } from '../popups/systemModal'
import {
  bringToFront,
  findEntryByHostWindow,
  findPreferredChooserHostWindow,
  findPreferredInstallHostWindow
} from './registry'
import type { ComfyWindowEntry } from './registry'

export interface QuitWork extends Omit<AppsQuitState, 'shares'> {
  stops: readonly unknown[]
}

export interface QuitRequest {
  work: () => QuitWork
  quit: () => void
  readyToExit?: () => void
}

let agreedToQuit = false
let asking = false
let readySteps: (() => void)[] = []

export function hasAgreedToQuit(): boolean {
  return agreedToQuit
}

function windowToAskIn(): ComfyWindowEntry | null {
  const focused = BrowserWindow.getFocusedWindow()
  const candidates = [focused, findPreferredInstallHostWindow(), findPreferredChooserHostWindow()]
  for (const window of candidates) {
    const entry = window && !window.isDestroyed() ? findEntryByHostWindow(window) : null
    if (entry) return entry
  }
  return null
}

function agreesInSystemBox(prompt: QuitPrompt): boolean {
  return dialog.showMessageBoxSync(prompt) === QUIT_BUTTON
}

function agreesInWindow(
  { window, lastTheme }: ComfyWindowEntry,
  { message, detail, buttons: [confirmLabel, cancelLabel] }: QuitPrompt
): Promise<boolean> {
  bringToFront(window)
  return openSystemModalAsync({
    parent: window,
    spec: {
      title: message,
      message: detail,
      confirmLabel,
      cancelLabel,
      confirmStyle: 'primary',
      theme: lastTheme
    }
  })
}

async function agreesToStopAll(readWork: () => QuitWork): Promise<boolean> {
  const agreed = new Set<unknown>()
  const agreedShares = new Map<string, UnfinishedShare>()
  for (;;) {
    const work = readWork()
    const shares = sharesStoppedByQuitting().filter(({ id }) => !agreedShares.has(id))
    const prompt = appsQuitPrompt({ ...work, shares }, i18n.t)
    const nothingNew = shares.length === 0 && work.stops.every((item) => agreed.has(item))
    if (prompt === null || nothingNew) {
      agreeToStopShares([...agreedShares.values()], undefined, true)
      return true
    }
    const entry = windowToAskIn()
    const agrees = entry ? await agreesInWindow(entry, prompt) : agreesInSystemBox(prompt)
    if (!agrees) return false
    for (const item of work.stops) agreed.add(item)
    for (const share of shares) agreedShares.set(share.id, share)
  }
}

function stayOpen(): void {
  readySteps = []
  forgetAgreedShares()
}

function getReadyToExit(): boolean {
  const steps = readySteps
  readySteps = []
  try {
    for (const readyToExit of steps) readyToExit()
    return true
  } catch (err) {
    console.error('Quit stopped: could not get ready to exit', err)
    stayOpen()
    return false
  }
}

async function askThenQuit({ work, quit }: QuitRequest): Promise<void> {
  asking = true
  const agrees = await agreesToStopAll(work)
    .catch((err: unknown) => {
      console.error('Quit stopped: could not ask', err)
      return false
    })
    .finally(() => {
      asking = false
    })
  if (!agrees) {
    stayOpen()
    return
  }
  if (!getReadyToExit()) return
  agreedToQuit = true
  quit()
}

export function mayQuitNow(request: QuitRequest): boolean {
  if (request.readyToExit) readySteps.push(request.readyToExit)
  if (asking) return false
  if (agreedToQuit) return getReadyToExit()
  const prompt = appsQuitPrompt({ ...request.work(), shares: sharesStoppedByQuitting() }, i18n.t)
  if (prompt === null) return getReadyToExit()
  if (windowToAskIn()) {
    void askThenQuit(request)
    return false
  }
  if (agreesInSystemBox(prompt)) return getReadyToExit()
  stayOpen()
  return false
}
