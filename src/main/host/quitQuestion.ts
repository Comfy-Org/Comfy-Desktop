import { BrowserWindow, dialog } from 'electron'

import { QUIT_BUTTON, workQuitPrompt } from '../apps/appsQuitPrompt'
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

export interface Restart {
  kind: 'relaunch' | 'uninstallCleanup'
  run: () => void
}

export interface QuitRequest {
  work: () => QuitWork
  quit: () => void
  restart?: Restart
}

let agreedToQuit = false
let asking = false
let waitingRestart: Restart | null = null

function keepRestart(next: Restart): void {
  if (waitingRestart?.kind === 'uninstallCleanup' && next.kind === 'relaunch') return
  waitingRestart = next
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
    const prompt = workQuitPrompt({ ...work, shares }, i18n.t)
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
  waitingRestart = null
  forgetAgreedShares()
}

function scheduleRestart(): boolean {
  const restart = waitingRestart
  waitingRestart = null
  try {
    restart?.run()
    return true
  } catch (err) {
    console.error('Quit stopped: could not schedule the restart', err)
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
  if (!scheduleRestart()) return
  agreedToQuit = true
  quit()
}

export function mayQuitNow(request: QuitRequest): boolean {
  if (request.restart) keepRestart(request.restart)
  if (asking) return false
  if (agreedToQuit) return scheduleRestart()
  const prompt = workQuitPrompt({ ...request.work(), shares: sharesStoppedByQuitting() }, i18n.t)
  if (prompt === null) return scheduleRestart()
  if (windowToAskIn()) {
    void askThenQuit(request)
    return false
  }
  if (agreesInSystemBox(prompt)) return scheduleRestart()
  stayOpen()
  return false
}
