import { BrowserWindow, dialog } from 'electron'
import type { MessageBoxSyncOptions } from 'electron'

import { appsQuitPrompt, QUIT_BUTTON } from '../apps/appsQuitPrompt'
import type { AppsQuitState } from '../apps/appsQuitPrompt'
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

let agreedToQuit = false

export function hasAgreedToQuit(): boolean {
  return agreedToQuit
}

export function forgetAgreedQuit(): void {
  agreedToQuit = false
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

async function askInWindow(
  { window, lastTheme }: ComfyWindowEntry,
  { message, detail = '' }: MessageBoxSyncOptions,
  shares: readonly UnfinishedShare[],
  quit: () => void
): Promise<void> {
  bringToFront(window)
  const confirmed = await openSystemModalAsync({
    parent: window,
    spec: {
      title: message,
      message: detail,
      confirmLabel: i18n.t('appsQuit.quit'),
      cancelLabel: i18n.t('appsQuit.cancel'),
      confirmStyle: 'primary',
      theme: lastTheme
    }
  })
  if (!confirmed) {
    forgetAgreedShares()
    return
  }
  agreeToStopShares(shares, undefined, true)
  agreedToQuit = sharesStoppedByQuitting().length === 0
  quit()
}

export function mayQuitNow(work: Omit<AppsQuitState, 'shares'>, quit: () => void): boolean {
  if (agreedToQuit) return true
  const shares = sharesStoppedByQuitting()
  const prompt = appsQuitPrompt({ ...work, shares }, i18n.t)
  if (prompt === null) return true
  const entry = shares.length > 0 ? windowToAskIn() : null
  if (!entry) return dialog.showMessageBoxSync(prompt) === QUIT_BUTTON
  void askInWindow(entry, prompt, shares, quit)
  return false
}
