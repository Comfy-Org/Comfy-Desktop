import { BrowserWindow, dialog } from 'electron'

import { interruptedWorkPrompt, quitPrompt, QUIT_BUTTON } from './interruptedWorkPrompt'
import {
  agreeToStopWork,
  forgetAgreedWork,
  workStoppedBy,
  type InterruptedWork
} from './interruptedWork'
import * as i18n from '../lib/i18n'
import { openSystemModalAsync } from '../popups/systemModal'
import {
  bringToFront,
  findEntryByHostWindow,
  findPreferredChooserHostWindow,
  findPreferredInstallHostWindow
} from './registry'
import type { ComfyWindowEntry } from './registry'

let asking = false

function windowToAskIn(): ComfyWindowEntry | null {
  const focused = BrowserWindow.getFocusedWindow()
  const candidates = [focused, findPreferredInstallHostWindow(), findPreferredChooserHostWindow()]
  for (const window of candidates) {
    const entry = window && !window.isDestroyed() ? findEntryByHostWindow(window) : null
    if (entry) return entry
  }
  return null
}

async function askInWindow(
  { window, lastTheme }: ComfyWindowEntry,
  work: readonly InterruptedWork[],
  quit: () => void
): Promise<void> {
  bringToFront(window)
  const confirmed = await openSystemModalAsync({
    parent: window,
    spec: {
      title: i18n.t('appsQuit.message'),
      ...interruptedWorkPrompt(work, 'quit', i18n.t),
      confirmLabel: i18n.t('appsQuit.quit'),
      confirmStyle: 'primary',
      theme: lastTheme
    }
  })
  asking = false
  if (!confirmed) {
    forgetAgreedWork()
    return
  }
  agreeToStopWork(work, workStoppedBy('quit'))
  quit()
}

export function mayQuitNow(quit: () => void): boolean {
  if (asking) return false
  const work = workStoppedBy('quit')
  if (work.length === 0) return true
  const entry = work.some(({ kind }) => kind === 'share' || kind === 'download')
    ? windowToAskIn()
    : null
  if (!entry) {
    const confirmed = dialog.showMessageBoxSync(quitPrompt(work, i18n.t)) === QUIT_BUTTON
    if (confirmed) agreeToStopWork(work, workStoppedBy('quit'))
    else forgetAgreedWork()
    return confirmed
  }
  asking = true
  void askInWindow(entry, work, quit)
  return false
}
